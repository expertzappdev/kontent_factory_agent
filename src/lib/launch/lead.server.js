import 'server-only';
import { db } from '@/lib/db';
import { trialEnd } from '@/lib/trial';

/** A lead with posts to publish, fresh from the database, or null when the posts are not ready or the trial is over. */
export async function loadLead(brandId) {
    const [[row]] = await db.query(
        `SELECT b.id, b.wa_id, b.name, b.email, b.created_at, b.linkedin_connected_at, b.linkedin_token_expires_at,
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
        id: row.id, waId: row.wa_id, name: row.name, campaignId: row.campaign_id, until: trialEnd(row.created_at), posts: JSON.parse(row.posts_json),
        platforms: JSON.parse(row.platform_mix_json).map(({ platform }) => platform),
        accounts, connected: Object.keys(accounts),
    };
}
