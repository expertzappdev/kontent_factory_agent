import 'server-only';
import { updatePosts } from '@/lib/campaign/posts.server';
import { db } from '@/lib/db';
import { applySchedule } from '@/lib/launch/schedule';

/** Checks and saves the times the lead chose. Throws a ScheduleError, with a sentence for the lead, when they break a rule. */
export async function saveSchedule(lead, wanted, zone) {
    await updatePosts(lead.campaignId, (posts) => applySchedule(posts, wanted, { connected: lead.connected, now: Date.now(), until: lead.until.getTime(), zone }));
    await db.query(
        `UPDATE campaigns c JOIN brands b ON b.id = c.brand_id
         SET c.status = 'scheduled', c.updated_at = UTC_TIMESTAMP(6), b.step = IF(b.step IN ('preview_sent', 'link_opened', 'connected'), 'scheduled', b.step), b.updated_at = UTC_TIMESTAMP(6)
         WHERE c.id = ? AND c.status = 'ready'`,
        [lead.campaignId],
    );
}
