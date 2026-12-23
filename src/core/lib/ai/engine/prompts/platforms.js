/*
 * PLATFORM PROMPT BUILDERS — REFACTORED
 * Architecture: L1 (Prompt) → L2 (postFormatter) → L3 (Heuristics)
 * Prompts contain ONLY: style guidance, tone, structure.
 * Banned words are enforced by postFormatter (L2).
 * AI detection patterns are scored by heuristics (L3).
 */
import { IMAGE_TEXT_TOKENS, imageTextInstruction } from '../../image-text-rules.js';
import { getAIConfig, estimateTokens, normalizePlatform, PLATFORMS } from '../config_v2.js';
import {
    getAntiAIRules,
    getBrandContext,
    getBrandSystemContext,
    getBrandMarkdownContext,
    getCampaignMarkdownContext,
    getCampaignContext,
    getDMConversionRules,
    getSystemMessage,
    resolveTone,
} from '../rules/index_v2.js';
import { logger } from '@/core/lib/logger';

// ─── LEAN BASE PROMPT (~150 tokens) ─────────────────────────────────
function getBasePrompt(item, campaign, brand, dynamicFlags, brandMarkdown = '', campaignMarkdown = '') {
    const includeHashtag = normalizePlatform(item?.platform || item?.type) !== PLATFORMS.BLOG;

    // Today's date is in the system message. Forbidden words come with the anti-AI rules below.
    return `CONTEXT

${brandMarkdown || getBrandContext(brand, { includeHashtag, includeForbiddenWords: false })}

${campaignMarkdown || getCampaignContext(campaign, brand)}

TASK
The text provided below is the EXACT HOOK (The first line) of the post.
You MUST start your post verbatim with this text:
${item.title}

[ANTHROPIC DRAFTING RULES]
1. Hook Mechanics: You already have the exact hook provided above! Start the post immediately with it. Do NOT invent your own hook. Do NOT put the hook in quotes or markdown. Do NOT write "Hook:" before it.
2. Body: Speak empathetic truth about their pain points. Write efficiently to an 8th-grade reading level. Break up text.
3. CTA Mechanics: Use action verbs. Reduce risk. Be extremely specific ("Read our complete guide to X" instead of "Read more"). Ensure the CTA drives toward the Primary Objective.

STYLE
- **Rhythmical Variance**: Mix short, punchy fragments (3-5 words) with longer, dense analysis. Break any sequence of 3+ similar-length sentences.
- **Natural Voice**: Use contractions (it's, don't, we're) always. Avoid "AI-isms" and robotic transitions.
- **Hook-Driven**: Start immediately with the provided hook. No preamble.
- **Technical Depth**: Use concrete examples and operational insights over abstract concepts.

${getDMConversionRules(brand, campaign)}

${getAntiAIRules(campaign?.language || 'English', dynamicFlags, false, (item.platform || item.type || '').toLowerCase(), brand?.forbidden_words)}

[VISUAL CONCEPT — MANDATORY OUTPUT]
Include these tags at the very end of every response:

<image_prompt>
A highly detailed, professional, realistic scene that matches the content topic and brand tone.
CRITICAL RULES:
1. NO TEXT: NEVER include text, words, or signs in the image.
2. CREATIVITY: If the topic is abstract (e.g., software, B2B), use visual metaphors (e.g., glowing shields, gears) instead of boring screens.
3. STRUCTURE: Include main subject, environment, lighting style, mood, and camera style.
</image_prompt>

<video_prompt>
Opening shot (0-2s): [Pattern interrupt visual]
Scene progression: [3-4 visual story beats]
On-screen text: [Key stat or hook as text overlay]
Tone & pacing: [Fast-cut / Cinematic slow / Calm documentary]
</video_prompt>

[SELF-AUDIT — MANDATORY OUTPUT]
Perform a critical self-validation. At the absolute end of your response, output a JSON tag:
<self_audit>
{
  "score": number (0-100),
  "checks": {
    "cta_aligned": boolean,
    "tone_match": boolean,
    "platform_format": boolean,
    "no_ai_cliches": boolean
  },
  "feedback": "Short constructive self-criticism if any issues remain"
}
</self_audit>
`;
}


// ─── LINKEDIN PROMPT BUILDER ────────────────────────────────────────
export function buildLinkedInPrompt(item, campaign, brand, dynamicFlags = [], brandMarkdown = '', campaignMarkdown = '') {
    const seedString = item.day + (item.title || '');
    let hash = 0;
    for (let i = 0; i < seedString.length; i++) {
        hash = (hash << 5) - hash + seedString.charCodeAt(i);
        hash |= 0;
    }
    const flowId = Math.abs(hash) % 3;

    let structure;

    if (flowId === 0) {
        structure = `STRUCTURE — EDUCATIONAL BREAKDOWN
1. HOOK (1 bold line, pattern interrupt, under 12 words)
2. CONTEXT (2-3 short lines)
3. VALUE BREAKDOWN (Use bullet points only. Mix stat-based, consequence-based, and punchy bullets. Max 6 bullets.)
4. INSIGHT SHIFT (1-2 lines, perspective change)
5. BOLD DECLARATION (1 line, assertive. NOT a question.)
6. CTA (Single polarizing question. One ? max.)
7. HASHTAGS (3-5 professional)`;
    } else if (flowId === 1) {
        structure = `STRUCTURE — CONTRARIAN
1. HOOK (bold, "X is wrong" angle)
2. PROOF (6-8 short lines, concrete industry observations)
3. REFRAME (Bullet points showing alternative logic. Each 15+ words.)
4. BOLD DECLARATION (Assertive stance. NOT a question.)
5. CTA (Binary or polarizing question. One ? max.)
6. HASHTAGS (3-5 professional)`;
    } else {
        structure = `STRUCTURE — PERSONAL AUTHORITY
1. HOOK (Personal lesson or industry mistake)
2. HARD TRUTHS (8-12 punchy bullet points. Mix numbers and consequences.)
3. PIVOT (What changed + why it matters. 2-3 multi-sentence paragraphs.)
4. BOLD DECLARATION (Strong stance. NOT a question.)
5. CTA (Direct professional ask. One ? max.)
6. HASHTAGS (3-5 professional)`;
    }

    return `
${getBasePrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown)}

${structure}

[LINKEDIN RULES]
- TARGET LENGTH: 150-250 words (Standard), 250-350 words (Detailed). Total limit under 3,000 characters.
- First 2 lines MUST create a "read more" gap (mobile fold is ~140 chars).
- NO MARKDOWN HEADERS (#, ##). Use line breaks for spacing.
- No emojis. Bullet points (dots) only.
- Bold ONLY the first line (hook).
- One question mark MAXIMUM in the entire post (CTA only).
- Naturally include 2-3 industry keywords.
- Start EVERY paragraph with a DIFFERENT word.

[HOOK STYLE]
Hook must feel unfinished or self-interrupting:
"[TIME] years. [NUMBER] failed launches. One lesson nobody says out loud."
"I was wrong about this for a long time."
(Invent unique scenarios relevant to the campaign. Do NOT copy examples.)

[MANDATORY ELEMENTS]
- ONE mid-post parenthetical pattern break (a short, high-value insight or a relatable human observation about the topic - ensure this is unique and specific to the current post's context).
- Body ends with a bold declaration, NOT a question.

[OUTPUT FORMAT]
Output raw content directly. No labels, no meta text.
Double spacing between sections.
Every hashtag MUST start with # symbol.
    `;
}

// ─── INSTAGRAM PROMPT BUILDER ───────────────────────────────────────
export function buildInstagramPrompt(item, campaign, brand, dynamicFlags = [], brandMarkdown = '', campaignMarkdown = '') {
    const dayNum = parseInt(item.day?.match(/\d+/) || [0], 10);
    const flowId = dayNum % 3;

    let structure;
    if (flowId === 0) {
        structure = `STRUCTURE
* Hook (Visual/Emotional)
* Short story beats (3-6 words per line)
* Main Insight
* Clear CTA
* 5-15 relevant hashtags`;
    } else if (flowId === 1) {
        structure = `STRUCTURE
* Fact/Stat Hook
* Detailed Insight (bullet points for key info)
* Actionable CTA
* 5-15 relevant hashtags`;
    } else {
        structure = `STRUCTURE
* One-word hook
* Brief, punchy lesson
* Engaging question CTA
* 5-15 relevant hashtags`;
    }

    return `
${getBasePrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown)}

${structure}

[INSTAGRAM RULES]
- FIRST LINE (HOOK): 80-120 characters for pre-fold visibility.
- CAPTION LENGTH: 40-80 words (Standard), 100-150 words (Educational). Total limit 2,200 characters including hashtags.
- Include 5-8 emojis naturally based on EMOTION, not position.
- Use line breaks for readability (no blocks of text).
- CTA: Statement, not question ("Check out the link in bio!").
- 5-15 hashtags mandatory at end.

[OUTPUT FORMAT]
Start directly with the scroll-stopping first line.
No labels. No meta text. Include visual tags at end.

<image_prompt>...</image_prompt>
<video_prompt>...</video_prompt>
    `;
}

// ─── FACEBOOK PROMPT BUILDER ────────────────────────────────────────
export function buildFacebookPrompt(item, campaign, brand, dynamicFlags = [], brandMarkdown = '', campaignMarkdown = '') {
    return `
${getBasePrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown)}

STRUCTURE
* Story Intro (2-3 short lines)
* Reality Situation (2-3 short lines)
* Key Lesson (2-3 short lines)
* Clear CTA (Question or Link)
* 2-3 focused hashtags

[FACEBOOK RULES]
- TONE: Conversational and approachable. Talk like a friend.
- LENGTH: 40-80 words (Standard), 100-150 words (Detailed/Editorial). Front-load the value.
- CTA: Statement, not question ("Share this if it helps!").
- Hashtags: Exactly 2-3, each starting with '#'.

[OUTPUT FORMAT]
Start directly with the first line. No labels. No meta text.
Include visual tags at end.

<image_prompt>
A professional and engaging visual for Facebook.
Style: Clean, high-quality photography or modern digital illustration.
CRITICAL RULES:
1. NO TEXT: NEVER include text, words, or signs in the image.
2. CREATIVITY: Use visual metaphors for abstract concepts.
3. STRUCTURE: Include main subject, environment, lighting style, and camera style.
</image_prompt>

<video_prompt>
Hook (0-2s): [Immediate visual hook]
Flow: [2-3 story beats showing the value]
Outro: [Brand logo / Call to action overlay]
Pacing: Friendly and steady.
</video_prompt>
    `;
}

// ─── X (TWITTER) PROMPT BUILDER ──────────────────────────────────────
export function buildXPrompt(item, campaign, brand, dynamicFlags = [], brandMarkdown = '', campaignMarkdown = '') {
    const dayNum = parseInt(item.day?.match(/\d+/) || [0], 10);
    const flowId = dayNum % 3;

    let structure;
    if (flowId === 0) {
        structure = `STRUCTURE — THREAD (3-5 tweets)
- Tweet 1: High-impact hook + "A thread"
- Tweet 2: The Core Problem or Context
- Tweet 3: Analytical Breakdown (bullets)
- Tweet 4: Contrarian Insight
- Tweet 5: Conclusion + CTA`;
    } else if (flowId === 1) {
        structure = `STRUCTURE — SINGLE
* Scroll-stopping Hook
* Explainer Breakdown
* Powerful Insight
* CTA + 1-3 hashtags`;
    } else {
        structure = `STRUCTURE — CONTRARIAN
* Bold Contrarian statement
* Rebuttal/Evidence
* The "Why it matters"
* CTA + hashtags`;
    }

    return `
${getBasePrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown)}

${structure}

[X RULES]
- ALWAYS start with UPPERCASE letter.
- CHARACTER LIMIT: 150-250 chars (Single post, Max 280). 150-220 chars per tweet (Thread, Max 280/tweet).
- THREAD BURSTINESS: Each tweet must have different length/structure.
- One question mark maximum per post.
- CTA: Statement, not question.
- HASHTAGS: 2-3 mandatory. Each starting with '#'.
- Emojis: max 1 per post.

[OUTPUT FORMAT]
Output tweet/thread directly. Each tweet separated by double newline.
No labels. No meta text. Include visual tags at end.

<image_prompt>...</image_prompt>
<video_prompt>...</video_prompt>
    `;
}

// ─── BLOG PROMPT BUILDER ──────────────────────────────────────────
export function buildBlogPrompt(item, campaign, brand, dynamicFlags = [], brandMarkdown = '', campaignMarkdown = '') {
    const isSensitiveTopic = /health|medical|wellness|lifestyle|doctor|patient|clinical/i.test(item.title || '') ||
        /health|medical|wellness|lifestyle/i.test(campaign.description || '');

    return `
${isSensitiveTopic ? `[SENSITIVE TOPIC ADVISORY]
This topic touches on health/wellness. Tone: Professional, expert-led, helpful.
Focus on actionable insights. Avoid extreme claims. Focus on "Best Practices".
` : ''}

${getBasePrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown)}

[STRUCTURE — MANDATORY]
1. # H1: Authoritative, non-clickbait title (single # markdown).
2. Intro: Start with a specific operational observation. (80-120 words)
3. ## H2 Section 1: The Core Problem & Context (200-280 words, 2-3 paragraphs)
4. ## H2 Section 2: Practical Implementation Breakdown (220-300 words, 3-4 paragraphs)
5. ## H2 Section 3: Key Patterns & Trade-offs (200-280 words, 2-3 paragraphs)
6. ## Frequently Asked Questions (150-200 words)
   - Include 3 high-intent, natural search questions based on target reader queries (People Also Ask).
   - Format each question with a ### H3 heading followed by a direct, authoritative 2-3 sentence answer.
7. Conclusion: Definitive expert takeaway. (80-100 words)

[BLOG RULES]
- TARGET: 900-1200 words (market-standard scannable WordPress article; concise and practical, never exceed 1300 words).
- Do not include hashtags (#tag) anywhere in the article.
- Every H2 section MUST contain at least one specific number, timeframe, or percentage.
- No bullet points in Section 2. Use descriptive prose only.
- Every paragraph: 3-4 lines of clear, punchy analysis.
- Mention a specific technical trade-off per section.
- FAQ Section MUST answer realistic, high-intent reader questions with concise, actionable explanations.

[WP METADATA — AFTER ARTICLE DIVIDER]
Never place SEO labels, slugs, keywords, or WP Tags inside the article body.
At the end of the article body, output the exact divider line below followed by ONLY these 5 lines, in this order (internal WordPress SEO fields, never shown to readers):
────────────────────────────
SEO Meta Title: [compelling search title, max 60 characters]
SEO Meta Description: [search snippet summary, max 160 characters]
Primary Keyword: [one focus keyword phrase]
URL Slug: [slug-format]
WP Tags: [5-8 concise comma-separated WordPress tags, no # symbol]

[OUTPUT FORMAT]
Output raw markdown starting directly with # H1 title.
No intro text. No meta-commentary. Double spacing between paragraphs.
Include visual tags at the very end.

<image_prompt>...</image_prompt>
<video_prompt>...</video_prompt>
    `;
}

// ─── GENERIC/FALLBACK PROMPT BUILDER ────────────────────────────────
export function buildGenericPrompt(item, campaign, brand, dynamicFlags = [], brandMarkdown = '', campaignMarkdown = '') {
    return `
${getBasePrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown)}

STRUCTURE
- Hook: bold opinion, surprising stat, or weird question.
- Body: Talk TO the reader. Strong opinions. Real examples.
- CTA: Clear call to action with brand link: ${brand.website_url || ''}
- Start in the middle of the idea. Don't summarize at the end.

[OUTPUT FORMAT]
Output ONLY final content including mandatory visual tags.

<image_prompt>...</image_prompt>
<video_prompt>...</video_prompt>
    `;
}

// ─── LINKEDIN THOUGHT LEADERSHIP ARTICLE PROMPT ──────────────────────
export function buildLinkedInArticlePrompt(item, campaign, brand, dynamicFlags = [], brandMarkdown = '', campaignMarkdown = '') {
    return `
${getBasePrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown)}

[ARTICLE STRUCTURE — FOLLOW EXACTLY]

PART 1: HOOK (2-4 short paragraphs)
- Start with a strong insight or short story. NOT generic.
- Create curiosity and tension.

PART 2: THE REALITY CHECK (2-3 short paragraphs)
- Why the common "best practice" fails in production.
- Direct, no fluff. Paragraphs: 2-3 lines max.

PART 3: STRUCTURED BREAKDOWN (3-5 bold sections)
Each section: Bold heading in Title Case + 2-4 line explanation.

PART 4: ANALYSIS SECTION
Title: "What This Means for Founders" or similar.
3-5 numbered practical insights with specific, actionable explanations.

PART 5: STRATEGIC ENDING
"The Bottom Line" — strategic takeaway reinforcing the main argument.

[ARTICLE RULES]
- WORD COUNT: 800-1200 words (Standard), 1200-1500 words (Detailed/Editorial).
- ALL headings: bold, Title Case.
- Paragraphs: short (2-4 lines max). Heavy whitespace.
- No asterisks (*) for formatting.
- Tone: consultant explaining strategy to a peer.

[OUTPUT FORMAT]
Output article directly. No labels. No meta text.
Then on separate lines:
---
Suggested LinkedIn Article Title: [title]
Suggested Article Subtitle: [subtitle]

<image_prompt>...</image_prompt>
<video_prompt>...</video_prompt>
    `;
}

function sanitizeHistoricalHooks(historicalHooks = []) {
    const errorLikeHookPattern = /^(error|referenceerror|typeerror|syntaxerror|rangeerror)\b|is not defined|hasn'?t been defined|cannot (read|set) properties|generation failed/i;

    return (Array.isArray(historicalHooks) ? historicalHooks : [])
        .map((hook) => typeof hook === 'string' ? hook.trim() : '')
        .filter(Boolean)
        .map((hook) => hook.replace(/^[-*\d.)\s]+/, '').trim())
        .filter(Boolean)
        .filter((hook) => !errorLikeHookPattern.test(hook))
        .filter((hook, index, allHooks) => allHooks.indexOf(hook) === index)
        .slice(0, 5);
}

export function getTimeSystemContext() {
    const now = new Date();
    const utcDate = now.toISOString().slice(0, 10);
    let localDate = utcDate;
    let localTime = now.toISOString().slice(11, 16);

    try {
        localDate = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).format(now);
        localTime = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Kolkata',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
        }).format(now);
    } catch {
        // Intl may not support timeZone in minimal environments; UTC fallback above is fine.
    }

    const year = String(localDate).slice(0, 4) || String(now.getUTCFullYear());

    return `
[TIME CONTEXT: TEMPORAL AWARENESS]
Today is ${localDate} (${localTime} Asia/Kolkata).
- ABSOLUTE ANCHOR: You are currently in the year ${year}.
- OUTDATED CONTENT PREVENTION: Do NOT use years like 2024 or 2025 as "current" or "future".
- NATURAL INTEGRATION: Use "${year}" ONLY where it provides actual value (e.g., trend predictions). Do NOT repetitively inject the year into every title. Variety is prioritized.
`.trim();
}

function getPlatformMaxTokenCap(platformType = '') {
    const t = (platformType || '').toLowerCase();

    // Keep these ceilings well below provider context ceilings and within a
    // practical generation budget for content work. The previous config could
    // surface extremely large values (for example 64k), which OpenRouter may
    // reject when the account balance cannot cover the requested completion.
    if (t.includes('wordpress') || t.includes('blog')) return 4500;
    if (t.includes('linkedin-article')) return 5000;
    if (t.includes('linkedin')) return 2000;
    if (t.includes('x') || t.includes('twitter')) return 1500;
    if (t.includes('instagram') || t.includes('facebook')) return 1800;
    if (t.includes('tiktok') || t.includes('shorts') || t.includes('reels')) return 1800;
    return 2500;
}


// ─── MAIN PROMPT ROUTER ─────────────────────────────────────────────
export async function buildPostPrompt(item, campaign, brand, dynamicFlags = [], historicalHooks = [], logContext = {}) {
    const qualityFeedback = logContext.qualityFeedback;
    const previousContent = logContext.previousContent;
    const config = await getAIConfig();
    const platformType = (item.type || '').toLowerCase();
    const cleanedHistoricalHooks = sanitizeHistoricalHooks(historicalHooks);

    const includeHashtag = normalizePlatform(item?.platform || item?.type) !== PLATFORMS.BLOG;
    const brandMarkdown = await getBrandMarkdownContext(brand, { includeHashtag, includeForbiddenWords: false });
    const campaignMarkdown = await getCampaignMarkdownContext(campaign, brand);

    // VARIATION PROTECTION
    const negativeConstraints = cleanedHistoricalHooks.length > 0
        ? `\n[VARIATION PROTECTION] DO NOT use any of these hooks/openings (already used in this campaign):\n- ${cleanedHistoricalHooks.join('\n- ')}\n`
        : '';

    // SELF-CORRECTION FEEDBACK
    const selfCorrectionDirective = qualityFeedback
        ? `\n[SELF-CORRECTION TRIGGERED]
Your previous attempt failed quality validation.
FEEDBACK FROM EDITOR: "${qualityFeedback}"

PREVIOUS ATTEMPT (FOR REFERENCE):
"""
${previousContent}
"""

REFINEMENT GOAL: 
Rewrite the content while specifically addressing the feedback above. Ensure the new version is significantly improved and strictly adheres to all brand and platform guidelines.
\n`
        : '';

    let prompt;
    const normalizedPlatform = normalizePlatform(platformType);
    const requestedMaxTokens = config.maxTokens?.[platformType] || config.maxTokens?.[normalizedPlatform] || config.maxTokens?.default || 1000;
    const maxTokenCap = getPlatformMaxTokenCap(platformType);
    const maxTokens = Math.max(256, Math.min(Number(requestedMaxTokens) || 1000, maxTokenCap));

    if (platformType.includes('linkedin-article')) {
        prompt = buildLinkedInArticlePrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown);
    } else if (platformType.includes('linkedin')) {
        prompt = buildLinkedInPrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown);
    } else if (normalizedPlatform === PLATFORMS.BLOG || platformType.includes('blog')) {
        prompt = buildBlogPrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown);
    } else if (platformType.includes('instagram')) {
        prompt = buildInstagramPrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown);
    } else if (platformType.includes('facebook')) {
        prompt = buildFacebookPrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown);
    } else if (platformType.includes('tiktok') || platformType.includes('shorts') || platformType.includes('reels')) {
        prompt = buildGenericPrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown); // TikTok uses generic for now
    } else if (platformType.includes('x') || platformType.includes('twitter')) {
        prompt = buildXPrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown);
    } else {
        prompt = buildGenericPrompt(item, campaign, brand, dynamicFlags, brandMarkdown, campaignMarkdown);
    }

    // Build system message with cached brand context
    const { getBrandSystemContext } = await import('../rules/index_v2.js');
    const systemMessage = `${getBrandSystemContext(brand)}\n\n${getSystemMessage(platformType, brand)}\n\n${getTimeSystemContext()}`;

    // Headlines, buttons and size for the post's image come from this same call.
    const fullPrompt = selfCorrectionDirective + negativeConstraints + prompt + imageTextInstruction(platformType);

    // Token cost tracking
    const promptTokens = estimateTokens(fullPrompt);
    const systemTokens = estimateTokens(systemMessage);
    logger.info(`[TOKEN ESTIMATE] Platform: ${platformType} | System: ~${systemTokens} | Prompt: ~${promptTokens} | Total: ~${systemTokens + promptTokens}`);
    if (maxTokens !== requestedMaxTokens) {
        logger.warn(`[TOKEN LIMIT] Clamped maxTokens for ${platformType || 'generic'} from ${requestedMaxTokens} to ${maxTokens}`);
    }

    return {
        system: systemMessage,
        prompt: fullPrompt,
        // The image text comes after the post, so its room is added on top of the post's own limit.
        maxTokens: maxTokens + IMAGE_TEXT_TOKENS,
        platformType
    };
}
