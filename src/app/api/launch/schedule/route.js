import { after } from 'next/server';
import { saveSchedule } from '@/lib/launch/save-schedule.server';
import { ScheduleError } from '@/lib/launch/schedule';
import { backToPage, isOwnPage, leadFromRequest } from '@/lib/launch/session.server';
import { publishCampaign } from '@/lib/publish/publish.server';

export const runtime = 'nodejs';
export const maxDuration = 300; // Seconds, for the work after the answer. The most that Vercel's free plan allows.

/** Saves the times: { posts: [{ idx, at }] }, `at` in UTC or null for a post that goes out now. The plain Post now form sends only `idx` and gets the page back. */
export async function POST(request) {
    const lead = isOwnPage(request) ? await leadFromRequest(request) : null;
    const isForm = /^application\/x-www-form-urlencoded/.test(request.headers.get('content-type') || '');
    if (!lead && isForm) return backToPage();
    if (!lead) return Response.json({ error: 'Your session has ended. Send "link" on WhatsApp for a new one.' }, { status: 403 });
    const body = isForm ? { posts: [{ idx: Number((await request.formData()).get('idx')), at: null }] } : await request.json().catch(() => null);
    try {
        await saveSchedule(lead, body?.posts);
    } catch (error) {
        if (error instanceof ScheduleError && isForm) return backToPage('not_posted');
        if (error instanceof ScheduleError) return Response.json({ error: error.message }, { status: 400 });
        throw error;
    }
    after(() => publishCampaign(lead.campaignId, lead.id));
    return isForm ? backToPage() : Response.json({ ok: true });
}
