import Image from 'next/image';
import { cookies } from 'next/headers';
import mark from '@/assets/kontentgro-mark.png';
import LaunchPanel from '@/app/launch/launch-panel';
import { isLinkValid } from '@/lib/launch/link.server';
import { COOKIE, findLead } from '@/lib/launch/session.server';
import { postText } from '@/lib/publish/post-text';
import { isAgentEnabled } from '@/lib/whatsapp/inbound.server';

const NOTICES = {
    linkedin_connected: { ok: true, text: 'LinkedIn is connected. Now check the times below.' },
    linkedin_cancelled: { text: 'LinkedIn was not connected. You can try again.' },
    linkedin_failed: { text: "We couldn't connect LinkedIn. Please try again." },
};

function Message({ title, children }) {
    return (
        <section className="card">
            <h1>{title}</h1>
            {children}
        </section>
    );
}

function NewLink() {
    const number = process.env.WHATSAPP_PUBLIC_NUMBER;
    return (
        <Message title="Get a new link">
            <p>For your safety a link works once and only for 15 minutes. Send the word <b>link</b> in our WhatsApp chat and you get a new one.</p>
            {number && <a className="button" href={`https://wa.me/${number}?text=link`}>Open WhatsApp</a>}
        </Message>
    );
}

async function content(token, notice) {
    if (!isAgentEnabled()) return <Message title="We are taking a short break"><p>Please try again later. Your posts are safe.</p></Message>;
    if (typeof token === 'string' && await isLinkValid(token)) {
        return (
            <Message title="Your posts are ready">
                <p>Read them, connect your account and choose when they go live.</p>
                {/* A button and not the visit itself, because WhatsApp and virus scanners open links too. */}
                <form action="/api/launch/claim" method="post">
                    <input type="hidden" name="t" value={token} />
                    <button className="button">Continue</button>
                </form>
            </Message>
        );
    }
    const lead = await findLead((await cookies()).get(COOKIE)?.value);
    if (!lead) return <NewLink />;
    // Only posts that were finished, and only what the page shows. The rest stays on the server.
    const posts = lead.posts.filter(({ status, publish_started_at: tried }) => status !== 'failed' || tried).map((post) => ({
        idx: post.idx, platform: post.platform, text: postText(post.caption), hasImage: Boolean(post.preview_path),
        status: post.status, scheduled_at: post.scheduled_at, url: post.platform_post_url,
    }));
    return (
        <>
            <h1>{lead.name ? `Posts for ${lead.name}` : 'Your posts'}</h1>
            {Object.hasOwn(NOTICES, notice) && <p className={NOTICES[notice].ok ? 'notice ok' : 'notice'} role="status">{NOTICES[notice].text}</p>}
            <LaunchPanel posts={posts} platforms={[...new Set(lead.platforms)]} connected={lead.connected} email={lead.email} now={new Date().getTime()} until={lead.until.getTime()} />
        </>
    );
}

export default async function LaunchPage({ searchParams }) {
    const { t, notice } = await searchParams;
    return (
        <main>
            <header><Image src={mark} alt="KontentGro" height={32} width={67} priority /></header>
            {await content(t, typeof notice === 'string' ? notice : '')}
        </main>
    );
}
