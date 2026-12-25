import { leadRoute, reply } from '@/lib/funnel/api.server';
import { createLogger } from '@/lib/logger';
import { choosePage, loadPages } from '@/lib/meta/connect.server';

export const runtime = 'nodejs';

const logger = createLogger({ route: '/api/funnel/pages' });

async function attempt(lead, run, otherwise) {
    try {
        return await run();
    } catch (error) {
        logger.error('Facebook Pages failed', { brandId: lead.id, error: error.message });
        return otherwise;
    }
}

/** The Facebook Pages to choose from: { pages: [{ id, name, instagram }] }. Empty when the lead must log in again. */
export const GET = leadRoute(async (request, lead) => {
    const login = await attempt(lead, () => loadPages(lead), null);
    return reply({ pages: (login?.pages || []).map(({ id, name, instagram }) => ({ id, name, instagram: instagram?.username || null })) });
});

/** The chosen one: { page }. Answers { notice }. */
export const POST = leadRoute(async (request, lead) => {
    const { page } = await request.json();
    return reply({ notice: await attempt(lead, () => choosePage(lead, page), 'meta_failed') });
});
