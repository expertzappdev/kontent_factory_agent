// Runs against the built app. scripts/gate.mjs sets APP_URL and DATABASE_URL.
import assert from 'node:assert/strict';
import test from 'node:test';

const { APP_URL } = process.env;
const post = (path, body, headers) => fetch(`${APP_URL}${path}`, { method: 'POST', body: JSON.stringify(body), headers: { origin: APP_URL, 'content-type': 'application/json', ...headers } });

test('the built homepage has the form, and its routes refuse what they should', async () => {
    const page = await (await fetch(APP_URL)).text();
    for (const part of ['name="email"', 'name="website"', 'LinkedIn, Instagram, and Facebook']) assert.ok(page.includes(part), part);
    const form = { email: 'asha@acme.example', website: 'acme.example' };
    assert.equal((await post('/api/funnel/start', form, { origin: 'https://evil.example' })).status, 403);
    assert.match((await (await post('/api/funnel/start', { ...form, email: 'asha' })).json()).error, /email address/);
    assert.match((await (await post('/api/funnel/start', { ...form, website: 'my shop' })).json()).error, /website/);
    assert.match((await (await post('/api/funnel/start', { ...form, email: 'asha@acmee.example' })).json()).error, /email domain acmee\.example/);
    assert.match((await (await post('/api/funnel/start', { ...form, website: 'www.acmee.example' })).json()).error, /can't find acmee\.example/);
    assert.equal((await post('/api/funnel', { text: 'hi' })).status, 403);
    assert.deepEqual(await (await fetch(`${APP_URL}/api/funnel`)).json(), { state: null });

    // The website cannot be read here, so the lead is asked about the business, and the browser keeps the session.
    const started = await post('/api/funnel/start', form);
    assert.equal(started.status, 200);
    const cookie = started.headers.get('set-cookie').split(';')[0];
    assert.equal((await started.json()).state.step, 'awaiting_description');
    assert.match(await (await fetch(APP_URL, { headers: { cookie } })).text(), /What does your business do/);
});
