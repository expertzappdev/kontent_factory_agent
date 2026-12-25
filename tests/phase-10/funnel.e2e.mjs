// Runs against the built app, as KontentGro's server. scripts/gate.mjs sets APP_URL, DATABASE_URL and STORAGE_DIR, and fakes LinkedIn.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import mysql from 'mysql2/promise';

const { APP_URL } = process.env;
let session = '';
const call = (path, { body, headers } = {}) => fetch(`${APP_URL}/api/funnel${path}`, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: { authorization: 'Bearer test-site-secret', 'x-lead-session': session, 'x-visitor-address': '203.0.113.7', 'content-type': 'application/json', ...headers },
});
const json = async (...request) => (await call(...request)).json();

test('the API behind kontentgro.com: start, finished posts, LinkedIn login and a time', async () => {
    assert.equal((await fetch(APP_URL)).status, 404, 'this app has no page of its own for the funnel');
    const form = { email: 'asha@acme.example', website: 'acme.example' };
    for (const authorization of ['', 'Bearer other']) assert.equal((await call('/start', { body: form, headers: { authorization } })).status, 403);
    const refused = async (more) => (await json('/start', { body: { ...form, ...more } })).error;
    assert.match(await refused({ email: 'asha' }), /email address/);
    assert.match(await refused({ website: 'my shop' }), /website/);
    assert.match(await refused({ email: 'asha@acmee.example' }), /email domain acmee\.example/);
    assert.match(await refused({ website: 'www.acmee.example' }), /can't find acmee\.example/);
    assert.deepEqual(await json(''), { state: null, platforms: ['LinkedIn', 'Instagram', 'Facebook'] });
    assert.equal((await call('', { body: { text: 'hi' } })).status, 401);

    // The website cannot be read here, so the lead is asked about the business.
    const started = await json('/start', { body: form });
    assert.equal(started.state.step, 'awaiting_description');
    session = started.session;
    assert.equal((await json('')).state.step, 'awaiting_description');
    assert.equal((await call('/posts')).status, 401, 'no finished posts yet');

    const db = await mysql.createConnection({ uri: process.env.DATABASE_URL, timezone: 'Z' });
    try {
        const [[{ id }]] = await db.query("SELECT id FROM brands WHERE email = 'asha@acme.example'");
        fs.mkdirSync(`${process.env.STORAGE_DIR}/${id}`, { recursive: true });
        fs.writeFileSync(`${process.env.STORAGE_DIR}/${id}/preview.jpg`, 'picture');
        await db.query("INSERT INTO campaigns (id, brand_id, status, platform_mix_json, posts_json) VALUES (UUID(), ?, 'ready', ?, ?)", [id, JSON.stringify([{ platform: 'LinkedIn', count: 1 }]), JSON.stringify([{ idx: 1, platform: 'LinkedIn', status: 'draft', caption: 'Opening line', image_path: `${id}/post.png`, preview_path: `${id}/preview.jpg` }])]);
        await db.query("UPDATE brands SET step = 'preview_sent' WHERE id = ?", [id]);
        assert.deepEqual((await json('')).state, { step: 'ready' });
        assert.equal(await (await call('/posts/1')).text(), 'picture');
        assert.equal((await call('/posts/2')).status, 404);

        const login = new URL((await json('/login/linkedin')).url);
        assert.equal(login.searchParams.get('redirect_uri'), 'https://kg.example/api/free-posts/linkedin/callback');
        assert.equal((await call('/login/meta')).status, 404, 'no post for Facebook or Instagram');
        assert.equal((await call('/login/toString')).status, 404);
        assert.deepEqual(await json('/login/linkedin', { body: { state: 'x', code: 'x' } }), { notice: 'linkedin_failed' });
        assert.deepEqual(await json('/login/linkedin', { body: { state: login.searchParams.get('state'), code: 'x' } }), { notice: 'linkedin_connected' });
        const page = await json('/posts?notice=linkedin_connected');
        assert.deepEqual([page.notice, page.accounts, page.posts[0].text], [{ good: true, text: 'LinkedIn (lead@e2e.example) is connected.' }, { LinkedIn: 'lead@e2e.example' }, 'Opening line']);
        assert.deepEqual((await json('/pages')).pages, []);

        assert.equal((await call('/posts', { body: { posts: [{ idx: 1, at: '2020-01-01T10:00:00Z' }] } })).status, 400);
        assert.deepEqual(await json('/posts', { body: { posts: [{ idx: 1, at: new Date(Date.now() + 86_400_000).toISOString() }] } }), { ok: true });
        assert.equal((await json('/posts')).posts[0].status, 'scheduled');
    } finally {
        await db.end();
    }
});
