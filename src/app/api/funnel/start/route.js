import { after } from 'next/server';
import { findWebsite } from '@/lib/bot/website';
import { newSession, reply, siteRoute } from '@/lib/funnel/api.server';
import { emailProblem, missingWebsite, websiteExists } from '@/lib/funnel/exists.server';
import { answerFunnel, startLead } from '@/lib/funnel/funnel.server';
import { trialEnd } from '@/lib/trial';

export const runtime = 'nodejs';
export const maxDuration = 300; // Seconds, for the work after the answer. The most that Vercel's free plan allows.

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z\d-]{2,}$/i;
const refuse = (error) => reply({ error }, 400);

/** The first form: { email, website }. Answers { state, notice, session, until }. */
export const POST = siteRoute(async (request, { brandId: current, visitor }) => {
    const body = await request.json().catch(() => null);
    const email = String(body?.email || '').trim().toLowerCase();
    if (email.length > 120 || !EMAIL.test(email)) return refuse('Please enter your email address, for example you@yourbrand.com.');
    const url = findWebsite(String(body.website || '').slice(0, 600));
    if (!url) return refuse('Please enter your website, for example www.yourbrand.com.');
    // Before the lead is made, so a typing mistake does not use up the free posts.
    const [problem, found] = await Promise.all([emailProblem(email), websiteExists(url)]);
    if (problem) return refuse(problem);
    if (!found) return refuse(missingWebsite(url));
    const brandId = await startLead({ email, address: visitor, current });
    const until = trialEnd(new Date());
    return reply({ ...await answerFunnel(brandId, { type: 'text', text: url }, after), session: newSession(brandId, until), until });
});
