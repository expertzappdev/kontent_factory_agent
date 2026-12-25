import 'server-only';
import { hostOf } from '@/lib/bot/website';

const TIMEOUT_MS = 4000;
const NO_SUCH_NAME = 3; // NXDOMAIN.
const TYPES = { A: 1, MX: 15, AAAA: 28 };
// Well-known mailboxes that anyone can open for some minutes, to get a second trial.
const THROWAWAY = new Set([
    'mailinator.com', 'guerrillamail.com', 'sharklasers.com', '10minutemail.com', 'temp-mail.org', 'tempmail.com', 'yopmail.com', 'trashmail.com', 'getnada.com',
    'dispostable.com', 'maildrop.cc', 'throwawaymail.com', 'fakeinbox.com', 'mohmal.com', 'moakt.com', 'emailondeck.com', 'mintemail.com', 'mailnesia.com', 'tempail.com', 'tempr.email',
]);

/**
 * The records of a name, or null when there is no such name. Undefined when nobody answered: then nobody is refused.
 * A public name server is asked over https, because the one on Vercel does not say that a name is missing. It gets only the name.
 */
async function records(name, type) {
    try {
        const response = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
        const { Status: status, Answer: answers = [] } = await response.json();
        if (status === NO_SUCH_NAME) return null;
        return status === 0 ? answers.filter((answer) => answer.type === TYPES[type]).map(({ data }) => data) : undefined;
    } catch {
        return undefined;
    }
}

/** False when the name is not registered or points nowhere. */
async function hasAddress(name) {
    const found = await Promise.all([records(name, 'A'), records(name, 'AAAA')]);
    return found.some((addresses) => addresses === undefined || addresses?.length > 0);
}

/** False for a website that is nearly always a typing mistake. */
export const websiteExists = (url) => hasAddress(new URL(url).hostname);

/** What is wrong with an email address, or null. It checks that the domain takes mail, not that the mailbox is there or theirs. */
export async function emailProblem(email) {
    const domain = email.split('@')[1];
    if ([...THROWAWAY].some((name) => domain === name || domain.endsWith(`.${name}`))) return 'Please use your own email address, not a temporary one.';
    const servers = await records(domain, 'MX');
    // "0 ." means "we take no mail". Without any mail server, mail goes to the domain itself.
    const takesMail = servers === undefined || (servers?.length ? servers.some((server) => !/^\d+ \.$/.test(server)) : servers !== null && await hasAddress(domain));
    return takesMail ? null : `We can't find the email domain ${domain}. Please check the spelling.`;
}

export const missingWebsite = (url) => `We can't find ${hostOf(url)}. Please check the spelling.`;
