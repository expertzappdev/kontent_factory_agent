import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { pool, readyLead } from '../support/launch.mjs';
import { graphError } from '../support/fake-meta.mjs';
import { world } from '../support/network.mjs';

const { sendAdEvents } = await import('@/lib/ads/ad-events.server');
beforeEach(() => Object.assign(process.env, { CAPI_DATASET_ID: 'dataset', WHATSAPP_BUSINESS_ACCOUNT_ID: 'waba' }));
const names = () => world.metaCalls.map(({ body }) => body.data[0].event_name);
async function adLead(step, more = {}) {
    const lead = await readyLead();
    await pool.query('UPDATE brands SET ? WHERE id = ?', [{ step, entry_source: 'ctwa_ad', ctwa_clid: 'click', ...more }, lead.id]);
    return lead;
}

test('each step is reported once, and only what really happened', async () => {
    const lead = await adLead('awaiting_website');
    for (const [step, expected] of [['awaiting_website', []], ['awaiting_goal', ['LeadSubmitted']], ['awaiting_action', []], ['awaiting_template', []], ['generating', []], ['preview_sent', ['ViewContent']], ['link_opened', ['InitiateCheckout']], ['live', ['QualifiedLead']]]) {
        await pool.query('UPDATE brands SET step = ? WHERE id = ?', [step, lead.id]);
        world.metaCalls = [];
        assert.equal(await sendAdEvents(), expected.length);
        await sendAdEvents();
        assert.deepEqual(names(), expected, step);
    }
    const [{ path, auth, body }] = world.metaCalls;
    const { event_time: time, ...event } = body.data[0];
    assert.deepEqual([path, auth], ['dataset/events', 'Bearer test']);
    assert.ok(Math.abs(time - Date.now() / 1000) < 60);
    assert.deepEqual(event, { event_name: 'QualifiedLead', action_source: 'business_messaging', messaging_channel: 'whatsapp', user_data: { whatsapp_business_account_id: 'waba', ctwa_clid: 'click' } });
});

test('nothing for other leads, after STOP, or without settings', async () => {
    await adLead('live', { entry_source: 'demo' });
    await adLead('live', { ctwa_clid: null });
    await adLead('live', { status: 'blocked' });
    await adLead('live', { opted_out_at: new Date() });
    assert.equal(await sendAdEvents(), 0);
    await adLead('live');
    process.env.CAPI_DATASET_ID = '';
    assert.equal(await sendAdEvents(), 0);
    assert.equal(world.metaCalls.length, 0);
});

test('two runs at once send one event; a refused one is sent later, a lost answer is not repeated', async () => {
    await adLead('awaiting_template');
    await Promise.all([sendAdEvents(), sendAdEvents(), sendAdEvents()]);
    assert.equal(world.metaCalls.length, 1);
    await adLead('awaiting_template');
    await adLead('awaiting_template');
    // The second run starts while the first is sending, when both leads are already on the first one's list.
    world.meta = { event: async () => { world.meta = {}; await sendAdEvents(); } };
    await sendAdEvents();
    assert.equal(world.metaCalls.length, 3);

    const lead = await adLead('preview_sent');
    world.meta = { event: ({ body }) => (body.data[0].event_name === 'ViewContent' ? graphError(200, 403) : null) };
    await sendAdEvents();
    const sent = async () => (await pool.query('SELECT ad_events_sent FROM brands WHERE id = ?', [lead.id]))[0][0].ad_events_sent;
    assert.equal(await sent(), 'LeadSubmitted');
    const old = await adLead('awaiting_template', { ctwa_clid: 'old', created_at: new Date(Date.now() - 86_400_000) });
    const next = await adLead('awaiting_template', { ctwa_clid: 'next' });
    world.meta = { event: () => graphError(100, 400, 'no such dataset', 33) };
    await sendAdEvents();
    world.meta = { event: ({ body }) => (body.data[0].user_data.ctwa_clid === 'old' ? graphError(100) : body.data[0].event_name === 'ViewContent' ? graphError(4) : null) };
    world.metaCalls = [];
    assert.equal(await sendAdEvents(), 1, 'one bad lead does not hold up the next');
    await sendAdEvents();
    assert.equal(world.metaCalls.filter(({ body }) => body.data[0].event_name === 'LeadSubmitted').length, 2);
    assert.ok(old && next);
    world.meta = { event: () => { throw new Error('timeout'); } };
    await assert.rejects(sendAdEvents());
    world.meta = {};
    world.metaCalls = [];
    await sendAdEvents();
    assert.equal(world.metaCalls.length, 0);
    assert.equal(await sent(), 'LeadSubmitted,ViewContent');
});
