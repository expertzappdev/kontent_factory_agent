import { leadRoute, reply } from '@/lib/funnel/api.server';
import { finishLinkedIn, startLinkedIn } from '@/lib/linkedin/connect.server';
import { finishMeta, startMeta } from '@/lib/meta/connect.server';

export const runtime = 'nodejs';

const PROVIDERS = { linkedin: { start: startLinkedIn, finish: finishLinkedIn }, meta: { start: startMeta, finish: finishMeta } };

/** Where the lead logs in: { url }. */
export const GET = leadRoute((request, lead, { provider }) => {
    const url = Object.hasOwn(PROVIDERS, provider) ? PROVIDERS[provider].start(lead) : null;
    return url ? reply({ url }) : reply({ error: 'Not found' }, 404);
});

/** What LinkedIn or Meta sent back: { state, code, error }. Answers { notice }, a code for the posts page, or "choose" when the lead must pick a Facebook Page. */
export const POST = leadRoute(async (request, lead, { provider }) => {
    if (!Object.hasOwn(PROVIDERS, provider)) return reply({ error: 'Not found' }, 404);
    const { state, code, error } = await request.json();
    return reply({ notice: await PROVIDERS[provider].finish(lead, { state, code, error }) });
});
