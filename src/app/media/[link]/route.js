import { readSigned } from '@/lib/secrets.server';
import { readSavedFile } from '@/lib/storage.server';

export const runtime = 'nodejs';

/** One image for Instagram, which fetches it itself. The link is signed, for this image only, and ends after an hour. */
export async function GET(request, { params }) {
    const saved = readSigned('media', (await params).link.replace(/\.jpg$/, ''));
    if (!saved) return new Response('Not found', { status: 404 });
    return new Response(await readSavedFile(saved), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}
