import 'server-only';
import { readSavedFile } from '@/lib/storage.server';

/** The answer with the preview image of one of the lead's own posts. */
export async function previewOf(lead, idx) {
    const post = lead.posts.find((one) => String(one.idx) === idx);
    if (!post?.preview_path) return new Response('Not found', { status: 404 });
    return new Response(await readSavedFile(post.preview_path), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' } });
}
