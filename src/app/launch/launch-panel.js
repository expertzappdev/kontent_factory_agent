'use client';

import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import PlatformLogo from '@/app/launch/platform-logo';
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

/** LinkedIn has its own login, Facebook and Instagram share one. */
const LOGIN = { LinkedIn: '/api/linkedin/connect', Instagram: '/api/meta/connect', Facebook: '/api/meta/connect' };

/** Logo, platform and the account that this post goes to. */
function Header({ platform, account }) {
    return (
        <div className="platform">
            <PlatformLogo platform={platform} />
            <h2>{platform}</h2>
            <p className="muted">{account === undefined ? 'Not connected' : <>{account || 'Connected'} · <a href={LOGIN[platform]}>Change</a></>}</p>
        </div>
    );
}

function Connect({ platform }) {
    return (
        <>
            <a className="button" href={LOGIN[platform]}>{`Connect ${platform}`}</a>
            {platform === 'Instagram' && <p className="muted">Instagram needs a Business or Creator account linked to a Facebook Page.</p>}
        </>
    );
}

function Status({ post }) {
    if (post.status === 'published') return <p className="ok">Live. {post.url && <a href={post.url} target="_blank" rel="noreferrer">See the post</a>}</p>;
    if (post.status === 'failed') return <p className="bad">{post.platform} did not accept this post, so it was not published.</p>;
    if (post.status === 'needs_check') return <p className="bad">We could not confirm this post. Please look at your {post.platform} profile.</p>;
    return <p className="busy">Being published now…</p>;
}

/**
 * The Post button and its popup: send it now, or choose a time. `send` gets null for now, or the time. The popup opens by
 * its address (#post-1) and Post now is a plain form, so both work on old phones and before the page's script has loaded.
 */
function Actions({ post, account, inBrowser, value, onChange, limits, send, state }) {
    const planned = post.status === 'scheduled';
    const back = `#card-${post.idx}`;
    return (
        <>
            {planned && <p className="ok">{inBrowser ? `Scheduled for ${toText(post.scheduled_at)}` : 'Scheduled'}</p>}
            <a className="button" href={`#post-${post.idx}`}>{planned ? 'Change' : 'Post'}</a>
            <div className="popup" id={`post-${post.idx}`} role="dialog" aria-label={`Post on ${post.platform}`}>
                <a className="shade" href={back} aria-label="Close" />
                <div className="card">
                    <div className="platform">
                        <PlatformLogo platform={post.platform} />
                        <h2>{`Post on ${post.platform}`}</h2>
                        {account && <p className="muted">{account}</p>}
                    </div>
                    <form action="/api/launch/schedule" method="post" onSubmit={(event) => { event.preventDefault(); send(null); }}>
                        <input type="hidden" name="idx" value={post.idx} />
                        <button className="button" disabled={state.saving}>Post now</button>
                    </form>
                    {!inBrowser ? <p className="muted later">Loading the times…</p> : <form className="later" onSubmit={(event) => { event.preventDefault(); send(value); }}>
                        <label>
                            Or choose a time
                            <input type="datetime-local" value={value} min={limits.min} max={limits.max} onChange={(event) => onChange(event.target.value)} required />
                        </label>
                        <button className="button light" disabled={state.saving}>{planned ? 'Change time' : 'Schedule'}</button>
                    </form>}
                    {state.idx === post.idx && state.error && <p className="notice" role="alert">{state.error}</p>}
                    <a className="cancel" href={back}>Cancel</a>
                </div>
            </div>
        </>
    );
}

/** The lead's posts, accounts and times. Everything about time waits for the browser, because only it knows the time zone. */
export default function LaunchPanel({ posts, accounts, now, until }) {
    const router = useRouter();
    const connected = Object.keys(accounts);
    const inBrowser = useSyncExternalStore(never, () => true, () => false);
    const [chosen, setChosen] = useState({});
    const [state, setState] = useState({});
    const open = openPosts(posts, connected, now);
    const needsLogin = ({ platform, status }) => !connected.includes(platform) && ['draft', 'scheduled'].includes(status);
    const busy = posts.some(({ status, scheduled_at: at }) => status === 'publishing' || (status === 'scheduled' && Date.parse(at) <= now));

    // A post takes some seconds to go out. Look again until it has.
    useEffect(() => {
        if (!busy) return undefined;
        const timer = setInterval(() => router.refresh(), POLL_MS);
        return () => clearInterval(timer);
    }, [busy, router]);

    const valueOf = (post) => {
        if (chosen[post.idx] !== undefined) return chosen[post.idx];
        const time = post.status === 'scheduled' ? post.scheduled_at : suggestTime(posts.indexOf(post), now, until);
        return time ? toField(time) : '';
    };

    async function send(idx, time) {
        setState({ saving: true });
        try {
            const wanted = [{ idx, at: time === null ? null : new Date(time).toISOString() }];
            const response = await fetch('/api/launch/schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ posts: wanted }) });
            const { error } = await response.json();
            if (!response.ok) throw new Error(error);
            setChosen((old) => ({ ...old, [idx]: undefined }));
            setState({});
            window.location.assign(`#card-${idx}`); // Closes the popup.
            router.refresh();
        } catch (error) {
            setState({ idx, error: error.message || 'Please check your connection and try again.' });
        }
    }

    return (
        <>
            {posts.map((post) => {
                const [start, ...rest] = post.text.split(/\n+/);
                return (
                    <section className="card" id={`card-${post.idx}`} key={post.idx}>
                        <Header platform={post.platform} account={accounts[post.platform]} />
                        {post.hasImage && <Image className="preview" src={`/api/launch/preview/${post.idx}`} alt={`Image of the ${post.platform} post`} width={720} height={720} unoptimized />}
                        <details>
                            <summary>{start} <span className="more">Read the full post</span></summary>
                            <p className="text">{rest.join('\n\n')}</p>
                        </details>
                        {needsLogin(post) ? <Connect platform={post.platform} /> : !open.includes(post) ? <Status post={post} /> : (
                            <Actions post={post} account={accounts[post.platform]} inBrowser={inBrowser} value={inBrowser ? valueOf(post) : ''} limits={{ min: toField(now), max: toField(until) }} state={state}
                                onChange={(value) => setChosen((old) => ({ ...old, [post.idx]: value }))} send={(time) => send(post.idx, time)} />
                        )}
                    </section>
                );
            })}
            {open.length > 0 && inBrowser && (
                <p className="muted">Your trial ends on {toText(until)}. Posts can go live until then, and we send you a WhatsApp message each time. The small logo in the corner is only in this preview, not in your post.</p>
            )}
        </>
    );
}
