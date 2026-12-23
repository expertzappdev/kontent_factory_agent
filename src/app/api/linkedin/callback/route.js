import { tellConnected } from '@/lib/bot/posting.server';
import { db } from '@/lib/db';
import { backToPage, leadFromRequest } from '@/lib/launch/session.server';
import { finishLogin } from '@/lib/linkedin/linkedin.server';
import { createLogger } from '@/lib/logger';
import { encrypt, readSigned } from '@/lib/secrets.server';

export const runtime = 'nodejs';

const logger = createLogger({ route: '/api/linkedin/callback' });

/** LinkedIn sends the lead back here with a code, or with an error when they said no. */
export async function GET(request) {
    const lead = await leadFromRequest(request);
    if (!lead) return backToPage();
    const query = new URL(request.url).searchParams;
    // The login must have been started by this lead. Otherwise someone could connect their account to another lead's posts.
    if (readSigned('linkedin', query.get('state')) !== lead.id || !lead.platforms.includes('LinkedIn')) return backToPage('linkedin_failed');
    if (query.get('error') || !query.get('code')) {
        const reason = query.get('error') || 'no code';
        logger.warn('LinkedIn login not finished', { brandId: lead.id, error: reason.slice(0, 100) });
        return backToPage(/cancel|denied/.test(reason) ? 'linkedin_cancelled' : 'linkedin_failed');
    }
    try {
        const { token, expiresAt, urn, email } = await finishLogin(query.get('code'));
        await db.query(
            `UPDATE brands SET linkedin_member_urn = ?, linkedin_token_enc = ?, linkedin_token_expires_at = ?, linkedin_connected_at = UTC_TIMESTAMP(6),
               email = COALESCE(?, email), step = IF(step IN ('preview_sent', 'link_opened'), 'connected', step), updated_at = UTC_TIMESTAMP(6) WHERE id = ?`,
            [urn, encrypt(token), expiresAt, email?.length <= 190 ? email : null, lead.id],
        );
    } catch (error) {
        logger.error('LinkedIn login failed', { brandId: lead.id, error: error.message });
        return backToPage('linkedin_failed');
    }
    await tellConnected(lead.id, ['LinkedIn'], lead.tapped);
    return backToPage('linkedin_connected');
}
