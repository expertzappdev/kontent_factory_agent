import { after } from 'next/server';
import { createLogger } from '@/lib/logger';
import { safeEqual } from '@/lib/safe-equal';
import {
    isAgentEnabled,
    parseWebhookPayload,
    processInboundMessages,
    verifyWhatsAppSignature,
} from '@/lib/whatsapp/inbound.server';

export const runtime = 'nodejs';
export const maxDuration = 300; // Seconds, for the work after the answer. The most that Vercel's free plan allows.

const logger = createLogger({ route: '/api/webhooks/whatsapp' });
const MAX_BODY_BYTES = 1024 * 1024;

/** Meta's one-time webhook verification. */
export async function GET(request) {
    const { searchParams } = new URL(request.url);
    const mode = searchParams.get('hub.mode');
    const token = searchParams.get('hub.verify_token');
    const challenge = searchParams.get('hub.challenge');
    const expected = process.env.WHATSAPP_VERIFY_TOKEN;

    if (!expected || mode !== 'subscribe' || !token || !challenge || !safeEqual(token, expected)) {
        logger.warn('[WhatsAppWebhook] Verification refused', { mode, hasToken: Boolean(token) });
        return new Response('Forbidden', { status: 403 });
    }
    return new Response(challenge.slice(0, 256), { status: 200, headers: { 'Content-Type': 'text/plain' } });
}

export async function POST(request) {
    const appSecret = process.env.WHATSAPP_APP_SECRET;
    if (!appSecret) {
        logger.error('[WhatsAppWebhook] WHATSAPP_APP_SECRET is not set; refusing webhook');
        return new Response('Not configured', { status: 503 });
    }

    if (Number(request.headers.get('content-length') || 0) > MAX_BODY_BYTES) {
        return new Response('Payload too large', { status: 413 });
    }
    const rawBody = Buffer.from(await request.arrayBuffer());
    if (rawBody.length > MAX_BODY_BYTES) {
        return new Response('Payload too large', { status: 413 });
    }

    if (!verifyWhatsAppSignature(rawBody, request.headers.get('x-hub-signature-256'), appSecret)) {
        logger.warn('[WhatsAppWebhook] Invalid signature');
        return new Response('Invalid signature', { status: 401 });
    }

    let payload;
    try {
        payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
        return new Response('Invalid JSON', { status: 400 });
    }

    // Always answer 200 to a signed request, so Meta does not retry or disable the webhook.
    if (!isAgentEnabled()) {
        logger.info('[WhatsAppWebhook] Agent disabled (LAUNCH_AGENT_ENABLED); event ignored');
        return new Response('EVENT_RECEIVED', { status: 200 });
    }

    const { messages, statuses } = parseWebhookPayload(payload, process.env.WHATSAPP_PHONE_NUMBER_ID);
    for (const status of statuses) {
        if (status.status === 'failed') {
            logger.warn('[WhatsAppWebhook] Outbound message failed', { messageId: status.messageId, errorCodes: status.errorCodes });
        }
    }

    if (messages.length > 0) {
        after(async () => {
            try {
                const results = await processInboundMessages(messages);
                logger.info('[WhatsAppWebhook] Processed', { outcomes: results.map((result) => result.outcome) });
            } catch (error) {
                logger.error('[WhatsAppWebhook] Processing failed', { error: error.message });
            }
        });
    }

    return new Response('EVENT_RECEIVED', { status: 200 });
}
