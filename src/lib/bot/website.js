// Hosts where every business has its own page, so the page is the business and not the host. Short links are here too.
const SHARED_HOSTS = new Set([
    'instagram.com', 'facebook.com', 'fb.com', 'linkedin.com', 'x.com', 'twitter.com', 'youtube.com', 'tiktok.com', 'pinterest.com', 'threads.net',
    'linktr.ee', 'beacons.ai', 'bio.link', 'sites.google.com', 'maps.app.goo.gl', 'g.page', 'g.co', 'share.google', 'google.com', 'play.google.com', 'apps.apple.com',
    'medium.com', 'notion.site', 'amazon.in', 'amazon.com', 'flipkart.com', 'indiamart.com', 'justdial.com', 'etsy.com', 'behance.net', 'github.com',
    'bit.ly', 'tinyurl.com', 't.co', 'cutt.ly', 'rebrand.ly', 'goo.gl', 'lnkd.in', 'wa.me',
]);
const HOST = /^(?:https?:\/\/)?(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+\p{L}[\p{L}\p{N}-]{0,61}[\p{L}\p{N}](?::\d+)?(?=[/?#]|$)/iu;

/** The website address in one word of a message, or null. */
function asWebsite(word) {
    // Drops brackets and quotes around it, a label such as "site:", and the full stop of the sentence.
    const link = word.replace(/^[^\p{L}\p{N}]+/u, '').replace(/^\p{L}+:(?!\/\/)/u, '').replace(/[.,;:!?)\]}"'*_]+$/, '');
    const host = HOST.exec(link)?.[0];
    // "me@acme.com" does not match, because "@" may not come before the end of the host.
    if (!host) return null;
    try {
        const url = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`);
        return url.href.length <= 500 ? url.href : null; // The size of the database column.
    } catch {
        return null;
    }
}

/** The first website address in a message, as a full link, or null. An email address is not one. */
export function findWebsite(text) {
    for (const word of (text || '').split(/[\s<>"]+/)) {
        const url = asWebsite(word);
        if (url) return url;
    }
    return null;
}

export const hostOf = (url) => new URL(url).hostname.replace(/^(?:www|m)\./, '');

/** What "one website, one trial" is checked on: the host, or the page on a shared host. Null when that page is missing. */
export function websiteKey(url) {
    const { pathname, searchParams } = new URL(url);
    const fullHost = hostOf(url);
    const host = fullHost.replace(/^(?:[a-z]{2}|web|mobile)\./, ''); // in.linkedin.com is linkedin.com.
    if (!SHARED_HOSTS.has(host)) return fullHost;
    const page = pathname.toLowerCase().replace(/\/+$/, '');
    if (!page) return null;
    return `${host}${page}${searchParams.has('id') ? `?id=${searchParams.get('id')}` : ''}`.slice(0, 190);
}

/** BLOCKED_DOMAINS: websites that never get a trial, with their subdomains. */
export function isBlockedHost(url, list = process.env.BLOCKED_DOMAINS) {
    const host = hostOf(url);
    return (list || '').split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean).some((entry) => host === entry || host.endsWith(`.${entry}`));
}
