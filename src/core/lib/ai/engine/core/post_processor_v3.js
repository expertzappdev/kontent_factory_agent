import { createLogger } from "@/core/lib/logger";
import { db } from '@/core/lib/db';
import { z } from 'zod';
import crypto from 'crypto';
import { loggedGenerateText } from '../../aiLogger.js';
import { generateTextWithFallback, generateObjectWithFallback } from '../../engine_v2.js';

import { getAIConfig, getModel, getPresencePenalty } from '../config_v2.js';
import {
    AI_BANNED_WORDS,
    AI_BANNED_WORDS_BLOG,
    AI_CLICHES,
    getAntiAIRules
} from '../rules/index_v2.js';

/**
 * AI Content Post-Processor Module v2.1
 * Includes: Scorer, Humanizer, Flag Storage, and Dynamic Formatting Tweaks.
 * TIMESTAMP: 2026-04-09_12:42
 */

// ─── HELPER: Case-insensitive phrase matching ─────────────────────
function checkBannedPhrases(content, phraseList) {
    const lower = content.toLowerCase();
    return phraseList.filter(phrase =>
        lower.includes(phrase.toLowerCase())
    );
}

/**
 * Strips leading list indices (e.g., "1. ", "5: ", "2) ") from a string.
 */
function stripListPrefix(str) {
    if (!str) return '';
    // Removes digits followed by dot, colon, or parenthesis at the start of the string
    return str.replace(/^\d+[\.\:\)]?\s+/, '').trim();
}

// ─── HELPER: Paragraph Start Diversity ───────────────────────────
function checkParagraphStartDiversity(content) {
    const paragraphs = content
        .split(/\n\s*\n/)
        .filter(p => p.trim().length > 10)
        .map(p => p.trim().split(/\s+/)[0].replace(/[^a-z]/gi, '').toLowerCase());

    if (paragraphs.length < 3) return true;

    for (let i = 0; i <= paragraphs.length - 3; i++) {
        if (paragraphs[i] && paragraphs[i] === paragraphs[i + 1] && paragraphs[i + 1] === paragraphs[i + 2]) {
            return false;
        }
    }
    return true;
}

// ─── HELPER: Rhetorical Devices ──────────────────────────────────
function checkRhetoricalDevices(content) {
    const devices = {
        hasRhetoricalQuestion: /\b(Why|How|What)\b.*\?$/.test(content),
        hasParenthetical: /\(.*\)/.test(content),
        hasSelfCorrection: /\b(Wait|No|Actually|Let me rephrase)\b/i.test(content),
        hasBluntClaim: /^[A-Z][a-z]+ [a-z]+ \.$/m.test(content) // e.g. "We failed."
    };
    return devices;
}

// ─── HELPER: Paragraph variance check ────────────────────────────
function checkParagraphVariance(content) {
    const paragraphs = content
        .split(/\n\s*\n/)
        .filter(p => p.trim().length > 0);
    if (paragraphs.length < 3) return true;

    const sentenceCounts = paragraphs.map(p =>
        (p.match(/[.!?]/g) || []).length
    );
    for (let i = 0; i <= sentenceCounts.length - 3; i++) {
        if (
            sentenceCounts[i] > 0 &&
            sentenceCounts[i] === sentenceCounts[i + 1] &&
            sentenceCounts[i + 1] === sentenceCounts[i + 2]
        ) {
            return false;
        }
    }
    return true;
}

// ─── HELPER: Human pattern detection ─────────────────────────────
function checkHumanPatterns(content) {
    const rhetorical = checkRhetoricalDevices(content);
    const checks = {
        hasShortSentence: (content.match(/[^.!?]+[.!?]/g) || [])
            .some(s => s.trim().split(' ').length <= 6),
        hasSpecificNumber: /\b\d+[\%\+]?\b/.test(content),
        hasContraction: /\b(don't|can't|won't|it's|we're|that's|I've|you've|they're|couldn't|shouldn't|wasn't)\b/i
            .test(content),
        noEqualParagraphs: checkParagraphVariance(content),
        hasFragments: /^[A-Z][^.!?]{0,30}\.$/m.test(content),
        diverseParagraphStarts: checkParagraphStartDiversity(content),
        hasRhetoricalStyle: Object.values(rhetorical).some(Boolean),
        hasExperienceVerbs: /\b(I remember|We struggled|I've seen|I've learned|In my experience)\b/i.test(content)
    };

    const count = Object.values(checks).filter(Boolean).length;
    let humanScore = count * 12.5; // Up to 100 with 8 checks
    if (checks.hasExperienceVerbs) humanScore += 15;
    if (checks.hasRhetoricalStyle) humanScore += 10;
    if (checks.hasSelfCorrection) humanScore += 10;

    return { humanScore: Math.min(100, humanScore), checks };
}

// ─── FLAG STORAGE ─────────────────────────────────────────────────
export async function storeDetectedFlags(flags = [], contentItemId = null) {
    const logger = createLogger({ client: "ai-post-processor", operation: "store-flags", contentItemId });
    if (!flags || flags.length === 0) return;
    try {
        const flagData = flags.map(flag => ({
            id: crypto.randomUUID(),
            pattern: flag,
            category: 'PHRASE',
            reason: 'Automatically detected by local heuristics',
            active: true
        }));

        for (const data of flagData) {
            const { error } = await db
                .from('ai_detection_flags')
                .insert(data);
            if (error && error.code !== 'ER_DUP_ENTRY') {
                logger.warn('[AI Engine] Error storing flag:', error.message);
            }
        }
    } catch (err) {
        logger.warn('[AI Engine] Failed to store flags:', err.message);
    }
}

// ─── MAIN SCORER ──────────────────────────────────────────────────
export function runLocalHeuristics(content, platform = '') {
    const logger = createLogger({ client: "ai-post-processor", operation: "heuristics", platform });
    let score = 100;
    const flags = [];
    const lowerContent = content.toLowerCase();

    // ── 1. Buzzwords — platform-aware list ───────────────────────
    const activeBannedWords = platform.includes('blog')
        ? AI_BANNED_WORDS_BLOG
        : AI_BANNED_WORDS;

    let wordPenalty = 0;
    activeBannedWords.forEach(word => {
        const regex = new RegExp(`\\b${word}\\b`, 'gi');
        const count = (content.match(regex) || []).length;
        if (count > 0) {
            const isTechnical = ['implement', 'optimize', 'strategies'].includes(word.toLowerCase());
            const penaltyPerHit = (platform.includes('blog') && isTechnical) ? 1 : 2;
            wordPenalty += count * penaltyPerHit;
            flags.push(`Used AI buzzword: "${word.toLowerCase()}"`);
        }
    });
    score -= Math.min(wordPenalty, 10); // Cap total buzzword penalty at -10

    // ── 2. Cliches — case-insensitive ────────────────────────────
    const clicheViolations = checkBannedPhrases(content, AI_CLICHES);
    if (clicheViolations.length > 0) {
        score -= Math.min(clicheViolations.length * 5, 15); // Cap at -15 total
        clicheViolations.forEach(phrase => {
            flags.push(`Used formulaic phrase: "${phrase.toLowerCase()}"`);
        });
        logger.info('[BANNED PHRASE VIOLATIONS]', clicheViolations);
    }

    // ── 2b. Extra banned phrases ──────────────────────────────────
    const extraBanned = [
        "let's dive", "double-edged sword", "complex beast",
        "cornerstone", "picture this", "it's no secret",
        "crucial", "silver lining", "game-changer", "paradigm shift",
        "in today's fast-paced", "at its core"
    ];
    const extraViolations = checkBannedPhrases(content, extraBanned);
    if (extraViolations.length > 0) {
        score -= Math.min(extraViolations.length * 3, 10); // Cap at -10 total
        extraViolations.forEach(phrase => {
            flags.push(`Used formulaic phrase: "${phrase.toLowerCase()}"`);
        });
        logger.info('[EXTRA BANNED VIOLATIONS]', extraViolations);
    }

    // ── 3. Question marks ─────────────────────────────────────────
    const questionMarks = (content.match(/\?/g) || []).length;
    if (questionMarks > 5) {
        score -= Math.min((questionMarks - 5) * 2, 8); // Very soft, capped at -8
        flags.push(`Too many rhetorical questions`);
    }

    // ── 4. Burstiness & Rhythm ────────────────────────────────────
    const sentences = content
        .split(/[.!?]+/)
        .filter(s => s.trim().length > 0);
    let burstinessScore = 50;
    if (sentences.length > 3) {
        const lengths = sentences.map(s => s.trim().split(/\s+/).length);
        const avg = lengths.reduce((a, b) => a + b, 0) / lengths.length;
        const variance = lengths.reduce((a, b) =>
            a + Math.pow(b - avg, 2), 0) / lengths.length;
        const stdDev = Math.sqrt(variance);
        burstinessScore = Math.min(
            100,
            Math.max(0, Math.round((stdDev / 10) * 100))
        );
        if (stdDev < 2) { // Only penalize truly robotic pacing
            score -= 8;
            flags.push("Robotic pacing: Sentences too uniform.");
        }
    }

    // ── 5. Em-dash & double-hyphen penalty (AI Trope) ─────────────
    const emDashMatches = content.match(/[—–]|(?:\s--\s)|(?:\s--[a-z])|(?:[a-z]--\s)/gi) || [];
    const emDashCount = emDashMatches.length;
    const postWordCount = content.trim().split(/\s+/).length;
    const maxAllowedEmDashes = postWordCount < 150 ? 1 : 2;
    if (emDashCount > maxAllowedEmDashes) {
        const overage = emDashCount - maxAllowedEmDashes;
        score -= Math.min(overage * 3, 9);
        flags.push(`Em-dash pileup: ${emDashCount} em-dashes detected (max ${maxAllowedEmDashes} recommended).`);
    }

    // ── 6. Rule of Three ─────────────────────────────────────────
    const ruleOfThreeRegex = /([a-z]+),\s*([a-z]+),\s*(?:and|&)\s*([a-z]+)/gi;
    if (ruleOfThreeRegex.test(content)) {
        score -= 3;
        flags.push("Rule of Three: Formulaic grouping detected.");
    }

    // ── 7. Copula avoidance ───────────────────────────────────────
    const copulaWords = [
        'serves as', 'stands as', 'represents',
        'marks a pivotal', 'boasts a'
    ];
    let copulaPenalty = 0;
    copulaWords.forEach(phrase => {
        if (lowerContent.includes(phrase)) {
            copulaPenalty += 3;
            flags.push(`Copula pattern: "${phrase}"`);
        }
    });
    score -= Math.min(copulaPenalty, 8); // Cap copula penalty

    // ── 8. Curly quotes ───────────────────────────────────────────
    if (content.includes('\u201C') || content.includes('\u201D')) {
        score -= 5;
        flags.push("Curly quotes detected (AI artifact).");
    }

    // ── 9. Passive voice ─────────────────────────────────────────
    const passiveRegex = /\b(am|is|are|was|were|be|been|being)\b\s+([a-z]+ed|conducted|performed|achieved|provided)\b/gi;
    const passiveMatches = (content.match(passiveRegex) || []).length;
    if (passiveMatches > 3) {
        score -= Math.min((passiveMatches - 3) * 2, 8); // Soft cap
        flags.push("Passive voice");
    }

    // ── 10. Sentence starter monotony ────────────────────────────
    const totalSentences = sentences.length;
    if (totalSentences > 3) {
        const monotonyRegex = /^(The|It|This)\b/i;
        const monotoneCount = sentences
            .filter(s => monotonyRegex.test(s.trim())).length;
        if (monotoneCount / totalSentences > 0.6) {
            score -= 8;
            flags.push("Starter monotony: Too many 'The/It/This' openings.");
        }
    }

    // ── 11. Missing contractions ──────────────────────────────────
    const formalRegex = /\b(do not|is not|are not|we will|it is|can not|should not|must not)\b/gi;
    const formalCount = (content.match(formalRegex) || []).length;
    if (formalCount > 2) {
        score -= Math.min((formalCount - 2) * 3, 10); // Soft cap
        flags.push("Too formal: Use contractions.");
    }

    // ── 11b. Transition word chunks ───────────────────────────────
    const transitionClumps = [
        "firstly", "secondly", "thirdly", "furthermore", "moreover",
        "in conclusion", "to sum up", "consequently", "subsequently", "accordingly"
    ];
    let transitionPenalty = 0;
    transitionClumps.forEach(word => {
        if (lowerContent.includes(word)) {
            transitionPenalty += 4;
            flags.push(`AI transition: "${word}"`);
        }
    });
    score -= Math.min(transitionPenalty, 12); // Cap at -12

    // ── 11c. Hedging Stacks (Passive / Over-cautious AI prose) ─────
    const hedgePatterns = [
        /\bit('s| is) worth noting\b/gi,
        /\bit('s| is) important to (note|remember|consider)\b/gi,
        /\bwhile it('s| is) true that\b/gi,
        /\bone could argue\b/gi,
        /\bmight potentially\b/gi,
        /\bcould possibly\b/gi,
        /\bit goes without saying\b/gi,
        /\bneedless to say\b/gi
    ];
    let hedgeHits = 0;
    hedgePatterns.forEach(pattern => {
        const matches = (content.match(pattern) || []).length;
        hedgeHits += matches;
    });
    if (hedgeHits > 1) {
        score -= Math.min(hedgeHits * 3, 9);
        flags.push(`Hedging stack: ${hedgeHits} passive disclaimers detected.`);
    }

    // ── 12. Emoji count — Instagram only ─────────────────────────
    const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu;
    const emojiCount = (content.match(emojiRegex) || []).length;
    const isInstagram = platform.includes('instagram');
    if (isInstagram && emojiCount < 5) {
        score -= 15;
        flags.push("Emoji count too low");
    }

    // ── 13. Tiered Platform Word Count Checks ─────────────────────
    const wordCount = content.trim().split(/\s+/).length;
    let wordCountWarning = null;

    if (platform.includes('blog') || platform.includes('wordpress')) {
        if (wordCount < 450) {
            score -= 15; // Critical failure
            wordCountWarning = `Blog critically short: ${wordCount} words (min 900 target)`;
        } else if (wordCount < 700) {
            score -= 10; // Moderate depth gap
            wordCountWarning = `Blog depth gap: ${wordCount} words (min 900 target)`;
        } else if (wordCount < 900) {
            score -= 5; // Minor depth gap
            wordCountWarning = `Blog slightly under: ${wordCount} words`;
        }
        if (wordCountWarning) {
            flags.push(wordCountWarning);
            logger.warn('[WORD COUNT]', wordCountWarning);
        }
    }

    if (platform.includes('linkedin')) {
        if (wordCount < 200) {
            score -= 10; // Critical failure
            wordCountWarning = `LinkedIn critically short: ${wordCount} words (min 800 target)`;
        } else if (wordCount < 400) {
            score -= 5; // Moderate gap
            wordCountWarning = `LinkedIn depth gap: ${wordCount} words (min 800 target)`;
        }
        if (wordCountWarning) {
            flags.push(wordCountWarning);
            logger.warn('[WORD COUNT]', wordCountWarning);
        }
    }

    // ── 14. Human pattern bonus — generous rewards ───────────────
    const { humanScore, checks: humanChecks } = checkHumanPatterns(content);
    if (humanScore >= 40) score += 5;
    if (humanScore >= 60) score += 8;
    if (humanScore >= 80) score += 12;

    // ── 15. DEDUPLICATE FLAGS ────────────────────────────────────
    const uniqueFlags = [...new Set(flags)];

    return {
        score: Math.max(1, Math.min(100, Math.round(score))),
        flags: uniqueFlags.slice(0, 10),
        burstiness: burstinessScore,
        emojiCount,
        emojiWarning: isInstagram && emojiCount < 5,
        humanScore,
        humanChecks,
        wordCount,
        wordCountWarning
    };
}

// ─── FACT PRESERVATION GATE ───────────────────────────────────────
/**
 * Extracts key factual anchors (metrics, percentages, currencies, URLs, handles)
 * to verify rewrites do not silently alter or drop user facts.
 */
export function extractKeyFacts(text) {
    if (!text || typeof text !== 'string') return { metrics: [], urls: [], handles: [] };

    const urls = Array.from(text.matchAll(/https?:\/\/[^\s)\]]+/gi))
        .map(m => m[0].replace(/[.,;:!?]+$/, '').trim());

    const metricMatches = Array.from(text.matchAll(/(?:\$|€|£|₹)?\b\d+(?:,\d{3})*(?:\.\d+)?(?:%|x|k|m|b|\+)?(?!\w)/gi))
        .map(m => m[0].trim().toLowerCase())
        .filter(m => m.length > 1 || /[%$€£₹]/.test(m));

    const handles = Array.from(text.matchAll(/[@#][a-zA-Z0-9_]{3,}/g)).map(m => m[0].trim().toLowerCase());

    return {
        metrics: Array.from(new Set(metricMatches)),
        urls: Array.from(new Set(urls)),
        handles: Array.from(new Set(handles))
    };
}

/**
 * Validates that critical facts in originalText remain present in candidateText.
 */
export function verifyFactPreservation(originalText, candidateText) {
    if (!originalText || !candidateText) {
        return { preserved: true, missing: { metrics: [], urls: [], handles: [] } };
    }

    const origFacts = extractKeyFacts(originalText);
    const candidateLower = candidateText.toLowerCase();

    const missingMetrics = origFacts.metrics.filter(metric => {
        const normalized = metric.replace(/[,$]/g, '');
        return !candidateLower.includes(metric) && !candidateLower.includes(normalized);
    });

    const missingUrls = origFacts.urls.filter(url => !candidateText.includes(url));
    const missingHandles = origFacts.handles.filter(handle => !candidateLower.includes(handle));

    const isPreserved = missingMetrics.length === 0 && missingUrls.length === 0 && missingHandles.length === 0;

    return {
        preserved: isPreserved,
        missing: {
            metrics: missingMetrics,
            urls: missingUrls,
            handles: missingHandles
        }
    };
}

// ─── HUMANIZER ────────────────────────────────────────────────────
export async function humanizeContent(
    text,
    campaign,
    logContext = {},
    options = {}
) {
    if (!text || text.length < 50) return text;
    const logger = createLogger({ client: "ai-post-processor", operation: "humanize", platform: options.platform || 'generic' });

    const platform = options.platform?.toLowerCase() || 'generic';
    let toneGuide = '';

    if (platform.includes('linkedin')) {
        toneGuide = "LinkedIn → authoritative but conversational. Use 'Broken Thought' patterns. No 'I hope this helps'.";
    } else if (platform.includes('x') || platform.includes('twitter')) {
        toneGuide = "X/Twitter → high momentum, insider vibe. Use punchy fragments to build excitement.";
    } else if (platform.includes('instagram')) {
        toneGuide = "Instagram → storytelling-focused. Relatable and visual.";
    } else if (platform.includes('blog')) {
        toneGuide = "Blog → battle-hardened veteran. Varied pacing. Start with a specific operational failure.";
    }

    const antiAIRules = getAntiAIRules(campaign?.language || 'English', [], false, platform);

    const inputWordCount = Math.round(text.trim().split(/\s+/).length);

    try {
        const config = await getAIConfig();

        const humanized = await generateTextWithFallback({
            phase: 'humanizing',
            campaignId: logContext.campaignId,
            contentItemId: options.contentItemId,
            userId: logContext.userId,
            system: "You are a professional editor. Make text indistinguishable from a top-tier human writer. Use contractions, vary sentence lengths, avoid all AI clichés.",
            prompt: `
You are a Senior Human Editor. Refine this content.

STRICT EDITING RULES:
1. Contractions: MANDATORY. Replace all 'do not', 'it is', 'we are' with 'don't', 'it's', 'we're'.
2. Rhythmical Variance:
   - Break any sequence of 3+ sentences with similar word counts.
   - Inject short fragments (3-5 words) for impact.
3. Openings: MUST start with a specific observation, a blunt claim, or a "Listen,"/"Wait," hook. 
4. Transitions: BAN "Furthermore", "Moreover", "In conclusion". Use natural flow or blunt shifts.
5. Punctuation: Use em-dashes (—) and semicolons (;) sparingly (max 1-2 per piece).
6. Vocabulary: Purge all "AI-isms" from the provided banned list.
7. WORD COUNT PERSISTENCE:
   Input word count: approximately ${inputWordCount} words.
   Your output MUST be within 10% of input length. 
   FORBIDDEN: Summarizing or condensing. 
   If the draft is long, keep it long. If it's short, expand with technical depth.
   Add transitional sentences between paragraphs if needed to maintain length.
   Your job: REFINE individual words. KEEP structure. EXPAND where thin.
7. Quotes: Straight quotes only (" "). No curly quotes.
8. Platform tone: ${toneGuide}

[ANTI-AI CONSTRAINTS]
${antiAIRules}

TEXT TO REFINE:
\"\"\"
${text}
\"\"\"
`,
            temperature: 0.85,
            frequency_penalty: 0.2,
            presence_penalty: getPresencePenalty()
        });

        const trimmed = humanized.trim();

        // Fact Preservation Gate: Ensure critical metrics, URLs, or handles were not dropped
        const factCheck = verifyFactPreservation(text, trimmed);
        if (!factCheck.preserved) {
            logger.warn('[Humanizer] Fact preservation gate failed; critical facts were dropped during rewrite. Retaining original text.', {
                missing: factCheck.missing
            });
            return text;
        }

        return trimmed;

    } catch (e) {
        logger.warn('[Humanizer] Failed, returning raw text:', e);
        return text;
    }
}

// ─── FLAG FETCHER ─────────────────────────────────────────────────
export async function fetchActiveAIStrings() {
    const logger = createLogger({ client: "ai-post-processor", operation: "fetch-flags" });
    try {
        const { data, error } = await db
            .from('ai_detection_flags')
            .select('pattern, reason')
            .eq('active', true);

        if (error) throw error;
        return data || [];
    } catch (err) {
        logger.warn('[AI Engine] Failed to fetch flags:', err.message);
        return [];
    }
}

// ─── DYNAMIC FORMATTING CONSTRAINTS ────────────────────────────

/**
 * Classifies if a refinement instruction is a simple formatting tweak or a full strategy rewrite.
 */
export async function classifyRefinementIntent(instructionInput, campaignId, logContextUserId = null) {
    const logger = createLogger({ client: "ai-post-processor", operation: "classify-refinement", campaignId });
    if (!instructionInput) return { type: 'formatting', regenerateAll: false, statsInjection: { enabled: false }, numberInjection: { enabled: false }, caseStyle: 'none' };
    const instruction = typeof instructionInput === 'object' ? JSON.stringify(instructionInput) : instructionInput;

    try {
        const jsonResponse = await generateTextWithFallback({
            phase: 'self_audit',
            campaignId: typeof campaignId === 'object' ? campaignId?.id : campaignId,
            userId: logContextUserId,
            system: "You are a routing classification engine. Determine if the user's instruction is asking for formatting tweaks (like adding numbers, emojis, stats, changing case) OR a full content strategy change (new angle, new topic, rewrite all).",
            prompt: `
            Analyze this user instruction:
            "${instruction}"
            
            Return ONLY valid JSON according to this schema:
            {
              "type": "formatting" | "strategy",
              "regenerateAll": boolean, // true ONLY if user explicitly says "regenerate all" or "change all topics"
              "statsInjection": {
                "enabled": boolean, // true if user asks for stats, statistics, data points
                "exactCount": number | null // X if user says "X headings"
              },
              "numberInjection": {
                "enabled": boolean,
                "exactCount": number | null,
                "parity": "odd" | "even" | "any"
              },
              "caseStyle": "none" | "title" | "uppercase"
            }
            
            Rules:
            - "add stats to 5 headings", "use random statistics" -> formatting
            - "change all posts to focus on enterprise" -> strategy (regenerateAll: true)
            - "regenerate 3 headings with a bolder tone" -> strategy (regenerateAll: false)
            - If applying stats/numbers/emojis, type is formatting.
            - If altering the actual topic, angle, audience, or meaning, type is strategy.
            `,
            temperature: 0.1,
            maxTokens: 500
        });

        const schema = z.object({
            type: z.enum(['formatting', 'strategy']).default('strategy'),
            regenerateAll: z.boolean().default(false),
            statsInjection: z.object({
                enabled: z.boolean().default(false),
                exactCount: z.union([z.number(), z.null()]).optional().transform(v => v ?? undefined)
            }).default({ enabled: false, exactCount: undefined }),
            numberInjection: z.object({
                enabled: z.boolean().default(false),
                exactCount: z.union([z.number(), z.null()]).optional().transform(v => v ?? undefined),
                parity: z.enum(['odd', 'even', 'any']).default('any')
            }).default({ enabled: false, exactCount: undefined, parity: 'any' }),
            caseStyle: z.enum(['none', 'title', 'uppercase']).default('none')
        });

        const cleanJson = jsonResponse.replace(/```json|```/g, '').trim();
        return schema.parse(JSON.parse(cleanJson));

    } catch (e) {
        logger.warn('[PostProcessor] Failed to classify intent:', e);
        return { type: 'strategy', regenerateAll: false, statsInjection: { enabled: false }, numberInjection: { enabled: false }, caseStyle: 'none' };
    }
}

/**
 * Generates valid, realistic contextual statistics for a campaign topic.
 */
export async function generateContextualStats(theme, industry, count, campaignId, logContextUserId = null) {
    const logger = createLogger({ client: "ai-post-processor", operation: "generate-stats", campaignId });
    if (!count || count <= 0) return [];

    try {
        const statsBlock = await generateTextWithFallback({
            phase: 'stat_injection',
            campaignId,
            userId: logContextUserId,
            system: "You generate extremely short, 2-3 word statistical data points for marketing. ONE PER LINE. NO SENTENCES. NO CONTEXT. Example: '75% Growth', '9/10 Success', '40% Less Cost'. NEVER use conversational filler.",
            prompt: `
            Generate EXACTLY ${count} short statistical data points for theme: "${theme}".
            
            Format: One data point per line. No bullets. 2-3 words MAX per line.
            Example:
            73% Success Rate
            40% Dev Savings
            9/10 Match Rate
            `,
            temperature: 0.5,
            maxTokens: 500
        });

        const lines = statsBlock.split('\n').map(l => l.trim()).filter(l => l.length > 5);
        // Ensure we have exactly `count` stats. If not, pad with generic ones.
        while (lines.length < count) {
            lines.push(`Over 50% of businesses report growth with ${theme || 'this approach'}`);
        }
        return lines.slice(0, count);

    } catch (e) {
        logger.warn('[PostProcessor] Failed to generate stats:', e);
        return Array(count).fill('Over 50% of businesses report growth');
    }
}

/**
 * Deterministically applies stats to headings.
 */
// Deprecated: No longer used in favor of executeSurgicalRefinement
export function applyStatsToHeadings(headings, stats, targetIds = null) {
    createLogger({ client: "ai-post-processor", operation: "apply-stats" }).warn('[POST_PROCESSOR] Deprecated applyStatsToHeadings called. Use executeSurgicalRefinement instead.');
    return headings;
}

/**
 * Parses user instructions using AI to extract structured formatting rules.
 */
export async function extractFormattingConstraints(instructionInput, campaign, logContextUserId = null) {
    const logger = createLogger({ client: "ai-post-processor", operation: "extract-constraints", campaignId: typeof campaign === 'object' ? campaign?.id : campaign });
    if (!instructionInput) return null;
    const instruction = typeof instructionInput === 'object' ? JSON.stringify(instructionInput) : instructionInput;

    try {
        const jsonResponse = await generateTextWithFallback({
            phase: 'url_injection',
            campaignId: typeof campaign === 'object' ? campaign?.id : campaign,
            userId: logContextUserId,
            system: "You are a formatting logic parser. Extract structured constraints from user instructions.",
            prompt: `
Extract formatting constraints from the following instruction:
"${instruction}"

Return ONLY valid JSON, no explanation. Use this exact schema:
{
  "useNumbers": boolean,
  "numberRatio": number (0 to 1, portion of headings that get numbers),
  "parity": "odd" | "even" | "any",
  "specificNumbers": number[] (e.g. [7, 9, 11] if user lists them explicitly),
  "exactCount": number | null (ONLY set if user says "X headings" or "X posts" explicitly, e.g. 3. Otherwise null),
  "position": "start" | "end" | "natural",
  "caseStyle": "uppercase" | "title" | "lowercase" | "none",
  "emojiRatio": number (0 to 1),
  "customPhrases": string[] (ONLY if user EXPLICITLY says 'inject these phrases' or 'use these hashtags: [X,Y]'. NEVER extract campaign topics, content pillars, or strategy keywords),
  "phraseRatio": number (0 to 1),
  "punctuation": string[]
}

STRICT RULES:
- parity: set to 'odd' if user mentions 'odd numbers', 'even' for even, else 'any'.
- specificNumbers: populate ONLY if user gives explicit list like (7, 9, 11). Else [].
- exactCount: populate ONLY if user says 'add stats to 3 headings' or 'change 5 headings'. Else null.
- customPhrases: MUST be [] unless user explicitly says 'inject phrases [X, Y]'. NEVER include campaign topics, hashtags from strategy, content pillars, or brand keywords.
- Return ONLY the JSON object.
`,
            temperature: 0.1,
            maxTokens: 500
        });

        const schema = z.object({
            useNumbers: z.boolean().default(false),
            numberRatio: z.number().min(0).max(1).default(0.5),
            parity: z.enum(['odd', 'even', 'any']).default('any'),
            specificNumbers: z.array(z.number()).default([]),
            exactCount: z.union([z.number(), z.null()]).optional().transform(v => v ?? undefined),
            position: z.enum(['start', 'end', 'natural']).default('start'),
            caseStyle: z.enum(['uppercase', 'title', 'lowercase', 'none']).default('none'),
            emojiRatio: z.number().min(0).max(1).default(0),
            customPhrases: z.array(z.string()).default([]),
            phraseRatio: z.number().min(0).max(1).default(0.5),
            punctuation: z.array(z.string()).default([]),
        });

        const cleanJson = jsonResponse.replace(/```json|```/g, '').trim();
        return schema.parse(JSON.parse(cleanJson));

    } catch (e) {
        logger.warn('[PostProcessor] Failed to extract constraints:', e);
        return null;
    }
}

/**
 * Converts a string to Title Case.
 */
function toTitleCase(str) {
    return str.replace(
        /\w\S*/g,
        txt => txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase()
    );
}

/**
 * Deterministically applies formatting tweaks to headings.
 * @param {Array} headings 
 * @param {Object} constraints 
 * @param {Set} targetIds - Optional set of IDs to restrict tweaks to.
 */
export function applyHeadingTweaks(headings, constraints, targetIds = null) {
    if (!constraints) return headings;

    const {
        useNumbers, numberRatio, parity, specificNumbers,
        position, caseStyle, emojiRatio,
        customPhrases, phraseRatio, punctuation,
        exactCount
    } = constraints;

    const result = [...headings];
    const total = result.length;
    const EMOJIS = ['🚀', '📈', '✨', '💡', '🔥', '✅', '💥', '👀', '🛠️', '🎯'];

    // 1. Numerics
    if (useNumbers) {
        let selectedIndices = [];
        const possibleIndices = [...Array(total).keys()].filter(idx => {
            if (!targetIds) return true;
            const item = result[idx];
            return typeof item === 'object' && targetIds.has(item.id);
        });

        const targetNumberCount = (exactCount !== undefined)
            ? Math.min(exactCount, possibleIndices.length)
            : Math.round(possibleIndices.length * numberRatio);

        selectedIndices = possibleIndices.sort(() => Math.random() - 0.5).slice(0, targetNumberCount);

        selectedIndices.forEach(idx => {
            const item = result[idx];
            const originalTitle = typeof item === 'object' ? item.title : item;

            let num;
            if (specificNumbers && specificNumbers.length > 0) {
                num = specificNumbers[Math.floor(Math.random() * specificNumbers.length)];
            } else if (parity === 'odd') {
                const odds = [3, 5, 7, 9, 11, 13, 15];
                num = odds[Math.floor(Math.random() * odds.length)];
            } else if (parity === 'even') {
                const evens = [4, 6, 8, 10, 12, 14];
                num = evens[Math.floor(Math.random() * evens.length)];
            } else {
                num = Math.floor(Math.random() * 10) + 3;
            }

            let updatedTitle = stripListPrefix(originalTitle);
            // Also strip trailing numbers if they look like artifacts
            updatedTitle = updatedTitle.replace(/\s+\d+$/, '');
            if (position === 'end') {
                updatedTitle = `${updatedTitle}: ${num}`;
            } else {
                updatedTitle = `${num} ${updatedTitle}`;
            }

            if (typeof item === 'object') {
                result[idx] = { ...item, title: updatedTitle };
            } else {
                result[idx] = updatedTitle;
            }
        });

        // REMOVED: Cleaning up others. We want ZERO TOUCH for non-selected items.
    }

    if (customPhrases && customPhrases.length > 0) {
        const targetPhraseCount = Math.round(total * phraseRatio);
        const pIndices = [...Array(total).keys()].sort(() => Math.random() - 0.5);
        const selectedPIndices = pIndices.slice(0, targetPhraseCount);

        selectedPIndices.forEach(idx => {
            const item = result[idx];
            const originalTitle = typeof item === 'object' ? item.title : item;
            const phrase = customPhrases[Math.floor(Math.random() * customPhrases.length)];

            if (!originalTitle.toLowerCase().includes(phrase.toLowerCase())) {
                let updatedTitle;
                const parts = originalTitle.split(':');
                if (parts.length > 1) {
                    updatedTitle = `${parts[0]}: ${phrase} ${parts[1]}`;
                } else {
                    updatedTitle = `${phrase}: ${originalTitle}`;
                }

                if (typeof item === 'object') {
                    result[idx] = { ...item, title: updatedTitle };
                } else {
                    result[idx] = updatedTitle;
                }
            }
        });
    }

    logger.info(`[AI TWEAKER] Final Adherence Pass complete.`);
    return result;
}

/**
 * AI Safety Net:
 * Refines headings to sound natural.
 * @param {Array} headings 
 * @param {Object} constraints 
 * @param {string} campaignId 
 * @param {string} userId 
 * @param {Set} targetIds - Optional set of IDs to restrict refinement to.
 */
export async function refineFormatNaturalness(headings, constraints, campaignId, userId, targetIds = null) {
    const logger = createLogger({ client: "ai-post-processor", operation: "naturalness", campaignId, userId });
    if (!headings || headings.length === 0 || !constraints) return headings;

    try {
        const titles = headings.map(h => typeof h === 'object' ? h.title : h).join('\n');

        const refinedBlock = await generateTextWithFallback({
            phase: 'final_polish',
            campaignId,
            userId,
            system: "You are an expert copy editor. Your job is to make a list of headings sound natural. If a heading contains a statistic in parentheses, you MUST rewrite the heading to integrate the statistic naturally into the flow of the sentence, removing the parentheses. NEVER use conversational filler like 'Sure!' or 'Here are the refined headlines'. Output ONLY the raw list of refined headings, one per line.",
            prompt: `
            Refine these headings to sound like a human wrote them for a premium publication.
            
            STRICT RULES:
            1. If a heading has a statistic appended like "(X% of Y do Z)", you MUST extract that stat and weave it naturally into the heading. 
               Example Input: "AI for MVP Success (70% of startups fail)"
               Example Output: "Why 70% of Startups Fail: Achieving MVP Success with AI"
            2. NEVER leave statistics isolated in parentheses. Merge them naturally!
            3. If an integer is awkwardly glued to the start of a title (e.g., "5 AI in Action: Transforming Dreams"), you MUST move the number deep into the sentence organically.
               Example Input: "5 AI in Action: Transforming Startup Dreams into Reality"
               Example Output: "AI in Action: Top 5 Ways to Transform Startup Dreams into Reality"
               Example Input: "7 AI and Automation: Dispelling Myths for Startup Growth"
               Example Output: "AI and Automation: Dispelling 7 Myths for Startup Growth"
               Example Input: "9 Quick Tips on Leveraging AI for Startup Success"
               Example Output: "Quick 9 Tips on Leveraging AI for Startup Success"
            4. Do NOT change the core meaning or the core strategic keywords of the original heading.
            5. Preserve original list count (${headings.length}).

            HEADINGS:
            ${titles}

            Return ONLY the refined headings, exactly one per line. NO introductions, NO conversational filler, NO prefixes. If a heading does not need refinement, return it exactly as is.
            `,
            temperature: 0.1,
            maxTokens: 2000
        });

        const refinedLines = refinedBlock.split('\n').filter(l => l.trim().length > 0);
        return headings.map((h, i) => {
            const originalTitle = typeof h === 'object' ? h.title : h;
            // Zero-Touch check: If targetIds exists and this item is NOT in it, return original title.
            if (targetIds && typeof h === 'object' && !targetIds.has(h.id)) return h;

            const newTitle = stripListPrefix(refinedLines[i] || originalTitle);
            if (typeof h === 'object') return { ...h, title: newTitle };
            return newTitle;
        });

    } catch (e) {
        logger.warn('[Naturalness] Failed, returning tweaked headings:', e);
        return headings;
    }
}

/**
 * Unified Surgical Refinement: Executes a natural language instruction on existing headings.
 * Handles both additions (stats, numbers) and removals surgically.
 */
export async function executeSurgicalRefinement(headings, instruction, campaignId, userId, targetIds = null) {
    const logger = createLogger({ client: "ai-post-processor", operation: "surgical-refinement", campaignId, userId });
    if (!headings || headings.length === 0 || !instruction) return headings;

    try {
        const titlesToProcess = headings
            .filter(h => !targetIds || (typeof h === 'object' && targetIds.has(h.id)))
            .map(h => typeof h === 'object' ? h.title : h);

        if (titlesToProcess.length === 0) return headings;

        const refinedBlock = await generateTextWithFallback({
            phase: 'style_reversion',
            campaignId,
            userId,
            system: `You are a high-precision content editor for marketing headings.
            
            STRICT FORMATTING RULES:
            1. NEVER use parentheses for statistics or numbers. (e.g., WRONG: "Title (75%)", RIGHT: "75% Success: Title" or "How 75% Succeed with Title").
            2. Integrate data NATURALLY. Use colons, em-dashes, or weave it into the sentence.
            3. Apply the instruction EXACTLY. If the instruction says 'remove stats', strip every single number/statistic while preserving the core meaning.
            4. Truncation Prevention: Keep headings punchy and under 10 words. NEVER output conversational filler.
            5. Output ONLY the raw list of refined headings, one per line. No numbering, no bullets.
            
            INSTRUCTION HANDLING:
            - If adding stats: Weave the provided data points into the headings.
            - If removing stats: Surgically delete all numbers, percentages, and data markers.`,
            prompt: `
            USER INSTRUCTION: "${instruction}"
            
            HEADINGS TO PROCESS:
            ${titlesToProcess.join('\n')}
            
            Return only the refined headings.
            `,
            temperature: 0.1,
            maxTokens: 2000
        });

        const refinedLines = refinedBlock.split('\n').filter(l => l.trim().length > 0);
        let refinedIdx = 0;

        return headings.map(h => {
            // Zero-Touch check: If targetIds exists and this item is NOT in it, return original.
            if (targetIds && typeof h === 'object' && !targetIds.has(h.id)) return h;

            const newTitle = stripListPrefix(refinedLines[refinedIdx++] || (typeof h === 'object' ? h.title : h));
            if (typeof h === 'object') return { ...h, title: newTitle };
            return newTitle;
        });

    } catch (e) {
        logger.warn('[SurgicalRefinement] Failed:', e);
        return headings;
    }
}

/**
 * Calculates how well the final content matches the requested constraints.
 */
export function calculateAdherenceScore(headings, constraints) {
    if (!constraints) return 100;
    const { useNumbers, numberRatio, parity, specificNumbers } = constraints;

    let score = 100;
    const total = headings.length;
    const titles = headings.map(h => typeof h === 'object' ? h.title : h);

    if (useNumbers) {
        const count = titles.filter(t => /\b\d+\b/.test(t)).length;
        const actualRatio = count / total;
        const diff = Math.abs(actualRatio - numberRatio);
        if (diff > 0.1) score -= 20;

        // Parity/Specific check
        const numberMatches = titles
            .map(t => t.match(/\b\d+\b/))
            .filter(Boolean)
            .map(m => parseInt(m[0]));

        if (specificNumbers && specificNumbers.length > 0) {
            const allSpecific = numberMatches.every(n => specificNumbers.includes(n));
            if (!allSpecific) score -= 30;
        } else if (parity === 'odd') {
            const allOdd = numberMatches.every(n => n % 2 !== 0);
            if (!allOdd) score -= 15;
        } else if (parity === 'even') {
            const allEven = numberMatches.every(n => n % 2 === 0);
            if (!allEven) score -= 15;
        }
    }

    return Math.max(0, score);
}
