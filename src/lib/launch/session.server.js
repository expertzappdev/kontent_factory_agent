import 'server-only';
import { db } from '@/lib/db';
import { publicUrl } from '@/lib/launch/link.server';
import { readSigned, sign } from '@/lib/secrets.server';
import { trialEnd } from '@/lib/trial';
import { isAgentEnabled } from '@/lib/whatsapp/inbound.server';

export const COOKIE = 'kg_launch';

export function sessionCookie(brandId, until) {
    const secure = publicUrl('/').startsWith('https:') ? '; Secure' : '';
    return `${COOKIE}=${sign('launch', brandId, until)}; Path=/; HttpOnly; SameSite=Lax; Expires=${until.toUTCString()}${secure}`;
}

/**
 * The lead behind a session cookie, fresh from the database, or null: no valid cookie, trial over, or the agent is switched
 * off. Every page and route gets its lead here, so a request can never name another one.
 */
export async function findLead(cookieValue) {
    const brandId = isAgentEnabled() ? readSigned('launch', cookieValue) : null;
    if (!brandId) return null;
    const [[row]] = await db.query(
        `SELECT b.id, b.name, b.email, b.created_at, b.linkedin_connected_at, b.linkedin_token_expires_at,
           b.facebook_connected_at, b.instagram_connected_at, b.meta_token_expires_at, b.meta_page_name, b.meta_ig_username, c.id AS campaign_id, c.platform_mix_json, c.posts_json
         FROM brands b JOIN campaigns c ON c.brand_id = b.id
         WHERE b.id = ? AND b.status IN ('active', 'completed') AND c.status IN ('ready', 'scheduled', 'completed') LIMIT 1`,
        [brandId],
    );
    if (!row || trialEnd(row.created_at) <= new Date()) return null;
    const isOpen = (expires) => !expires || expires > new Date();
    // What the lead sees as the name of each connected account.
    const accounts = {
        ...(row.linkedin_connected_at && isOpen(row.linkedin_token_expires_at) && { LinkedIn: row.email || '' }),
        ...(row.instagram_connected_at && isOpen(row.meta_token_expires_at) && { Instagram: row.meta_ig_username ? `@${row.meta_ig_username}` : '' }),
        ...(row.facebook_connected_at && { Facebook: row.meta_page_name }),
    };
    return {
        id: row.id, name: row.name, campaignId: row.campaign_id, until: trialEnd(row.created_at), posts: JSON.parse(row.posts_json),
        platforms: JSON.parse(row.platform_mix_json).map(({ platform }) => platform),
        accounts, connected: Object.keys(accounts),
    };
}

export function leadFromRequest(request) {
    const cookies = (request.headers.get('cookie') || '').split(';').map((part) => part.trim().split('='));
    return findLead(cookies.find(([name]) => name === COOKIE)?.[1]);
}

/** A form or script on another website must not act for the lead. Browsers always send Origin with a POST. */
export const isOwnPage = (request) => request.headers.get('origin') === new URL(publicUrl('/')).origin;

export const goTo = (url, headers = {}) => new Response(null, { status: 303, headers: { Location: url, 'Cache-Control': 'no-store', ...headers } });
export const backToPage = (notice, headers) => goTo(publicUrl(`/launch${notice ? `?notice=${notice}` : ''}`), headers);
