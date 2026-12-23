import { backToPage, isOwnPage, leadFromRequest } from '@/lib/launch/session.server';
import { createLogger } from '@/lib/logger';
import { choosePage } from '@/lib/meta/connect.server';

export const runtime = 'nodejs';

const logger = createLogger({ route: '/api/meta/page' });

/** The lead chose one of their Facebook Pages. */
export async function POST(request) {
    const lead = isOwnPage(request) ? await leadFromRequest(request) : null;
    if (!lead) return new Response('Forbidden', { status: 403 });
    try {
        return backToPage(await choosePage(lead, (await request.formData()).get('page')));
    } catch (error) {
        logger.error('Page not saved', { brandId: lead.id, error: error.message });
        return backToPage('meta_failed');
    }
}
