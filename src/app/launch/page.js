import { cookies } from 'next/headers';
import LaunchPanel from '@/app/launch/launch-panel';
import { Message, Shell } from '@/app/launch/shell';
import { isLinkValid } from '@/lib/launch/link.server';
import { COOKIE, findLead } from '@/lib/launch/session.server';
import { postText } from '@/lib/publish/post-text';
import { isAgentEnabled } from '@/lib/whatsapp/inbound.server';

const NOTICES = {
    linkedin_connected: { ok: true, text: 'LinkedIn is connected. Now tap Post under each post.' },
    not_posted: { text: 'This post was already sent, or the page was out of date. Please check it below.' },
    linkedin_cancelled: { text: 'LinkedIn was not connected. You can try again.' },
    linkedin_failed: { text: "We couldn't connect LinkedIn. Please try again." },
    meta_connected: { ok: true, text: 'Your account is connected. Now tap Post under each post.' },
    meta_partial: { text: 'One account is connected. For the other one, connect again and leave every permission switched on.' },
    meta_cancelled: { text: 'Your account was not connected. You can try again.' },
    meta_failed: { text: "We couldn't connect your account. Please try again." },
    meta_permission: { text: "We didn't get permission to post. Please connect again and leave every permission switched on." },
    meta_no_page: { text: 'We found no Facebook Page that you can post to. Connect again and choose your Page in the Facebook window.' },
    instagram_missing: { text: 'We found no Instagram account linked to your Page. Link your Instagram Business or Creator account to a Facebook Page, then connect again.' },
};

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
            <LaunchPanel posts={posts} accounts={lead.accounts} now={new Date().getTime()} until={lead.until.getTime()} />
        </>
    );
}

export default async function LaunchPage({ searchParams }) {
    const { t, notice } = await searchParams;
    return (
        <Shell>{await content(t, typeof notice === 'string' ? notice : '')}</Shell>
    );
}
