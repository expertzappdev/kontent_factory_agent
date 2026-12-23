/**
 * Every way into the bot except ads (Meta marks those itself). The key is the `ref` code in the wa.me link.
 * A new gate is one new line here, then `npm run entry-link -- <ref>` prints its link.
 */
export const ENTRY_SOURCES = {
    'lp-home': { source: 'landing_page', text: 'Hi, I want 3 free posts' },
    demo: { source: 'demo', text: "Hi, I'd like a demo" },
};

const REF_PATTERN = /\(ref:\s*([a-z0-9-]{1,64})\s*\)/i;

/**
 * Where a lead came from. The lead can edit the `ref` text, so use this for tracking only,
 * never for a limit or a permission.
 */
export function detectEntry(message) {
    if (message.referral) return { source: 'ctwa_ad', ref: null };
    const ref = REF_PATTERN.exec(message.text || '')?.[1].toLowerCase();
    if (ref && Object.hasOwn(ENTRY_SOURCES, ref)) return { source: ENTRY_SOURCES[ref].source, ref };
    return { source: 'direct', ref: null };
}

/** The wa.me link for a gate. `number` is in international format, digits only. */
export function entryLink(ref, number) {
    if (!Object.hasOwn(ENTRY_SOURCES, ref)) throw new Error(`Unknown ref "${ref}". Known: ${Object.keys(ENTRY_SOURCES).join(', ')}`);
    if (!/^\d{6,20}$/.test(number || '')) throw new Error('WHATSAPP_PUBLIC_NUMBER must be digits only, with the country code');
    return `https://wa.me/${number}?text=${encodeURIComponent(`${ENTRY_SOURCES[ref].text} (ref: ${ref})`)}`;
}
