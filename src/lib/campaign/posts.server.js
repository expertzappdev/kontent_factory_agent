import 'server-only';
import { db } from '@/lib/db';

/** Longer than publishing one post can take. A post that is still "publishing" after this was cut off by a restart. */
export const PUBLISH_LIMIT_MS = 10 * 60_000;

/** When the cron must look at these posts next: the earliest due post, or one that may have been cut off. */
function nextPublishAt(posts) {
    const times = posts.map(({ status, scheduled_at: at, publish_started_at: started }) => {
        if (status === 'scheduled') return Date.parse(at);
        return status === 'publishing' ? Date.parse(started) + PUBLISH_LIMIT_MS : Infinity;
    });
    const next = Math.min(...times);
    return Number.isFinite(next) ? new Date(next) : null;
}

/**
 * Changes a campaign's posts without losing somebody else's change: `change` gets the posts and edits them, or returns
 * false to leave them. It runs again when another request saved first. Returns the saved posts, or null when left alone.
 */
export async function updatePosts(campaignId, change) {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
        const [[row]] = await db.query('SELECT posts_json, version FROM campaigns WHERE id = ? LIMIT 1', [campaignId]);
        if (!row?.posts_json) return null;
        const posts = JSON.parse(row.posts_json);
        if (change(posts) === false) return null;
        const [{ affectedRows }] = await db.query(
            'UPDATE campaigns SET posts_json = ?, next_publish_at = ?, version = version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = ? AND version = ?',
            [JSON.stringify(posts), nextPublishAt(posts), campaignId, row.version],
        );
        if (affectedRows) return posts;
    }
    throw new Error('The posts kept changing');
}
