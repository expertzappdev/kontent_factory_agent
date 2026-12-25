import { after } from 'next/server';
import { findWebsite } from '@/lib/bot/website';
import { emailProblem, missingWebsite, websiteExists } from '@/lib/funnel/exists.server';
import { answerFunnel, FunnelError, startLead } from '@/lib/funnel/funnel.server';
import { brandIdFromRequest, isOwnPage, sessionCookie } from '@/lib/launch/session.server';
import { trialEnd } from '@/lib/trial';
import { isAgentEnabled } from '@/lib/whatsapp/inbound.server';

export const runtime = 'nodejs';
export const maxDuration = 300; // Seconds, for the work after the answer. The most that Vercel's free plan allows.

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z\d-]{2,}$/i;
const refuse = (error, status = 400) => Response.json({ error }, { status });

/** The first form: { email, website }. Starts the lead's session in this browser. */
export async function POST(request) {
    if (!isOwnPage(request)) return refuse('Forbidden', 403);
    if (!isAgentEnabled()) return refuse('We are taking a short break. Please try again later.', 503);
    const body = await request.json().catch(() => null);
    const email = String(body?.email || '').trim().toLowerCase();
    if (email.length > 120 || !EMAIL.test(email)) return refuse('Please enter your email address, for example you@yourbrand.com.');
    const url = findWebsite(String(body.website || '').slice(0, 600));
    if (!url) return refuse('Please enter your website, for example www.yourbrand.com.');
    // Before the lead is made, so a typing mistake does not use up the free posts.
    const [problem, found] = await Promise.all([emailProblem(email), websiteExists(url)]);
    if (problem) return refuse(problem);
    if (!found) return refuse(missingWebsite(url));
    try {
        // Vercel sets x-real-ip itself, so a visitor cannot choose it. Another server's proxy must do the same.
        const brandId = await startLead({ email, address: request.headers.get('x-real-ip') || 'unknown', current: brandIdFromRequest(request) });
        const answer = await answerFunnel(brandId, { type: 'text', text: url }, after);
        return Response.json(answer, { headers: { 'Set-Cookie': sessionCookie(brandId, trialEnd(new Date())) } });
    } catch (error) {
        if (error instanceof FunnelError) return refuse(error.message);
        throw error;
    }
}
