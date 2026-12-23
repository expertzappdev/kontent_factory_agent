import assert from 'node:assert/strict';
import test from 'node:test';
import { freshDatabase } from '../support/throwaway-mysql.mjs';
import { LEAD, PHONE_ID, payload, textMessage } from '../support/whatsapp.mjs';

const { MAX_TEXT_CHARS, OPT_IN_REPLY, OPT_OUT_REPLY, maskWaId, parseWebhookPayload, processInboundMessages } = await import('../../src/lib/whatsapp/inbound.server.js');
const { pool } = await freshDatabase();
test.after(() => pool.end());
test.beforeEach(() => pool.query('DELETE FROM brands'));

const silent = { info() {}, warn() {}, error() {} };
function bot(overrides = {}) {
    const sent = [];
    const handled = [];
    const deps = {
        db: pool,
        logger: silent,
        sendText: async (to, text) => { sent.push(text); },
        handleMessage: async ({ brand, message }) => { handled.push({ brandId: brand.id, messageId: message.messageId }); },
        ...overrides,
    };
    const receive = async (messages, options) => (await processInboundMessages(parseWebhookPayload(payload(messages, options), PHONE_ID).messages, deps)).map((result) => result.outcome);
    return { sent, handled, receive };
}
const brands = async () => (await pool.query('SELECT * FROM brands ORDER BY wa_id'))[0];

test('parsing: message types, long text, bad senders and other numbers', () => {
    const { messages, statuses } = parseWebhookPayload(payload([
        textMessage('t', 'x'.repeat(5000), LEAD, { referral: { source_id: '12', headline: 'Free posts', ctwa_clid: 'clid' } }),
        { id: 'i', from: LEAD, type: 'image', image: { id: '55', mime_type: 'image/jpeg' } },
        { id: 'b', from: LEAD, type: 'interactive', interactive: { button_reply: { id: 'mix:ok', title: 'Looks good' } } },
        { id: 'l', from: LEAD, type: 'interactive', interactive: { list_reply: { id: 'mix:l2i1f0', title: '2 LinkedIn + 1 Instagram' } } },
        { id: 'a', from: LEAD, type: 'audio' },
        textMessage('bad', 'x', 'not-a-number'),
    ], { statuses: [{ id: 'out', status: 'failed', errors: [{ code: 131026 }] }] }), PHONE_ID);
    assert.deepEqual(messages.map((message) => message.type), ['text', 'image', 'button', 'button', 'other']);
    assert.equal(messages[0].text.length, MAX_TEXT_CHARS);
    assert.deepEqual(messages[0].referral, { sourceId: '12', headline: 'Free posts', ctwaClid: 'clid' });
    assert.equal(messages[1].mediaId, '55');
    assert.equal(messages[3].buttonId, 'mix:l2i1f0');
    assert.deepEqual(statuses, [{ messageId: 'out', status: 'failed', errorCodes: [131026] }]);
    for (const [body, id] of [[payload([textMessage('x', 'hi')]), 'other'], [payload([textMessage('x', 'hi')]), ''], [{ object: 'page' }, PHONE_ID], [null, PHONE_ID]]) {
        assert.equal(parseWebhookPayload(body, id).messages.length, 0);
    }
    assert.equal(maskWaId(LEAD), '********3210');
});

test('first message makes one lead; the first gate and name are kept', async () => {
    const { receive, handled } = bot();
    const ad = { referral: { source_id: 'ad-1', headline: 'Free posts', ctwa_clid: 'clid-1' } };
    assert.deepEqual(await receive([textMessage('m1', 'Hi', LEAD, ad)]), ['handled']);
    assert.deepEqual(await receive([textMessage('m2', 'Hi (ref: demo)')], { name: 'Other' }), ['handled']);
    const [row, ...rest] = await brands();
    assert.equal(rest.length, 0);
    assert.deepEqual(
        [row.display_name, row.entry_source, row.entry_ref, row.ad_source_id, row.ad_headline, row.ctwa_clid, row.step, row.status],
        ['Asha', 'ctwa_ad', null, 'ad-1', 'Free posts', 'clid-1', 'started', 'active'],
    );
    assert.deepEqual(handled.map((entry) => entry.brandId), [row.id, row.id]);
    assert.ok(Math.abs(row.created_at.getTime() - Date.now()) < 60_000, 'created_at is UTC');
});

test('landing page, demo and direct leads; a later ad does not rewrite a direct lead', async () => {
    const { receive } = bot();
    await receive([textMessage('a', 'Hi, I want 3 free posts (ref: lp-home)', '1000001'), textMessage('b', "Hi, I'd like a demo (ref: demo)", '1000002'), textMessage('c', 'hi (ref: fake)', '1000003')]);
    await receive([textMessage('d', 'hi', '1000003', { referral: { source_id: 'ad-9' } })]);
    assert.deepEqual((await brands()).map((row) => [row.entry_source, row.entry_ref, row.ad_source_id]),
        [['landing_page', 'lp-home', null], ['demo', 'demo', null], ['direct', null, null]]);
});

test('repeat delivery, one after another and at the same time, is handled once', async () => {
    const { receive, handled } = bot();
    const message = [textMessage('same', 'hi')];
    const outcomes = (await Promise.all(Array.from({ length: 8 }, () => receive(message)))).flat();
    assert.deepEqual(outcomes.sort(), [...Array(7).fill('duplicate'), 'handled']);
    assert.deepEqual(await receive(message), ['duplicate']);
    assert.equal(handled.length, 1);
    assert.equal((await brands()).length, 1);
});

test('different first messages at the same time: one lead, none lost', async () => {
    for (let round = 0; round < 10; round += 1) {
        const { receive } = bot();
        const from = `20000${round}0`;
        const outcomes = (await Promise.all(Array.from({ length: 8 }, (_, i) => receive([textMessage(`r${round}-${i}`, 'hi', from)])))).flat();
        assert.deepEqual(outcomes, Array(8).fill('handled'));
    }
    const rows = await brands();
    assert.equal(rows.length, 10);
    assert.ok(rows.every((row) => row.rate_count === 8));
});

test('more than 10 a minute are dropped, others are not affected, and the window resets', async () => {
    const { receive } = bot();
    const flood = await receive(Array.from({ length: 12 }, (_, i) => textMessage(`f${i}`, 'hi')));
    assert.deepEqual(flood, [...Array(10).fill('handled'), 'rate_limited', 'rate_limited']);
    assert.deepEqual(await receive([textMessage('o', 'hi', '447700900123')]), ['handled']);
    await pool.query('UPDATE brands SET rate_window_start = UTC_TIMESTAMP(6) - INTERVAL 61 SECOND');
    assert.deepEqual(await receive([textMessage('later', 'hi')]), ['handled']);
});

test('STOP and START: one reply each, silence in between, and STOP works during a flood', async () => {
    const { receive, sent } = bot();
    assert.deepEqual(await receive([textMessage('1', 'hi'), textMessage('2', ' stop '), textMessage('3', 'STOP'), textMessage('4', 'my posts?'), textMessage('5', 'start'), textMessage('6', 'hello')]),
        ['handled', 'opted_out', 'opted_out', 'ignored_opted_out', 'opted_in', 'handled']);
    assert.deepEqual(sent, [OPT_OUT_REPLY, OPT_IN_REPLY]);
    await receive(Array.from({ length: 12 }, (_, i) => textMessage(`f${i}`, 'hi')));
    assert.deepEqual(await receive([textMessage('7', 'STOP')]), ['opted_out']);
    assert.ok((await brands())[0].opted_out_at);
});

test('blocked leads hear nothing; one failure does not stop the next message', async () => {
    const { receive, sent } = bot();
    await receive([textMessage('1', 'hi')]);
    await pool.query("UPDATE brands SET status = 'blocked'");
    assert.deepEqual(await receive([textMessage('2', 'hi'), textMessage('3', 'STOP')]), ['ignored_blocked', 'opted_out']);
    assert.deepEqual(sent, []);

    let calls = 0;
    const flaky = bot({ handleMessage: async () => { calls += 1; if (calls === 1) throw new Error('boom'); } });
    assert.deepEqual(await flaky.receive([textMessage('4', 'a', '1000001'), textMessage('5', 'b', '1000002')]), ['error', 'handled']);
    const noReply = bot({ sendText: async () => { throw new Error('Meta is down'); } });
    assert.deepEqual(await noReply.receive([textMessage('6', 'STOP', '1000001')]), ['opted_out']);
});

test('database rules: one domain, one campaign per lead, campaign goes with the lead', async () => {
    const { receive } = bot();
    await receive([textMessage('1', 'hi', '1000001'), textMessage('2', 'hi', '1000002')]);
    const [first, second] = await brands();
    const duplicate = { code: 'ER_DUP_ENTRY' };
    await pool.query("UPDATE brands SET website_domain = 'a.com' WHERE id = ?", [first.id]);
    await assert.rejects(pool.query("UPDATE brands SET website_domain = 'a.com' WHERE id = ?", [second.id]), duplicate);
    await pool.query('INSERT INTO campaigns (id, brand_id) VALUES (UUID(), ?)', [first.id]);
    await assert.rejects(pool.query('INSERT INTO campaigns (id, brand_id) VALUES (UUID(), ?)', [first.id]), duplicate);
    await pool.query('DELETE FROM brands WHERE id = ?', [first.id]);
    assert.equal((await pool.query('SELECT id FROM campaigns'))[0].length, 0);
});
