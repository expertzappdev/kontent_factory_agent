import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASE, DAY, callbackRoute, claim, claimRoute, connect, connectRoute, connectedLead, cookieOf, createLaunchLink, inDays, openPage, plan, pool, previewRoute, readyLead, request, row, scheduleRoute, sign, statuses, where } from '../support/launch.mjs';
import { world } from '../support/network.mjs';

const preview = (cookie, idx) => previewRoute(request(`/api/launch/preview/${idx}`, { cookie }), { params: Promise.resolve({ idx: String(idx) }) });
const save = (cookie, posts, origin = BASE) => scheduleRoute(request('/api/launch/schedule', { method: 'POST', cookie, origin, body: JSON.stringify({ posts }) }));

test('a link works once, for 15 minutes, and a new one replaces it', async () => {
    const lead = await readyLead();
    const old = await createLaunchLink(lead.id);
    const link = await createLaunchLink(lead.id);
    assert.match(link, /^https:\/\/go\.example\/launch\?t=[\w-]{43}$/);
    assert.equal(cookieOf(await claim(old)), undefined, 'replaced');
    assert.ok(!(await row(lead)).launch_token_hash.includes(new URL(link).searchParams.get('t')), 'only the hash is stored');

    // Two taps at the same moment: one session.
    const both = await Promise.all([claim(link), claim(link)]);
    assert.equal(both.filter((response) => cookieOf(response)).length, 1);
    assert.deepEqual(both.map((response) => [response.status, where(response)]), [[303, `${BASE}/launch`], [303, `${BASE}/launch`]]);
    assert.equal((await row(lead)).step, 'link_opened');

    const late = await createLaunchLink(lead.id);
    await pool.query('UPDATE brands SET launch_token_expires_at = UTC_TIMESTAMP(6) WHERE id = ?', [lead.id]);
    assert.equal(cookieOf(await claim(late)), undefined, 'too old');
});

test('the session cookie is protected and ends with the trial', async () => {
    const lead = await readyLead({ ageDays: 2 });
    const response = await claim(await createLaunchLink(lead.id));
    const cookie = response.headers.get('set-cookie');
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) assert.ok(cookie.includes(part), part);
    assert.ok(Math.abs(Date.parse(/Expires=([^;]+)/.exec(cookie)[1]) - (Date.now() + 5 * DAY)) < 60_000);
    assert.equal((await preview(cookieOf(response), 1)).status, 200);
    await pool.query('UPDATE brands SET created_at = ? WHERE id = ?', [new Date(Date.now() - 7 * DAY), lead.id]);
    assert.equal((await preview(cookieOf(response), 1)).status, 403);
});

test('one lead never reaches another lead', async () => {
    const [mine, other] = [await connectedLead(), await connectedLead()];
    assert.equal(await (await preview(mine.cookie, 2)).text(), `preview 2 of ${mine.id}`);
    // Their id in my cookie, with my signature or a made-up one.
    const [, signature] = mine.cookie.split('=')[1].split('.');
    const forged = `kg_launch=${sign('launch', other.id, new Date(Date.now() + DAY)).split('.')[0]}.${signature}`;
    // The LinkedIn state holds the same id and is signed too, but for another purpose.
    const state = `kg_launch=${sign('linkedin', other.id, new Date(Date.now() + DAY))}`;
    for (const cookie of [undefined, 'kg_launch=', forged, state]) {
        assert.equal((await preview(cookie, 1)).status, 403);
        assert.equal((await save(cookie, [{ idx: 1, at: null }])).status, 403);
    }
    assert.deepEqual(await statuses(other), ['draft', 'draft', 'draft']);
    assert.equal((await preview(mine.cookie, 9)).status, 404);
});

test('forms on other websites are refused', async () => {
    const lead = await connectedLead();
    for (const origin of ['https://evil.example', 'null', undefined]) {
        assert.equal((await claimRoute(request('/api/launch/claim', { method: 'POST', origin, body: new URLSearchParams({ t: 'x' }) }))).status, 403);
        assert.equal((await save(lead.cookie, [{ idx: 1, at: null }], origin ?? '')).status, 403);
    }
    assert.deepEqual(await statuses(lead), ['draft', 'draft', 'draft']);
});

test('broken requests get a clear answer and change nothing', async () => {
    const lead = await connectedLead();
    const version = (await row(lead)).version;
    for (const posts of [undefined, [], [{ idx: 9, at: null }], [{ idx: 1, at: null }, { idx: 2, at: inDays(8) }, { idx: 3, at: inDays(1) }]]) {
        const response = await save(lead.cookie, posts);
        assert.equal(response.status, 400);
        assert.match((await response.json()).error, /^(?:Please|This page)/);
    }
    assert.equal((await scheduleRoute(request('/api/launch/schedule', { method: 'POST', cookie: lead.cookie, origin: BASE, body: '{' }))).status, 400);
    assert.equal((await row(lead)).version, version);
    assert.deepEqual(await statuses(lead), ['draft', 'draft', 'draft'], 'also not the good part of a refused request');
    assert.equal((await claim(`${BASE}/launch?t=`)).status, 303);
});

test('switched off, nothing works', async () => {
    const lead = await connectedLead();
    const link = await createLaunchLink(lead.id);
    process.env.LAUNCH_AGENT_ENABLED = 'false';
    assert.equal(cookieOf(await claim(link)), undefined);
    assert.equal((await save(lead.cookie, [{ idx: 1, at: null }])).status, 403);
    process.env.LAUNCH_AGENT_ENABLED = 'true';
    assert.ok(cookieOf(await claim(link)), 'the link was not used up');
});

test('LinkedIn login: asks for posting, saves an encrypted token', async () => {
    const lead = await readyLead();
    const cookie = await openPage(lead);
    const login = new URL(where(await connectRoute(request('/api/linkedin/connect', { cookie }))));
    assert.equal(login.origin + login.pathname, 'https://www.linkedin.com/oauth/v2/authorization');
    const { state, ...query } = Object.fromEntries(login.searchParams);
    assert.deepEqual(query, { response_type: 'code', client_id: 'client', redirect_uri: `${BASE}/api/linkedin/callback`, scope: 'openid profile email w_member_social', prompt: 'login', max_age: '0' });
    assert.ok(state);
    assert.equal(await connect(cookie), `${BASE}/launch?notice=linkedin_connected`);
    assert.deepEqual(world.linkedinCalls[0].body, { grant_type: 'authorization_code', code: 'good', client_id: 'client', client_secret: 'hidden', redirect_uri: `${BASE}/api/linkedin/callback` });
    const saved = await row(lead);
    assert.deepEqual([saved.step, saved.linkedin_member_urn, saved.email], ['connected', 'urn:li:person:abc', 'asha@acme.example']);
    assert.ok(!saved.linkedin_token_enc.includes('token-1'));
    assert.ok(saved.linkedin_token_expires_at > new Date(Date.now() + 59 * DAY));
});

test('a login that somebody else started, was changed or failed connects nothing', async () => {
    const [lead, other] = [await readyLead(), await readyLead()];
    const [cookie, otherCookie] = [await openPage(lead), await openPage(other)];
    const stateOf = async (from) => new URL(where(await connectRoute(request('/api/linkedin/connect', { cookie: from })))).searchParams.get('state');
    const back = async (query, from = cookie) => where(await callbackRoute(request(`/api/linkedin/callback?${new URLSearchParams(query)}`, { cookie: from })));
    const failed = `${BASE}/launch?notice=linkedin_failed`;
    assert.equal(await back({ code: 'x', state: await stateOf(otherCookie) }), failed);
    for (const state of ['', 'x.y', `${await stateOf(cookie)}x`, sign('launch', lead.id, new Date(Date.now() + DAY)), sign('linkedin', lead.id, new Date(Date.now() - 1))]) assert.equal(await back({ code: 'x', state }), failed);
    assert.equal(await back({ code: 'x', state: await stateOf(cookie) }, 'kg_launch=x'), `${BASE}/launch`);
    assert.equal(world.linkedinCalls.length, 0);

    assert.equal(await connect(cookie, 'error=user_cancelled_login'), `${BASE}/launch?notice=linkedin_cancelled`);
    assert.equal(await connect(cookie, 'error=server_error'), failed);
    assert.equal(await connect(cookie, ''), failed);
    world.linkedin = { token: () => Response.json({ error_description: 'code expired' }, { status: 400 }) };
    assert.equal(await connect(cookie), failed);
    world.linkedin = { token: () => Response.json({ access_token: 't', expires_in: 100, scope: 'openid,profile' }) };
    assert.equal(await connect(cookie), failed, 'posting was not allowed');
    world.linkedin = { member: () => { throw new Error('timeout'); } };
    assert.equal(await connect(cookie), failed);
    assert.equal((await row(lead)).linkedin_token_enc, null);
});

test('LinkedIn can be connected only when the lead chose it', async () => {
    const lead = await readyLead({ platforms: ['Facebook', 'Facebook', 'Instagram'] });
    const cookie = await openPage(lead);
    assert.equal((await connectRoute(request('/api/linkedin/connect', { cookie }))).status, 403);
    const state = sign('linkedin', lead.id, new Date(Date.now() + DAY));
    await callbackRoute(request(`/api/linkedin/callback?${new URLSearchParams({ code: 'x', state })}`, { cookie }));
    assert.equal((await row(lead)).linkedin_token_enc, null);
});

test('a blocked lead has no session', async () => {
    const lead = await connectedLead();
    await plan(lead, [inDays(1)]);
    await pool.query("UPDATE brands SET status = 'blocked' WHERE id = ?", [lead.id]);
    assert.equal((await preview(lead.cookie, 1)).status, 403);
});
