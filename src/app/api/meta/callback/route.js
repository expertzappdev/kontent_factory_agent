import { publicUrl } from '@/lib/launch/link.server';
import { backToPage, goTo, leadFromRequest } from '@/lib/launch/session.server';
import { finishMeta } from '@/lib/meta/connect.server';

export const runtime = 'nodejs';

/** Meta sends the lead back here. */
export async function GET(request) {
    const lead = await leadFromRequest(request);
    if (!lead) return backToPage();
    const notice = await finishMeta(lead, Object.fromEntries(new URL(request.url).searchParams));
    return notice === 'choose' ? goTo(publicUrl('/launch/pages')) : backToPage(notice);
}
