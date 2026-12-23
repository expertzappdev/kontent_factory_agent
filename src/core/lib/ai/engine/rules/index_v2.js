import { brandRuleItems, isInDescription, sellsToBusinesses } from '../../../campaign-fields.js';

// ─── SHARED WRITING VOICE RULES ─────────────────────────────────
// L1 layer: Style guidance only. Enforcement is in postFormatter (L2).
// Detection is in post_processor_v2 heuristics (L3).
export function getAntiAIRules(language = 'English', dynamicFlags = [], isPlanningPhase = false, platformType = '', forbiddenWords = '') {
    const safeLanguage = language || 'English';
    const currentYear = new Date().getFullYear();

    if (isPlanningPhase) {
        return `
[PLANNING PHASE - TEMPORAL RULES]
- Be concise and structured.
- ABSOLUTE YEAR: Use ${currentYear} for all year-specific titles or strategies.
- FORBIDDEN: NEVER mention 2024 or 2025 unless explicitly asked.
        `.trim();
    }

    const safeBannedWords = (platformType.includes('blog') || platformType.includes('wordpress')) ? AI_BANNED_WORDS_BLOG : AI_BANNED_WORDS;

    return `
[WRITING VOICE — CRITICAL]
Write like an experienced operator sharing real lessons from the field.
Use real examples, specific data points, and concrete scenarios.
Vary sentence length — mix 5-word punches with 25-word analytical depth.
Prefer natural conversational tone. Use contractions always.
Avoid generic summaries and "AI-isms".

[TEMPORAL INTEGRITY — MANDATORY]
- You are in the year ${currentYear}.
- SEO/CONTENT ANCHOR: All "modern", "latest", or "upcoming" tactics must refer to ${currentYear}.
- STRICT BAN: Do NOT reference 2024 or 2025 as the current or upcoming year.

[LANGUAGE]
- Write in ${safeLanguage} ONLY.

${dynamicFlags.length > 0 ? `
[AVOID THESE SPECIFIC PATTERNS]
${dynamicFlags.map(f => `- ${f.pattern}`).join('\n')}
` : ''}

[ANTI-ROBOTIC CONSTRAINTS — MANDATORY]
- RHETORICAL QUESTIONS: Limit to exactly ONE question per post (max). Use it for the CTA only.
- KEYWORD REPETITION: Do NOT repeat technical keywords (e.g., "cloud", "data", "tech") more than 4 times in the entire piece. Use synonyms or pronouns.
- SENTENCE VARIETY: Ban uniform pacing. Mix 3-word fragments with 20-word analytical sentences. 
- NO AI LIST-STYLE BOLDING: Do NOT bold every item in a list. Use plain text or unique symbols.
- NO META-COMMENTARY: Do NOT say "In this article," "Here is," or "In conclusion." Start with the value.
- FORBIDDEN STYLE: Avoid the "Rule of Three" (e.g., "X, Y, and Z") as a grouping pattern.
- EM-DASH LIMIT: Avoid em-dashes (—) or double hyphens (--). Maximum ONE per post. Prefer commas, colons, or clean sentence stops.
- NO PASSIVE HEDGING STACKS: Avoid timid disclaimers like "It is worth noting that," "While it's important to recognize," or "Needless to say." State claims with conviction.

[FORBIDDEN WORDS & CLICHES — DO NOT USE]
- BANNED WORDS: ${safeBannedWords.slice(0, 30).join(', ')}... (Avoid corporate fluff)
- BANNED CLICHES: ${AI_CLICHES.slice(0, 15).join(', ')}... (Avoid AI-isms)
${forbiddenWords ? `
- BRAND FORBIDDEN: ${forbiddenWords}
` : ''}

CRITICAL: Output ONLY the requested content. No "Here is..." or meta-commentary.
`;
}


/** The brand's voice: the tones picked on the brand, or its older free-text tone. */
export function brandVoice(brand = {}) {
    const picked = brandRuleItems(brand?.allowed_tones);
    if (picked.length) return picked.join(', ');
    return String(brand?.tones || '').trim();
}

export function resolveTone(campaign, brand = {}) {
    if (campaign?.tone && campaign.tone !== 'Default Brand Tone') {
        return campaign.tone;
    }
    return brandVoice(brand) || 'Professional';
}

const filled = (value) => {
    const text = Array.isArray(value) ? value.join(', ') : String(value ?? '').trim();
    return text && !/^(n\/a|none|null|undefined|\[\])$/i.test(text) ? text : '';
};

// One "Label: value" line per filled field; empty fields are left out instead of printed as N/A.
const lines = (pairs) => pairs.filter(([, value]) => filled(value)).map(([label, value]) => `${label}: ${filled(value)}`).join('\n');
const section = (title, body) => (body ? `[${title}]\n${body}` : '');

function parsedList(value) {
    if (Array.isArray(value)) return value;
    try {
        const parsed = JSON.parse(value || '[]');
        return Array.isArray(parsed) ? parsed : brandRuleItems(value);
    } catch {
        return brandRuleItems(value);
    }
}

/**
 * The brand as the writer and planners see it, built from the brand's current fields every time.
 * `includeForbiddenWords: false` when the caller already passes them through the anti-AI rules.
 */
export function getBrandContext(brand, { includeHashtag = true, includeForbiddenWords = true } = {}) {
    if (!brand) return '';
    const competitors = Array.isArray(brand.competitors)
        ? brand.competitors.map((entry) => (typeof entry === 'object' && entry ? entry.name : entry)).filter(Boolean)
        : parsedList(brand.competitors);
    const mission = filled(brand.mission_statement);
    const description = filled(brand.description);

    return [
        section('BRAND IDENTITY', lines([
            ['Name', brand.name || 'Unknown Brand'],
            ['Industry', brand.industry],
            ['Tagline', brand.tagline && `${brand.tagline} (the brand's own words; quote it exactly or not at all)`],
            ['Description', description],
            ['Mission', mission && mission !== description ? mission : ''],
            ['Target Audience', brand.target_audience],
            ['Voice', brandVoice(brand)],
            ['Website', brand.website_url],
            ['Aesthetic', brand.visual_style],
            ['Typography', filled(brand.font) && `${brand.font}${filled(brand.secondary_font) ? ` (secondary: ${brand.secondary_font})` : ''}`],
        ])),
        section('COMPETITORS', filled(competitors) ? `Direct competitors: ${filled(competitors)}` : ''),
        section('BRAND RULES — APPLY TO EVERY POST', [
            includeHashtag && filled(brand.default_hashtag) ? `MANDATORY HASHTAG: You MUST include exactly the hashtag "${brand.default_hashtag}" at the very end of your output.` : '',
            filled(brand.dos) && `DO: ${filled(brand.dos)}`,
            filled(brand.donts) && `DON'T: ${filled(brand.donts)}`,
            filled(brand.compliance) && `COMPLIANCE: ${filled(brand.compliance)}`,
            includeForbiddenWords && filled(brand.forbidden_words) && `FORBIDDEN WORDS (NEVER USE): ${filled(brand.forbidden_words)}`,
        ].filter(Boolean).join('\n')),
    ].filter(Boolean).join('\n\n');
}

/** Short brand identity for the system message. The full brand context is in the prompt. */
export function getBrandSystemContext(brand) {
    const brandName = brand?.name ?? 'the brand';
    const industry = brand?.industry || 'General';
    return `You are the lead ghostwriter for ${brandName} (${industry}). Write in the brand's voice: ${brandVoice(brand) || 'Professional'}.`;
}

export function getCampaignContext(campaign, brand = {}, promptLogic = '') {
    if (!campaign) return '';
    const perceptionGoals = parsedList(campaign.perception_goals);
    const businessSizes = parsedList(campaign.business_size);
    const buyerStage = Array.isArray(campaign.buyer_stage) ? campaign.buyer_stage : parsedList(campaign.buyer_stage);
    const showGoal = campaign.campaign_goal && !isInDescription(campaign.description, campaign.campaign_goal);
    const showOutcome = campaign.primary_outcome && !isInDescription(campaign.description, campaign.primary_outcome);
    const ages = campaign.min_age || campaign.max_age ? `${campaign.min_age || 18} to ${campaign.max_age || 65}` : '';

    return [
        section('THE BRIEF', lines([
            ['Campaign Name', campaign.name],
            ['Objective', campaign.objective],
            ['Description', campaign.description],
            ['Campaign Goal', showGoal ? campaign.campaign_goal : ''],
            ['Primary Outcome Goal', showOutcome ? campaign.primary_outcome : ''],
            ['Primary CTA', campaign.primary_cta],
            ['Tone of Voice', resolveTone(campaign, brand)],
            ['Language', `${campaign.language || 'English'} (MANDATORY: Write EVERYTHING in this language)`],
            ['Funnel Stage / Buyer Journey Alignment', buyerStage],
            ['Perception Goals (how people should see the brand)', perceptionGoals],
        ])),
        section('TARGET AUDIENCE', lines([
            ['Ideal Customer', campaign.audience_description || campaign.audience],
            ['Audience Type', campaign.audience_type],
            ['Offering Type', campaign.offering_type],
            ['Business Size of Customer', sellsToBusinesses(campaign.audience_type) ? businessSizes : ''],
            ['Decision Maker', sellsToBusinesses(campaign.audience_type) ? campaign.decision_maker : ''],
            ['Age Range', ages],
            ['Geography/Location', campaign.target_location],
        ])),
        section('CAMPAIGN RULES — IN ADDITION TO THE BRAND RULES', lines([
            ['Off-limit Topics', campaign.off_limit_topics],
            ['Claim Restrictions', campaign.claim_restrictions],
            ['Tone/Styles to Avoid', campaign.tone_avoid],
            ['Competitor Handling', campaign.competitor_handling],
            ['Sensitive Audience Considerations', campaign.sensitive_audience],
            ['Mandatory Inclusions', campaign.mandatory_inclusions],
        ])),
        filled(campaign.custom_instructions) ? `STRICT BOSS INSTRUCTIONS: ${filled(campaign.custom_instructions)}` : '',
        promptLogic ? `STYLE GUIDANCE (MANDATORY): ${promptLogic}` : '',
    ].filter(Boolean).join('\n\n');
}

export function getDMConversionRules(brand, campaign) {
    if (!campaign.enable_dm_cta) return '';
    const keyword = (campaign.dm_keyword || 'BUILD').toUpperCase();
    return `
        [DM CONVERSION RULE — MANDATORY]
        At the very end of the content (after ALL other sections, hashtags, and SEO block),
        add exactly ONE DM CTA. This must feel organic — NOT promotional.

        LinkedIn Post CTA:
        > End with: "Comment '${keyword}' below — I'll personally DM you the full breakdown."
        > Place this AFTER hashtags, on its own line.

        X Thread (last tweet ONLY):
        > End the final tweet with: "DM me '${keyword}' and I'll send the complete framework your way."
        > Do NOT add this to middle tweets.

        Blog Article (final paragraph ONLY):
        > After the brand CTA link, add one natural closing line:
        > "If you're working through this decision — feel free to reach out directly."

        STRICT RULES:
        - Place only at the very end. NEVER mid-content.
        - Match the platform tone (casual for X, professional for Blog/LinkedIn).
        - The DM keyword '${keyword}' MUST appear in the LinkedIn and X CTA.
        - Do NOT repeat this more than once in the entire piece.
        - Do NOT use phrases like "DM us" or "contact us" — make it personal.
    `;
}

export function getGlobalFormattingRules(platformType = '') {
    const allowsEmojis = platformType.includes('x') || platformType.includes('facebook') || platformType.includes('tiktok') || platformType.includes('instagram');
    const isInstagram = platformType.includes('instagram');

    return `
    [GLOBAL FORMATTING — NON-NEGOTIABLE]
    - EMOJIS: ${isInstagram ? 'You MUST include a minimum of 5 emojis (see platform-specific distribution rules).' : (allowsEmojis ? 'Use emojis SPARINGLY (1-2 max) as per platform requirements.' : 'BAN all emojis. Do not use a single emoji in the content.')}
    - SYMBOLS: ${allowsEmojis ? 'Use high-impact symbols.' : 'Avoid generic AI symbols like sparkle or rocket.'}
    - PUNCTUATION: Use natural punctuation. Avoid repetitive exclamation marks.
    `;
}

export function getSystemMessage(platformType, brand = {}) {
    if (platformType.includes('linkedin-article')) {
        return `You are a Senior Strategic Advisor and Industry Expert with 15+ years of experience. You provide deep, analytical insights for leaders who value pragmatism over hype. Your tone is authoritative, professional, and deeply grounded in what actually works in high-stakes production environments.`;
    }
    if (platformType.includes('linkedin')) {
        const isOrg = brand?.linkedin_account_type === 'organization';
        if (isOrg) {
            return `You are the official voice of ${brand?.name || 'the company'} on LinkedIn. You write with corporate authority, strategic depth, and industry leadership. Your tone is professional, insightful, and focused on organizational excellence. You represent the brand's collective expertise and values.`;
        }
        return `You are a practitioner-operator sharing high-value strategic insights on your personal LinkedIn profile. You cut through the noise with direct, evidence-based analysis. You write like you're advising a peer on a critical implementation. You are opinionated, professional, and always base your advice on real-world patterns.`;
    }
    if (platformType.includes('blog') || platformType.includes('wordpress')) {
        return `You are a Senior Strategic Advisor sharing deep practitioner insights. You value technical depth, operational efficiency, and what actually works in production. Your style is direct, expert-led, and authoritative. Use "I" and "We" to share strategic perspectives grounded in experience.

        MANDATORY WRITING STYLE:
        - Hook: Start with a specific operational observation or practical insight.
        - Prose: Write with "Voice Density". No fluff. Every sentence carries weight.
        - Rhythm: Mix short, punchy statements with detailed technical deep-dives.`;
    }
    if (platformType.includes('x') || platformType.includes('twitter')) {
        return `You are a high-energy industry insider who communicates with infectious momentum. You treat every update as a major milestone. You are fast-paced, optimistic, and use short, punchy fragments to build excitement.`;
    }
    if (platformType.includes('facebook')) {
        return `You are a community-focused storyteller for ${brand?.name || 'the brand'}. You write for families, professionals, and locals who value connection and authentic brand stories. Your tone is warm, helpful, and community-driven.`;
    }
    if (platformType.includes('tiktok') || platformType.includes('youtube shorts') || platformType.includes('reels')) {
        return `You are a viral content creator who understands retention engineering. You know how to stop the scroll in less than a second. You speak the language of trends but keep the brand's authority intact.`;
    }
    if (platformType.includes('instagram')) {
        return `You are a visual storyteller for ${brand?.name || 'the brand'}. You focus on high-quality visuals and engaging, relatable captions. You write for an audience that values aesthetic consistency and authentic human moments.`;
    }
    return `You are a senior practitioner with a specific, direct point of view. You write to communicate ideas, not to please an algorithm. Your writing has human friction — uses contractions, has style, and carries the weight of real experience.`;
}

export const AI_BANNED_WORDS = [
    'Unlock', 'Unleash', 'Elevate', 'Revolutionize', 'Delve', 'Embark', 'Tapestry', 'Game-changer',
    'Harness', 'Leverage', 'Streamline', 'Seamless', 'Cutting-edge', 'Robust', 'Innovative',
    'Landscape', 'Paradigm', 'Synergy', 'Holistic', 'Empower', 'Foster', 'Navigate', 'Realm',
    'Pivotal', 'Comprehensive', 'Facilitate', 'Utilize', 'Implement', 'Optimize', 'Enhance',
    'Additionally', 'Furthermore', 'Moreover', 'Consequently', 'Underscores', 'Showcasing',
    'Vibrant', 'Bustling', 'Spearhead', 'Multifaceted', 'Nuanced', 'Unprecedented',
    'Megaphone', 'Whispering crowd', 'Guesswork', 'Blindfold',
    'Needle in a haystack', 'Golden nuggets', 'Taste test', 'Silver platter',
    'Buzzword', 'Mind-reader', 'Frenemies', 'Sweet spot', 'Confetti', 'Fluff', 'Secret weapon',
    'Testament', 'Transformative', 'Groundbreaking', 'Symbolizing', 'Reflecting', 'Vital',
    'Paving the way', 'Ever-evolving', 'In the realm of', 'Think of it as', 'A deep dive',
    'Crucial', 'Essential', 'Look no further', 'In this article', 'Effectively', 'Meticulous',
    'Hazardous', 'Jeopardize', 'Measures', 'Reduce', 'Thoroughly', 'Sequence', 'Prevent',
    'In short', 'To be clear', 'Understandably', 'Ideally', 'Notably', 'Interestingly',
    'Aligns', 'Spearheading', 'Paradigm shift', 'Seamlessly'
];

export const AI_BANNED_WORDS_BLOG = AI_BANNED_WORDS.filter(w =>
    !['Implement', 'Optimize', 'Strategies', 'Enhance', 'Facilitate', 'Measures', 'Reduce', 'Prevent', 'Thoroughly', 'Sequence', 'Programs'].includes(w)
);

export const AI_CLICHES = [
    "In today's", "In the ever-evolving", "Navigating the complexities", "In conclusion",
    "To summarize", "Ultimately,", "Moreover,", "Let's dive", "Let's explore",
    "Alright, enough", "Here's the deal", "Ready to", "Not just for", "Surprising? Not at all",
    "Ever been", "Imagine playing", "Picture this", "In a world where", "It's no secret that",
    "At the end of the day", "Think outside the box", "Stands as", "Serves as",
    "Represents a", "Marks a", "Pivotal role", "Deeply rooted", "Evolving landscape",
    "Focal point", "Indelible mark", "Setting the stage", "Underscores the importance",
    "Testament to the", "Unlock your potential", "Game-changing", "Double-edged sword", "Silver bullet",
    "Let's not kid ourselves", "Kiss of death", "Look no further",
    "It's worth noting", "It is worth noting", "It's important to remember", "It is important to remember",
    "While it's true that", "While it is true that", "Needless to say",
    "Nobody is talking about this", "Read that again", "I'll let you in on a secret", "Let that sink in",
    "Masterclass in", "Beacon of", "Shining example",
    "Weathering the storm", "Navigating the waters", "Uncharted territory"
];

// The brand.md / campaign.md snapshot saved when a brand or campaign is created (also kept in markdown_profile /
// markdown_brief). It is never updated, so it is not given to the writer. Text an admin wrote in its place is.
const AUTO_SNAPSHOT = /^\s*#\s*(?:Brand|Campaign):[^\n]*\n+\s*>\s*Auto-generated (?:brand profile|campaign brief)/i;
export function adminNotes(markdown) {
    const text = filled(markdown);
    return text && !AUTO_SNAPSHOT.test(text) ? text : '';
}

/** The brand for the post writer: always built from the brand's current fields, so edits reach the next post. */
export async function getBrandMarkdownContext(brand, options = {}) {
    if (!brand) return '';
    const live = getBrandContext(brand, options);
    const notes = adminNotes(brand.markdown_profile);
    return notes ? `${live}\n\n[ADMIN NOTES ON THE BRAND]\n${notes}` : live;
}

/** The campaign for the post writer, built from its current fields. */
export async function getCampaignMarkdownContext(campaign, brand = {}) {
    if (!campaign) return '';
    const live = getCampaignContext(campaign, brand);
    const notes = adminNotes(campaign.markdown_brief);
    return notes ? `${live}\n\n[ADMIN NOTES ON THE CAMPAIGN]\n${notes}` : live;
}
