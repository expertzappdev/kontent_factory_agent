import { claimLink, publicUrl } from '@/lib/launch/link.server';
import { LOGIN } from '@/lib/launch/login';
import { backToPage, goTo, isOwnPage, postCookie, sessionCookie } from '@/lib/launch/session.server';
import { isAgentEnabled } from '@/lib/whatsapp/inbound.server';

export const runtime = 'nodejs';

/** The Continue button: uses the link up and starts the lead's session. A link that was sent to connect an account goes on to that login. */
export async function POST(request) {
    if (!isOwnPage(request)) return new Response('Forbidden', { status: 403 });
    const form = await request.formData();
    const [token, connect] = [form.get('t'), form.get('connect')];
    const lead = isAgentEnabled() && typeof token === 'string' ? await claimLink(token) : null;
    // Without a session the page itself says how to get a new link. A second tap finds the session of the first.
    if (!lead) return backToPage();
    const cookie = { 'Set-Cookie': sessionCookie(lead.brandId, lead.until) };
    const response = Object.hasOwn(LOGIN, connect) ? goTo(publicUrl(LOGIN[connect]), cookie) : backToPage(null, cookie);
    response.headers.append('Set-Cookie', postCookie(form.get('post')));
    return response;
}
