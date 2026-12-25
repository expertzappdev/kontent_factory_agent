import { backToPage, goTo, leadFromRequest } from '@/lib/launch/session.server';
import { startMeta } from '@/lib/meta/connect.server';

export const runtime = 'nodejs';

/** One login for Facebook and Instagram. */
export async function GET(request) {
    const lead = await leadFromRequest(request);
    if (!lead) return backToPage();
    const login = startMeta(lead);
    return login ? goTo(login) : new Response('Forbidden', { status: 403 });
}
