'use client';

import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { openPosts, suggestTime } from '@/lib/launch/schedule';

const POLL_MS = 4000;
const never = () => () => {};
const two = (number) => String(number).padStart(2, '0');
/** A time as the browser's date and time field wants it, in the lead's own time zone. */
const toField = (time) => {
    const date = new Date(time);
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
};
const toText = (time) => new Date(time).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Logins: LinkedIn has its own, Facebook and Instagram share one. */
const LOGINS = [{ covers: ['LinkedIn'], href: '/api/linkedin/connect' }, { covers: ['Instagram', 'Facebook'], href: '/api/meta/connect' }];

function Login({ platforms, href, accounts }) {
    const open = platforms.filter((platform) => accounts[platform] === undefined);
    return (
        <li>
            {platforms.map((platform) => (
                <p key={platform}>{platform} <span className="muted">{accounts[platform] === undefined ? 'not connected' : accounts[platform] || 'connected'}</span></p>
            ))}
            {open.includes('Instagram') && <p className="muted">Instagram needs a Business or Creator account linked to a Facebook Page.</p>}
            <a className={open.length ? 'button small' : ''} href={href}>{open.length ? `Connect ${open.join(' & ')}` : 'Change account'}</a>
        </li>
    );
}

function Status({ post, isOpen, isFirst, value, onChange, limits }) {
    if (post.status === 'published') return <p className="ok">Live. {post.url && <a href={post.url} target="_blank" rel="noreferrer">See the post</a>}</p>;
    if (post.status === 'failed') return <p className="bad">{post.platform} did not accept this post, so it was not published.</p>;
    if (post.status === 'needs_check') return <p className="bad">We could not confirm this post. Please look at your {post.platform} profile.</p>;
    if (isFirst) return <p><b>Goes live right away</b></p>;
    if (isOpen) {
        return (
            <label>
                Goes live on
                <input type="datetime-local" value={value} min={limits.min} max={limits.max} onChange={(event) => onChange(event.target.value)} required />
            </label>
        );
    }
    if (post.status === 'draft') return <p className="muted">Connect {post.platform} to choose a time.</p>;
    return <p className="busy">Being published now…</p>;
}

/** The lead's posts, accounts and times. Everything about time waits for the browser, because only it knows the time zone. */
export default function LaunchPanel({ posts, platforms, accounts, now, until }) {
    const router = useRouter();
    const connected = Object.keys(accounts);
    const inBrowser = useSyncExternalStore(never, () => true, () => false);
    const [chosen, setChosen] = useState({});
    const [state, setState] = useState({});
    const { open, first } = openPosts(posts, connected, now);
    const later = open.filter((post) => post !== first);
    const busy = posts.some(({ status, scheduled_at: at }) => status === 'publishing' || (status === 'scheduled' && Date.parse(at) <= now));

    // A post takes some seconds to go out. Look again until it has.
    useEffect(() => {
        if (!busy) return undefined;
        const timer = setInterval(() => router.refresh(), POLL_MS);
        return () => clearInterval(timer);
    }, [busy, router]);

    const drafts = later.filter(({ status }) => status === 'draft');
    const valueOf = (post) => {
        if (chosen[post.idx] !== undefined) return chosen[post.idx];
        const time = post.status === 'scheduled' ? post.scheduled_at : suggestTime(drafts.indexOf(post), now, until);
        return time ? toField(time) : '';
    };

    async function submit(event) {
        event.preventDefault();
        setState({ saving: true });
        try {
            const wanted = open.map((post) => ({ idx: post.idx, at: post === first ? null : new Date(valueOf(post)).toISOString() }));
            const response = await fetch('/api/launch/schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ posts: wanted }) });
            const { error } = await response.json();
            if (!response.ok) throw new Error(error);
            setChosen({});
            setState({ saved: true });
            router.replace('/launch'); // Without the notice in the address.
            router.refresh();
        } catch (error) {
            setState({ error: error.message || 'Please check your connection and try again.' });
        }
    }

    const action = first ? (later.length ? 'Post now and schedule the rest' : 'Post now') : drafts.length ? 'Schedule' : 'Save times';
    return (
        <form onSubmit={submit}>
            <section className="card">
                <h2>Your accounts</h2>
                <ul className="accounts">
                    {LOGINS.map(({ covers, href }) => ({ href, chosen: platforms.filter((platform) => covers.includes(platform)) })).filter(({ chosen }) => chosen.length)
                        .map(({ href, chosen }) => <Login key={href} platforms={chosen} href={href} accounts={accounts} />)}
                </ul>
            </section>
            {posts.map((post) => {
                const [start, ...rest] = post.text.split(/\n+/);
                return (
                    <section className="card" key={post.idx}>
                        <h2>{post.platform}</h2>
                        {post.hasImage && <Image className="preview" src={`/api/launch/preview/${post.idx}`} alt={`Image of the ${post.platform} post`} width={720} height={720} unoptimized />}
                        <details>
                            <summary>{start} <span className="more">Read the full post</span></summary>
                            <p className="text">{rest.join('\n\n')}</p>
                        </details>
                        {inBrowser ? (
                            <Status post={post} isOpen={open.includes(post)} isFirst={post === first} value={open.includes(post) ? valueOf(post) : ''} limits={{ min: toField(now), max: toField(until) }}
                                onChange={(value) => setChosen((old) => ({ ...old, [post.idx]: value }))} />
                        ) : <p className="muted">…</p>}
                        {inBrowser && post.status === 'scheduled' && open.includes(post) && <p className="muted">Planned for {toText(post.scheduled_at)}</p>}
                    </section>
                );
            })}
            {open.length > 0 && inBrowser && (
                <section className="card">
                    <p className="muted">Your trial ends on {toText(until)}. Posts can go live until then. The small logo in the corner is only in this preview, not in your post.</p>
                    <button className="button" disabled={state.saving}>{state.saving ? 'Saving…' : action}</button>
                </section>
            )}
            {state.error && <p className="notice" role="alert">{state.error}</p>}
            {state.saved && <p className="notice ok" role="status">Saved. We will send you a WhatsApp message when a post is live.</p>}
        </form>
    );
}
