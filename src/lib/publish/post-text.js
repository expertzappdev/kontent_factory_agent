const MAX_LENGTH = 2990; // LinkedIn stops at 3000.

/**
 * The text that is posted, which is also what the lead sees and approves. The writer's formatter has already removed bold and
 * headings. KontentGro's stripMarkdown is not used here, because it also removes the underscores in links and hashtags.
 */
export function postText(caption) {
    const text = caption.replace(/`([^`\n]+)`/g, '$1').replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)').replace(/^>\s+/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 3).replace(/[\uD800-\uDBFF]$/, '')}...` : text;
}
