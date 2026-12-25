'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { ASK_ACTION, ASK_GOAL, ASK_OFFER } from '@/lib/bot/messages';
import styles from './funnel.module.css';

const POLL_MS = 4000;
const PICTURE_SIZE = 1600; // The longest side we send. A phone's photo is far larger than the image model needs.
const Send = createContext(null);
const OFFLINE = 'Please check your connection and try again.';

async function call(path, options) {
    const response = await fetch(path, options).catch(() => { throw new Error(OFFLINE); });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || 'Something went wrong on our side. Please try again in a few minutes.');
    return body;
}
const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** The picture as a JPEG that is small enough to send. */
async function shrink(file) {
    const address = URL.createObjectURL(file);
    try {
        const picture = new Image();
        picture.src = address;
        await picture.decode();
        const scale = Math.min(1, PICTURE_SIZE / Math.max(picture.naturalWidth, picture.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(picture.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(picture.naturalHeight * scale));
        const pen = canvas.getContext('2d');
        pen.fillStyle = '#fff';
        pen.fillRect(0, 0, canvas.width, canvas.height);
        pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
        return await new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No picture'))), 'image/jpeg', 0.9));
    } catch {
        throw new Error("We couldn't open that picture. Please choose a JPG, PNG or WebP photo.");
    } finally {
        URL.revokeObjectURL(address);
    }
}

/** Shows the landing page until the visitor has started, and then one question after another. */
export function Funnel({ initial, children }) {
    const [state, setState] = useState(initial);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const step = state?.step;

    useEffect(() => {
        if (step === 'ready') window.location.assign('/launch');
        if (step !== 'generating') return undefined;
        const timer = setInterval(() => call('/api/funnel').then((answer) => setState(answer.state), () => {}), POLL_MS); // Offline for a moment is fine here.
        return () => clearInterval(timer);
    }, [step]);
    useEffect(() => { if (step) window.scrollTo(0, 0); }, [step]);

    async function send(path, makeOptions) {
        if (busy) return;
        setBusy(true);
        setNotice('');
        try {
            const answer = await call(path, await makeOptions());
            setState(answer.state);
            setNotice(answer.notice || '');
        } catch (error) {
            setNotice(error.message);
        } finally {
            setBusy(false);
        }
    }
    const value = {
        busy, notice, state,
        start: (form) => send('/api/funnel/start', () => json(form)),
        answer: (body) => send('/api/funnel', () => json(body)),
        picture: (file) => send('/api/funnel', async () => { const body = await shrink(file); return { method: 'POST', headers: { 'Content-Type': body.type }, body }; }),
    };
    return <Send.Provider value={value}>{state ? <Flow /> : children}</Send.Provider>;
}

const Notice = () => {
    const { notice } = useContext(Send);
    return notice ? <p className="notice" role="alert">{notice}</p> : null;
};

/** Email and website, on the landing page. */
export function StartForm() {
    const { busy, start } = useContext(Send);
    return (
        <form className={styles.start} onSubmit={(event) => { event.preventDefault(); start(Object.fromEntries(new FormData(event.currentTarget))); }}>
            <label>Your email<input type="email" name="email" autoComplete="email" placeholder="you@yourbrand.com" maxLength={120} required /></label>
            <label>Your website<input type="text" name="website" inputMode="url" autoCapitalize="none" autoComplete="url" placeholder="www.yourbrand.com" maxLength={500} required /></label>
            <Notice />
            <button className="button" disabled={busy}>{busy ? 'Reading your website…' : <>Create my 3 posts <span aria-hidden="true">→</span></>}</button>
            <p className="muted">Free. No password. KontentGro may email you about your posts.</p>
        </form>
    );
}

/** One text field. `placeholder` is an example, `label` names it for screen readers. */
function Words({ label, placeholder, max, button, busyText = 'Checking…', long, initial = '' }) {
    const { busy, answer } = useContext(Send);
    const Field = long ? 'textarea' : 'input';
    return (
        <form className={styles.words} onSubmit={(event) => { event.preventDefault(); answer({ text: new FormData(event.currentTarget).get('text') }); }}>
            <label>{label}<Field name="text" placeholder={placeholder} maxLength={max} defaultValue={initial} required {...(long && { rows: 3 })} /></label>
            <button className="button" disabled={busy}>{busy ? busyText : button}</button>
        </form>
    );
}

function Choices({ options }) {
    const { busy, answer } = useContext(Send);
    return <ul className="choices">{options.map(({ id, title }) => <li key={id}><button type="button" disabled={busy} onClick={() => answer({ button: id })}>{title}</button></li>)}</ul>;
}

const SCREENS = {
    awaiting_website: () => ({
        title: "Let's try your website again", sub: 'Check the address, or use another website.',
        body: <Words label="Your website" placeholder="www.yourbrand.com" max={500} button="Continue" busyText="Reading your website…" />,
    }),
    awaiting_description: ({ site }) => ({
        title: 'What does your business do?', sub: `We couldn't read enough on ${site}. One line from you is enough.`,
        body: <Words label="Your business in one line" placeholder="We sell handmade shoes online" max={500} button="Continue" long />,
    }),
    awaiting_goal: () => ({ title: 'What is the goal of these posts?', sub: 'Pick the one that matters most right now.', body: <Choices options={ASK_GOAL.buttons} /> }),
    awaiting_offer: () => ({
        title: 'What should we promote?', sub: 'A product, a service or an offer.',
        body: <><Words label="In your own words" placeholder="20% off on all running shoes this week" max={300} button="Continue" long /><Choices options={ASK_OFFER.buttons} /></>,
    }),
    awaiting_action: () => ({
        title: 'What should people do after seeing the post?', sub: 'Pick one, or write your own.',
        body: <><Choices options={ASK_ACTION.buttons} /><Words label="Something else" placeholder="Visit our shop in Pune" max={120} button="Use this" /></>,
    }),
    awaiting_template: ({ images }) => ({ title: 'Do you have an image style you like?', sub: 'Add up to 3 reference images, and your posts follow their look. You can also skip this.', body: <Pictures count={images} /> }),
    awaiting_platforms: ({ mixes }) => ({ title: 'Where should your posts go?', sub: 'You connect your accounts later, after you have seen the posts.', body: <Choices options={mixes} /> }),
};

function Pictures({ count }) {
    const { busy, answer, picture } = useContext(Send);
    const field = useRef(null);
    return (
        <>
            <p className={styles.count}>{count ? `${count} of 3 added` : 'No images yet'}</p>
            <input ref={field} className={styles.file} type="file" accept="image/*" aria-label="Reference image" onChange={(event) => { const [file] = event.target.files; event.target.value = ''; if (file) picture(file); }} />
            <button type="button" className="button" disabled={busy} onClick={() => field.current.click()}>{busy ? 'One moment…' : count ? 'Add another image' : 'Add an image'}</button>
            <button type="button" className="button light" disabled={busy} onClick={() => answer({ button: count ? 'template:done' : 'template:skip' })}>{count ? 'Create my posts with these' : 'Skip'}</button>
        </>
    );
}

const WORK = [['plan', 'Reading your brand and planning'], ['write', 'Writing your posts'], ['design', 'Designing the images'], ['check', 'Checking everything']];

function Waiting({ state }) {
    const at = WORK.findIndex(([name]) => name === state.progress);
    return (
        <section aria-live="polite">
            <h1>Creating your posts</h1>
            <p className={styles.sub}>{state.slow ? 'This takes longer than usual. We are still working on it.' : 'This takes a few minutes.'} You can close this page and come back in this browser.</p>
            <ol className={styles.work}>
                {WORK.map(([name, text], index) => <li key={name} className={index < at ? styles.done : index === at ? styles.now : ''}>{text}</li>)}
            </ol>
        </section>
    );
}

function Flow() {
    const { state } = useContext(Send);
    if (state.step === 'ready') return <main className={styles.flow}><h1>Your posts are ready</h1><p><a href="/launch">See my posts</a></p></main>;
    if (state.step === 'failed') return <main className={styles.flow}><h1>We couldn&apos;t create your posts</h1><p>Sorry, there was a problem on our side. Write to <a href="mailto:support@kontentgro.com">support@kontentgro.com</a> and we will help you.</p></main>;
    if (state.step === 'generating') return <main className={styles.flow}><Waiting state={state} /></main>;
    const order = ['awaiting_goal', 'awaiting_offer', 'awaiting_action', 'awaiting_template', ...(state.platforms.length > 1 ? ['awaiting_platforms'] : [])];
    const place = order.indexOf(state.step) + 1;
    const { title, sub, body } = SCREENS[state.step](state);
    return (
        <main className={styles.flow}>
            <div className={styles.where}><span>{state.site && place > 0 ? `Posts for ${state.site}` : 'Your website'}</span>{place > 0 && <span>{`Step ${place} of ${order.length}`}</span>}</div>
            <div className={styles.bar}><i style={{ width: `${Math.max(6, (place / (order.length + 1)) * 100)}%` }} /></div>
            <h1>{title}</h1>
            <p className={styles.sub}>{sub}</p>
            <Notice />
            {/* A new question starts with empty fields. */}
            <div key={state.step}>{body}</div>
        </main>
    );
}
