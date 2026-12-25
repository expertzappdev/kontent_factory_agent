// The website's funnel with the real bot code, a throwaway MySQL and a fake AI.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { beforeEach, test } from 'node:test';
import sharp from 'sharp';
import { PAGE, pool } from '../support/bot.mjs';
import { world } from '../support/network.mjs';

Object.assign(process.env, { PUBLIC_BASE_URL: 'https://go.example', LAUNCH_COOKIE_SECRET: 'a'.repeat(64), TOKEN_ENCRYPTION_KEY: 'b'.repeat(64), LAUNCH_AGENT_ENABLED: 'true' });
const { emailProblem, websiteExists } = await import('@/lib/funnel/exists.server');
const { answerFunnel, FunnelError, loadFunnel, startLead } = await import('@/lib/funnel/funnel.server');
const { leadProperties } = await import('@/lib/crm/notion.server');
const { loadLead } = await import('@/lib/launch/lead.server');

let work = [];
const later = (run) => { work.push(run()); };
const settle = async () => { while (work.length) { const running = work; work = []; await Promise.all(running); } };
const start = (email = 'asha@acme.example', more = {}) => startLead({ email, address: '203.0.113.1', ...more });
const press = (id, button) => answerFunnel(id, { type: 'interactive', buttonId: button }, later);
const write = (id, text) => answerFunnel(id, { type: 'text', text }, later);
async function picture(id, background) {
    const file = await sharp({ create: { width: 300, height: 300, channels: 3, background } }).jpeg().toBuffer();
    return answerFunnel(id, { type: 'image', file, mediaId: crypto.createHash('sha256').update(file).digest('hex').slice(0, 16), timestamp: 1797940000 }, later);
}
// The public name server: type -> answer. `silent` is one that does not answer.
const [here, silent] = [{ Status: 0, Answer: [{ type: 1, data: '203.0.113.9' }] }, { Status: 2 }];
const mail = (data) => ({ Status: 0, Answer: [{ type: 15, data }] });
let names;
const network = globalThis.fetch;
globalThis.fetch = async (input, init) => {
    const url = new URL(input?.url || input);
    return url.host === 'dns.google' ? Response.json(names[url.searchParams.get('type')] ?? { Status: 0 }) : network(input, init);
};
beforeEach(() => { names = { A: here, MX: mail('10 mail.example.') }; work = []; delete process.env.WEB_LEADS_PER_DAY; });

test('email and website, the same questions as in the chat, and 3 finished posts without one WhatsApp message', async () => {
    const id = await start();
    assert.equal((await write(id, 'https://acme.example/')).state.step, 'awaiting_goal');
    assert.equal((await press(id, 'goal:sales')).state.step, 'awaiting_offer');
    assert.equal((await write(id, '20% off on all spades')).state.step, 'awaiting_action');
    assert.equal((await press(id, 'action:visit')).state.step, 'awaiting_template');
    const { state, notice } = await picture(id, '#00aa55');
    assert.deepEqual([state.images, notice], [1, undefined]);
    const { state: where } = await press(id, 'template:done');
    assert.deepEqual([where.step, where.choices.length], ['awaiting_platforms', 13]);
    assert.equal((await press(id, 'goal:leads')).state.step, 'awaiting_platforms', 'a button of an earlier question changes nothing');
    const { state: waiting } = await press(id, where.choices[0].id);
    assert.deepEqual([waiting.step, waiting.site], ['generating', 'acme.example']);
    await settle();
    assert.deepEqual(await loadFunnel(id), { step: 'ready' });
    assert.equal((await loadLead(id)).posts.filter(({ caption, preview_path: preview }) => caption && preview).length, 3);
    assert.deepEqual([world.sent.length, world.uploads.length], [0, 0]);
    const [[row]] = await pool.query('SELECT * FROM brands WHERE id = ?', [id]);
    assert.deepEqual([row.email, row.entry_source], ['asha@acme.example', 'website']);
    const notion = leadProperties(row);
    assert.deepEqual([notion.WhatsApp.phone_number, notion['Entry Source'].select.name], [null, 'Website']);
});

test('with one platform there is no platform question', async () => {
    process.env.LAUNCH_CHANNELS = 'linkedin';
    const id = await start();
    await write(id, 'acme.example');
    for (const button of ['goal:leads', 'offer:skip', 'action:call']) await press(id, button);
    assert.equal((await press(id, 'template:skip')).state.step, 'generating');
    await settle();
    assert.equal((await loadFunnel(id)).step, 'ready');
});

test('a website that cannot be used is explained on the page, and another one works', async () => {
    const first = await start();
    await write(first, 'acme.example');
    const id = await start('ravi@beta.example');
    const used = await write(id, 'www.acme.example');
    assert.equal(used.state.step, 'awaiting_website');
    assert.match(used.notice, /already had its free posts/);
    world.pages['https://beta.example/'] = PAGE;
    const next = await write(id, 'beta.example');
    assert.deepEqual([next.state.step, next.notice], ['awaiting_goal', undefined]);
    await settle();
});

test('a used email address opens nothing in another browser', async () => {
    const id = await start();
    assert.equal(await start(undefined, { current: id }), id);
    await assert.rejects(start(), FunnelError);
    await assert.rejects(start(undefined, { current: crypto.randomUUID() }), FunnelError);
});

test('starts are limited for one address and for a day, and answers for a minute', async () => {
    for (let number = 0; number < 2; number += 1) await start(`a${number}@acme.example`);
    await assert.rejects(start('a2@acme.example'), /tomorrow/);
    const id = await start('b@acme.example', { address: '203.0.113.2' });
    process.env.WEB_LEADS_PER_DAY = '3';
    await assert.rejects(start('c@acme.example', { address: '203.0.113.3' }), /tomorrow/);
    for (let number = 0; number < 20; number += 1) await write(id, 'nothing');
    await assert.rejects(write(id, 'nothing'), /wait a minute/);
});

test('a lead whose trial is over starts from the landing page again', async () => {
    const id = await start();
    await pool.query('UPDATE brands SET created_at = UTC_TIMESTAMP(6) - INTERVAL 8 DAY WHERE id = ?', [id]);
    assert.equal(await loadFunnel(id), null);
});

test('an email domain or website that does not exist is refused, but not when the name system is silent', async () => {
    assert.equal(await emailProblem('asha@acme.example'), null);
    assert.match(await emailProblem('asha@mailinator.com'), /temporary/);
    names.MX = mail('0 .');
    assert.match(await emailProblem('asha@acme.example'), /spelling/, 'the domain says that it takes no mail');
    names.MX = { Status: 0 };
    assert.equal(await emailProblem('asha@acme.example'), null, 'mail goes to the domain itself');
    names = { A: { Status: 3 }, AAAA: { Status: 3 }, MX: { Status: 3 } };
    assert.match(await emailProblem('asha@acme.example'), /spelling/);
    const id = await start();
    const { state, notice } = await write(id, 'www.acmee.example');
    assert.equal(state.step, 'awaiting_website');
    assert.match(notice, /can't find acmee\.example/);
    names = { A: silent, AAAA: silent, MX: silent };
    assert.deepEqual([await emailProblem('asha@acme.example'), await websiteExists('https://acme.example/')], [null, true]);
});
