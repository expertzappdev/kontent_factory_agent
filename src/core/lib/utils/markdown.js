/**
 * Utility for handling Markdown in social media and blog posts.
 */

/**
 * Strips Markdown tags to produce clean plain text for platforms like LinkedIn, X, and Meta.
 * @param {string} text - The markdown text to strip.
 * @returns {string} Clean plain text.
 */
export function stripMarkdown(text) {
    if (!text) return "";

    return text
        // Remove bold/italic markers
        .replace(/\*\*\*(.*?)\*\*\*/g, '$1')
        .replace(/\*\*(.*?)\*\*/g, '$1')
        .replace(/__(.*?)__/g, '$1')
        .replace(/\*(.*?)\*/g, '$1')
        .replace(/_(.*?)_/g, '$1')
        // Remove headers
        .replace(/^#+\s+(.*)$/gm, '$1')
        // Remove blockquotes (keep content, remove indicator)
        .replace(/^>\s+(.*)$/gm, '$1')
        // Remove inline code
        .replace(/`(.*?)`/g, '$1')
        // Convert links: [text](url) -> text (url)
        .replace(/\[(.*?)\]\((.*?)\)/g, '$1 ($2)')
        // Clean up excessive whitespace
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/**
 * Undoes the line breaks an older version of the post formatter inserted into long lines.
 * It split any line longer than `longerThan` characters into chunks of up to `chunk` characters.
 * Lines are rejoined only when running that same rule on the joined line gives back exactly the
 * stored lines, so breaks the writer meant (short lines, list items, paragraphs) are kept.
 *
 * @param {string} text
 * @param {{ chunk: number, longerThan: number }} limits
 */
export function rejoinWrappedLines(text, { chunk, longerThan }) {
    if (typeof text !== "string" || !text.includes("\n")) return text || "";
    // The old rule, character for character. No `u` flag, as before, so lengths count the same way.
    const pattern = new RegExp(`(.{1,${chunk}})(?:\\s+|$)`, "g");
    const oldWrap = line => (line.length > longerThan ? line.replace(pattern, "$1\n").trim() : line);
    const output = [];
    let pieces = [];
    for (const line of text.split("\n")) {
        const candidate = [...pieces, line];
        if (pieces.length && line.trim() && oldWrap(candidate.join(" ")) === candidate.join("\n")) {
            pieces = candidate;
            continue;
        }
        if (pieces.length) output.push(pieces.join(" "));
        pieces = [line];
    }
    output.push(pieces.join(" "));
    return output.join("\n");
}

/** Limits the old formatter used. */
export const OLD_LINKEDIN_WRAP = { chunk: 110, longerThan: 120 };
export const OLD_BLOG_WRAP = { chunk: 450, longerThan: 500 };

/**
 * Converts basic Markdown to HTML for WordPress.
 * @param {string} text - The markdown text.
 * @returns {string} HTML content.
 */
export function mdToHtml(text) {
    if (!text) return "";

    let html = text
        .replace(/^##### (.*$)/gim, '<h5>$1</h5>')
        .replace(/^#### (.*$)/gim, '<h4>$1</h4>')
        .replace(/^### (.*$)/gim, '<h3>$1</h3>')
        .replace(/^## (.*$)/gim, '<h2>$1</h2>')
        .replace(/^# (.*$)/gim, '<h1>$1</h1>')
        .replace(/\*\*\*(.*?)\*\*\*/gim, '<strong><em>$1</em></strong>')
        .replace(/\*\*(.*?)\*\*/gim, '<strong>$1</strong>')
        .replace(/\*(.*?)\*/gim, '<em>$1</em>')
        .replace(/\[(.*?)\]\((.*?)\)/gim, '<a href="$2">$1</a>');

    // Convert line breaks to paragraphs if it's not already HTML
    if (!html.includes('<p>')) {
        html = html.split('\n\n')
            .map(p => p.trim() ? `<p>${p.replace(/\n/g, '<br>')}</p>` : '')
            .join('\n');
    }

    return html;
}

const SEO_META_LINE_RE = /^(?:\s*[•\-*#]+\s*)*(?:\*{1,2})?(?:SEO\s+Meta\s+Title|SEO\s+Meta\s+Description|Meta\s+Title|Meta\s+Description|URL\s+Slug|Slug|Primary\s+Keyword|LSI\s+Keywords|WP\s+Tags)(?:\*{1,2})?\s*:\s*(?:\*{1,2})?.*$/i;
const SEO_META_HEADER_RE = /^(?:\s*[•\-*#]+\s*)*(?:\*{1,2})?(?:\[(?:SEO|WP)\s+METADATA[^\]]*\]|(?:SEO|WP)\s+Metadata(?:\s*\([^)]*\))?)\s*(?:\*{1,2})?:?\s*$/i;
const METADATA_DIVIDER_RE = /^[^\S\r\n]*─{5,}[^\S\r\n]*$/m;

/**
 * Strips any WordPress/SEO metadata footer block from the end of article content
 * (e.g. "────────────────────────────" and trailing SEO Meta Title / Slug / WP Tags lines)
 * while leaving main article prose untouched.
 * @param {string} text
 * @returns {string}
 */
export function stripSeoMetadataLines(text) {
    if (typeof text !== "string" || !text) return "";

    let cleaned = text;
    const dividerMatch = cleaned.match(METADATA_DIVIDER_RE);
    if (dividerMatch && dividerMatch.index !== undefined) {
        cleaned = cleaned.slice(0, dividerMatch.index);
    }

    const lines = cleaned.split("\n");
    const endIdx = findTrailingSeoBlockStart(lines);

    return lines.slice(0, endIdx).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Index of the first line of the trailing SEO metadata block (blank lines, `---`,
 * SEO label lines and SEO headers at the very end). Returns `lines.length` when none.
 */
function findTrailingSeoBlockStart(lines) {
    let endIdx = lines.length;
    while (endIdx > 0) {
        const line = lines[endIdx - 1];
        const trimmed = line.trim();
        if (
            trimmed === "" ||
            trimmed === "---" ||
            SEO_META_LINE_RE.test(line) ||
            SEO_META_HEADER_RE.test(line)
        ) {
            endIdx--;
        } else {
            break;
        }
    }
    return endIdx;
}

/**
 * Returns ONLY the SEO metadata footer of an article (the part `stripSeoMetadataLines` removes):
 * the trailing SEO lines before the `────` divider plus everything after it.
 * SEO-like prose in the middle of the article is never part of the footer.
 * @param {string} text
 * @returns {string}
 */
export function getSeoMetadataFooter(text) {
    if (typeof text !== "string" || !text) return "";

    let before = text;
    let after = "";
    const dividerMatch = text.match(METADATA_DIVIDER_RE);
    if (dividerMatch && dividerMatch.index !== undefined) {
        before = text.slice(0, dividerMatch.index);
        after = text.slice(dividerMatch.index + dividerMatch[0].length);
    }

    const lines = before.split("\n");
    const trailing = lines.slice(findTrailingSeoBlockStart(lines)).join("\n");
    return [trailing, after].filter((part) => part.trim()).join("\n");
}

/**
 * Trims a metadata value and removes leftover markdown/quote wrappers (e.g. `**value**`, `"value"`).
 */
export function cleanMetaValue(raw = "") {
    return String(raw || "")
        .trim()
        .replace(/^[*`"'\u2022\s]+|[*`"'\s]+$/g, "")
        .trim();
}

/**
 * Reads `Label: value` from metadata text. Tolerates bullets and the legacy corrupted
 * `• *Label:**` prefix. `labelsPattern` is a regex alternation such as `URL\\s+Slug|Slug`.
 * @returns {string|null}
 */
export function matchMetadataField(text, labelsPattern) {
    if (!text) return null;
    const regex = new RegExp(
        `(?:^|\\n)(?:\\s*[•\\-*#]+\\s*)*(?:\\*{1,2})?(?:${labelsPattern})(?:\\*{1,2})?\\s*:\\s*(?:\\*{1,2})?\\s*(.+)`,
        "i"
    );
    const match = text.match(regex);
    if (!match?.[1]) return null;
    const cleaned = cleanMetaValue(match[1]);
    return cleaned || null;
}

export const SEO_TITLE_MAX_LENGTH = 70;
export const SEO_DESCRIPTION_MAX_LENGTH = 170;
export const FOCUS_KEYWORD_MAX_LENGTH = 100;

function capLength(value, max) {
    if (!value) return null;
    if (value.length <= max) return value;
    const cut = value.slice(0, max);
    const lastSpace = cut.lastIndexOf(" ");
    return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trim();
}

/**
 * Parses the WordPress SEO footer of a generated article (new divider format and the legacy
 * `• *Label:**` format). Only the footer is read, never the article body.
 * @param {string} text Full generated article (or stored content of an old post).
 * @returns {{ slug: string|null, tags: string|null, seoTitle: string|null, seoDescription: string|null, focusKeyword: string|null }}
 */
export function parseWordPressSeoMetadata(text) {
    const footer = getSeoMetadataFooter(text);
    if (!footer) {
        return { slug: null, tags: null, seoTitle: null, seoDescription: null, focusKeyword: null };
    }
    return {
        slug: matchMetadataField(footer, "URL\\s+Slug|Slug"),
        tags: matchMetadataField(footer, "WP\\s+Tags") || matchMetadataField(footer, "Tags"),
        seoTitle: capLength(matchMetadataField(footer, "SEO\\s+Meta\\s+Title|SEO\\s+Title|Meta\\s+Title"), SEO_TITLE_MAX_LENGTH),
        seoDescription: capLength(matchMetadataField(footer, "SEO\\s+Meta\\s+Description|Meta\\s+Description"), SEO_DESCRIPTION_MAX_LENGTH),
        focusKeyword: capLength(matchMetadataField(footer, "Primary\\s+Keyword|Focus\\s+Keyword"), FOCUS_KEYWORD_MAX_LENGTH),
    };
}
