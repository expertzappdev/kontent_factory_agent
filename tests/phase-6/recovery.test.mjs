import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CREATING, answerAll, answers, asked, deliver, holdImages, lead, minutesLater, pool, posts, resumeCampaigns, runCampaign, said, say, send, settle, tap, text, toPlatforms } from '../support/bot.mjs';
import { goodPost } from '../support/good-post.mjs';
import { strategyAnswer, world } from '../support/network.mjs';

test('platforms chosen while the campaign is still being prepared: one run does it all', async () => {
    let finish;
    const strategy = new Promise((resolve) => { finish = resolve; });
    world.ai = answers({ strategy: async () => { await strategy; return strategyAnswer(); } });
    await send(text('hi'));
    await deliver(text('acme.example'));
    while ((await lead()).step !== 'awaiting_goal') await new Promise((resolve) => setTimeout(resolve, 10));
    for (const answer of answerAll()) await deliver(answer);
    await deliver(tap('template:skip'));
    await deliver(tap('mix:ok'));
    assert.equal(await runCampaign((await lead()).id), 'nothing_to_do');
    finish();
    await settle();
    assert.equal((await lead()).step, 'preview_sent');
    assert.equal(asked('strategy'), 1);
    assert.equal(asked('hooks'), 1);
});

test('one post fails: the lead hears it takes longer, the cron finishes it, and finished work is kept', async () => {
    await toPlatforms();
    world.ai = answers({ post: (call) => { if (call.prompt.includes('[FACEBOOK RULES]')) throw new Error('down'); return goodPost(call); } });
    assert.deepEqual(await send(tap('mix:ok')), [CREATING, say.TAKING_LONGER]);
    assert.deepEqual(await send(text('where are they?')), [say.STILL_CREATING]);
    assert.deepEqual([(await lead()).generation_attempts, (await lead()).campaign], [1, 'generating']);
    assert.deepEqual(await resumeCampaigns(), [], 'not before a few minutes have passed');
    await minutesLater(5);
    world.ai = answers();
    world.aiCalls = [];
    world.pictures = [];
    assert.deepEqual(await resumeCampaigns(), ['ready']);
    assert.deepEqual([asked('hooks'), asked('post'), world.pictures.length], [0, 1, 1]);
    assert.equal(world.sent.map(said).at(-1), say.previewsDone(3));
    assert.deepEqual(await resumeCampaigns(), []);
});

test('still broken on the second attempt: the good posts go out, and with none the lead is told once', async () => {
    await toPlatforms();
    world.ai = answers({ post: (call) => { if (call.prompt.includes('[FACEBOOK RULES]')) throw new Error('down'); return goodPost(call); } });
    await send(tap('mix:ok'));
    await minutesLater(5);
    const before = world.sent.length;
    assert.deepEqual(await resumeCampaigns(), ['ready']);
    assert.deepEqual(world.sent.slice(before).map((message) => said(message).split('\n')[0]), ['[image] Post 1 of 2: LinkedIn', '[image] Post 2 of 2: Instagram', say.previewsDone(2).split('\n')[0]]);
    assert.deepEqual((await posts()).map(({ status }) => status), ['draft', 'draft', 'failed']);

    await pool.query('DELETE FROM brands');
    world.ai = answers();
    await toPlatforms();
    world.ai = answers({ hooks: () => { throw new Error('down'); } });
    await send(tap('mix:ok'));
    await minutesLater(5);
    const later = world.sent.length;
    assert.deepEqual(await resumeCampaigns(), ['failed']);
    assert.deepEqual(world.sent.slice(later).map(said), [say.FAILED]);
    assert.deepEqual([(await lead()).campaign, await resumeCampaigns()], ['failed', []]);
    assert.deepEqual(await send(text('hello?')), [say.FAILED]);
});

test('a run whose server stopped is taken over, a living one is not, and the old one cannot write any more', async () => {
    await toPlatforms();
    const { letGo, drawing, draw } = holdImages();
    await deliver(tap('mix:ok'));
    await drawing();
    assert.deepEqual(await resumeCampaigns(), [], 'the lease is fresh');
    await minutesLater(6);
    world.picture = draw;
    assert.deepEqual(await resumeCampaigns(), ['ready']);
    const sent = world.sent.length;
    letGo();
    await settle();
    assert.equal(world.sent.length, sent, 'the old run sends nothing');
    assert.equal((await lead()).campaign, 'ready');
});

test('the trial ends after exactly 7 days, and a finished one says so', async () => {
    await send(text('hi'));
    const age = (seconds) => pool.query('UPDATE brands SET created_at = UTC_TIMESTAMP(6) - INTERVAL 7 DAY + INTERVAL ? SECOND', [seconds]);
    await age(30);
    assert.deepEqual(await send(text('hi')), [say.ASK_WEBSITE]);
    await age(0);
    assert.deepEqual(await send(text('acme.example')), [say.TRIAL_USED]);
    await pool.query("UPDATE brands SET created_at = UTC_TIMESTAMP(6), status = 'cleaned'");
    assert.deepEqual(await send(text('hi')), [say.TRIAL_USED]);
});

test('cron: only with the secret, and not while the agent is switched off', async () => {
    const { POST } = await import('@/app/api/cron/tick/route');
    const call = (authorization) => POST(new Request('https://agent.test/api/cron/tick', { method: 'POST', headers: authorization ? { authorization } : {} }));
    delete process.env.CRON_SECRET;
    assert.equal((await call('Bearer undefined')).status, 403);
    process.env.CRON_SECRET = 'cron-test';
    for (const wrong of [undefined, 'cron-test', 'Bearer other']) assert.equal((await call(wrong)).status, 403);
    process.env.LAUNCH_AGENT_ENABLED = 'false';
    assert.deepEqual(await (await call('Bearer cron-test')).json(), { ok: true, enabled: false });
});
