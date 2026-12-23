import { leadFromRequest } from '@/lib/launch/session.server';
import { readSavedFile } from '@/lib/storage.server';

export const runtime = 'nodejs';

/** The preview image of one of the lead's own posts. */
export async function GET(request, { params }) {
    const lead = await leadFromRequest(request);
    if (!lead) return new Response('Forbidden', { status: 403 });
    const { idx } = await params;
    const post = lead.posts.find((one) => String(one.idx) === idx);
    if (!post?.preview_path) return new Response('Not found', { status: 404 });
    return new Response(await readSavedFile(post.preview_path), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' } });
}
