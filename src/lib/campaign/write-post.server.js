import 'server-only';
import { GatewayCircuitBreaker } from '@/core/lib/ai/engine/gateway-circuit-breaker';
import { fetchActiveAIStrings, generateWithQualityControl } from '@/core/lib/ai/engine_v2';
import { brokenRule, withWebsite } from '@/lib/campaign/house-rules';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ area: 'write-post' });
// What each platform accepts. Instagram refuses a longer caption or more hashtags.
const MAX_LENGTH = { LinkedIn: 3000, Instagram: 2200, Facebook: 5000 };
const MAX_INSTAGRAM_HASHTAGS = 30;

/** Why a caption must not reach a lead, or null. These are the slips a person would spot in KontentGro. */
export function captionProblem(platform, caption) {
    const text = caption.normalize('NFKC'); // LinkedIn's bold first line uses special letters.
    if (text.split(/\s+/).length < 20) return 'too short';
    if (caption.length > MAX_LENGTH[platform]) return 'too long for the platform';
    if (platform === 'Instagram' && (text.match(/#[\p{L}\p{N}_]+/gu) || []).length > MAX_INSTAGRAM_HASHTAGS) return 'too many hashtags';
    if (/<\/?(?:image_prompt|video_prompt|self_audit|image_text)\b/i.test(text)) return 'writer notes left in the text';
    if (/\[[^\]\n]{2,60}\]|\{\{/.test(text)) return 'an unfilled blank such as [link]';
    if (/^(?:sure|certainly|here(?:'s| is| are) (?:the|your|a)\b.{0,40}\b(?:post|caption))/i.test(text)) return 'starts with a reply to us, not the post';
    if (/\bcontent update #\d+/i.test(text)) return 'starts with a stand-in name';
    return null;
}

const bare = (text) => ` ${text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** The brand's forbidden words that are in the caption. The prompt forbids them, but the AI does not always listen. */
export function forbiddenWordsIn(caption, brand) {
    const text = bare(caption);
    return String(brand.forbidden_words || '').split(/[,\n]+/).map((word) => word.trim()).filter((word) => bare(word).trim() && text.includes(bare(word)));
}

/**
 * Writes one post with KontentGro's own quality control. A post that is still weak gets one new attempt; if that is
 * weak too, the better one is used and marked `quality: 'low'`. Throws only when there is nothing fit to show.
 */
async function writePost(post, { brand, campaign }, flags, circuitBreaker) {
    const drafts = [];
    let reason;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
            const draft = await generateWithQualityControl(post, campaign, brand, { circuitBreaker }, flags);
            const caption = withWebsite(draft.content, post.type, brand.website_url);
            reason = captionProblem(post.type, caption);
            const forbidden = forbiddenWordsIn(caption, brand);
            const broken = brokenRule(caption);
            const flagged = draft.flagged || forbidden.length > 0 || Boolean(broken);
            if (!reason) drafts.push({ ...draft, content: caption, flagged });
            if (!reason && !flagged) break;
            logger.warn('Post is weak', { platform: post.type, attempt, score: draft.humanScore, reason: reason || broken || (forbidden.length ? `forbidden words: ${forbidden.join(', ')}` : 'low score') });
        } catch (error) {
            reason = error.message;
            logger.warn('Post attempt failed', { platform: post.type, attempt, reason });
        }
    }
    if (!drafts.length) throw new Error(`${post.type} post failed: ${reason}`);
    const best = drafts.reduce((a, b) => (!b.flagged || (a.flagged && b.humanScore > a.humanScore) ? b : a));
    return {
        platform: post.type,
        hook: post.title,
        caption: best.content,
        quality: best.flagged ? 'low' : 'ok',
        score: best.humanScore,
        imageText: best.imageText,
    };
}

/** The posts for the hooks from planHooks, side by side and in the same order. */
export async function writePosts(posts, plan) {
    const flags = await fetchActiveAIStrings();
    // Shared, so one provider going down moves every post to the other one at once.
    const circuitBreaker = new GatewayCircuitBreaker();
    return Promise.all(posts.map((post) => writePost(post, plan, flags, circuitBreaker)));
}
