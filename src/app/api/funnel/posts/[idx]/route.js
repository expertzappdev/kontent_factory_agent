import { leadRoute } from '@/lib/funnel/api.server';
import { previewOf } from '@/lib/launch/preview.server';

export const runtime = 'nodejs';

/** The preview image of one post. */
export const GET = leadRoute((request, lead, { idx }) => previewOf(lead, idx));
