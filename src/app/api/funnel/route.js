import crypto from 'node:crypto';
import { after } from 'next/server';
import { enabledPlatforms } from '@/lib/campaign/platforms';
import { reply, sessionRoute, siteRoute } from '@/lib/funnel/api.server';
import { answerFunnel, loadFunnel } from '@/lib/funnel/funnel.server';

export const runtime = 'nodejs';
export const maxDuration = 300; // Seconds, for the work after the answer. The most that Vercel's free plan allows.

const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // Vercel takes 4.5 MB. The page makes pictures smaller before it sends them.

/** The screen to show now, and the platforms we offer. The waiting screen asks for it again and again. */
export const GET = siteRoute(async (request, { brandId }) => reply({ state: brandId ? await loadFunnel(brandId) : null, platforms: enabledPlatforms() }));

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

/** One answer: { button }, { text }, or the bytes of a picture. Answers { state, notice }. */
export const POST = sessionRoute(async (request, { brandId }) => {
    const message = await readMessage(request);
    return message ? reply(await answerFunnel(brandId, message, after)) : reply({ error: "We couldn't use that. Please try again." }, 400);
});
