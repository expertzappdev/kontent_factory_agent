// Runs against the built app (`next start`). scripts/gate.mjs sets APP_URL, DATABASE_URL, SENT_FILE and STORAGE_DIR, and fakes Meta.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import mysql from 'mysql2/promise';

const { APP_URL } = process.env;
const go = (path, { cookie, ...options } = {}) => fetch(`${APP_URL}${path}`, { redirect: 'manual', ...options, headers: { origin: APP_URL, ...(cookie && { cookie }), ...options.headers } });
const to = (response) => response.headers.get('location');

test('the built app: connect Facebook, choose a Page, and the post goes out', async () => {
    const db = await mysql.createConnection({ uri: process.env.DATABASE_URL, timezone: 'Z' });
    try {
        const [id, token, waId] = [crypto.randomUUID(), crypto.randomBytes(32).toString('base64url'), '447700900888'];
        const posts = ['Instagram', 'Facebook', 'Facebook'].map((platform, index) => ({ idx: index + 1, platform, status: 'draft', caption: `Meta line ${index + 1}\n\nBody`, image_path: `${id}/post.png` }));
        fs.mkdirSync(`${process.env.STORAGE_DIR}/${id}`, { recursive: true });
        fs.writeFileSync(`${process.env.STORAGE_DIR}/${id}/post.png`, 'png');
        await db.query("INSERT INTO brands (id, wa_id, name, step, created_at, rate_window_start, launch_token_hash, launch_token_expires_at) VALUES (?, ?, 'Acme', 'preview_sent', UTC_TIMESTAMP(6), UTC_TIMESTAMP(6), ?, UTC_TIMESTAMP(6) + INTERVAL 15 MINUTE)", [id, waId, crypto.createHash('sha256').update(token).digest('hex')]);
        await db.query("INSERT INTO campaigns (id, brand_id, status, platform_mix_json, posts_json) VALUES (?, ?, 'ready', ?, ?)", [crypto.randomUUID(), id, JSON.stringify([{ platform: 'Instagram', count: 1 }, { platform: 'Facebook', count: 2 }]), JSON.stringify(posts)]);
        const cookie = (await go('/api/launch/claim', { method: 'POST', body: new URLSearchParams({ t: token }) })).headers.get('set-cookie').split(';')[0];
        const html = await (await go('/launch', { cookie })).text();
        assert.ok(html.includes('Connect Instagram') && html.includes('Connect Facebook') && !html.includes('Connect LinkedIn'), 'only the chosen platforms');

        assert.equal(to(await go('/launch/pages')), '/launch', 'no session');
        const login = new URL(to(await go('/api/meta/connect', { cookie })));
        assert.equal(to(await go(`/api/meta/callback?${new URLSearchParams({ code: 'x', state: login.searchParams.get('state') })}`, { cookie })), `${APP_URL}/launch/pages`);
        const choice = await go('/launch/pages', { cookie });
        assert.equal(choice.headers.get('x-frame-options'), 'DENY');
        const list = await choice.text();
        for (const part of ['Acme', 'Beta', 'No Instagram account linked']) assert.ok(list.includes(part), part);
        assert.ok(!list.includes('token-of-'), 'no token reaches the browser');
        // Beta has no Instagram account, so Facebook goes on alone.
        assert.equal(to(await go('/api/meta/page', { method: 'POST', cookie, body: new URLSearchParams({ page: 'p2' }) })), `${APP_URL}/launch?notice=instagram_missing`);

        const body = JSON.stringify({ posts: [{ idx: 2, at: null }, { idx: 3, at: new Date(Date.now() + 86_400_000).toISOString() }] });
        assert.deepEqual(await (await go('/api/launch/schedule', { method: 'POST', cookie, body, headers: { 'content-type': 'application/json' } })).json(), { ok: true });
        const sent = () => fs.readFileSync(process.env.SENT_FILE, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
        const news = () => sent().filter(({ to: number }) => number === waId);
        for (let attempt = 0; attempt < 50 && news().length < 3; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 100));
        assert.match(news()[0].interactive.body.text, /^Facebook \(Beta\) is connected\.\n\nPost 2 \(Facebook\)/);
        assert.match(news()[2].text.body, /Your Facebook post is live: https:\/\/www\.facebook\.com\//);
        assert.deepEqual(sent().filter(({ photoOn }) => photoOn), [{ photoOn: 'p2', caption: 'Meta line 2\n\nBody' }]);
        assert.equal((await go('/media/x.jpg')).status, 404);
    } finally {
        await db.end();
    }
});
