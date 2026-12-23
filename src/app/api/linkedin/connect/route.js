import { backToPage, goTo, leadFromRequest } from '@/lib/launch/session.server';
import { loginUrl } from '@/lib/linkedin/linkedin.server';
import { LOGIN_MS, sign } from '@/lib/secrets.server';

export const runtime = 'nodejs';

export async function GET(request) {
    const lead = await leadFromRequest(request);
    if (!lead) return backToPage();
    if (!lead.platforms.includes('LinkedIn')) return new Response('Forbidden', { status: 403 });
    return goTo(loginUrl(sign('linkedin', lead.id, new Date(Date.now() + LOGIN_MS))));
}
