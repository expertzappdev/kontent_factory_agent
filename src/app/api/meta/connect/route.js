import { backToPage, goTo, leadFromRequest } from '@/lib/launch/session.server';
import { metaPlatforms, scopesFor } from '@/lib/meta/connect.server';
import { metaLoginUrl } from '@/lib/meta/graph.server';
import { LOGIN_MS, sign } from '@/lib/secrets.server';

export const runtime = 'nodejs';

/** One login for Facebook and Instagram, with permissions only for the platforms the lead chose. */
export async function GET(request) {
    const lead = await leadFromRequest(request);
    if (!lead) return backToPage();
    const platforms = metaPlatforms(lead);
    if (!platforms.length) return new Response('Forbidden', { status: 403 });
    return goTo(metaLoginUrl(sign('meta', lead.id, new Date(Date.now() + LOGIN_MS)), scopesFor(platforms)));
}
