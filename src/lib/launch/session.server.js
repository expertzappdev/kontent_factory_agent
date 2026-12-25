import 'server-only';
import { loadLead } from '@/lib/launch/lead.server';
import { publicUrl } from '@/lib/launch/link.server';
import { readSigned, sign } from '@/lib/secrets.server';
import { isAgentEnabled } from '@/lib/whatsapp/inbound.server';

export const COOKIE = 'kg_launch';
const POST_COOKIE = 'kg_post';

export function sessionCookie(brandId, until) {
    const secure = publicUrl('/').startsWith('https:') ? '; Secure' : '';
    return `${COOKIE}=${sign('launch', brandId, until)}; Path=/; HttpOnly; SameSite=Lax; Expires=${until.toUTCString()}${secure}`;
}

/** Remembers during a login which post the lead tapped in the chat, so that the bot can go on with it. It gives no access to anything. */
export const postCookie = (idx) => `${POST_COOKIE}=${/^\d$/.test(idx) ? idx : ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600`;

const cookiesOf = (request) => Object.fromEntries((request.headers.get('cookie') || '').split(';').map((part) => part.trim().split('=')));

/** The id in a session cookie, also for a lead whose posts are not made yet. Null without a valid cookie or when the agent is switched off. */
export const brandIdOf = (cookieValue) => (isAgentEnabled() ? readSigned('launch', cookieValue) : null);
export const brandIdFromRequest = (request) => brandIdOf(cookiesOf(request)[COOKIE]);

/**
 * The lead behind a session cookie, fresh from the database, or null: no valid cookie, trial over, or the agent is switched
 * off. Every page and route gets its lead here, so a request can never name another one.
 */
export async function findLead(cookieValue) {
    const brandId = brandIdOf(cookieValue);
    return brandId ? loadLead(brandId) : null;
}

/** The lead who sent this request, with `tapped`: the number of the post they came from, if any. */
export async function leadFromRequest(request) {
    const cookies = cookiesOf(request);
    const lead = await findLead(cookies[COOKIE]);
    return lead && { ...lead, tapped: Number(cookies[POST_COOKIE]) };
}

/** A form or script on another website must not act for the lead. Browsers always send Origin with a POST. */
export const isOwnPage = (request) => request.headers.get('origin') === new URL(publicUrl('/')).origin;

export const goTo = (url, headers = {}) => new Response(null, { status: 303, headers: { Location: url, 'Cache-Control': 'no-store', ...headers } });
export const backToPage = (notice, headers) => goTo(publicUrl(`/launch${notice ? `?notice=${notice}` : ''}`), headers);
