import 'server-only';
import { db } from '@/lib/db';

/**
 * Sends something to a lead unless they said STOP or were blocked in the meantime, which can happen while posts are being
 * made. `send` gets the number. Returns false when nothing was sent.
 */
export async function tell(brandId, send) {
    const [[lead]] = await db.query("SELECT wa_id FROM brands WHERE id = ? AND opted_out_at IS NULL AND status = 'active' LIMIT 1", [brandId]);
    if (!lead) return false;
    await send(lead.wa_id);
    return true;
}
