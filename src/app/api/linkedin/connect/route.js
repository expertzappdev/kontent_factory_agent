import { backToPage, leadFromRequest } from '@/lib/launch/session.server';
import { loginUrl } from '@/lib/linkedin/linkedin.server';
import { sign } from '@/lib/secrets.server';

export const runtime = 'nodejs';

const STATE_MS = 15 * 60_000;

export async function GET(request) {
    const lead = await leadFromRequest(request);
    if (!lead) return backToPage();
    if (!lead.platforms.includes('LinkedIn')) return new Response('Forbidden', { status: 403 });
    const state = sign('linkedin', lead.id, new Date(Date.now() + STATE_MS));
    return new Response(null, { status: 303, headers: { Location: loginUrl(state), 'Cache-Control': 'no-store' } });
}
