import 'server-only';
import { db } from '@/lib/db';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ area: 'ad-events' });
const TIMEOUT_MS = 15_000;
const BATCH = 50;
const NO_DATASET = 33; // Meta's subcode for "no such object, or no permission for it".

// Meta knows a fixed list of names for WhatsApp. These are the ones that say what really happened; nobody buys anything here.
const STEPS = ['awaiting_goal', 'awaiting_offer', 'awaiting_action', 'awaiting_template', 'awaiting_platforms', 'generating', 'preview_sent', 'link_opened', 'connected', 'scheduled', 'live'];
const EVENTS = { LeadSubmitted: 'awaiting_goal', ViewContent: 'preview_sent', InitiateCheckout: 'link_opened', QualifiedLead: 'connected' };

/**
 * Tells Meta how far the leads from its ads got, so the ads can look for similar people. Only for leads that came from an ad.
 * Meta does not remove repeats, so an event is written down before it is sent and taken back only when Meta refused it:
 * a lost answer may cost one event, but never counts one twice. Returns how many were sent.
 */
export async function sendAdEvents() {
    const { CAPI_DATASET_ID: dataset, WHATSAPP_BUSINESS_ACCOUNT_ID: account, WHATSAPP_ACCESS_TOKEN: token } = process.env;
    if (!dataset || !account || !token) return 0;
    let sent = 0;
    for (const [name, firstStep] of Object.entries(EVENTS)) {
        const [leads] = await db.query(
            `SELECT id, ctwa_clid FROM brands WHERE entry_source = 'ctwa_ad' AND ctwa_clid IS NOT NULL AND status IN ('active', 'completed') AND opted_out_at IS NULL
               AND step IN (?) AND FIND_IN_SET(?, ad_events_sent) = 0 AND created_at > UTC_TIMESTAMP(6) - INTERVAL 8 DAY ORDER BY created_at LIMIT ?`,
            [STEPS.slice(STEPS.indexOf(firstStep)), name, BATCH],
        );
        for (const { id, ctwa_clid: click } of leads) {
            const [{ affectedRows }] = await db.query(
                "UPDATE brands SET ad_events_sent = CONCAT_WS(',', NULLIF(ad_events_sent, ''), ?), updated_at = updated_at WHERE id = ? AND FIND_IN_SET(?, ad_events_sent) = 0",
                [name, id, name],
            );
            if (!affectedRows) continue;
            const response = await fetch(`https://graph.facebook.com/v23.0/${dataset}/events`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ data: [{
                    event_name: name, event_time: Math.floor(Date.now() / 1000), action_source: 'business_messaging', messaging_channel: 'whatsapp',
                    user_data: { whatsapp_business_account_id: account, ctwa_clid: click },
                }] }),
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (!response.ok) {
                const { error } = await response.json().catch(() => ({}));
                logger.warn('Meta refused an ad event', { brandId: id, event: name, status: response.status, error: error?.message });
                // Something is wrong with this one lead, for example an old click. Trying again would not help, and the others go on.
                if (error?.code === 100 && error.error_subcode !== NO_DATASET) continue;
                await db.query("UPDATE brands SET ad_events_sent = TRIM(BOTH ',' FROM REPLACE(CONCAT(',', ad_events_sent, ','), CONCAT(',', ?, ','), ',')), updated_at = updated_at WHERE id = ?", [name, id]);
                return sent; // The next call tries again.
            }
            sent += 1;
        }
    }
    return sent;
}
