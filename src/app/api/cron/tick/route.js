import { after } from 'next/server';
import { sendAdEvents } from '@/lib/ads/ad-events.server';
import { resumeCampaigns } from '@/lib/campaign/run-campaign.server';
import { cleanUp } from '@/lib/cleanup/cleanup.server';
import { syncNotion } from '@/lib/crm/notion.server';
import { createLogger } from '@/lib/logger';
import { publishDue } from '@/lib/publish/publish.server';
import { safeEqual } from '@/lib/safe-equal';
import { isAgentEnabled } from '@/lib/whatsapp/inbound.server';

export const runtime = 'nodejs';
export const maxDuration = 300; // Seconds, for the work after the answer. The most that Vercel's free plan allows.

const logger = createLogger({ route: '/api/cron/tick' });
const JOBS = { resumeCampaigns, publishDue, syncNotion, sendAdEvents, cleanUp };

/** Called every 5 minutes by the server's crontab. Safe to call more often. */
export async function POST(request) {
    const secret = process.env.CRON_SECRET;
    if (!secret || !safeEqual(request.headers.get('authorization') || '', `Bearer ${secret}`)) return new Response('Forbidden', { status: 403 });
    if (!isAgentEnabled()) return Response.json({ ok: true, enabled: false });
    // Side by side, so slow or failing work in one never holds up another.
    for (const [job, run] of Object.entries(JOBS)) {
        after(async () => {
            try {
                const result = await run();
                if (Array.isArray(result) ? result.length : result) logger.info('Job done', { job, result });
            } catch (error) {
                logger.error('Job failed', { job, error: error.message });
            }
        });
    }
    return Response.json({ ok: true, enabled: true });
}
