import 'server-only';
import { tellConnected } from '@/lib/bot/posting.server';
import { db } from '@/lib/db';
import { finishLogin, loginUrl } from '@/lib/linkedin/linkedin.server';
import { createLogger } from '@/lib/logger';
import { encrypt, LOGIN_MS, readSigned, sign } from '@/lib/secrets.server';

const logger = createLogger({ area: 'linkedin-login' });

/** The address of LinkedIn's login for this lead, or null when none of the posts is for LinkedIn. */
export const startLinkedIn = (lead) => (lead.platforms.includes('LinkedIn') ? loginUrl(lead, sign('linkedin', lead.id, new Date(Date.now() + LOGIN_MS))) : null);

/** Uses what LinkedIn sent back: a code, or an error when the lead said no. Returns the notice for the lead. */
export async function finishLinkedIn(lead, { state, code, error: refused }) {
    // The login must have been started by this lead. Otherwise someone could connect their account to another lead's posts.
    if (readSigned('linkedin', state) !== lead.id || !lead.platforms.includes('LinkedIn')) return 'linkedin_failed';
    if (refused || !code) {
        const reason = refused || 'no code';
        logger.warn('LinkedIn login not finished', { brandId: lead.id, error: reason.slice(0, 100) });
        return /cancel|denied/.test(reason) ? 'linkedin_cancelled' : 'linkedin_failed';
    }
    try {
        const { token, expiresAt, urn, email } = await finishLogin(lead, code);
        await db.query(
            `UPDATE brands SET linkedin_member_urn = ?, linkedin_token_enc = ?, linkedin_token_expires_at = ?, linkedin_connected_at = UTC_TIMESTAMP(6),
               email = COALESCE(?, email), step = IF(step IN ('preview_sent', 'link_opened'), 'connected', step), updated_at = UTC_TIMESTAMP(6) WHERE id = ?`,
            [urn, encrypt(token), expiresAt, email?.length <= 190 ? email : null, lead.id],
        );
    } catch (error) {
        logger.error('LinkedIn login failed', { brandId: lead.id, error: error.message });
        return 'linkedin_failed';
    }
    await tellConnected(lead.id, ['LinkedIn'], lead.tapped);
    return 'linkedin_connected';
}
