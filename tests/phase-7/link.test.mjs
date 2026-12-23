import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claim, cookieOf, pool, readyLead, row, say } from '../support/launch.mjs';
import { deliver, image, send, tap, text } from '../support/bot.mjs';
import { world } from '../support/network.mjs';

const linkIn = ({ interactive }) => interactive?.action?.parameters?.url;

test('Post now, and the word link, give a new link at every later step', async () => {
    const lead = await readyLead();
    for (const step of ['preview_sent', 'link_opened', 'connected', 'scheduled', 'live']) {
        await pool.query('UPDATE brands SET step = ? WHERE id = ?', [step, lead.id]);
        for (const message of [tap('post:now', lead.waId), text('Link', lead.waId), text(' new link. ', lead.waId)]) {
            await pool.query('UPDATE brands SET rate_count = 0 WHERE id = ?', [lead.id]);
            assert.deepEqual(await send(message), [say.LAUNCH_LINK.text]);
        }
    }
    const last = world.sent.at(-1);
    assert.equal(last.interactive.type, 'cta_url');
    assert.ok(last.interactive.action.parameters.display_text.length <= 20);
    assert.equal((await row(lead)).step, 'live', 'asking for a link changes no step');
    assert.equal(cookieOf(await claim(linkIn(world.sent.at(-2)))), undefined);
    assert.ok(cookieOf(await claim(linkIn(last))));
});

test('anything else gets the button again', async () => {
    const lead = await readyLead();
    for (const message of [text('is this a linkedin post', lead.waId), image('11', lead.waId)]) assert.deepEqual(await send(message), [say.PREVIEWS_SENT.text]);
    assert.deepEqual(world.sent.at(-1).interactive.action.buttons.map(({ reply }) => reply.id), ['post:now']);
    await pool.query("UPDATE brands SET step = 'scheduled' WHERE id = ?", [lead.id]);
    assert.deepEqual(await send(text('thanks', lead.waId)), [say.POSTS_PLANNED.text]);
});

test('no link before the posts are ready, or after the trial', async () => {
    const lead = await readyLead();
    await pool.query("UPDATE brands SET step = 'generating' WHERE id = ?", [lead.id]);
    await deliver(tap('post:now', lead.waId));
    assert.equal(world.sent.length, 0);
    await pool.query("UPDATE brands SET step = 'live', status = 'completed' WHERE id = ?", [lead.id]);
    assert.deepEqual(await send(tap('post:now', lead.waId)), [say.TRIAL_USED]);
    await pool.query("UPDATE brands SET status = 'active', created_at = created_at - INTERVAL 7 DAY WHERE id = ?", [lead.id]);
    assert.deepEqual(await send(tap('post:now', lead.waId)), [say.TRIAL_USED]);
    assert.equal((await row(lead)).launch_token_hash, null);
});
