import 'server-only';
import crypto from 'node:crypto';
import { db as defaultDb } from '@/lib/db';
import { detectEntry } from '@/lib/entry/entry-sources';
import { createLogger } from '@/lib/logger';
import { sendText as defaultSendText } from '@/lib/whatsapp/client.server';

const defaultLogger = createLogger({ module: 'whatsapp-inbound' });

export const RATE_LIMIT_PER_MINUTE = 10;
export const MAX_TEXT_CHARS = 1000;

const OPT_OUT_WORDS = new Set(['STOP', 'STOP ALL', 'UNSUBSCRIBE', 'OPT OUT', 'OPTOUT']);
const OPT_IN_WORDS = new Set(['START', 'UNSTOP']);
export const OPT_OUT_REPLY = "You're unsubscribed and won't get more messages from us. Reply START if you change your mind.";
export const OPT_IN_REPLY = "You're subscribed again. Send any message to continue.";

/** Meta signs the raw body with the app secret: `X-Hub-Signature-256: sha256=<hex>`. */
export function verifyWhatsAppSignature(rawBody, signatureHeader, appSecret) {
    if (!appSecret || !signatureHeader || !rawBody) return false;
    const match = /^sha256=([0-9a-f]{64})$/i.exec(String(signatureHeader).trim());
    if (!match) return false;
    const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest();
    const received = Buffer.from(match[1], 'hex');
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

/** Kill switch. Off unless explicitly "true" (fail closed). */
export function isAgentEnabled() {
    return process.env.LAUNCH_AGENT_ENABLED === 'true';
}

/** Logs show only the last 4 digits of a number. */
export function maskWaId(waId) {
    const value = String(waId || '');
    return value.length > 4 ? `${'*'.repeat(value.length - 4)}${value.slice(-4)}` : '****';
}

const asArray = (value) => (Array.isArray(value) ? value : []);
const clip = (value, max) => {
    if (value === undefined || value === null) return null;
    const text = String(value);
    return text ? text.slice(0, max) : null;
};

function normalizeReferral(referral) {
    if (!referral || typeof referral !== 'object') return null;
    const result = {
        sourceId: clip(referral.source_id, 64),
        headline: clip(referral.headline, 255),
        ctwaClid: clip(referral.ctwa_clid, 255),
    };
    return result.sourceId || result.headline || result.ctwaClid ? result : null;
}

function normalizeMessage(message, profileNames) {
    const messageId = String(message?.id || '');
    const waId = String(message?.from || '');
    if (!messageId || messageId.length > 128 || !/^\d{6,20}$/.test(waId)) return null;

    const normalized = {
        messageId,
        waId,
        profileName: clip(profileNames.get(waId), 120),
        timestamp: Number(message.timestamp) || null,
        type: 'other',
        rawType: clip(message.type, 32),
        text: null,
        mediaId: null,
        mimeType: null,
        buttonId: null,
        referral: normalizeReferral(message.referral),
    };

    if (message.type === 'text') {
        normalized.type = 'text';
        normalized.text = clip(message.text?.body, MAX_TEXT_CHARS);
    } else if (message.type === 'image') {
        normalized.type = 'image';
        normalized.mediaId = clip(message.image?.id, 64);
        normalized.mimeType = clip(message.image?.mime_type, 64);
        normalized.text = clip(message.image?.caption, MAX_TEXT_CHARS);
    } else if (message.type === 'interactive') {
        const reply = message.interactive?.button_reply || message.interactive?.list_reply;
        if (reply) {
            normalized.type = 'button';
            normalized.buttonId = clip(reply.id, 256);
            normalized.text = clip(reply.title, MAX_TEXT_CHARS);
        }
    } else if (message.type === 'button') {
        normalized.type = 'button';
        normalized.buttonId = clip(message.button?.payload, 256);
        normalized.text = clip(message.button?.text, MAX_TEXT_CHARS);
    }
    return normalized;
}

/**
 * Pulls inbound messages and delivery statuses out of a webhook payload.
 * Changes for any other phone number are ignored; with no configured number nothing is returned.
 */
export function parseWebhookPayload(payload, phoneNumberId) {
    const messages = [];
    const statuses = [];
    if (!phoneNumberId || payload?.object !== 'whatsapp_business_account') return { messages, statuses };

    for (const entry of asArray(payload.entry)) {
        for (const change of asArray(entry?.changes)) {
            if (change?.field !== 'messages') continue;
            const value = change.value || {};
            if (String(value.metadata?.phone_number_id || '') !== String(phoneNumberId)) continue;

            const profileNames = new Map(asArray(value.contacts).map((contact) => [String(contact?.wa_id || ''), contact?.profile?.name]));
            for (const message of asArray(value.messages)) {
                const normalized = normalizeMessage(message, profileNames);
                if (normalized) messages.push(normalized);
            }
            for (const status of asArray(value.statuses)) {
                statuses.push({
                    messageId: clip(status?.id, 128),
                    status: clip(status?.status, 32),
                    errorCodes: asArray(status?.errors).map((error) => error?.code).filter(Boolean),
                });
            }
        }
    }
    return { messages, statuses };
}

async function defaultHandleMessage({ brand, message }, logger) {
    // The bot flow is phase 6. Until then the message only creates or updates the lead's row.
    logger.info('[WhatsApp] Message recorded; bot flow not built yet', { brandId: brand.id, step: brand.step, type: message.type });
}

async function trySend(sendText, waId, text, logger) {
    try {
        await sendText(waId, text);
    } catch (error) {
        logger.warn('[WhatsApp] Reply failed', { waId: maskWaId(waId), error: error.message, code: error.code });
    }
}

/** Creates the lead's row on the first message. Later messages never change where the lead came from. */
async function captureLead(db, message) {
    const entry = detectEntry(message);
    await db.query(
        `INSERT INTO brands (id, wa_id, display_name, entry_source, entry_ref, ad_source_id, ad_headline, ctwa_clid, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))
         ON DUPLICATE KEY UPDATE display_name = COALESCE(display_name, VALUES(display_name))`,
        [
            crypto.randomUUID(), message.waId, message.profileName, entry.source, entry.ref,
            message.referral?.sourceId || null, message.referral?.headline || null, message.referral?.ctwaClid || null,
        ],
    );
}

/**
 * Claims the message for this lead and counts it, in one statement. Returns false for a repeat delivery.
 * Only the newest message id is kept, so an older repeat gets through here; the bot's step checks must stop it.
 */
async function claimMessage(db, { waId, messageId }) {
    // rate_count is set first because it reads the old rate_window_start.
    const [result] = await db.query(
        `UPDATE brands SET
           rate_count = IF(rate_window_start > UTC_TIMESTAMP(6) - INTERVAL 60 SECOND, rate_count + 1, 1),
           rate_window_start = IF(rate_window_start > UTC_TIMESTAMP(6) - INTERVAL 60 SECOND, rate_window_start, UTC_TIMESTAMP(6)),
           last_message_id = ?,
           updated_at = UTC_TIMESTAMP(6)
         WHERE wa_id = ? AND (last_message_id IS NULL OR last_message_id <> ?)`,
        [messageId, waId, messageId],
    );
    return result.affectedRows === 1;
}

async function processOne(message, { db, sendText, handleMessage, logger }) {
    const { waId } = message;

    await captureLead(db, message);
    if (!await claimMessage(db, message)) return 'duplicate';

    const [[brand]] = await db.query(
        'SELECT id, wa_id, display_name, step, status, entry_source, entry_ref, opted_out_at, rate_count FROM brands WHERE wa_id = ? LIMIT 1',
        [waId],
    );
    if (!brand) throw new Error('Brand row missing after insert');

    // STOP works even during a flood or for a blocked number.
    const keyword = message.type === 'text' ? String(message.text || '').trim().toUpperCase() : '';
    if (OPT_OUT_WORDS.has(keyword)) {
        const [result] = await db.query(
            'UPDATE brands SET opted_out_at = UTC_TIMESTAMP(6), updated_at = UTC_TIMESTAMP(6) WHERE id = ? AND opted_out_at IS NULL',
            [brand.id],
        );
        if (result.affectedRows === 1 && brand.status !== 'blocked') await trySend(sendText, waId, OPT_OUT_REPLY, logger);
        return 'opted_out';
    }

    if (brand.rate_count > RATE_LIMIT_PER_MINUTE) {
        logger.warn('[WhatsApp] Rate limit hit', { waId: maskWaId(waId), count: brand.rate_count });
        return 'rate_limited';
    }
    if (brand.status === 'blocked') return 'ignored_blocked';

    if (brand.opted_out_at) {
        if (!OPT_IN_WORDS.has(keyword)) return 'ignored_opted_out';
        const [result] = await db.query(
            'UPDATE brands SET opted_out_at = NULL, updated_at = UTC_TIMESTAMP(6) WHERE id = ? AND opted_out_at IS NOT NULL',
            [brand.id],
        );
        if (result.affectedRows === 1) await trySend(sendText, waId, OPT_IN_REPLY, logger);
        return 'opted_in';
    }

    await handleMessage({ brand, message }, logger);
    return 'handled';
}

/**
 * Processes parsed inbound messages one by one. One failing message does not stop the others.
 * Returns one outcome per message: duplicate | rate_limited | opted_out | opted_in |
 * ignored_opted_out | ignored_blocked | handled | error.
 */
export async function processInboundMessages(messages, deps = {}) {
    const context = {
        db: deps.db || defaultDb,
        sendText: deps.sendText || defaultSendText,
        handleMessage: deps.handleMessage || defaultHandleMessage,
        logger: deps.logger || defaultLogger,
    };

    const results = [];
    for (const message of messages) {
        try {
            results.push({ messageId: message.messageId, outcome: await processOne(message, context) });
        } catch (error) {
            context.logger.error('[WhatsApp] Inbound message failed', {
                messageId: message.messageId,
                waId: maskWaId(message.waId),
                error: error.message,
            });
            results.push({ messageId: message.messageId, outcome: 'error' });
        }
    }
    return results;
}
