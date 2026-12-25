import { previewOf } from '@/lib/launch/preview.server';
import { leadFromRequest } from '@/lib/launch/session.server';

export const runtime = 'nodejs';

/** The preview image of one of the lead's own posts. */
export async function GET(request, { params }) {
    const lead = await leadFromRequest(request);
    return lead ? previewOf(lead, (await params).idx) : new Response('Forbidden', { status: 403 });
}
