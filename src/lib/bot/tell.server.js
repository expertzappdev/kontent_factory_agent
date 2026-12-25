import 'server-only';
import { db } from '@/lib/db';
import { isWebLead, openReplies } from '@/lib/funnel/web-lead.server';

const CHAT_MS = 24 * 3_600_000;

/**
 * Sends something to a lead unless they said STOP or were blocked in the meantime, which can happen while posts are being
 * made. `send` gets the number, and what is needed for news that comes days later: `canChat` is false when the lead's last
 * message is over 24 hours old and WhatsApp takes only templates. Returns false when the lead is gone.
 */
export async function tell(brandId, send) {
    // rate_window_start is set by the lead's messages, at most a minute before the newest one.
    const [[lead]] = await db.query("SELECT wa_id, display_name, rate_window_start FROM brands WHERE id = ? AND opted_out_at IS NULL AND status = 'active' LIMIT 1", [brandId]);
    if (!lead) return false;
    // A website lead reads the news on the page.
    if (isWebLead(lead.wa_id) && !openReplies()) return true;
    await send(lead.wa_id, {
        canChat: Date.now() - (lead.rate_window_start?.getTime() ?? 0) < CHAT_MS,
        name: lead.display_name?.replace(/\s+/g, ' ').trim() || 'there',
    });
    return true;
}
