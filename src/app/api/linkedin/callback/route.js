import { backToPage, leadFromRequest } from '@/lib/launch/session.server';
import { finishLinkedIn } from '@/lib/linkedin/connect.server';

export const runtime = 'nodejs';

/** LinkedIn sends the lead back here. */
export async function GET(request) {
    const lead = await leadFromRequest(request);
    return backToPage(lead ? await finishLinkedIn(lead, Object.fromEntries(new URL(request.url).searchParams)) : null);
}
