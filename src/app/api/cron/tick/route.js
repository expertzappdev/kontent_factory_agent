import { after } from 'next/server';
import { resumeCampaigns } from '@/lib/campaign/run-campaign.server';
import { createLogger } from '@/lib/logger';
import { publishDue } from '@/lib/publish/publish.server';
import { safeEqual } from '@/lib/safe-equal';
import { isAgentEnabled } from '@/lib/whatsapp/inbound.server';

export const runtime = 'nodejs';

const logger = createLogger({ route: '/api/cron/tick' });

/** Called every 5 minutes by the server's crontab. Safe to call more often. */
export async function POST(request) {
    const secret = process.env.CRON_SECRET;
    if (!secret || !safeEqual(request.headers.get('authorization') || '', `Bearer ${secret}`)) return new Response('Forbidden', { status: 403 });
    if (!isAgentEnabled()) return Response.json({ ok: true, enabled: false });
    // Two jobs side by side, so slow work in one never delays the other.
    after(async () => {
        try {
            const outcomes = await resumeCampaigns();
            if (outcomes.length) logger.info('Campaigns resumed', { outcomes });
        } catch (error) {
            logger.error('Resuming campaigns failed', error);
        }
    });
    after(async () => {
        try {
            const campaigns = await publishDue();
            if (campaigns) logger.info('Due posts handled', { campaigns });
        } catch (error) {
            logger.error('Publishing due posts failed', error);
        }
    });
    return Response.json({ ok: true, enabled: true });
}
