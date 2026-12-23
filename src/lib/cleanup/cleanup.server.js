import 'server-only';
import { db } from '@/lib/db';
import { createLogger } from '@/lib/logger';
import { deleteFolder } from '@/lib/storage.server';

const logger = createLogger({ area: 'cleanup' });
const BATCH = 20;
// One hour more than the trial, so nothing is still being saved.
const OVER = 'b.created_at < UTC_TIMESTAMP(6) - INTERVAL 169 HOUR';
// Nothing was ever scheduled, and nobody is making posts right now.
const UNUSED = `c.status IN ('preparing', 'generating', 'ready', 'failed') AND c.next_publish_at IS NULL
    AND (c.generation_started_at IS NULL OR c.generation_started_at < UTC_TIMESTAMP(6) - INTERVAL 1 HOUR)
    AND COALESCE(c.posts_json, '') NOT REGEXP '"status":"(scheduled|publishing|published|needs_check)"'`;

/** Leads whose trial ended without a single scheduled post, and those whose cleanup was cut off. */
export async function findUnused(limit = BATCH) {
    const [rows] = await db.query(
        `SELECT b.id, b.created_at, c.id AS campaign_id FROM brands b JOIN campaigns c ON c.brand_id = b.id
         WHERE b.status = 'cleaned' OR (b.status = 'active' AND ${OVER} AND ${UNUSED}) ORDER BY b.created_at LIMIT ?`,
        [limit],
    );
    return rows;
}

/**
 * Deletes the posts and files of leads who never used them. The lead's own row stays, because it is what makes a trial
 * happen only once. Deletes only when CLEANUP_ENABLED is "true". Returns how many leads were cleaned.
 */
export async function cleanUp() {
    if (process.env.CLEANUP_ENABLED !== 'true') return 0;
    // They never got as far as a campaign, so there is nothing to delete.
    await db.query(
        `UPDATE brands b LEFT JOIN campaigns c ON c.brand_id = b.id SET b.status = 'abandoned', b.updated_at = UTC_TIMESTAMP(6)
         WHERE b.status = 'active' AND c.id IS NULL AND ${OVER}`,
    );
    let cleaned = 0;
    for (const { id, campaign_id: campaignId } of await findUnused()) {
        try {
            // First the status, which stops every other part of the app. If the server stops after it, the next run goes on.
            await db.query(
                `UPDATE brands b JOIN campaigns c ON c.brand_id = b.id
                 SET b.status = 'cleaned', b.logo_path = NULL, b.template_image_path = NULL, b.updated_at = UTC_TIMESTAMP(6)
                 WHERE b.id = ? AND b.status = 'active' AND ${OVER} AND ${UNUSED}`,
                [id],
            );
            const [[now]] = await db.query('SELECT status FROM brands WHERE id = ? LIMIT 1', [id]);
            if (now?.status !== 'cleaned') continue;
            await deleteFolder(id);
            await db.query('DELETE FROM campaigns WHERE id = ?', [campaignId]);
            cleaned += 1;
        } catch (error) {
            logger.error('Lead not cleaned', { brandId: id, error: error.message });
        }
    }
    return cleaned;
}
