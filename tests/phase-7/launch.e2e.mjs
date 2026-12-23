// Runs against the built app (`next start`). scripts/gate.mjs sets APP_URL, DATABASE_URL, SENT_FILE and STORAGE_DIR, and fakes LinkedIn.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import mysql from 'mysql2/promise';

const { APP_URL } = process.env;
const go = (path, { cookie, ...options } = {}) => fetch(`${APP_URL}${path}`, { redirect: 'manual', ...options, headers: { origin: APP_URL, ...(cookie && { cookie }), ...options.headers } });

test('the built app: open the link, connect LinkedIn, schedule, and the first post goes out', async () => {
    const db = await mysql.createConnection({ uri: process.env.DATABASE_URL, timezone: 'Z' });
    try {
        const [id, token] = [crypto.randomUUID(), crypto.randomBytes(32).toString('base64url')];
        const posts = ['LinkedIn', 'LinkedIn', 'Instagram'].map((platform, index) => ({ idx: index + 1, platform, status: 'draft', caption: `Opening line ${index + 1}\n\n<b>Body</b> of post ${index + 1}`, image_path: `${id}/post.png`, preview_path: `${id}/preview.jpg` }));
        fs.mkdirSync(`${process.env.STORAGE_DIR}/${id}`, { recursive: true });
        for (const name of ['post.png', 'preview.jpg']) fs.writeFileSync(`${process.env.STORAGE_DIR}/${id}/${name}`, name);
        await db.query("INSERT INTO brands (id, wa_id, name, step, created_at, rate_window_start, launch_token_hash, launch_token_expires_at) VALUES (?, '447700900777', 'Acme', 'preview_sent', UTC_TIMESTAMP(6), UTC_TIMESTAMP(6), ?, UTC_TIMESTAMP(6) + INTERVAL 15 MINUTE)", [id, crypto.createHash('sha256').update(token).digest('hex')]);
        await db.query("INSERT INTO campaigns (id, brand_id, status, platform_mix_json, posts_json) VALUES (?, ?, 'ready', ?, ?)", [crypto.randomUUID(), id, JSON.stringify([{ platform: 'LinkedIn', count: 2 }, { platform: 'Instagram', count: 1 }]), JSON.stringify(posts)]);

        assert.match(await (await go('/launch')).text(), /Get a new link/);
        // Opening the link, even twice, does not use it up.
        for (let visit = 0; visit < 2; visit += 1) {
            const page = await go(`/launch?t=${token}`);
            assert.deepEqual([page.status, page.headers.get('referrer-policy'), page.headers.get('x-frame-options')], [200, 'same-origin', 'DENY']);
            assert.match(await page.text(), /Continue/);
        }
        const direct = await (await go(`/launch?t=${token}&connect=LinkedIn`)).text();
        assert.ok(direct.includes('Continue to LinkedIn') && direct.includes('name="connect" value="LinkedIn"'));
        assert.doesNotMatch(await (await go(`/launch?t=${token}&connect=evil`)).text(), /Continue to/);
        const claimed = await go('/api/launch/claim', { method: 'POST', body: new URLSearchParams({ t: token }) });
        assert.deepEqual([claimed.status, claimed.headers.get('location')], [303, `${APP_URL}/launch`]);
        const cookie = claimed.headers.get('set-cookie').split(';')[0];
        const html = await (await go('/launch', { cookie })).text();
        for (const part of ['Posts for Acme', 'Opening line 1', '&lt;b&gt;Body&lt;/b&gt; of post 3', 'Connect LinkedIn', 'Connect Instagram']) assert.ok(html.includes(part), part);

        const preview = await go('/api/launch/preview/1', { cookie });
        assert.deepEqual([preview.headers.get('content-type'), await preview.text()], ['image/jpeg', 'preview.jpg']);
        assert.equal((await go('/api/launch/preview/1')).status, 403);

        const login = new URL((await go('/api/linkedin/connect', { cookie })).headers.get('location'));
        const back = await go(`/api/linkedin/callback?${new URLSearchParams({ code: 'x', state: login.searchParams.get('state') })}`, { cookie });
        assert.equal(back.headers.get('location'), `${APP_URL}/launch?notice=linkedin_connected`);
        const done = await (await go('/launch?notice=linkedin_connected', { cookie })).text();
        assert.ok(done.includes('LinkedIn (lead@e2e.example) is connected.') && !done.includes('Opening line'));
        assert.match(done, /<meta http-equiv="refresh" content="2;url=whatsapp:\/\/send\?phone=15550001111"/i);

        const save = (body, options) => go('/api/launch/schedule', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, ...options });
        const page = await (await go('/launch', { cookie })).text();
        assert.ok(page.includes('Post now') && page.includes('Connect Instagram'), 'there before any script runs');
        // An iPhone 7 has Safari 15, which gives up on a whole file with a static block or a lookbehind in it.
        const scripts = [...new Set([...page.matchAll(/<script src="([^"]+\.js[^"]*)"(?![^>]*noModule)/gi)].map(([, src]) => src))];
        assert.ok(scripts.length > 2);
        for (const src of scripts) assert.doesNotMatch(await (await go(src)).text(), /[;{}]static\s*\{|\(\?<[=!]/, src);
        const form = (options) => go('/api/launch/schedule', { method: 'POST', body: new URLSearchParams({ idx: '1' }), ...options });
        assert.equal((await form({ cookie, headers: { origin: 'https://evil.example' } })).headers.get('location'), `${APP_URL}/launch`);
        const body = { posts: [{ idx: 2, at: new Date(Date.now() + 86_400_000).toISOString() }] };
        assert.equal((await save(body)).status, 403);
        assert.deepEqual(await (await save(body, { cookie })).json(), { ok: true });
        assert.equal((await form({ cookie })).headers.get('location'), `${APP_URL}/launch`);
        assert.equal((await form({ cookie })).headers.get('location'), `${APP_URL}/launch?notice=not_posted`, 'a second tap sends nothing');

        const sent = () => fs.readFileSync(process.env.SENT_FILE, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
        const news = () => sent().filter(({ to }) => to === '447700900777');
        for (let attempt = 0; attempt < 50 && news().length < 3; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 100));
        assert.match(news()[0].interactive.body.text, /^LinkedIn \(lead@e2e\.example\) is connected\./);
        assert.match(news()[2].text.body, /live: https:\/\/www\.linkedin\.com\/feed\/update\/urn:li:share:e2e/);
        const published = sent().filter(({ author, specificContent }) => author === 'urn:li:person:e2e' && JSON.stringify(specificContent).includes('Opening line'));
        assert.deepEqual(published.map(({ specificContent }) => specificContent['com.linkedin.ugc.ShareContent'].media[0].media), ['urn:li:digitalmediaAsset:e2e']);
        assert.match(await (await go('/launch', { cookie })).text(), /Opening line 1/);
    } finally {
        await db.end();
    }
});
