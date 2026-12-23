import { createLogger, logger } from "@/core/lib/logger";
import { campaignDistributionEntries, campaignSlotPlatform, retainedCampaignSlots } from "@/core/lib/campaign-extension-slots";
import { toIsoDateString } from '@/core/lib/utils/campaign-utils';
import { z } from 'zod';
import { generateObject, generateText } from 'ai';
import { openai } from '@ai-sdk/openai';
import { searchTavily, formatSearchResults } from '../../../search/tavily.js';
import { loggedGenerateText, loggedGenerateObject, isFatalAIError } from '../../aiLogger.js';
import { generateTextWithFallback, generateObjectWithFallback } from '../../engine_v2.js';
import { DEFAULT_CONFIG, getModel, getAIConfig } from '../config_v2.js';
import { buildPostPrompt, getTimeSystemContext } from '../prompts/platforms.js';
import { getBrandContext, getCampaignContext, resolveTone } from '../rules/index_v2.js';
import { getStyleLogic } from '@/core/lib/admin-db-service.js';

// --- SYSTEM FLAGS & HEURISTICS ---

const contentPlanSchema = z.object({
    posts: z.array(z.object({
        id: z.string().describe('The ID of the post. Use the existing UUID if refining, or "new" if creating a new post.'),
        day: z.string().describe('The day label, e.g. "Day 1", "Day 5"'),
        type: z.string().describe('The platform/content type, e.g. "LinkedIn Post", "Blog Article", "X Thread"'),
        title: z.string().describe('A short, catchy title for this content piece')
    }))
});

const strategySchema = z.object({
    theme: z.string().describe('The core theme/concept for this campaign'),
    pillars: z.array(z.string()).describe('3-5 content pillars (topics)'),
    angle: z.string().describe('Unique angle or perspective to take'),
    keywords: z.array(z.string()).describe('Target SEO keywords or hashtags for internal use only. Do not put in titles. If none, output empty array.'),
    audience_persona: z.string().describe('Comparison to a specific persona (e.g. "The Busy CTO"). If none, output empty string.'),
    primary_objective: z.string().describe('SMART goal for the campaign (Specific, Measurable, Actionable, Relevant, Time-bound)'),
    target_audience_profile: z.string().describe('Detailed audience profile including pain points, motivations, and current buying stage'),
    key_messages: z.array(z.string()).describe('3-4 core supporting messages that MUST be conveyed to the audience')
});

const distributionPlanSchema = z.object({
    distribution: z.array(z.object({
        platform: z.string().describe('The social media platform (e.g., LinkedIn, X, Blog)'),
        frequency: z.enum(['Daily', 'Weekly', 'Monthly', 'Custom']).describe('Recommended posting frequency'),
        count: z.number().describe('Total number of posts for the campaign duration'),
        reasoning: z.string().describe('Brief explanation of why this frequency is optimal for the brand/industry')
    }))
});

function hashString(value = '') {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

function hashToUnit(value = '') {
    return hashString(value) / 4294967295;
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function parseSelectiveCoverage(angleText = '') {
    const text = angleText.toLowerCase();
    const countMatch = text.match(/(\d+)\s*(?:heading|post|item|title|content|idea|topic)s?/i);
    if (countMatch && !text.includes('%') && !text.includes('/')) {
        const count = parseInt(countMatch[1], 10);
        return { selective: true, exactCount: count, coverage: 0, reason: `count_${count}` };
    }

    const percentMatch = text.match(/(?:~|approx(?:imately)?|around|about)?\s*(\d{1,3})\s*%/i);
    if (percentMatch) {
        const percent = clamp(parseInt(percentMatch[1], 10), 1, 100);
        return { selective: percent < 100, coverage: percent / 100, reason: `percent_${percent}` };
    }

    const fractionMatch = text.match(/(\d+)\s*(?:\/|out of)\s*(\d+)/i);
    if (fractionMatch) {
        const numerator = parseInt(fractionMatch[1], 10);
        const denominator = parseInt(fractionMatch[2], 10);
        if (denominator > 0) {
            const ratio = clamp(numerator / denominator, 0.05, 1);
            return { selective: ratio < 1, coverage: ratio, reason: `fraction_${numerator}_${denominator}` };
        }
    }

    if (/\b(all|every|each|entire)\b/.test(text) && !/\b(not all|not every|not in every)\b/.test(text)) {
        return { selective: false, coverage: 1, reason: 'all_items' };
    }

    if (/\b(majority|most)\b/.test(text)) {
        return { selective: true, coverage: 0.7, reason: 'majority' };
    }
    if (/\b(half|50-50)\b/.test(text)) {
        return { selective: true, coverage: 0.5, reason: 'half' };
    }
    if (/\b(few|small subset)\b/.test(text)) {
        return { selective: true, coverage: 0.3, reason: 'few' };
    }
    if (/\b(random|selective|some|subset|partially|not all|not in every|mix|diverse)\b/.test(text)) {
        return { selective: true, coverage: 0.6, reason: 'selective_default' };
    }

    return { selective: false, coverage: 1, reason: 'apply_all_default' };
}

export function buildRefinementDirectivePlan(existingItems = [], strategyInput = {}, campaign = {}, logContext = {}, selectedItemIds = null) {
    const total = Array.isArray(existingItems) ? existingItems.length : 0;
    if (total === 0) {
        return {
            selective: false,
            coverage: 1,
            targetCount: 0,
            applyIds: new Set(),
            reason: 'no_existing_items'
        };
    }

    // --- NEW: MANUAL SELECTION OVERRIDE ---
    if (Array.isArray(selectedItemIds) && selectedItemIds.length > 0) {
        const validIds = new Set(existingItems.map(i => i.id));
        const filteredManualIds = selectedItemIds.filter(id => validIds.has(id));

        return {
            selective: filteredManualIds.length < total,
            coverage: filteredManualIds.length / total,
            targetCount: filteredManualIds.length,
            applyIds: new Set(filteredManualIds),
            reason: 'manual_selection'
        };
    }

    const angleText = typeof strategyInput?.angle === 'string' ? strategyInput.angle : '';
    const parsed = parseSelectiveCoverage(angleText);

    let targetCount = total;
    if (parsed.exactCount !== undefined) {
        targetCount = clamp(parsed.exactCount, 0, total);
    } else if (parsed.selective) {
        targetCount = Math.round(total * parsed.coverage);
        targetCount = total === 1 ? 1 : clamp(targetCount, 1, total - 1);
    }

    const seedBase = `${campaign?.id || logContext?.campaignId || 'campaign'}|${strategyInput?.theme || ''}|${angleText}`;
    const scored = existingItems
        .map((item) => ({ id: item.id, score: hashToUnit(`${seedBase}|${item.id}`) }))
        .sort((left, right) => left.score - right.score);

    const applyIds = new Set(scored.slice(0, targetCount).map((entry) => entry.id));
    return {
        selective: parsed.selective,
        coverage: parsed.coverage,
        targetCount,
        applyIds,
        reason: parsed.reason
    };
}

// (Local withRetry removed in favor of global failover logic)

export async function performDeepResearch(campaign, brand) {
    const logger = createLogger({ client: "ai-engine", operation: "deep-research", campaignId: campaign?.id, brandId: brand?.id });
    const trendsQuery = `latest trends in ${brand.industry} ${new Date().getFullYear()} news statistics`;
    const painPointsQuery = `${brand.industry} customer pain points problems desires`;
    const competitorQuery = `successful content topics for ${brand.industry} brands`;

    try {
        const [trends, painPoints, competitors] = await Promise.all([
            searchTavily(trendsQuery, { max_results: 5 }),
            searchTavily(painPointsQuery, { max_results: 5 }),
            searchTavily(competitorQuery, { max_results: 3 })
        ]);
        return {
            trends: formatSearchResults(trends),
            painPoints: formatSearchResults(painPoints),
            competitorInsights: formatSearchResults(competitors)
        };
    } catch (error) {
        logger.warn("Deep research failed, using fallback:", error);
        return { trends: "Focus on general industry best practices.", painPoints: "", competitorInsights: "" };
    }
}

export async function developContentStrategy(campaign, brand, researchData, logContext = {}) {
    const logger = createLogger({ client: "ai-engine", operation: "strategy", campaignId: campaign?.id, brandId: brand?.id });
    const promptLogic = await getStyleLogic(resolveTone(campaign, brand));
    const prompt = `
        You are a Chief Content Strategist for ${brand.name}.
        
        ${getBrandContext(brand)}
        ${getCampaignContext(campaign, brand, promptLogic)}

        
        RESEARCH INSIGHTS (Brief):
        - Topics found: ${researchData.trends?.substring(0, 500) || 'None'}
        - Pain points: ${researchData.painPoints?.substring(0, 500) || 'None'}

        INSTRUCTIONS:
        1. Synthesize insights into a master Campaign Brief.
        2. Define "Theme", "Content Pillars", and unique "Angle".
        3. Identify "Keywords" as internal technical optimization targets for Phase 2. They should focus on SEO and social hashtags.
        4. Define a "primary_objective": A SMART goal for this campaign (e.g., 'Drive awareness among mid-market CTOs').
        5. Expand "target_audience_profile": Be highly specific. Include their pain points and motivations.
        6. Define "key_messages": 3-4 core points that will solve the audience pain points and must be present across all content.
    `;
    const config = await getAIConfig();
    const fallbackStrategy = {
        theme: `${brand.name || 'Brand'} growth plan`,
        pillars: [
            `${brand.industry || 'industry'} education`,
            "Trust and credibility",
            "Product and solution value",
            "Customer pain points",
        ].slice(0, 4),
        angle: `Practical, outcome-focused content for ${brand.industry || 'the brand'} audience`,
        keywords: [
            brand.industry || 'content',
            brand.name || 'brand',
        ].filter(Boolean),
        audience_persona: '',
        primary_objective: `Build awareness and drive engagement for ${brand.name || 'the brand'}`,
        target_audience_profile: `${brand.industry || 'Prospective'} buyers who want clear, trustworthy guidance and practical solutions.`,
        key_messages: [
            "We solve a real business problem.",
            "We are credible and consistent.",
            "We focus on outcomes, not fluff.",
        ],
    };

    try {
        return await generateObjectWithFallback({
            phase: 'strategy', campaignId: logContext.campaignId, userId: logContext.userId,
            system: `You are a Chief Content Strategist. Output concise, actionable strategy only.\n\n${getTimeSystemContext()}`,
            prompt: prompt,
            schema: strategySchema,
            maxTokens: 2000
        }, 'Strategy Phase', logContext, 'planner');
    } catch (error) {
        logger.warn('[ORCHESTRATOR] Strategy AI failed, using fallback strategy:', error?.message || error);
        return fallbackStrategy;
    }
}

export function getPlatformPhaseOffset(platform = '') {
    const p = String(platform || '').toLowerCase();
    if (p.includes('twitter') || p.includes('x')) return 0;
    if (p.includes('linkedin') || p.includes('facebook') || p.includes('meta') || p.includes('instagram')) return 1;
    if (p.includes('blog') || p.includes('article') || p.includes('newsletter')) return 2;
    return 0;
}

export function calculateSlotDay(index, targetCount, windowStartDay, windowEndDay, phaseOffset = 0) {
    if (targetCount <= 0) return windowStartDay;
    const D = Math.max(1, windowEndDay - windowStartDay + 1);
    const rawOffset = Math.floor((index * D) / targetCount) + (D > 2 ? phaseOffset : 0);
    const clampedOffset = Math.min(D - 1, Math.max(0, rawOffset));
    return Math.min(windowEndDay, windowStartDay + clampedOffset);
}

/**
 * Distributes multi-platform posts evenly across the entire duration window [baseStartDay, baseEndDay].
 * Interleaves platforms (round-robin) to prevent clustering of the same platform,
 * and interpolates slots from start to end so no trailing days remain empty.
 */
export function distributePlatformPosts(distributionData, baseStartDay, baseEndDay, aiPostsByPlatform = {}, options = {}) {
    if (!Array.isArray(distributionData) || distributionData.length === 0) {
        return [];
    }

    if (!Number.isSafeInteger(baseStartDay) || !Number.isSafeInteger(baseEndDay) || baseStartDay < 1 || baseEndDay < baseStartDay) return [];
    const D = baseEndDay - baseStartDay + 1;

    // 1. Build platform queues with requested counts
    const queues = distributionData.map(d => {
        const platPosts = aiPostsByPlatform[d.platform] || [];
        const count = Math.max(0, parseInt(d.count, 10) || 0);
        const items = [];
        for (let i = 0; i < count; i++) {
            const aiPost = platPosts[i];
            items.push({
                id: aiPost?.id || undefined,
                type: aiPost ? aiPost.type : d.platform,
                title: aiPost?.title || undefined,
                platform: d.platform,
            });
        }
        return items;
    }).filter(q => q.length > 0);

    // Dynamic Organic Rotation: Shuffle the starting platform queues so the sequence is never rigid
    if (options.shuffle !== false && queues.length > 1) {
        for (let i = queues.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [queues[i], queues[j]] = [queues[j], queues[i]];
        }
    }

    const occupiedByPlatform = retainedCampaignSlots(options.existingItems);

    // 2. Interleave items across platforms (round-robin)
    const interleaved = [];
    let hasMore = true;
    while (hasMore) {
        hasMore = false;
        for (const q of queues) {
            if (q.length > 0) {
                interleaved.push(q.shift());
                if (q.length > 0) hasMore = true;
            }
        }
    }

    const N = interleaved.length;
    if (N === 0) return [];

    // Track assigned days in this run to avoid internal duplicate collisions
    const assignedInRun = new Map();

    // 3. Assign day slots spanning across [baseStartDay, baseEndDay] with collision avoidance
    return interleaved.map((item, k) => {
        const platKey = campaignSlotPlatform(item.platform || item.type);
        const existingOccupied = occupiedByPlatform.get(platKey);
        if (!assignedInRun.has(platKey)) assignedInRun.set(platKey, new Map());
        const runLoad = assignedInRun.get(platKey);
        const dayOffset = N <= D
            ? (N === 1 ? 0 : Math.round((k * (D - 1)) / (N - 1)))
            : Math.floor((k * D) / N);
        const defaultDay = baseStartDay + dayOffset;

        const preferred = !existingOccupied?.has(defaultDay) && !runLoad.has(defaultDay);
        let chosenDay = preferred ? defaultDay : null;
        let bestLoad = preferred ? 0 : Infinity;
        let bestDistance = preferred ? 0 : Infinity;
        for (let day = baseStartDay; !preferred && day <= baseEndDay; day++) {
            if (existingOccupied?.has(day)) continue;
            const load = runLoad.get(day) || 0;
            const distance = Math.abs(day - defaultDay);
            if (load < bestLoad || (load === bestLoad && distance < bestDistance)) {
                chosenDay = day;
                bestLoad = load;
                bestDistance = distance;
            }
        }
        if (chosenDay === null) throw new Error(`No free ${item.platform} dates in the extension window.`);
        runLoad.set(chosenDay, bestLoad + 1);

        return {
            id: item.id,
            type: item.type,
            title: item.title || `${item.platform} Content Update #${chosenDay}`,
            day: `Day ${chosenDay}`,
            _dayNum: chosenDay,
        };
    }).sort((a, b) => a._dayNum - b._dayNum).map(p => {
        delete p._dayNum;
        return p;
    });
}

export async function architectContentPlan(campaign, brand, researchData, strategy, logContext = {}, existingItems = [], selectedItemIds = null, parentCampaignContext = null) {
    const logger = createLogger({ client: "ai-engine", operation: "architect", campaignId: campaign?.id, brandId: brand?.id });
    const rawDistributionData = campaignDistributionEntries(logContext.distributionOverride, campaign.distribution_plan);

    let parsedPlatforms = [];
    try {
        parsedPlatforms = typeof campaign.platforms === 'string' ? JSON.parse(campaign.platforms) : campaign.platforms;
    } catch (e) {
        parsedPlatforms = typeof campaign.platforms === 'string' ? campaign.platforms.split(',').map(p => p.trim()) : [];
    }
    const campaignPlatforms = Array.isArray(parsedPlatforms)
        ? parsedPlatforms
            .filter((platform) => typeof platform === 'string')
            .map((platform) => platform.trim())
            .filter(Boolean)
        : [];
    const inferPlatformFromLabel = (label = '') => {
        if (!label) return campaignPlatforms[0] || '';
        const normalizedLabel = label.toLowerCase();
        const matchedCampaignPlatform = campaignPlatforms.find((platform) => normalizedLabel.includes(platform.toLowerCase()));
        if (matchedCampaignPlatform) return matchedCampaignPlatform;
        if (normalizedLabel.includes('linkedin')) return 'LinkedIn';
        if (normalizedLabel.includes('twitter') || normalizedLabel.includes('x')) return 'X';
        if (normalizedLabel.includes('instagram')) return 'Instagram';
        if (normalizedLabel.includes('facebook') || normalizedLabel.includes('meta')) return 'Facebook';
        if (normalizedLabel.includes('blog') || normalizedLabel.includes('wordpress') || normalizedLabel.includes('article')) return 'Blog';
        return campaignPlatforms[0] || '';
    };
    let distributionData = rawDistributionData
        .map((entry) => {
            const platformValue = typeof entry?.platform === 'string' ? entry.platform.trim() : '';
            const labelValue = typeof entry?.label === 'string' ? entry.label.trim() : '';
            const platform = platformValue || inferPlatformFromLabel(labelValue);
            const countRaw = Number(entry?.count);
            const count = Number.isFinite(countRaw) ? Math.max(0, Math.round(countRaw)) : 0;
            const frequency = typeof entry?.frequency === 'string' && entry.frequency.trim() ? entry.frequency.trim() : 'Custom';
            if (!platform || !count) return null;
            return { platform, count, frequency };
        })
        .filter(Boolean);
    let targetTotal = 5;

    let maxExistingDay = 0;
    if (logContext.appendMode && Array.isArray(existingItems)) {
        existingItems.forEach(item => {
            if (typeof item.day === 'string') {
                const match = item.day.match(/\d+/);
                if (match) {
                    const d = parseInt(match[0], 10);
                    if (d > maxExistingDay) maxExistingDay = d;
                }
            } else if (typeof item.day === 'number') {
                if (item.day > maxExistingDay) maxExistingDay = item.day;
            }
        });
    } else if (parentCampaignContext && parentCampaignContext.maxExistingDay) {
        maxExistingDay = parentCampaignContext.maxExistingDay;
    }

    const isRefinement = Array.isArray(existingItems) && existingItems.length > 0 && !logContext.appendMode && !logContext.modifyMode && !logContext.windowUpdateMode;
    const strategyInput = (strategy && typeof strategy === 'object' && !Array.isArray(strategy)) ? strategy : {};
    const safeTheme = (typeof strategyInput.theme === 'string' && strategyInput.theme.trim())
        ? strategyInput.theme.trim()
        : 'Campaign Growth';
    const safePillars = Array.isArray(strategyInput.pillars)
        ? strategyInput.pillars
            .map((item) => (typeof item === 'string' ? item.trim() : ''))
            .filter(Boolean)
        : [];
    const safePillarsText = safePillars.length > 0 ? safePillars.join(', ') : 'Awareness, Trust, Conversion';
    const safeObjective = typeof strategyInput.primary_objective === 'string' ? strategyInput.primary_objective : '';
    const safeAudience = typeof strategyInput.target_audience_profile === 'string' ? strategyInput.target_audience_profile : '';

    if (distributionData.length > 0) {
        targetTotal = isRefinement ? existingItems.length : distributionData.reduce((acc, d) => acc + d.count, 0);
    } else {
        targetTotal = isRefinement ? existingItems.length : 5;
    }

    if (logContext.modifyMode && Array.isArray(logContext.eligibleIds)) {
        targetTotal = logContext.eligibleIds.length;
        if (!targetTotal) return [];
        // Keep the requested platform mix, but allocate exactly one slot per replacement.
        const weights = distributionData.length ? distributionData :
            (campaignPlatforms.length ? campaignPlatforms : ['LinkedIn']).map(platform => ({ platform, count: 1, frequency: 'Custom' }));
        const weightTotal = weights.reduce((sum, entry) => sum + entry.count, 0);
        const slots = weights.map(entry => {
            const share = targetTotal * entry.count / weightTotal;
            return { ...entry, count: Math.floor(share), remainder: share % 1 };
        });
        const remaining = targetTotal - slots.reduce((sum, slot) => sum + slot.count, 0);
        const ranked = [...slots].sort((a, b) => b.remainder - a.remainder);
        for (const slot of ranked.slice(0, remaining)) slot.count++;
        distributionData = slots.filter(slot => slot.count > 0);
    }

    const refinementDirectivePlan = isRefinement
        ? buildRefinementDirectivePlan(existingItems, strategyInput, campaign, logContext, selectedItemIds)
        : null;

    if (refinementDirectivePlan) {
        const percent = Math.round(refinementDirectivePlan.coverage * 100);
        logger.info(`[ORCHESTRATOR] Refinement directive coverage: ${refinementDirectivePlan.targetCount}/${existingItems.length} (${percent}%), selective=${refinementDirectivePlan.selective}, reason=${refinementDirectivePlan.reason}`);
    }

    let durationDays = 30;
    if (campaign.start_date && campaign.end_date) {
        const start = new Date(campaign.start_date);
        const end = new Date(campaign.end_date);
        if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
            const diffTime = Math.abs(end - start);
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
            if (diffDays > 0) durationDays = diffDays;
        }
    } else {
        const durationMatch = campaign.calendar_duration?.match(/\d+/);
        if (durationMatch) {
            durationDays = parseInt(durationMatch[0], 10);
        }
    }

    let baseStartDay = 1;
    let baseEndDay = durationDays;

    if (logContext.windowUpdateMode) {
        baseStartDay = logContext.windowStartDay || 1;
        baseEndDay = logContext.windowEndDay || Math.max(baseStartDay, durationDays);
    } else if (logContext.appendMode) {
        // Gap A Fix: In extension mode, start day must NOT fall back inside the old campaign duration
        const campaignStart = Date.parse(toIsoDateString(campaign.start_date));
        const toCampaignDay = value => {
            const difference = Date.parse(toIsoDateString(value)) - campaignStart;
            return Number.isFinite(difference) ? difference / 86400000 + 1 : null;
        };
        baseStartDay = logContext.extendStartDay ?? toCampaignDay(logContext.extendStart) ?? (maxExistingDay + 1);
        baseEndDay = logContext.extendEndDay ?? toCampaignDay(logContext.extendEnd) ?? (baseStartDay + durationDays - 1);
        if (baseStartDay < 1 || baseEndDay < baseStartDay) throw new Error('Invalid campaign extension window');
    }

    const config = await getAIConfig();
    const CHUNK_SIZE = isRefinement ? 10 : 20;

    const replacedIds = new Set(logContext.eligibleIds || []);
    const retainedExtensionItems = logContext.appendMode
        ? (existingItems || []).filter(item => !replacedIds.has(item.id))
        : [];

    const fallbackArchitectPass = (batchIndices = null, batchDescription = '') => {
        const platformList = campaignPlatforms.length > 0 ? campaignPlatforms : ['LinkedIn'];
        const itemsToRefine = batchIndices
            ? existingItems.filter((_, i) => batchIndices.includes(i))
            : (isRefinement ? existingItems : []);

        if (itemsToRefine.length > 0) {
            return itemsToRefine.map((item, index) => ({
                id: item.id,
                type: item.type || platformList[index % platformList.length] || 'LinkedIn',
                day: item.day || `Day ${index + 1}`,
                title: item.title || `${platformList[index % platformList.length] || 'LinkedIn'} insight #${index + 1}`,
            }));
        }

        const perPlatform = distributionData.length > 0 ? distributionData : platformList.map((platform) => ({ platform, count: 1, frequency: 'Weekly' }));
        return distributePlatformPosts(perPlatform, baseStartDay, baseEndDay, {}, { existingItems: retainedExtensionItems }).slice(0, Math.max(1, targetTotal));
    };

    const generatePass = async (batchIndices = null, batchDescription = '') => {
        const platformList = campaignPlatforms;

        let distributionInstructions = '';
        if (distributionData.length > 0) {
            distributionInstructions = `
            USER-DEFINED DISTRIBUTION TARGETS (follow these exactly):
            ${distributionData.map(d => `- ${d.platform}: ${d.count} posts (${d.frequency})`).join('\n            ')}
        
            CRITICAL GENERATION RULES:
            1. PLATFORM RESTRICTION: Generate content ONLY for these platforms: ${platformList.join(', ')}.
            2. QUANTITY ACCURACY: Generate EXACTLY ${targetTotal} items in total according to the breakdown above.
            3. SET 'type' to the exact Platform name (e.g., "LinkedIn", "Blog", "X").`;
        } else {
            distributionInstructions = `
            CRITICAL GENERATION RULES:
            1. PLATFORM RESTRICTION: Generate content ONLY for these platforms: ${platformList.join(', ')}.
            2. DEFAULT VOLUME: Generate exactly ${targetTotal} high-quality posts.
            `;
        }

        let batchContext = '';
        const itemsToRefine = batchIndices
            ? existingItems.filter((_, i) => batchIndices.includes(i))
            : (isRefinement ? existingItems : []);

        if (itemsToRefine.length > 0) {
            const applyIds = refinementDirectivePlan?.applyIds || new Set();
            const applyCountInBatch = itemsToRefine.filter((item) => applyIds.has(item.id)).length;
            batchContext = `
                REFINEMENT MODE:
                You are updating existing content ideas to better align with the NEW STRATEGY below.
                DIRECTIVE APPLICATION:
                - This refinement may include selective changes.
                - Items marked DIRECTIVE: APPLY must enforce explicit new directives from Strategy Angle.
                - Items marked DIRECTIVE: BASELINE must remain 100% UNTOUCHED. Do NOT change their titles, casing, or wording. They are locked.
                - Current batch quotas: apply directives on ${applyCountInBatch}/${itemsToRefine.length} items.
                EXISTING ITEMS (Refining ONLY these items):
                ${itemsToRefine.map(item => `- [ID: ${item.id}] [DIRECTIVE: ${applyIds.has(item.id) ? 'APPLY' : 'BASELINE'}] ${item.type} (${item.day}): "${item.title}"`).join('\n')}
                
                INSTRUCTIONS for REFINEMENT:
                1. Keep the EXACT same IDs for every item.
                2. Keep 'type' and 'day' exactly as they are.
                3. Update the 'title' to align with the new campaign strategy.
                4. Do NOT add or remove any items.
                5. Respect DIRECTIVE markers for each item (APPLY vs BASELINE).
                6. Keep titles varied and avoid obvious repetitive patterns.
            `;
        }

        // --- CF-380: Build continuation avoidance block ---
        let continuationBlock = '';
        if (parentCampaignContext && Array.isArray(parentCampaignContext.items) && parentCampaignContext.items.length > 0) {
            const avoidList = parentCampaignContext.items
                .map((item) => `  - ${item.day}: [${item.type}] "${item.title}"`)
                .join('\n');
            continuationBlock = `
### ⚠️ CRITICAL: CONTINUATION CAMPAIGN — STRICT AVOIDANCE RULES
This campaign is a DIRECT CONTINUATION of a previous campaign. The following topics, titles, and content angles have ALREADY been covered and MUST NOT be repeated, recycled, or reworded in any form:

ALREADY COVERED (DO NOT USE):
${avoidList}
${parentCampaignContext.wasTruncated ? `(Note: Showing top 30 of ${parentCampaignContext.totalCount} covered items. Assume many more exist.)` : ''}

YOUR TASK:
- Take the narrative to the NEXT LEVEL — introduce advanced angles, fresh data points, and new perspectives.
- NEVER reuse any title patterns, hooks, or themes from the list above.
- Maintain the same brand voice, tone, and messaging style as the previous campaign.
- Think of this as "Part 2" — build upon what was established, don't repeat it.
`;
        }
        // ---------------------------------------------------

        // --- Append/Modify/WindowUpdate Mode Avoidance Block ---
        let appendAvoidanceBlock = '';
        if ((logContext.appendMode || logContext.modifyMode || logContext.windowUpdateMode) && Array.isArray(existingItems) && existingItems.length > 0) {
            const existingHeadingsList = existingItems
                .map(item => item.title)
                .filter(Boolean)
                .map(title => `  - "${title}"`)
                .join('\n');

            appendAvoidanceBlock = `
### ⚠️ CRITICAL: EXISTING POSTS AVOIDANCE DIRECTIVE
The campaign already has the following posts generated or published. You MUST NOT repeat, rephrase, or duplicate any of these existing headings/hooks. Generate completely new and fresh angles:

EXISTING HEADINGS/HOOKS (DO NOT REPEAT):
${existingHeadingsList}
`;
        }

        const prompt = `
            STRATEGY CONTEXT:
            - Theme: ${safeTheme}
            - Pillars: ${safePillarsText}
            ${safeObjective ? `- Primary Objective: ${safeObjective}` : ''}
            ${safeAudience ? `- Target Audience Profile: ${safeAudience}` : ''}
            
            ${await (async () => {
                const logic = await getStyleLogic(resolveTone(campaign, brand));
                return getCampaignContext(campaign, brand, logic);
            })()}
            
            Target Audience: ${campaign.audience_description || 'General'}
            Platforms: ${platformList.join(', ')}
            Duration: ${campaign.calendar_duration}
            ${batchDescription || distributionInstructions}
            ${batchContext}
            ${continuationBlock}
            ${appendAvoidanceBlock}

            INSTRUCTIONS:
            1. ${isRefinement ? `Refine the hooks for the items listed above.` : `Create exactly the requested number of content ideas.`}
            2. VARIETY RULES (CRITICAL):
               - You are no longer writing "Titles" or "Headlines". You are writing literal "HOOKS" (the exact first line of a social media post).
               - DO NOT use the "Phrase: Subtitle" pattern at all.
               - Each Hook in this batch MUST have a completely unique grammatical structure.
               - DO NOT start multiple Hooks with the same word.
               - BANNED WORDS/CLICHÉS: Never use "Unlock", "Elevate", "Revolutionize", "Unleash", "Breeze", "Dive in".
               - MIX formats: Use a mix of Controversy, Data/Facts, Personal Story, and Punchy Observations.
            3. STRUCTURAL CONTENT MAPPING (CRITICAL):
               - The text you output MUST be the literal first line of the post that grabs attention.
               - The Hook should map directly to the 'Primary Objective' and 'Target Audience Profile', hitting their specific pain points.
            4. Use the 'type' field to state the exact Platform (e.g., "LinkedIn", "X").
            5. Hooks must be scroll-stopping, specific, punchy, and conversational (not like generic corporate AI filler).
            6. Do not write the full body yet, just output the Hook in the 'title' field.
        `;

        try {
            const { posts } = await generateObjectWithFallback({
                phase: 'architect', campaignId: logContext.campaignId, userId: logContext.userId,
                system: `You build content schedules. Be extremely concise.\n\n${getTimeSystemContext()}`,
                prompt: prompt,
                schema: contentPlanSchema,
                maxTokens: 2500
            }, `Architect Pass ${batchDescription}`, logContext, 'writer');
            return posts || [];
        } catch (error) {
            logger.warn('[ORCHESTRATOR] Architect AI failed, using fallback content plan:', error?.message || error);
            return fallbackArchitectPass(batchIndices, batchDescription);
        }
    };

    let allAiPosts = [];

    if (isRefinement && existingItems.length > CHUNK_SIZE) {
        const chunkPromises = [];
        for (let i = 0; i < existingItems.length; i += CHUNK_SIZE) {
            const indices = Array.from({ length: Math.min(CHUNK_SIZE, existingItems.length - i) }, (_, k) => i + k);
            chunkPromises.push(generatePass(indices, `Refinement Batch ${Math.floor(i / CHUNK_SIZE) + 1}`));
        }
        const chunks = await Promise.all(chunkPromises);
        allAiPosts = chunks.flat();
    } else if (!isRefinement && targetTotal > CHUNK_SIZE && distributionData.length > 0) {
        const chunkPromises = [];
        for (const dist of distributionData) {
            const platformTarget = dist.count;
            if (platformTarget > CHUNK_SIZE) {
                for (let j = 0; j < platformTarget; j += CHUNK_SIZE) {
                    const count = Math.min(CHUNK_SIZE, platformTarget - j);
                    chunkPromises.push(generatePass(null, `Generate EXACTLY ${count} posts for platform: ${dist.platform}`));
                }
            } else {
                chunkPromises.push(generatePass(null, `Generate EXACTLY ${platformTarget} posts for platform: ${dist.platform}`));
            }
        }
        const chunks = await Promise.all(chunkPromises);
        allAiPosts = chunks.flat();
    } else {
        allAiPosts = await generatePass();
    }

    let finalPosts = [];
    if (distributionData.length > 0) {
        const aiPostsByPlatform = Object.create(null);
        allAiPosts.forEach(p => {
            const type = campaignSlotPlatform(p.type);
            const platMatch = distributionData.find(d => campaignSlotPlatform(d.platform) === type);
            const platKey = platMatch ? platMatch.platform : p.type;
            if (!aiPostsByPlatform[platKey]) aiPostsByPlatform[platKey] = [];
            aiPostsByPlatform[platKey].push(p);
        });

        finalPosts = distributePlatformPosts(distributionData, baseStartDay, baseEndDay, aiPostsByPlatform, { existingItems: retainedExtensionItems });
    } else {
        const generated = allAiPosts.slice(0, targetTotal);
        if (logContext.appendMode) {
            const byType = Object.create(null);
            for (const post of generated) (byType[post.type] ??= []).push(post);
            const distribution = Object.entries(byType).map(([platform, posts]) => ({ platform, count: posts.length }));
            finalPosts = distributePlatformPosts(distribution, baseStartDay, baseEndDay, byType, { existingItems: retainedExtensionItems });
        } else {
            finalPosts = generated.map((post, index) => ({
                ...post,
                day: `Day ${calculateSlotDay(index, generated.length, baseStartDay, baseEndDay, 0)}`,
            }));
        }
    }

    return finalPosts;
}


export async function generateDistributionPlan(campaign, brand, logContext = {}) {
    const currentYear = new Date().getFullYear();
    const platformList = Array.isArray(campaign.platforms)
        ? campaign.platforms
        : (typeof campaign.platforms === 'string'
            ? campaign.platforms.split(',').map(p => p.trim())
            : (campaign.platforms ? [campaign.platforms] : []));

    const searchQuery = `best social media posting frequency for ${brand.industry} brands ${currentYear} ${platformList.join(' ')} `;
    const searchResults = await searchTavily(searchQuery, { max_results: 3 }).catch(() => []);

    const startDate = campaign.start_date || campaign.startDate;
    const endDate = campaign.end_date || campaign.endDate;

    logger.info(`[ORCHESTRATOR] Generating distribution plan for ${campaign.calendar_duration} (${startDate} to ${endDate})`);

    const prompt = `
        You are a Social Media Strategist for ${brand.name}(${brand.industry}).
        Campaign Goal: ${campaign.description}
        Duration: ${campaign.calendar_duration}
        Campaign Dates: ${startDate} to ${endDate}
        Selected Platforms: ${platformList.join(', ')}

        REAL-TIME RESEARCH ON BEST PRACTICES:
        ${formatSearchResults(searchResults)}

        INSTRUCTIONS:
        1. Analyze the research to determine the optimal posting frequency for each platform.
        2. Don't just transparently apply "Daily" to everything. Be strategic.
        3. Calculate the total 'count' based on the duration. If the campaign is ${campaign.calendar_duration} long, ensure the content is distributed across this entire window.
        4. Provide a short 'reasoning' for your choice.
    `;

    const result = await generateObjectWithFallback({
        phase: 'distribution',
        campaignId: campaign.id || logContext.campaignId,
        userId: campaign.user_id || logContext.userId,
        system: "You are an expert social media strategist.",
        prompt: prompt,
        schema: distributionPlanSchema,
        maxTokens: 1000
    }, 'Distribution Strategy', logContext, 'planner');

    const distribution = Array.isArray(result) ? result : result?.distribution;
    if (!Array.isArray(distribution)) {
        throw new Error('Invalid distribution plan returned by AI');
    }
    return distribution;
}


async function expandToCinematicPrompt(concept, brand, logContext = {}) {
    const system = `You are a Visual Architect and Prompt Engineer for high-end DALL-E 3 generation. Your goal is to expand a visual concept into a masterpiece that follows the brand's unique soul.

STRICT RULES:
- NEVER add text, logos, or watermarks.
- Output ONLY the final expanded prompt.`;

    const prompt = `
        CONCEPT: "${concept}"
        BRAND STYLE: "${brand.visual_style || 'Cinematic, high-fidelity, professional'}"
        
        CINEMATIC INSTRUCTIONS (BE ULTRA-SPECIFIC):
        1. **Lighting**: Define the light source.
        2. **Camera**: Specify lens and angle.
        3. **Texture**: Describe surfaces.
        4. **Atmosphere**: Set the mood.
        5. **Brand Infusion**: Subtly incorporate these colors: ${brand.colors?.join(', ') || 'neutral professional tones'}.
    `;
    const text = await generateTextWithFallback({
        phase: 'visual_expansion',
        campaignId: logContext.campaignId,
        userId: logContext.userId,
        system,
        prompt,
        maxTokens: 500
    }, 'Visual Expansion', logContext, 'planner');
    return text.trim();
}

export async function generateVisualPrompt(item, contentBody, brand, campaign, logContext = {}) {
    const config = await getAIConfig();
    const skipCinematic = config.controls?.isDev && config.controls?.skipCinematicInDev;
    let finalizedImagePrompt = "1. An **Image Prompt** for DALL-E 3 (for a static post or thumbnail).";
    if (!skipCinematic) {
        const expanded = await expandToCinematicPrompt(contentBody, brand, logContext);
        finalizedImagePrompt = `1. An **Image Prompt**: ${expanded}`;
    }

    const prompt = `
        You are a Visual Brand Architect for ${brand.name}.
        Based on the content below, generate TWO distinct creative assets:
        ${finalizedImagePrompt}
        2. A **Video Script / Concept** for a 15-30s vertical video regarding this topic.

        CONTENT:
        "${contentBody}"

        BRAND VISUAL STYLE: ${brand.visual_style || "Professional, minimalism, high-quality photography"}
        
        CRITICAL INSTRUCTIONS FOR VARIANCE:
        - **Content-Driven**: Visual MUST representing the SPECIFIC TOPIC.
        - **Consistency (CHARACTER LOCKDOWN)**: Ensure persistent identifier: "${logContext.visualSeed || brand.visual_seed || 'N/A'}"

        OUTPUT FORMAT: JSON.
    `;

    const object = await generateObjectWithFallback({
        phase: 'visual', campaignId: logContext.campaignId, contentItemId: item.id, userId: logContext.userId,
        system: "You are a creative prompt engineer for visual media.",
        prompt: prompt,
        schema: z.object({
            imagePrompt: z.string(),
            videoPrompt: z.string(),
            brandingMetadata: z.object({
                logoPosition: z.enum(['bottom-right', 'bottom-left', 'top-right', 'top-left']),
                primaryColorOverlay: z.string(),
                overlayText: z.string()
            })
        })
    }, 'Visual Prompt Phase', logContext, 'visual');

    if (object.brandingMetadata) object.brandingMetadata.primaryColorOverlay = brand.colors?.[0] || "#000000";
    return object;
}

/**
 * Validates a single post against brand guidelines and campaign context.
 * Returns a high-level score and specific boolean flags.
 * Includes explicit self-correction instructions.
 */
export async function validateContentItem(item, campaign, brand, content, logContext = {}) {
    if (!content) throw new Error("No content to validate");

    const resolvedTone = resolveTone(campaign, brand);
    const promptLogic = await getStyleLogic(resolvedTone);

    const prompt = `
        You are a Senior Editor for ${brand.name}.
        
        ${getBrandContext(brand)}

        CAMPAIGN GOAL: ${campaign.description}
        BRAND TONE: ${resolvedTone}
        ${promptLogic ? `ADMIN STYLE LOGIC: ${promptLogic}` : ''}
        PLATFORM: ${item.type}
        
        CONTENT TO VALIDATE:
        """
        ${content}
        """

        SCORING GUIDE:
        - Start at 75. Only deduct for truly bad issues.
        - Give 80-90 for content that is well-written, on-brand, and platform-appropriate.
        - Give 90-100 for exceptional content with deep insights and perfect formatting.
        - Only give below 60 if content is severely off-topic, incoherent, or full of AI clichés.
        
        CHECKLIST:
        1. CTA Alignment
        2. Tone Match (Sophisticated & Empathetic)
        3. Platform Formatting
        4. Content Quality and Depth
        5. NO AI CLICHÉS: "Unlock", "Unleash", "Elevate", "Revolutionize", "Dive in".
        6. COMPLIANCE: Flag unsubstantiated claims (e.g., "fastest", "best", "only" without proof).
        7. COMPLIANCE: Flag missing disclaimers for financial or medical claims.
    `;
    try {
        const object = await generateObjectWithFallback({
            phase: 'validate', campaignId: logContext.campaignId, contentItemId: item.id, userId: logContext.userId,
            system: "You are a balanced, professional content editor. Score fairly — most decent content should score 75-85.",
            prompt: prompt,
            schema: z.object({
                checks: z.object({
                    cta_aligned: z.boolean(),
                    tone_match: z.boolean(),
                    platform_format: z.boolean(),
                    no_ai_cliches: z.boolean(),
                    unsubstantiated_claims: z.boolean().describe('True if content makes bold claims without proof'),
                    missing_disclaimers: z.boolean().describe('True if content makes financial/medical claims missing disclaimers')
                }),
                feedback: z.string(),
                score: z.number().min(0).max(100)
            }),
            maxTokens: 1500
        }, 'Validator', logContext, 'validator');
        return object;
    } catch (error) {
        logger.warn("Validation failed:", error?.message || error);
        return {
            checks: { cta_aligned: false, tone_match: false, platform_format: false, no_ai_cliches: false, unsubstantiated_claims: false, missing_disclaimers: false },
            feedback: "Validation failed to process JSON.",
            score: 70 // Fallback to neutral score instead of 0
        };
    }
}


