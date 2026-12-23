import { backToPage, goTo, leadFromRequest } from '@/lib/launch/session.server';
import { publicUrl } from '@/lib/launch/link.server';
import { createLogger } from '@/lib/logger';
import { connectMeta, metaPlatforms } from '@/lib/meta/connect.server';
import { readSigned } from '@/lib/secrets.server';

export const runtime = 'nodejs';

const logger = createLogger({ route: '/api/meta/callback' });

/** Meta sends the lead back here with a code, or with an error when they said no. */
export async function GET(request) {
    const lead = await leadFromRequest(request);
    if (!lead) return backToPage();
    const query = new URL(request.url).searchParams;
    // The login must have been started by this lead, as for LinkedIn.
    if (readSigned('meta', query.get('state')) !== lead.id || !metaPlatforms(lead).length) return backToPage('meta_failed');
    if (!query.get('code')) {
        const reason = query.get('error') || 'no code';
        logger.warn('Meta login not finished', { brandId: lead.id, error: reason.slice(0, 100) });
        return backToPage(reason === 'access_denied' ? 'meta_cancelled' : 'meta_failed');
    }
    try {
        const result = await connectMeta(lead, query.get('code'));
        return result === 'choose' ? goTo(publicUrl('/launch/pages')) : backToPage(result);
    } catch (error) {
        logger.error('Meta login failed', { brandId: lead.id, error: error.message });
        return backToPage('meta_failed');
    }
}
