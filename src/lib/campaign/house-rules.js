// What KontentGro leaves to the person who reads the post before it goes out. A lead's post has no such reader.

/** Goes into the campaign's "custom instructions", which KontentGro's hook, strategy and post prompts already follow. */
export const HOUSE_RULES = [
    'Speak as the brand, never as one person: no "I", "my" or "me".',
    'Never make up experience, clients, audits, results, numbers, quotes or reviews, and do not hint at them with lines such as "we keep seeing". State about the brand only what is written here. For an example, describe a situation the reader may know, without claiming that it happened.',
    'Write no link or web address unless it is part of the Primary CTA, and never say "link in bio". The website address is added under your text.',
].join(' ');

/** A house rule that the text breaks, or null. The AI does not always listen. Quoted words may be somebody else's. */
export function brokenRule(text) {
    const plain = text.normalize('NFKC'); // LinkedIn's bold first line uses special letters.
    if (/\blinks? in (?:(?:the|our|my) )?(?:bio|profile)\b/i.test(plain)) return 'sends readers to a link in the bio';
    if (/\bI\b(?!\/)|\b[Mm](?:y|e|ine|yself)\b/.test(plain.replace(/["“][^"”\n]*["”]/g, ''))) return 'speaks as one person';
    return null;
}

const HASHTAGS = /(?:\s*\n[ \t]*(?:#[\p{L}\p{N}_]+[ \t]*)+)+\s*$/u;

/** Adds the lead's website above the hashtags. Instagram does not make links of addresses, so there it is only the name. */
export function withWebsite(caption, platform, website) {
    if (!website) return caption;
    const { protocol, host, pathname } = new URL(website);
    const address = `${host.replace(/^www\./, '')}${pathname.replace(/\/$/, '')}`;
    // Already there, for example in the lead's own words. An email address or a longer name does not count.
    if (new RegExp(`(?<![@\\w.-])(?:www\\.)?${address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-]|\\.\\w)`, 'i').test(caption)) return caption;
    const line = `Learn more: ${platform === 'Instagram' ? address : `${protocol}//${host}${pathname.replace(/\/$/, '')}`}`;
    const [tags = ''] = HASHTAGS.exec(caption) || [];
    return [caption.slice(0, caption.length - tags.length).trimEnd(), line, tags.trim()].filter(Boolean).join('\n\n');
}
