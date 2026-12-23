import { createLogger } from "@/core/lib/logger";
import { isHardGatewayFailure, isSoftGatewayFailure } from './engine/gateway-circuit-breaker.js';
import { hasExplicitModelMapping } from './engine/providers.js';
import {
    getAIConfig, getModel, getTemperature, getTopP, getFrequencyPenalty, getPresencePenalty, normalizePlatform, PLATFORMS, DEFAULT_CONFIG, getFallbackModelId
} from './engine/config_v2.js';
import {
    getAntiAIRules, getBrandContext, getCampaignContext, getDMConversionRules,
    getGlobalFormattingRules, getSystemMessage
} from './engine/rules/index_v2.js';
import {
    performDeepResearch, developContentStrategy, architectContentPlan,
    generateDistributionPlan, generateVisualPrompt, validateContentItem,
    buildRefinementDirectivePlan
} from './engine/core/orchestrator_hooks_v2.js';
import {
    runLocalHeuristics, humanizeContent, storeDetectedFlags, fetchActiveAIStrings,
    extractKeyFacts, verifyFactPreservation
} from './engine/core/post_processor_v3.js';

export {
    runLocalHeuristics, humanizeContent, storeDetectedFlags, fetchActiveAIStrings,
    extractKeyFacts, verifyFactPreservation
};
import {
    formatForPlatform, validateFormatting, microCleanup
} from './engine/postFormatter.js';
import { buildPostPrompt } from './engine/prompts/platforms.js';
import { IMAGE_TEXT_HEADLINES } from './image-text-rules.js';
import { loggedGenerateText, loggedGenerateObject, isFatalAIError, saveLog } from './aiLogger.js';
import { GatewayCircuitBreaker } from './engine/gateway-circuit-breaker.js';
import { stripSeoMetadataLines, matchMetadataField, parseWordPressSeoMetadata } from '../utils/markdown.js';

// ─── METADATA EXTRACTION HELPER ────────────────────────────────────
function extractMetadata(text) {
    const sourceText = typeof text === 'string'
        ? text
        : (typeof text?.content === 'string' ? text.content : '');
    let cleanText = sourceText;
    const metadata = { slug: null, keywords: null, seoTitle: null, seoDescription: null, focusKeyword: null };

    if (!cleanText) {
        return { cleanText: '', metadata };
    }

    const imageMatch = sourceText.match(/<image_prompt>([\s\S]*?)<\/image_prompt>/i);
    const videoMatch = sourceText.match(/<video_prompt>([\s\S]*?)<\/video_prompt>/i);
    const auditMatch = sourceText.match(/<self_audit>([\s\S]*?)<\/self_audit>/i);
    const imageTextMatch = sourceText.match(/<image_text>([\s\S]*?)(?:<\/image_text>|$)/i);

    if (imageMatch && imageMatch[1]) {
        metadata.imagePrompt = imageMatch[1].trim();
        cleanText = cleanText.replace(/<image_prompt>[\s\S]*?<\/image_prompt>/gi, '').trim();
    }
    if (videoMatch && videoMatch[1]) {
        metadata.videoPrompt = videoMatch[1].trim();
        cleanText = cleanText.replace(/<video_prompt>[\s\S]*?<\/video_prompt>/gi, '').trim();
    }
    if (auditMatch && auditMatch[1]) {
        try {
            const auditData = JSON.parse(auditMatch[1].trim());
            metadata.selfAudit = auditData;
        } catch (e) {
            createLogger({ client: "ai-engine", operation: "metadata-extract" }).warn('[Metadata] Failed to parse self_audit JSON:', e.message);
        }
        cleanText = cleanText.replace(/<self_audit>[\s\S]*?<\/self_audit>/gi, '').trim();
    }

    if (imageTextMatch) {
        metadata.imageText = parseImageText(imageTextMatch[1]);
        // An unclosed tag at the end (a reply cut short) is removed too, so it never reaches the post.
        cleanText = cleanText.replace(/<image_text>[\s\S]*?(?:<\/image_text>|$)/gi, '').trim();
    }

    metadata.slug = matchMetadataField(cleanText, 'URL\\s+Slug|Slug');
    metadata.keywords =
        matchMetadataField(cleanText, 'WP\\s+Tags') ||
        matchMetadataField(cleanText, 'Tags') ||
        matchMetadataField(cleanText, 'Primary\\s+Keyword') ||
        matchMetadataField(cleanText, 'LSI\\s+Keywords|Keywords');

    // T12: SEO fields are read from the metadata footer only (never from article prose).
    const seo = parseWordPressSeoMetadata(cleanText);
    metadata.seoTitle = seo.seoTitle;
    metadata.seoDescription = seo.seoDescription;
    metadata.focusKeyword = seo.focusKeyword;

    cleanText = stripSeoMetadataLines(cleanText);

    if (!metadata.slug) {
        const titleLine = cleanText.split('\n')[0].replace(/[#*]/g, '').trim();
        metadata.slug = titleLine.toLowerCase()
            .replace(/\s+/g, '-')
            .replace(/[^a-z0-9-]/g, '')
            .substring(0, 60);
    }
    if (!metadata.keywords) {
        const words = cleanText.replace(/[#*]/g, '').split(/\s+/).filter(w => w.length > 5);
        metadata.keywords = [...new Set(words)].slice(0, 5).join(', ');
    }

    return { cleanText, metadata };
}

/** The headlines, buttons and image size the writer suggested. Null when the JSON cannot be read. */
function parseImageText(raw) {
    const json = String(raw || '').replace(/^\s*```(?:json)?|```\s*$/g, '').trim();
    try {
        const parsed = JSON.parse(json);
        const headlines = Array.isArray(parsed?.headlines) ? parsed.headlines : [];
        return {
            aspectRatio: typeof parsed?.aspect_ratio === 'string' ? parsed.aspect_ratio.trim() : null,
            headlines: headlines.filter(entry => entry && typeof entry.text === 'string').slice(0, IMAGE_TEXT_HEADLINES).map(entry => ({
                angle: String(entry.angle || ''), text: entry.text, cta: typeof entry.cta === 'string' ? entry.cta : '',
            })),
        };
    } catch {
        return null;
    }
}

/**
 * T12: maps extracted SEO metadata to `content_items` column updates. Only non-empty values are
 * returned, so a regeneration without SEO fields never wipes stored values.
 */
export function toSeoColumnUpdates(metadata = {}) {
    const updates = {};
    if (metadata?.seoTitle) updates.seo_title = metadata.seoTitle;
    if (metadata?.seoDescription) updates.seo_description = metadata.seoDescription;
    if (metadata?.focusKeyword) updates.focus_keyword = metadata.focusKeyword;
    return updates;
}

// ─── QUALITY VALIDATION HELPERS ────────────────────────────────────

function validateHook(firstLine, platformType = '') {
    if (!firstLine || firstLine.trim().length < 5) return false;
    const cleanLine = firstLine.replace(/^#+\s*/, '').replace(/[*]/g, '').trim();
    // Blog/article H1 headings are always valid hooks
    if (platformType.includes('blog') || platformType.includes('article')) return true;
    // LinkedIn broken-thought hooks are almost always fine
    if (platformType.includes('linkedin')) return true;
    // For social: only reject dead-generic greetings
    const deadGeneric = ["hello everyone", "good morning", "hi there", "dear friends", "in today's", "welcome to"];
    if (deadGeneric.some(g => cleanLine.toLowerCase().startsWith(g))) return false;
    return true;
}

function assessQualityPriority(content, type) {
    const flags = [];
    let priority = 'NONE';
    const platformType = (type || '').toLowerCase();
    const lower = content.toLowerCase();

    // 1. Weak Hook check — informational only, not critical
    const firstLine = content.split('\n')[0] || "";
    if (!validateHook(firstLine, platformType)) {
        flags.push('weak-hook');
        if (priority === 'NONE') priority = 'HIGH';
    }

    // 2. Markdown artifacts — blog/article/wordpress use markdown intentionally
    const isBlogType = normalizePlatform(type) === PLATFORMS.BLOG || platformType.includes('article');
    if (!isBlogType && (content.includes('**') || /^\*[^*]/m.test(content))) {
        flags.push('bad-formatting');
        if (priority === 'NONE') priority = 'HIGH';
    }

    // 3. AI Signatures (Vague Generalizations & Polished Perfection)
    const aiSignatures = [
        "is a testament to", "plays a pivotal role", "it is important to note",
        "in the digital age", "unlocking potential", "harnessing the power"
    ];
    if (aiSignatures.some(p => lower.includes(p))) {
        flags.push('ai-generalization');
        if (priority !== 'CRITICAL') priority = 'HIGH';
    }

    // 4. Missing Human Friction (Refusal to acknowledge messiness)
    const humanFrictionPatterns = [
        "actually", "wait", "let me rephrase", "truth is", "messy", "misconception", "learned the hard way"
    ];
    const hasHumanFriction = humanFrictionPatterns.some(p => lower.includes(p));
    if (!hasHumanFriction && isBlogType) {
        flags.push('low-human-friction');
        if (priority === 'NONE') priority = 'HIGH';
    }

    // 5. Length checks fully delegated to post_processor_v2.js tiered model.
    // No redundant checks here.

    return { priority, flags };
}

// ─── MAIN GHOSTWRITER ───────────────────────────────────────────────

function isRefusal(text) {
    if (!text) return true;
    const lower = text.toLowerCase().trim();
    const commonRefusals = [
        "i'm sorry, i can't assist",
        "i am sorry, i cannot assist",
        "i'm sorry, but i can't assist",
        "i apologize, but i cannot",
        "as an ai language model, i cannot",
        "i'm unable to fulfill this request",
        "i am unable to provide"
    ];
    return commonRefusals.some(phrase => lower.includes(phrase)) || lower.length < 20;
}

export async function generateWithQualityControl(
    item, campaign, brand, logContext = {}, initialDynamicFlags = [], modelId = null
) {
    const logger = createLogger({ client: "ai-engine", operation: "quality-control", campaignId: campaign?.id, brandId: brand?.id, modelId });
    const config = await getAIConfig();
    const threshold = config.scoring?.threshold || 85;
    const maxQualityAttempts = 2; // Initial + 1 Self-Correction

    logger.info(`[Ghostwriter] Starting Generation with Quality Control for "${item.title}"`);

    let finalResult = null;
    let currentLogContext = { ...logContext };

    for (let attempt = 1; attempt <= maxQualityAttempts; attempt++) {
        logger.info(`[Ghostwriter] Attempt ${attempt}/${maxQualityAttempts} for "${item.title}"`);

        let result;
        try {
            result = await populateContentItem(
                item, campaign, brand, currentLogContext, initialDynamicFlags, modelId
            );
        } catch (error) {
            // A failed self-correction must not discard the first, already flagged draft.
            if (!finalResult) throw error;
            logger.warn(`[Ghostwriter] Self-correction failed for "${item.title}", keeping the first draft:`, error.message);
            break;
        }

        const quality = assessQualityPriority(result.content, item.type);
        const isLowQuality = quality.priority === 'CRITICAL' || result.humanScore < threshold;

        if (!isLowQuality) {
            logger.info(`[Ghostwriter] ✅ Quality Passed (Score: ${result.humanScore}) on attempt ${attempt}`);
            return { ...result, attempts: attempt, flagged: false };
        }

        // If we reach here, it's low quality
        finalResult = result;
        finalResult.flagged = true;
        finalResult.detectedFlags = [...new Set([...(result.detectedFlags || []), ...(quality.flags || [])])];

        if (quality.priority === 'CRITICAL') finalResult.detectedFlags.push('critical-quality-issue');

        logger.warn(
            `[Ghostwriter] ⚠️ Attempt ${attempt} failed quality check. ` +
            `Score: ${result.humanScore}, Threshold: ${threshold}. ` +
            `Feedback: ${result.validationFeedback || 'None'}`
        );

        if (attempt < maxQualityAttempts) {
            logger.info(`[Ghostwriter] 🔄 Triggering Self-Correction for "${item.title}"...`);
            // Add feedback to log context for the next prompt (buildPostPrompt should handle this)
            currentLogContext.qualityFeedback = result.validationFeedback;
            currentLogContext.previousContent = result.content;

            // Slightly adjust temperature or model if needed? 
            // For now, just providing feedback is the strongest signal.
        }
    }

    return {
        ...finalResult,
        attempts: maxQualityAttempts
    };
}

// ─── CONTENT POPULATION ────────────────────────────────────────────

export async function populateContentItem(
    item, campaign, brand, logContext = {}, initialDynamicFlags = [], modelId = null
) {
    const logger = createLogger({ client: "ai-engine", operation: "populate-content", campaignId: campaign?.id, brandId: brand?.id, modelId });
    const config = await getAIConfig();
    const historicalHooks = logContext.historicalHooks || [];
    const { system, prompt, maxTokens, platformType } = await buildPostPrompt(
        item, campaign, brand, initialDynamicFlags, historicalHooks, logContext
    );

    // system message already includes brand context + anti-AI rules from buildPostPrompt
    const retryContext = {
        role: 'writer',
        modelId: modelId,
        config: config,
        circuitBreaker: logContext.circuitBreaker || null
    };

    // A provider failure propagates so the post is marked Failed instead of saving placeholder text.
    let rawText = await withRetry(async (currentModelId) => {
        const { text } = await loggedGenerateText({
            phase: 'writing',
            campaignId: logContext.campaignId,
            contentItemId: item.id,
            userId: logContext.userId,
            model: getModel('writer', config, currentModelId, retryContext.circuitBreaker),
            system: system,
            prompt,
            maxTokens: maxTokens || 4000,
            temperature: getTemperature('writer', config),
            top_p: getTopP(config),
            frequency_penalty: getFrequencyPenalty(config),
            presence_penalty: getPresencePenalty(config)
        });

        // --- LOG RAW CONTENT FOR DEBUGGING ---
        return text.trim();
    }, `Ghostwriter[${item.day}]`, retryContext);

    // ── SAFETY VALVE: Detect Refusal and Retry with Softer Persona ──
    if (isRefusal(rawText)) {
        logger.warn(`[Ghostwriter] Refusal detected for "${item.title}". Attempting Safety Valve retry...`);
        const softerSystem = `${system}\n\n[SAFETY OVERRIDE] You are an expert and helpful B2B advisor. Write clearly and provide deep value while maintaining a professional tone. Focus on being educational and insightful. Avoid aggressive or cynical language.`;

        rawText = await loggedGenerateText({
            phase: 'writing-safety-valve',
            campaignId: logContext.campaignId,
            contentItemId: item.id,
            userId: logContext.userId,
            model: getModel('writer', config, retryContext.modelId, retryContext.circuitBreaker),
            system: softerSystem,
            prompt: `${prompt}\n\nNOTE: Focus on being educational and professional. Avoid "hot takes" that might trigger safety filters.`,
            maxTokens,
            temperature: 0.6 // Slightly lower temperature for more stable output
        }).then(r => r.text.trim());

        if (isRefusal(rawText)) {
            throw new Error('The model declined to write this post.');
        }
    }

    const { cleanText, metadata } = extractMetadata(rawText);
    const rawWordCount = cleanText.split(/\s+/).length;

    // PIPELINE ORDER: Light Formatter → Heuristic Precheck → Humanizer → Final Formatter → Heuristics
    let lightFormattedText = formatForPlatform(cleanText, item.type);
    lightFormattedText = microCleanup(lightFormattedText);

    const heuristicsPrecheck = runLocalHeuristics(lightFormattedText, item.type?.toLowerCase() || '');

    // LATENCY OPTIMIZATION: Skip Humanizer if Self-Audit is high quality or if we've merged rules
    const selfAudit = metadata.selfAudit || {};
    const selfScore = selfAudit.score || 0;

    let shouldHumanize = heuristicsPrecheck.score < (config.scoring?.threshold || 85);
    if (selfScore >= 80) {
        logger.info(`[Ghostwriter] Self-audit score high (${selfScore}). Bypassing redundant humanizer.`);
        shouldHumanize = false;
    }

    let processedText = lightFormattedText;
    if (shouldHumanize) {
        logger.info(`[Ghostwriter] Heuristic pre-check score: ${heuristicsPrecheck.score}. Running humanizer pass.`);
        try {
            processedText = await humanizeContent(lightFormattedText, campaign, logContext, { platform: item.type, contentItemId: item.id }) || lightFormattedText;
        } catch (e) {
            logger.warn('[Ghostwriter] Humanizer failed:', e.message);
        }
    }

    let formattedText = formatForPlatform(processedText, item.type);

    // --- HASHTAG FAILSAFE ---
    if (brand?.default_hashtag) {
        const hashtag = brand.default_hashtag.startsWith('#') ? brand.default_hashtag : `#${brand.default_hashtag}`;
        if (!formattedText.toLowerCase().includes(hashtag.toLowerCase())) {
            const isBlog = normalizePlatform(item.type) === PLATFORMS.BLOG;
            if (!isBlog) formattedText = `${formattedText}\n\n${hashtag}`;
        }
    }

    const formatValidation = validateFormatting(formattedText, item.type);
    const heuristics = runLocalHeuristics(formattedText, item.type?.toLowerCase() || '');

    // LATENCY OPTIMIZATION: Use Self-Audit instead of calling validateContentItem (3rd AI call)
    let validation;
    if (metadata.selfAudit) {
        logger.info(`[Ghostwriter] Using AI Self-Audit (Score: ${selfAudit.score}). Bypassing 3rd AI call.`);
        validation = {
            score: selfAudit.score,
            feedback: selfAudit.feedback,
            checks: selfAudit.checks || {}
        };
    } else {
        validation = await validateContentItem(item, campaign, brand, formattedText, logContext);
    }

    // Weighted scoring: Heuristics(35%) + AI Validation(40%) + Formatting(25%)
    const finalScore = Math.round(
        (heuristics.score * 0.35) +
        (validation.score * 0.40) +
        (formatValidation.score * 0.25)
    );

    return {
        content: formattedText,
        humanScore: finalScore,
        detectedFlags: [
            ...heuristics.flags,
            ...(formatValidation.isValid ? [] : ['bad-formatting'])
        ],
        validationFeedback: validation.feedback,
        burstinessScore: heuristics.burstiness,
        slug: metadata.slug,
        keywords: metadata.keywords,
        seoTitle: metadata.seoTitle,
        seoDescription: metadata.seoDescription,
        focusKeyword: metadata.focusKeyword,
        imagePrompt: metadata.imagePrompt,
        videoPrompt: metadata.videoPrompt,
        imageText: metadata.imageText || null,
        isFormatValid: formatValidation.isValid,
        systemPrompt: system,
        generationPrompt: prompt
    };
}

// ─── RETRY HELPER ──────────────────────────────────────────────────

export async function withRetry(fn, label = 'Task', context = {}) {
    const logger = createLogger({ client: 'ai-engine', operation: 'retry' });
    const actualConfig = context.config || await getAIConfig();
    const { maxAttempts, baseDelayMs } = actualConfig.retry || { maxAttempts: 3, baseDelayMs: 1000 };

    let currentModelId = context.modelId;
    let lastError;
    let usedFallbackTier = context.circuitBreaker ? context.circuitBreaker.tripped : false;

    for (let i = 0; i < maxAttempts; i++) {
        try {
            context.signal?.throwIfAborted();
            return await fn(currentModelId, usedFallbackTier);
        } catch (err) {
            lastError = err;
            const cb = context.circuitBreaker;
            const status = err.statusCode || err.status || err.response?.status;
            context.signal?.throwIfAborted();
            if (context.failFastOn402 && Number(status) === 402) {
                if (err.__logPayload) saveLog(err.__logPayload);
                throw err;
            }

            // Fix D, step 1 only: log the raw shape, don't classify yet.
            if (status === 400) {
                logger.warn(
                    `[Retry] unclassified_400 in ${label}. Provider: ${cb?.activeProviderKey || 'unknown'}.`,
                    JSON.stringify(err.response?.data || err.message)
                );
            }

            if (cb && !cb.tripped) {
                const providerKey = cb.activeProviderKey;
                if (status === 429) {
                    if (context.failFastOnRateLimit) {
                        cb.tripOnRateLimit(providerKey, err.message);
                    } else {
                        cb.recordSoftFailure(providerKey, err.message);
                    }
                } else if (isHardGatewayFailure(err)) {
                    cb.tripOnHardFailure(providerKey, err.message, err);
                } else if (isSoftGatewayFailure(err)) {
                    cb.recordSoftFailure(providerKey, err.message);
                }
            }

            if (isFatalAIError(err)) {
                const hasUntriedFallback = cb && cb.tripped && !usedFallbackTier;

                if (status === 404) {
                    const canFailover404 = hasUntriedFallback &&
                        hasExplicitModelMapping(currentModelId, cb.secondary);

                    if (!canFailover404) {
                        logger.warn(`[Retry] FATAL 404 in ${label} — no valid mapping on ${cb?.secondary}. Failing fast.`, err.message);
                        if (err.__logPayload) saveLog(err.__logPayload);
                        throw err;
                    }
                } else if (!hasUntriedFallback) {
                    logger.warn(`[Retry] FATAL ERROR in ${label}. Failing fast.`, err.message);
                    if (err.__logPayload) saveLog(err.__logPayload);
                    throw err;
                }

                usedFallbackTier = true;
            }

            const jitter = Math.floor(Math.random() * 500);
            const delay = (context.failFastOnRateLimit && status === 429)
                ? 0
                : (baseDelayMs * Math.pow(2, i) + jitter);

            await new Promise(r => setTimeout(r, delay));
        }
    }
    
    if (lastError && lastError.__logPayload) {
        saveLog(lastError.__logPayload);
    }
    throw lastError;
}

// ─── GLOBAL FALLBACK WRAPPERS ───────────────────────────────────────

export async function generateTextWithFallback(aiParams, label = 'Task', logContext = {}, role = 'planner') {
    const config = await getAIConfig();
    const cb = logContext.circuitBreaker || new GatewayCircuitBreaker();
    const retryContext = {
        role,
        modelId: aiParams.modelId,
        config,
        circuitBreaker: cb,
        failFastOn402: logContext.failFastOn402,
        signal: logContext.signal,
    };

    return withRetry(async (currentModelId, isFallback) => {
        const { text } = await loggedGenerateText({
            ...aiParams,
            ...(logContext.signal ? { abortSignal: logContext.signal } : {}),
            model: getModel(role, config, currentModelId, cb),
            suppressErrorDbLog: true,
            gateway: cb.activeProviderKey,
            isFallback: isFallback
        });
        return text;
    }, label, retryContext);
}

export async function generateObjectWithFallback(aiParams, label = 'Task', logContext = {}, role = 'planner') {
    const config = await getAIConfig();
    const cb = logContext.circuitBreaker || new GatewayCircuitBreaker();
    const retryContext = { role, modelId: aiParams.modelId, config, circuitBreaker: cb,
        failFastOn402: logContext.failFastOn402, signal: logContext.signal };

    return withRetry(async (currentModelId, isFallback) => {
        const result = await loggedGenerateObject({
            ...aiParams,
            model: getModel(role, config, currentModelId, cb),
            suppressErrorDbLog: true,
            gateway: cb.activeProviderKey,
            isFallback: isFallback
        });
        return result.object;
    }, label, retryContext);
}

// ─── REGENERATE POST CONTENT ────────────────────────────────────────

export async function regeneratePostContent(item, campaign, brand, feedback = null, logContext = {}, dynamicFlags = [], modelId = null, options = {}) {
    const config = await getAIConfig();
    const { system, prompt: basePrompt, maxTokens } = await buildPostPrompt(item, campaign, brand, dynamicFlags, logContext.historicalHooks || []);

    const platformKey = (item.type || '').toLowerCase();
    const isFullRegenerate = Boolean(options.fullRegenerate);

    const regenPrompt = isFullRegenerate ? basePrompt : `
[ROLE]
Acting as a STRICT PROFESSIONAL EDITOR. Your mission is to apply specific feedback without altering unchanged parts of the text.

[TASK]
1. **PRESERVE** the existing content provided below.
2. Apply **ONLY** the changes explicitly requested in the [FEEDBACK] section.
3. If a sentence, paragraph, or formatting element is not directly affected by the feedback, it MUST remain **WORD-FOR-WORD IDENTICAL** to the original.
4. Do NOT "improve", "enhance", or "smooth out" any text that is not part of the requested change.

[EXISTING CONTENT]
"""
${item.content || 'No content provided.'}
"""

[FEEDBACK TO APPLY]
${feedback || 'Apply minor polish only, keeping 99% of original text.'}
${item.ai_flags?.length > 0 ? '\n[FIX THESE FLAGS]:\n' + item.ai_flags.join('\n') : ''}

[RULES]
1. Apply ALL feedback precisely.
2. Maintain platform structure for ${platformKey}.
3. Include visual tags at end exactly as they were (unless feedback asks for change): <image_prompt>...</image_prompt> <video_prompt>...</video_prompt>
4. Language: ${campaign.language || 'English'}
5. Output content ONLY. No preamble. No meta-commentary.
    `;

    // Initialize Circuit Breaker for regeneration (sync or stream) if not provided
    const cb = logContext.circuitBreaker || new GatewayCircuitBreaker();

    if (options.returnPromptDetails) {
        return {
            model: getModel('writer', config, modelId, cb, options.forceProviderKey),
            system: system,
            prompt: regenPrompt,
            maxOutputTokens: maxTokens
        };
    }

    const retryContext = {
        role: 'writer',
        modelId: modelId,
        config: config,
        circuitBreaker: cb,
        failFastOnRateLimit: true
    };

    const finalPrompt = isFullRegenerate ? basePrompt : regenPrompt;

    return withRetry(async (currentModelId, isFallback) => {
        const { text } = await loggedGenerateText({
            phase: 'regenerate', campaignId: logContext.campaignId, contentItemId: item.id, userId: logContext.userId,
            model: getModel('writer', config, currentModelId, cb),
            system: system,
            prompt: finalPrompt,
            maxTokens: maxTokens,
            temperature: getTemperature('writer', config),
            top_p: getTopP(config),
            frequency_penalty: getFrequencyPenalty(config),
            presence_penalty: getPresencePenalty(config),
            suppressErrorDbLog: true,
            gateway: cb.activeProviderKey,
            isFallback: isFallback
        });

        return {
            cleanText: text.trim(),
            metadata: extractMetadata(text),
            isFormatValid: true,
            systemPrompt: system,
            generationPrompt: finalPrompt
        };
    }, 'Regeneration', retryContext);
}

// ─── LEGACY WRAPPER ────────────────────────────────────────────────

export async function generateContentPlan(campaign, brand) {
    return await architectContentPlan(campaign, brand);
}

export {
    DEFAULT_CONFIG, PLATFORMS, normalizePlatform,
    performDeepResearch, developContentStrategy, architectContentPlan,
    generateDistributionPlan, generateVisualPrompt, validateContentItem,
    buildRefinementDirectivePlan,
    buildPostPrompt, getAntiAIRules, getSystemMessage, getBrandContext, getCampaignContext,
    getDMConversionRules, extractMetadata
};
