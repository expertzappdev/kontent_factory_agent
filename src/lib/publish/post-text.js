const MAX_LENGTH = { LinkedIn: 2990, Instagram: 2200, Facebook: 5000 };

/**
 * The text that is posted, which is also what the lead sees and approves. The writer's formatter has already removed bold and
 * headings. KontentGro's stripMarkdown is not used here, because it also removes the underscores in links and hashtags.
 */
export function postText(caption, platform) {
    const max = MAX_LENGTH[platform];
    const text = caption.replace(/`([^`\n]+)`/g, '$1').replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)').replace(/^>\s+/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    return text.length > max ? `${text.slice(0, max - 3).replace(/[\uD800-\uDBFF]$/, '')}...` : text;
}
