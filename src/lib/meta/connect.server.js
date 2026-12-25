import 'server-only';
import { tellConnected } from '@/lib/bot/posting.server';
import { db } from '@/lib/db';
import { createLogger } from '@/lib/logger';
import { finishMetaLogin, grantedScopes, listPages, metaLoginUrl } from '@/lib/meta/graph.server';
import { decrypt, encrypt, LOGIN_MS, readSigned, sign } from '@/lib/secrets.server';

const logger = createLogger({ area: 'meta-login' });

// The same permissions as KontentGro, without the one for statistics. Posting to Instagram also needs pages_read_engagement.
const NEEDED = {
    Facebook: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'],
    Instagram: ['pages_show_list', 'pages_read_engagement', 'instagram_basic', 'instagram_content_publish'],
};
/** The lead's platforms that one Meta login covers. */
const metaPlatforms = (lead) => lead.platforms.filter((platform) => NEEDED[platform]);

/** Asked for in one login, only for the platforms the lead chose. business_management also shows Pages owned by a business. */
const scopesFor = (platforms) => [...new Set(['public_profile', ...platforms.flatMap((platform) => NEEDED[platform]), 'business_management'])];

/** What this login can be used for: the platforms with every permission, and the Pages that fit at least one of them. */
async function readLogin(lead, token) {
    const [granted, all] = [await grantedScopes(token), await listPages(token)];
    const usable = metaPlatforms(lead).filter((platform) => NEEDED[platform].every((scope) => granted.includes(scope)));
    return { usable, all, pages: usable.includes('Facebook') ? all : all.filter(({ instagram }) => instagram) };
}

async function savePage(lead, { token, expiresAt, usable }, page) {
    const facebook = usable.includes('Facebook');
    const instagram = usable.includes('Instagram') && page.instagram;
    await db.query(
        `UPDATE brands SET meta_user_token_enc = ?, meta_token_expires_at = ?, meta_page_id = ?, meta_page_name = ?, meta_page_token_enc = ?, meta_ig_id = ?, meta_ig_username = ?,
           facebook_connected_at = IF(?, UTC_TIMESTAMP(6), NULL), instagram_connected_at = IF(?, UTC_TIMESTAMP(6), NULL),
           step = IF(step IN ('preview_sent', 'link_opened'), 'connected', step), updated_at = UTC_TIMESTAMP(6) WHERE id = ?`,
        [encrypt(token), expiresAt, page.id, page.name.slice(0, 190), encrypt(page.token), instagram ? page.instagram.id : null, instagram ? page.instagram.username : null, facebook, Boolean(instagram), lead.id],
    );
    await tellConnected(lead.id, metaPlatforms(lead), lead.tapped);
    if (usable.length < metaPlatforms(lead).length) return 'meta_partial';
    return usable.includes('Instagram') && !instagram ? 'instagram_missing' : 'meta_connected';
}

/** The address of Meta's login for this lead, or null when no post is for Facebook or Instagram. It asks only for the platforms the lead chose. */
export function startMeta(lead) {
    const platforms = metaPlatforms(lead);
    return platforms.length ? metaLoginUrl(lead, sign('meta', lead.id, new Date(Date.now() + LOGIN_MS)), scopesFor(platforms)) : null;
}

/** After the login. Returns the notice for the lead, or "choose" when they have more than one Page. */
async function connectMeta(lead, code) {
    const login = await finishMetaLogin(lead, code);
    const { usable, all, pages } = await readLogin(lead, login.token);
    if (!usable.length) return 'meta_permission';
    if (!pages.length) return all.length ? 'instagram_missing' : 'meta_no_page';
    if (pages.length === 1) return savePage(lead, { ...login, usable }, pages[0]);
    // This may be another person's login, so the old Page goes with the old token.
    await db.query(
        `UPDATE brands SET meta_user_token_enc = ?, meta_token_expires_at = ?, meta_page_id = NULL, meta_page_name = NULL, meta_page_token_enc = NULL, meta_ig_id = NULL, meta_ig_username = NULL,
           facebook_connected_at = NULL, instagram_connected_at = NULL, updated_at = UTC_TIMESTAMP(6) WHERE id = ?`,
        [encrypt(login.token), login.expiresAt, lead.id],
    );
    return 'choose';
}

/** Uses what Meta sent back. Returns the notice for the lead, or "choose" as above. */
export async function finishMeta(lead, { state, code, error: refused }) {
    // The login must have been started by this lead, as for LinkedIn.
    if (readSigned('meta', state) !== lead.id || !metaPlatforms(lead).length) return 'meta_failed';
    if (!code) {
        const reason = refused || 'no code';
        logger.warn('Meta login not finished', { brandId: lead.id, error: reason.slice(0, 100) });
        return reason === 'access_denied' ? 'meta_cancelled' : 'meta_failed';
    }
    try {
        return await connectMeta(lead, code);
    } catch (error) {
        logger.error('Meta login failed', { brandId: lead.id, error: error.message });
        return 'meta_failed';
    }
}

/** The Pages to choose from, read again from Meta, or null when the lead must log in first. */
export async function loadPages(lead) {
    const [[row]] = await db.query('SELECT meta_user_token_enc, meta_token_expires_at FROM brands WHERE id = ? LIMIT 1', [lead.id]);
    if (!row?.meta_user_token_enc || (row.meta_token_expires_at && row.meta_token_expires_at <= new Date())) return null;
    const token = decrypt(row.meta_user_token_enc);
    return { token, expiresAt: row.meta_token_expires_at, ...await readLogin(lead, token) };
}

/** Saves the chosen Page, only if it is really one of theirs. */
export async function choosePage(lead, pageId) {
    const login = await loadPages(lead);
    const page = login?.pages.find(({ id }) => id === pageId);
    return page ? savePage(lead, login, page) : 'meta_failed';
}
