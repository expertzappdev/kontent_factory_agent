import { after } from 'next/server';
import { saveSchedule } from '@/lib/launch/save-schedule.server';
import { ScheduleError } from '@/lib/launch/schedule';
import { isOwnPage, leadFromRequest } from '@/lib/launch/session.server';
import { publishCampaign } from '@/lib/publish/publish.server';

export const runtime = 'nodejs';

/** Saves the times: { posts: [{ idx, at }] }, `at` in UTC or null for the post that goes out now. */
export async function POST(request) {
    const lead = isOwnPage(request) ? await leadFromRequest(request) : null;
    if (!lead) return Response.json({ error: 'Your session has ended. Send "link" on WhatsApp for a new one.' }, { status: 403 });
    const body = await request.json().catch(() => null);
    try {
        await saveSchedule(lead, body?.posts);
    } catch (error) {
        if (error instanceof ScheduleError) return Response.json({ error: error.message }, { status: 400 });
        throw error;
    }
    after(() => publishCampaign(lead.campaignId, lead.id));
    return Response.json({ ok: true });
}
