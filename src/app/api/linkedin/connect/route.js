import { backToPage, goTo, leadFromRequest } from '@/lib/launch/session.server';
import { startLinkedIn } from '@/lib/linkedin/connect.server';

export const runtime = 'nodejs';

export async function GET(request) {
    const lead = await leadFromRequest(request);
    if (!lead) return backToPage();
    const login = startLinkedIn(lead);
    return login ? goTo(login) : new Response('Forbidden', { status: 403 });
}
