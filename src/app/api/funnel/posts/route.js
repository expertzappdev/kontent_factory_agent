import { after } from 'next/server';
import { connected } from '@/lib/bot/messages';
import { leadRoute, reply } from '@/lib/funnel/api.server';
import { newlyConnected, NOTICES } from '@/lib/launch/notices';
import { postsForPage } from '@/lib/launch/posts-for-page';
import { saveSchedule } from '@/lib/launch/save-schedule.server';
import { ScheduleError } from '@/lib/launch/schedule';
import { publishCampaign } from '@/lib/publish/publish.server';

export const runtime = 'nodejs';
export const maxDuration = 300; // Seconds, for the work after the answer. The most that Vercel's free plan allows.

/** The finished posts with the connected accounts. `?notice=` is the code that a login gave, and comes back as text. */
export const GET = leadRoute(async (request, lead) => {
    const code = new URL(request.url).searchParams.get('notice');
    const accounts = newlyConnected(lead, code);
    return reply({
        name: lead.name, posts: postsForPage(lead), accounts: lead.accounts, now: Date.now(), until: lead.until.getTime(),
        notice: accounts.length ? { good: true, text: connected(accounts) } : Object.hasOwn(NOTICES, code) ? { good: false, text: NOTICES[code] } : null,
    });
});

/** Saves the times: { posts: [{ idx, at }] }, `at` in UTC or null for a post that goes out now. */
export const POST = leadRoute(async (request, lead) => {
    const body = await request.json().catch(() => null);
    try {
        await saveSchedule(lead, body?.posts);
    } catch (error) {
        if (error instanceof ScheduleError) return reply({ error: error.message }, 400);
        throw error;
    }
    after(() => publishCampaign(lead.campaignId, lead.id));
    return reply({ ok: true });
});
