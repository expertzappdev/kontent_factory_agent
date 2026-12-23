import { claimLink } from '@/lib/launch/link.server';
import { backToPage, isOwnPage, sessionCookie } from '@/lib/launch/session.server';
import { isAgentEnabled } from '@/lib/whatsapp/inbound.server';

export const runtime = 'nodejs';

/** The Continue button: uses the link up and starts the lead's session. */
export async function POST(request) {
    if (!isOwnPage(request)) return new Response('Forbidden', { status: 403 });
    const token = (await request.formData()).get('t');
    const lead = isAgentEnabled() && typeof token === 'string' ? await claimLink(token) : null;
    // Without a session the page itself says how to get a new link. A second tap finds the session of the first.
    return lead ? backToPage(null, { 'Set-Cookie': sessionCookie(lead.brandId, lead.until) }) : backToPage();
}
