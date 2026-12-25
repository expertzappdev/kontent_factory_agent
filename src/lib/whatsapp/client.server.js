import 'server-only';
import { isWebLead, openReplies } from '@/lib/funnel/web-lead.server';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ module: 'whatsapp-client' });

const DEFAULT_GRAPH_VERSION = 'v23.0';
const API_TIMEOUT_MS = 15_000;
const MEDIA_TIMEOUT_MS = 30_000;
const GET_ATTEMPTS = 3;

export const TEMPLATE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const TEMPLATE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export class WhatsAppApiError extends Error {
    constructor(message, { status = 0, code = null, subcode = null } = {}) {
        super(message);
        this.name = 'WhatsAppApiError';
        this.status = status;
        this.code = code;
        this.subcode = subcode;
    }
}

function getConfig() {
    const token = process.env.WHATSAPP_ACCESS_TOKEN;
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    if (!token || !phoneNumberId) {
        throw new WhatsAppApiError('WhatsApp is not configured (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID)');
    }
    const version = process.env.WHATSAPP_GRAPH_VERSION || DEFAULT_GRAPH_VERSION;
    return { token, phoneNumberId, baseUrl: `https://graph.facebook.com/${version}` };
}

// Meta error text never contains our token; keep only the safe fields.
async function toApiError(response, action) {
    let payload = {};
    try {
        payload = await response.json();
    } catch {
        // Body was not JSON; status alone is enough.
    }
    const error = payload?.error || {};
    return new WhatsAppApiError(`${action} failed: ${error.message || `HTTP ${response.status}`}`, {
        status: response.status,
        code: error.code ?? null,
        subcode: error.error_subcode ?? null,
    });
}

const isTransient = (status) => status === 429 || status >= 500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Only idempotent GETs are retried. Sends are not: a lost response would mean a duplicate message.
async function getWithRetry(url, { token, timeoutMs, action }) {
    let lastError;
    for (let attempt = 1; attempt <= GET_ATTEMPTS; attempt += 1) {
        try {
            const response = await fetch(url, {
                headers: { Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(timeoutMs),
            });
            if (response.ok) return response;
            lastError = await toApiError(response, action);
            if (!isTransient(response.status)) throw lastError;
        } catch (error) {
            if (error instanceof WhatsAppApiError && !isTransient(error.status)) throw error;
            lastError = error;
        }
        if (attempt < GET_ATTEMPTS) await sleep(200 * 2 ** attempt + Math.floor(Math.random() * 200));
    }
    logger.warn(`[WhatsApp] ${action} failed after ${GET_ATTEMPTS} attempts`, { error: lastError?.message });
    throw lastError;
}

async function postMessage(body) {
    if (isWebLead(body.to)) {
        openReplies()?.push(body.text?.body ?? body.interactive?.body.text ?? '');
        return { messageId: null };
    }
    const { token, phoneNumberId, baseUrl } = getConfig();
    const response = await fetch(`${baseUrl}/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!response.ok) throw await toApiError(response, 'Send message');
    const data = await response.json();
    return { messageId: data?.messages?.[0]?.id || null };
}

export function sendText(to, text, { previewUrl = false } = {}) {
    return postMessage({ to, type: 'text', text: { body: String(text).slice(0, 4096), preview_url: previewUrl } });
}

const imageHeader = (imageId) => imageId && { header: { type: 'image', image: { id: imageId } } };

/** Up to 3 reply buttons: [{ id, title }] (title max 20 chars), under an uploaded image when there is one. */
export function sendButtons(to, bodyText, buttons, imageId) {
    return postMessage({
        to,
        type: 'interactive',
        interactive: {
            type: 'button',
            ...imageHeader(imageId),
            body: { text: String(bodyText).slice(0, 1024) },
            action: {
                buttons: buttons.slice(0, 3).map((button) => ({
                    type: 'reply',
                    reply: { id: String(button.id).slice(0, 256), title: String(button.title).slice(0, 20) },
                })),
            },
        },
    });
}

/** One list to pick from, up to 10 rows: [{ id, title, description? }] (title max 24 chars, `button` max 20). */
export function sendList(to, bodyText, button, rows) {
    return postMessage({
        to,
        type: 'interactive',
        interactive: {
            type: 'list',
            body: { text: String(bodyText).slice(0, 1024) },
            action: { button: String(button).slice(0, 20), sections: [{ rows: rows.slice(0, 10) }] },
        },
    });
}

/** One button that opens a web page (title max 20 chars), under an uploaded image when there is one. */
export function sendLink(to, bodyText, title, url, imageId) {
    return postMessage({
        to,
        type: 'interactive',
        interactive: {
            type: 'cta_url',
            ...imageHeader(imageId),
            body: { text: String(bodyText).slice(0, 1024) },
            action: { name: 'cta_url', parameters: { display_text: String(title).slice(0, 20), url } },
        },
    });
}

export function sendTemplate(to, name, languageCode, components = []) {
    return postMessage({ to, type: 'template', template: { name, language: { code: languageCode }, components } });
}

function matchesImageSignature(buffer, mimeType) {
    if (mimeType === 'image/jpeg') return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    if (mimeType === 'image/png') return buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (mimeType === 'image/webp') return buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
    return false;
}

async function readCapped(response, maxBytes) {
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) {
            await reader.cancel();
            throw new WhatsAppApiError(`Media is larger than ${maxBytes} bytes`);
        }
        chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
}

/**
 * Downloads an inbound media file. Checks the declared type and size before downloading,
 * caps the bytes read, and checks the file signature against the declared type.
 */
export async function downloadMedia(mediaId, { allowedTypes = TEMPLATE_IMAGE_TYPES, maxBytes = TEMPLATE_IMAGE_MAX_BYTES } = {}) {
    if (!/^\d{1,32}$/.test(String(mediaId || ''))) throw new WhatsAppApiError('Invalid media id');
    const { token, baseUrl } = getConfig();

    const metaResponse = await getWithRetry(`${baseUrl}/${mediaId}`, { token, timeoutMs: API_TIMEOUT_MS, action: 'Media lookup' });
    const meta = await metaResponse.json();
    const mimeType = String(meta?.mime_type || '').split(';')[0].trim().toLowerCase();
    if (!allowedTypes.includes(mimeType)) throw new WhatsAppApiError(`Media type not allowed: ${mimeType || 'unknown'}`);
    if (Number(meta?.file_size) > maxBytes) throw new WhatsAppApiError(`Media is larger than ${maxBytes} bytes`);

    let mediaUrl;
    try {
        mediaUrl = new URL(meta?.url);
    } catch {
        throw new WhatsAppApiError('Media lookup returned no URL');
    }
    if (mediaUrl.protocol !== 'https:' || !/(^|\.)(fbsbx|facebook|whatsapp)\.(com|net)$/i.test(mediaUrl.hostname)) {
        throw new WhatsAppApiError('Media URL is not a Meta host');
    }

    const fileResponse = await getWithRetry(mediaUrl.toString(), { token, timeoutMs: MEDIA_TIMEOUT_MS, action: 'Media download' });
    const buffer = await readCapped(fileResponse, maxBytes);
    if (!matchesImageSignature(buffer, mimeType)) throw new WhatsAppApiError('Media content does not match its type');
    return { buffer, mimeType };
}

/** Uploads bytes to WhatsApp and returns the media id to use in sendButtons. */
export async function uploadMedia(buffer, mimeType, filename = 'image') {
    const { token, phoneNumberId, baseUrl } = getConfig();
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    form.append('file', new Blob([buffer], { type: mimeType }), filename);
    const response = await fetch(`${baseUrl}/${phoneNumberId}/media`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
        signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS),
    });
    if (!response.ok) throw await toApiError(response, 'Media upload');
    const data = await response.json();
    if (!data?.id) throw new WhatsAppApiError('Media upload returned no id');
    return data.id;
}
