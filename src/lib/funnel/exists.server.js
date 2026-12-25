import 'server-only';
import dns from 'node:dns/promises';
import { hostOf } from '@/lib/bot/website';

const TIMEOUT_MS = 4000;
const MISSING = new Set(['ENOTFOUND', 'ENODATA']);
// Well-known mailboxes that anyone can open for some minutes, to get a second trial.
const THROWAWAY = new Set([
    'mailinator.com', 'guerrillamail.com', 'sharklasers.com', '10minutemail.com', 'temp-mail.org', 'tempmail.com', 'yopmail.com', 'trashmail.com', 'getnada.com',
    'dispostable.com', 'maildrop.cc', 'throwawaymail.com', 'fakeinbox.com', 'mohmal.com', 'moakt.com', 'emailondeck.com', 'mintemail.com', 'mailnesia.com', 'tempail.com', 'tempr.email',
]);

/** The answer, or null when the name system says that there is none. Undefined when it did not answer: then nobody is refused. */
async function ask(question) {
    let timer;
    try {
        return await Promise.race([question, new Promise((resolve) => { timer = setTimeout(resolve, TIMEOUT_MS); })]);
    } catch (error) {
        return MISSING.has(error.code) ? null : undefined;
    } finally {
        clearTimeout(timer);
    }
}

/** False when the website's name is not registered or points nowhere, which is nearly always a typing mistake. */
export const websiteExists = async (url) => await ask(dns.lookup(new URL(url).hostname)) !== null;

/** What is wrong with an email address, or null. It checks that the domain takes mail, not that the mailbox is there or theirs. */
export async function emailProblem(email) {
    const domain = email.split('@')[1];
    if ([...THROWAWAY].some((name) => domain === name || domain.endsWith(`.${name}`))) return 'Please use your own email address, not a temporary one.';
    const servers = await ask(dns.resolveMx(domain));
    // One empty server name means "we take no mail". Without any, mail goes to the domain itself.
    const takesMail = servers === undefined || (servers?.length ? servers.some(({ exchange }) => exchange && exchange !== '.') : await ask(dns.lookup(domain)) !== null);
    return takesMail ? null : `We can't find the email domain ${domain}. Please check the spelling.`;
}

export const missingWebsite = (url) => `We can't find ${hostOf(url)}. Please check the spelling.`;
