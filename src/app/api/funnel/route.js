import crypto from 'node:crypto';
import { after } from 'next/server';
import { answerFunnel, FunnelError, loadFunnel } from '@/lib/funnel/funnel.server';
import { brandIdFromRequest, isOwnPage } from '@/lib/launch/session.server';

export const runtime = 'nodejs';
export const maxDuration = 300; // Seconds, for the work after the answer. The most that Vercel's free plan allows.

const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // Vercel takes 4.5 MB. The page makes pictures smaller before it sends them.
const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** The screen to show now. The waiting screen asks for it again and again. */
export async function GET(request) {
    const brandId = brandIdFromRequest(request);
    return reply({ state: brandId ? await loadFunnel(brandId) : null });
}

async function readMessage(request) {
    if (!/^image\//.test(request.headers.get('content-type') || '')) {
        const body = await request.json().catch(() => null);
        if (typeof body?.button === 'string') return { type: 'interactive', buttonId: body.button.slice(0, 40) };
        return typeof body?.text === 'string' ? { type: 'text', text: body.text.slice(0, 1000) } : null;
    }
    if (Number(request.headers.get('content-length') || 0) > MAX_IMAGE_BYTES) return null;
    const file = Buffer.from(await request.arrayBuffer());
    if (file.length > MAX_IMAGE_BYTES) return null;
    return { type: 'image', file, mediaId: crypto.createHash('sha256').update(file).digest('hex').slice(0, 16), timestamp: Math.floor(Date.now() / 1000) };
}

/** One answer: { button }, { text }, or the bytes of a picture. */
export async function POST(request) {
    const brandId = isOwnPage(request) ? brandIdFromRequest(request) : null;
    if (!brandId) return reply({ error: 'Your session has ended. Please reload the page.' }, 403);
    const message = await readMessage(request);
    if (!message) return reply({ error: "We couldn't use that. Please try again." }, 400);
    try {
        return reply(await answerFunnel(brandId, message, after));
    } catch (error) {
        if (error instanceof FunnelError) return reply({ error: error.message }, 429);
        throw error;
    }
}
