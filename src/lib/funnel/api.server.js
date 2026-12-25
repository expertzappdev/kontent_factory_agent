import 'server-only';
import { FunnelError } from '@/lib/funnel/funnel.server';
import { loadLead } from '@/lib/launch/lead.server';
import { safeEqual } from '@/lib/safe-equal';
import { readSigned, sign } from '@/lib/secrets.server';
import { isAgentEnabled } from '@/lib/whatsapp/inbound.server';

export const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** What KontentGro keeps for the visitor and sends back as `x-lead-session`. */
export const newSession = (brandId, until) => sign('site', brandId, until);

/**
 * Wraps a route of the API behind kontentgro.com/resources/free-posts. Only KontentGro's server may call it, with
 * KONTENTGRO_API_SECRET. `run` gets the request and { brandId, visitor, params }: the lead of this session, if any, and the visitor's internet address.
 */
export const siteRoute = (run) => async (request, context) => {
    const secret = process.env.KONTENTGRO_API_SECRET;
    if (!secret || !safeEqual(request.headers.get('authorization') || '', `Bearer ${secret}`)) return reply({ error: 'Forbidden' }, 403);
    if (!isAgentEnabled()) return reply({ error: 'We are taking a short break. Please try again later.' }, 503);
    try {
        return await run(request, { brandId: readSigned('site', request.headers.get('x-lead-session')), visitor: request.headers.get('x-visitor-address') || 'unknown', params: await context?.params });
    } catch (error) {
        if (error instanceof FunnelError) return reply({ error: error.message }, 400);
        throw error;
    }
};

const ENDED = 'Your session has ended. Please reload the page.';

/** The same for a route that needs a session. */
export const sessionRoute = (run) => siteRoute((request, context) => (context.brandId ? run(request, context) : reply({ error: ENDED }, 401)));

/** The same for a route that needs finished posts: `run` gets the lead instead of the id. */
export const leadRoute = (run) => sessionRoute(async (request, { brandId, params }) => {
    const lead = await loadLead(brandId);
    return lead ? run(request, lead, params) : reply({ error: ENDED }, 401);
});
