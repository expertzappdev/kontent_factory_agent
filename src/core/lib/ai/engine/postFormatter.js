/**
 * Enforces platform-specific structural consistency, spacing, and rhythm.
 * Goal: Ensure content is viral-ready and highly readable.
 */

const unicodeBoldMap = {
    'a': '𝐚', 'b': '𝐛', 'c': '𝐜', 'd': '𝐝', 'e': '𝐞', 'f': '𝐟', 'g': '𝐠', 'h': '𝐡',
    'i': '𝐢', 'j': '𝐣', 'k': '𝐤', 'l': '𝐥', 'm': '𝐦', 'n': '𝐧', 'o': '𝐨', 'p': '𝐩',
    'q': '𝐪', 'r': '𝐫', 's': '𝐬', 't': '𝐭', 'u': '𝐮', 'v': '𝐯', 'w': '𝐰', 'x': '𝐱',
    'y': '𝐲', 'z': '𝐳',
    'A': '𝐀', 'B': '𝐁', 'C': '𝐂', 'D': '𝐃', 'E': '𝐄', 'F': '𝐅', 'G': '𝐆', 'H': '𝐇',
    'I': '𝐈', 'J': '𝐉', 'K': '𝐊', 'L': '𝐋', 'M': '𝐌', 'N': '𝐍', 'O': '𝐎', 'P': '𝐏',
    'Q': '𝐐', 'R': '𝐑', 'S': '𝐒', 'T': '𝐓', 'U': '𝐔', 'V': '𝐕', 'W': '𝐖', 'X': '𝐗',
    'Y': '𝐘', 'Z': '𝐙',
    '0': '𝟎', '1': '𝟏', '2': '𝟐', '3': '𝟑', '4': '𝟒',
    '5': '𝟓', '6': '𝟔', '7': '𝟕', '8': '𝟖', '9': '𝟗'
};

function toUnicodeBold(text) {
    return text.split('').map(char => unicodeBoldMap[char] || char).join('');
}

function stripLabels(text) {
    if (!text) return text;
    const labels = [
        /^Hook:\s*/mi,
        /^Body:\s*/mi,
        /^CTA:\s*/mi,
        /^Call to Action:\s*/mi,
        /^Intent:\s*/mi,
        /^Structure:\s*/mi,
        /^Visual Concept:\s*/mi,
    ];

    let cleaned = text;
    labels.forEach(label => {
        cleaned = cleaned.replace(label, '');
    });

    cleaned = cleaned.replace(/^\*\*.*?\*\*:\s*/mi, '');
    return cleaned.trim();
}

import { AI_BANNED_WORDS } from './rules/index_v2.js';
import { stripSeoMetadataLines } from '../../utils/markdown.js';

// Phrases with a plain equivalent.
const REPLACEMENTS = [
    [/\bdive into\b/gi, 'explore'],
    [/\bdive in\b/gi, 'check out'],
    [/\bdive deep(er)?\b/gi, 'look closer'],
    [/\bhot potato\b/gi, 'debated topic'],
    [/\bgame[- ]changer\b/gi, 'shift'],
    [/\bskyrocketed\b/gi, 'surged'],
    [/\bskyrocketing\b/gi, 'surging'],
    [/\bskyrocket(s?)\b/gi, 'surge$1'],
    [/\bcutting[- ]edge\b/gi, 'modern'],
    [/\bfolks\b/gi, 'people'],
    [/\bdelve\b/gi, 'explore'],
    [/\bunleashed\b/gi, 'released'],
    [/\bunleashing\b/gi, 'releasing'],
    [/\bunleash(es)?\b/gi, (match) => (/es$/i.test(match) ? 'releases' : 'release')],
    [/\bever-?evolving\b/gi, 'changing'],
    [/\bgroundbreaking\b/gi, 'notable'],
    [/\bin today's\b/gi, 'in the current'],
    [/\bthe landscape\b/gi, 'the space'],
    [/\baligns with\b/gi, 'matches'],
    [/\bmeticulous\b/gi, 'thorough'],
    [/\bunderscores\b/gi, 'highlights'],
    [/\bharnessed\b/gi, 'used'],
    [/\bharnessing\b/gi, 'using'],
    [/\bharness(es)?\b/gi, (match) => (/es$/i.test(match) ? 'uses' : 'use')],
    [/\bguesswork\b/gi, 'uncertainty'],
    [/\bshining example\b/gi, 'clear example'],
    [/\bbeacon of\b/gi, 'symbol of'],
];
// Whole remarks that add nothing, with their punctuation.
const EMPTY_REMARKS = /\b(?:buckle up|read that again|let that sink in)\b[.!:,]*[ \t]*/gi;
// Openers that can go without breaking the sentence: "Notably, sales rose" becomes "Sales rose".
const EMPTY_OPENERS = new RegExp(
    `(^|[.!?][ \\t]+)(?:(?:${[...AI_BANNED_WORDS, 'Ultimately', 'In conclusion', 'In summary', 'To summarize', 'Needless to say'].join('|')}),`
    + `|it(?:'s| is) (?:worth noting|important to (?:note|remember))(?: that)?,?)[ \\t]+(\\p{L})`, 'gimu');

const matchCase = (match, replacement) => (/^\p{Lu}/u.test(match) ? replacement[0].toUpperCase() + replacement.slice(1) : replacement);

/**
 * KontentGro deletes every banned word here, and a person repairs the sentence. Nobody does that in this app, and
 * "Reminders prevent missed visits" became "Reminders missed visits". So a word is replaced, or removed only where the
 * sentence stays whole. Any other banned word stays and still costs points in runLocalHeuristics.
 */
function scrubBannedWords(text) {
    if (!text) return text;
    let cleaned = text.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");
    for (const [pattern, replacement] of REPLACEMENTS) {
        cleaned = cleaned.replace(pattern, (match, group = '') => matchCase(match, typeof replacement === 'function' ? replacement(match) : replacement.replace('$1', group)));
    }
    cleaned = cleaned.replace(EMPTY_REMARKS, '').replace(EMPTY_OPENERS, (_, before, letter) => before + letter.toUpperCase());
    return cleaned.replace(/  +/g, ' ').replace(/^ +/gm, '').trim();
}

const HASHTAG_TOKEN_PATTERN = '#[A-Za-z0-9_]*[A-Za-z_][A-Za-z0-9_]*';
const HASHTAG_ONLY_LINE_RE = new RegExp(
    `^\\s*(?:${HASHTAG_TOKEN_PATTERN})(?:[\\s,]+${HASHTAG_TOKEN_PATTERN})*\\s*$`
);
const TRAILING_HASHTAG_CLUSTER_RE = new RegExp(`(?:\\s+${HASHTAG_TOKEN_PATTERN})+\\s*$`);
const MARKDOWN_HEADING_RE = /^\s*#{1,6}(?:\s|$)/;

/**
 * Strips standalone hashtag lines and trailing hashtag clusters from blog/WordPress content
 * while preserving markdown headings, URLs, inline/fenced code, and HTML entities.
 */
export function stripHashtagsForBlog(text) {
    if (typeof text !== 'string' || !text) return '';

    const lines = text.split('\n');
    const cleanedLines = [];
    let activeFence = null;

    for (const line of lines) {
        const fenceMatch = line.match(/^\s*(```+|~~~+)/);
        if (fenceMatch) {
            const marker = fenceMatch[1][0];
            if (!activeFence) activeFence = marker;
            else if (activeFence === marker) activeFence = null;
            cleanedLines.push(line);
            continue;
        }
        if (activeFence || MARKDOWN_HEADING_RE.test(line)) {
            cleanedLines.push(line);
            continue;
        }

        const inlineCodes = [];
        const masked = line.replace(/`[^`\r\n]+`/g, (span) => {
            const token = `\uE000INLINE_${inlineCodes.length}\uE001`;
            inlineCodes.push(span);
            return token;
        });

        if (HASHTAG_ONLY_LINE_RE.test(masked)) {
            continue;
        }

        const stripped = masked.replace(TRAILING_HASHTAG_CLUSTER_RE, '').replace(/[ \t]+$/, '');
        cleanedLines.push(
            stripped.replace(/\uE000INLINE_(\d+)\uE001/g, (_, idx) => inlineCodes[Number(idx)] ?? '')
        );
    }

    return cleanedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function formatForPlatform(text, platform = 'linkedin') {
    if (!text) return text;

    let formatted = stripLabels(text);
    formatted = scrubBannedWords(formatted); // Scrub BEFORE platform-specific formatting (like bolding)
    
    const plat = (typeof platform === 'string' ? platform : 'linkedin').toLowerCase();

    // Handle metadata separator
    const separator = "────────────────────────────";
    if (formatted.includes(separator)) {
        const parts = formatted.split(separator);
        const contentPart = stripLabels(parts[0]);
        const metadataPart = parts.slice(1).join(separator).trim();
        formatted = `${contentPart}\n\n${separator}\n\n${metadataPart}`;
    }

    // Global cleanup
    const isWordPressOrBlog = plat.includes('blog') || plat.includes('wordpress');
    const isBlog = isWordPressOrBlog || plat.includes('linkedin-article');

    if (!isBlog) {
        formatted = formatted.replace(/\*\*/g, '');
        formatted = formatted.replace(/\*/g, '');
        formatted = formatted.replace(/^#+\s*/gm, '');
    }

    formatted = formatted.replace(/\n{3,}/g, '\n\n');
    formatted = formatted.replace(/^[•\-]\s*|^\*(?!\*)\s*/gm, '• ');

    // Platform-specific logic
    const switchPlatform = isWordPressOrBlog ? 'blog' : plat;
    switch (switchPlatform) {
        case 'linkedin':
        case 'linkedin-article': {
            const lines = formatted.split('\n');
            if (lines.length > 0) {
                let hook = lines[0].replace(/\*\*/g, '').replace(/\*/g, '').trim();
                if (!/[\u{1D400}-\u{1D7FF}]/u.test(hook)) {
                    lines[0] = toUnicodeBold(hook);
                } else {
                    lines[0] = hook;
                }
            }
            // LinkedIn wraps long lines itself. A break added here would show up in the published post.
            formatted = lines.join('\n');

            // Fix missing # prefix on LinkedIn hashtags
            const liLines = formatted.split('\n').filter(l => l.trim());
            const lastLiLine = liLines[liLines.length - 1]?.trim() || '';
            if (lastLiLine && /[A-Z]/.test(lastLiLine)) {
                const fixedLast = lastLiLine.replace(
                    /(?<![#\w])\b([A-Z][a-zA-Z0-9]{2,})\b/g,
                    (match) => {
                        if (/^[A-Z][a-z]+[A-Z]/.test(match) || lastLiLine.includes('#')) {
                            return `#${match}`;
                        }
                        return match;
                    }
                );
                const cleanedLast = fixedLast.replace(/#{2,}/g, '#');
                formatted = formatted.replace(lastLiLine, cleanedLast);
            }
            break;
        }

        case 'instagram':
        case 'facebook':
            formatted = formatted.replace(/\n{2,}/g, '\n\n');
            if (!formatted.includes('#')) {
                formatted += '\n\n#growth #startup #marketing';
            }
            formatted = formatted.replace(
                /(?<![\w#])(\b[A-Za-z][A-Za-z0-9]+\b)(?=\s+#|\s*$)/gm,
                (match) => {
                    const line = formatted.split('\n').find(l => l.includes(match));
                    if (
                        line && line.includes('#') &&
                        !line.trim().startsWith('#') &&
                        match === match.trim() &&
                        /^[A-Z]/.test(match)
                    ) {
                        return `#${match}`;
                    }
                    return match;
                }
            );
            break;

        case 'x':
        case 'twitter': {
            formatted = formatted
                .split('\n')
                .filter(l => l.trim().length > 0)
                .join('\n\n');

            const xHashtagMatch = formatted.match(/((?:#\w+\s*)+)\s*$/);
            const xHashtags = xHashtagMatch ? xHashtagMatch[0].trim() : '';
            let xMainContent = xHashtags
                ? formatted.slice(0, formatted.lastIndexOf(xHashtags)).trim()
                : formatted;

            const xMaxMain = 280 - (xHashtags ? xHashtags.length + 2 : 0);

            if (xMainContent.length > xMaxMain) {
                const sentEnd = xMainContent.lastIndexOf('.', xMaxMain);
                const questEnd = xMainContent.lastIndexOf('?', xMaxMain);
                const exclEnd = xMainContent.lastIndexOf('!', xMaxMain);
                const bestEnd = Math.max(sentEnd, questEnd, exclEnd);

                if (bestEnd > xMaxMain * 0.4) {
                    xMainContent = xMainContent.slice(0, bestEnd + 1).trim();
                } else {
                    const wordEnd = xMainContent.lastIndexOf(' ', xMaxMain);
                    xMainContent = xMainContent.slice(
                        0, wordEnd > 60 ? wordEnd : xMaxMain
                    ).trim();
                }
            }

            formatted = xHashtags ? `${xMainContent}\n\n${xHashtags}` : xMainContent;
            if (!formatted.includes('#')) {
                formatted += '\n\n#tech #innovation';
            }
            break;
        }

        case 'blog':
            formatted = stripSeoMetadataLines(formatted);
            formatted = stripHashtagsForBlog(formatted);
            // Paragraphs stay whole: WordPress turns every line break inside one into a <br>.
            formatted = formatted.replace(/\n{2,}/g, '\n\n');
            break;

        case 'tiktok':
        case 'reels':
        case 'shorts':
            formatted = formatted.replace(/\n{2,}/g, '\n\n');
            break;
    }

    return formatted.trim();
}

/**
 * Validates that formatting meets minimum standards.
 */
export function validateFormatting(text, platform = 'generic') {
    const lines = text.split('\n');
    const plat = (typeof platform === 'string' ? platform : 'generic').toLowerCase();
    const isBlog = plat.includes('blog') || plat.includes('wordpress') || plat.includes('article');
    const wordCount = text.trim().split(/\s+/).length;

    const hasLineBreaks = lines.length > 2;

    // Blog has longer lines — use higher threshold for dense technical prose
    const maxLineLength = isBlog ? 500 : 150;
    const hasLongLines = lines.some(l => l.length > maxLineLength);

    const hasCTA = /(comment|dm|share|let me know|what do you think|click the link|check the bio|link in bio|see how we build|averybit)/i
        .test(text);

    // Tiered minimums: We only fail formatting if it's critically short
    const blogTooShort = isBlog && wordCount < 601;
    const linkedinTooShort = plat.includes('linkedin') && wordCount < 401;

    const isValid = hasLineBreaks && !hasLongLines && !blogTooShort && !linkedinTooShort;

    const score =
        (hasLineBreaks ? 40 : 0) +
        (hasCTA ? 30 : 0) +
        (!hasLongLines ? 10 : 0) +
        (!blogTooShort ? 10 : 0) +
        (!linkedinTooShort ? 10 : 0);

    let feedback = '';
    if (!hasLineBreaks) feedback = "Missing line breaks for readability.";
    else if (hasLongLines) feedback = "Lines are too long for mobile.";
    else if (blogTooShort) feedback = `Blog critically short: ${wordCount} words (min 600 failure threshold).`;
    else if (linkedinTooShort) feedback = `LinkedIn critically short: ${wordCount} words (min 400 failure threshold).`;

    return { isValid, score, feedback };
}

/**
 * Perform a micro-cleanup of text to remove trivial artifacts.
 * Prevents false negatives in heuristics from raw AI formatting.
 */
export function microCleanup(text) {
    if (!text) return '';
    let cleaned = text;

    // 1. Collapse multiple spaces and horizontal whitespace
    cleaned = cleaned.replace(/[ \t]{2,}/g, ' ');

    // 2. Remove accidental double punctuation (except ellipses)
    cleaned = cleaned.replace(/!!+/g, '!');
    cleaned = cleaned.replace(/\?\?+/g, '?');
    cleaned = cleaned.replace(/,,+/g, ',');
    
    // 3. Normalize quotes (curly to straight)
    cleaned = cleaned.replace(/[\u201C\u201D]/g, '"');
    cleaned = cleaned.replace(/[\u2018\u2019]/g, "'");

    // 4. Remove double dots (common AI artifact)
    cleaned = cleaned.replace(/\.\.(?!\.)/g, '.');

    return cleaned.trim();
}