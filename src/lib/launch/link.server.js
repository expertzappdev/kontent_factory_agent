import 'server-only';
import crypto from 'node:crypto';
import { db } from '@/lib/db';
import { isWebLead } from '@/lib/funnel/web-lead.server';
import { trialEnd } from '@/lib/trial';

const LINK_MINUTES = 15;
const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const VALID = "launch_token_hash = ? AND launch_token_used_at IS NULL AND launch_token_expires_at > UTC_TIMESTAMP(6) AND status = 'active'";

export function publicUrl(path) {
    const base = process.env.PUBLIC_BASE_URL;
    if (!base) throw new Error('PUBLIC_BASE_URL is not set');
    return new URL(path, base).href;
}

/** Where LinkedIn (`linkedin`) or Meta (`meta`) sends the lead back: a lead from the website to KontentGro, which passes the answer on. */
export function callbackUrl(lead, provider) {
    if (!isWebLead(lead.waId)) return publicUrl(`/api/${provider}/callback`);
    if (!process.env.KONTENTGRO_URL) throw new Error('KONTENTGRO_URL is not set');
    return new URL(`/api/free-posts/${provider}/callback`, process.env.KONTENTGRO_URL).href;
}

/** A new link to the posting page, or straight to the login that one post needs. It works once, for 15 minutes, and replaces the lead's earlier link. */
export async function createLaunchLink(brandId, { connect, post } = {}) {
    const token = crypto.randomBytes(32).toString('base64url');
    await db.query(
        `UPDATE brands SET launch_token_hash = ?, launch_token_expires_at = UTC_TIMESTAMP(6) + INTERVAL ? MINUTE, launch_token_used_at = NULL,
           updated_at = UTC_TIMESTAMP(6) WHERE id = ?`,
        [hash(token), LINK_MINUTES, brandId],
    );
    return publicUrl(`/launch?${new URLSearchParams({ t: token, ...(connect && { connect }), ...(post && { post }) })}`);
}

/** Whether the link still works. Looking does not use it up, because WhatsApp and virus scanners open links too. */
export async function isLinkValid(token) {
    const [rows] = await db.query(`SELECT id FROM brands WHERE ${VALID} LIMIT 1`, [hash(token)]);
    return rows.length > 0;
}

/** Uses the link up. Returns the lead's id and the end of the trial, or null when it was used, replaced or too old. */
export async function claimLink(token) {
    const [{ affectedRows }] = await db.query(
        `UPDATE brands SET launch_token_used_at = UTC_TIMESTAMP(6), step = IF(step = 'preview_sent', 'link_opened', step), updated_at = UTC_TIMESTAMP(6) WHERE ${VALID}`,
        [hash(token)],
    );
    if (!affectedRows) return null;
    const [[lead]] = await db.query('SELECT id, created_at FROM brands WHERE launch_token_hash = ? LIMIT 1', [hash(token)]);
    return lead ? { brandId: lead.id, until: trialEnd(lead.created_at) } : null;
}
