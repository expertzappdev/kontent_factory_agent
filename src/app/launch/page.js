import { cookies } from 'next/headers';
import Link from 'next/link';
import LaunchPanel from '@/app/launch/launch-panel';
import { Message, Shell } from '@/app/launch/shell';
import { connected } from '@/lib/bot/messages';
import { isWebLead } from '@/lib/funnel/web-lead.server';
import { isLinkValid } from '@/lib/launch/link.server';
import { LOGIN } from '@/lib/launch/login';
import { shownPosts } from '@/lib/launch/schedule';
import { COOKIE, findLead } from '@/lib/launch/session.server';
import { postText } from '@/lib/publish/post-text';
import { isAgentEnabled } from '@/lib/whatsapp/inbound.server';

const NOTICES = {
    not_posted: 'This post was already sent, or the page was out of date. Please check it below.',
    linkedin_cancelled: 'LinkedIn was not connected. You can try again.',
    linkedin_failed: "We couldn't connect LinkedIn. Please try again.",
    meta_partial: 'One account is connected. For the other one, connect again and leave every permission switched on.',
    meta_cancelled: 'Your account was not connected. You can try again.',
    meta_failed: "We couldn't connect your account. Please try again.",
    meta_permission: "We didn't get permission to post. Please connect again and leave every permission switched on.",
    meta_no_page: 'We found no Facebook Page that you can post to. Connect again and choose your Page in the Facebook window.',
    instagram_missing: 'We found no Instagram account linked to your Page. Link your Instagram Business or Creator account to a Facebook Page, then connect again.',
};

function OpenWhatsApp({ text, children }) {
    const number = process.env.WHATSAPP_PUBLIC_NUMBER;
    return number && <a className="button" href={`https://wa.me/${number}${text ? `?text=${text}` : ''}`}>{children}</a>;
}

function NewLink() {
    return (
        <Message title="Get a new link">
            <p>For your safety a link works once and only for 15 minutes. Send the word <b>link</b> in our WhatsApp chat and you get a new one.</p>
            <OpenWhatsApp text="link">Open WhatsApp</OpenWhatsApp>
            <p>Started on our website? <Link href="/">Go on there</Link>, in the browser you used.</p>
        </Message>
    );
}

/** The platforms behind each login that went well. */
const CONNECTED = { linkedin_connected: ['LinkedIn'], meta_connected: ['Instagram', 'Facebook'] };

/**
 * The post is already waiting in the chat, so the page opens WhatsApp by itself after 2 seconds. A plain refresh tag works on old
 * phones too. Some phones ask first or do nothing without a tap, and then the button is there.
 */
function Connected({ accounts }) {
    const number = process.env.WHATSAPP_PUBLIC_NUMBER;
    return (
        <Message title={connected(accounts)}>
            {number && <meta httpEquiv="refresh" content={`2;url=whatsapp://send?phone=${number}`} />}
            <p>{number ? 'Taking you back to WhatsApp. Your post is waiting there.' : 'Go back to our WhatsApp chat. Your post is waiting there.'}</p>
            <OpenWhatsApp>Open WhatsApp</OpenWhatsApp>
            <a className="cancel" href="/launch">Stay on this page</a>
        </Message>
    );
}

function StartLogin({ token, platform, post }) {
    const place = platform === 'LinkedIn' ? 'LinkedIn' : 'Facebook';
    return (
        <Message title={`Connect ${platform}`}>
            <p>You log in at {place} itself, and we never see your password. After that you go back to WhatsApp.</p>
            <form action="/api/launch/claim" method="post">
                <input type="hidden" name="t" value={token} />
                <input type="hidden" name="connect" value={platform} />
                <input type="hidden" name="post" value={post} />
                <button className="button">{`Continue to ${place}`}</button>
            </form>
        </Message>
    );
}

async function content({ t: token, notice, connect, post }) {
    if (!isAgentEnabled()) return <Message title="We are taking a short break"><p>Please try again later. Your posts are safe.</p></Message>;
    if (typeof token === 'string' && await isLinkValid(token)) {
        if (Object.hasOwn(LOGIN, connect)) return <StartLogin token={token} platform={connect} post={typeof post === 'string' ? post : ''} />;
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
    const accounts = Object.hasOwn(CONNECTED, notice) ? CONNECTED[notice].filter((platform) => lead.connected.includes(platform)).map((platform) => ({ platform, account: lead.accounts[platform] })) : [];
    const fromWebsite = isWebLead(lead.waId);
    if (accounts.length && !fromWebsite) return <Connected accounts={accounts} />;
    // Only what the page shows. The rest stays on the server.
    const posts = shownPosts(lead.posts).map((post) => ({
        idx: post.idx, platform: post.platform, text: postText(post.caption), hasImage: Boolean(post.preview_path),
        status: post.status, scheduled_at: post.scheduled_at, url: post.platform_post_url,
    }));
    return (
        <>
            <h1>{lead.name ? `Posts for ${lead.name}` : 'Your posts'}</h1>
            {accounts.length > 0 && <p className="notice good" role="status">{connected(accounts)}</p>}
            {Object.hasOwn(NOTICES, notice) && <p className="notice" role="status">{NOTICES[notice]}</p>}
            <LaunchPanel posts={posts} accounts={lead.accounts} now={new Date().getTime()} until={lead.until.getTime()} fromWebsite={fromWebsite} />
        </>
    );
}

export default async function LaunchPage({ searchParams }) {
    return <Shell>{await content(await searchParams)}</Shell>;
}
