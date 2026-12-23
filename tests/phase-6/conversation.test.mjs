import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { ASK_GOAL, ASK_TEMPLATE, PAGE, answerAll, answers, asked, deliver, id, image, lead, pool, said, say, send, settle, tap, text, toPlatforms } from '../support/bot.mjs';
import { world } from '../support/network.mjs';
import { LEAD } from '../support/whatsapp.mjs';

test('the whole conversation, from hello to 3 marked previews', async () => {
    assert.deepEqual(await send(text("Hi, I'd like a demo (ref: demo)")), [say.welcome('demo')]);
    assert.deepEqual(await send(text('It is acme.example')), [say.checking('acme.example'), ASK_GOAL]);
    assert.deepEqual([asked('brand'), asked('brief')], [1, 0], 'the website is read while the lead answers');
    assert.deepEqual(await send(...answerAll()), [say.ASK_OFFER.text, say.ASK_ACTION.text, ASK_TEMPLATE]);
    assert.equal(asked('strategy'), 1, 'the campaign is prepared while the lead looks for a template');
    assert.equal(asked('hooks'), 0);
    const [question] = await send(image());
    assert.match(question, /1 LinkedIn, 1 Instagram, 1 Facebook\. Is that OK\?[\s\S]*Business or Creator/);
    await send(tap('mix:change'));
    const list = world.sent.at(-1).interactive.action;
    assert.equal(list.sections[0].rows.length, 10);
    const replies = await send({ id: id(), from: LEAD, type: 'interactive', interactive: { list_reply: { id: 'mix:l2i1f0', title: '2 LinkedIn + 1 Instagram' } } });
    assert.equal(replies[0], say.creating([{ platform: 'LinkedIn', count: 2 }, { platform: 'Instagram', count: 1 }]));
    assert.deepEqual(replies.slice(1, 4).map((reply) => reply.split('\n')[0]), ['[image] Post 1 of 3: LinkedIn', '[image] Post 2 of 3: LinkedIn', '[image] Post 3 of 3: Instagram']);
    assert.equal(replies[4], say.previewsDone(3));
    assert.equal(replies.length, 5);

    const row = await lead();
    assert.deepEqual([row.step, row.campaign, row.generation_started_at, row.website_domain, row.name, row.entry_source], ['preview_sent', 'ready', null, 'acme.example', 'Acme Clinics', 'demo']);
    assert.ok(world.pictures.every(({ template }) => template), 'the template reaches the image model');
    assert.equal(asked('strategy'), 1);
    assert.deepEqual(world.checked.map(({ hasImage }) => hasImage), [true, true, true]);
    const saved = JSON.parse(row.posts_json);
    assert.ok(saved.every((post) => post.image_path && post.preview_path && post.checked && post.status === 'draft'));
    assert.deepEqual(await Promise.all(world.uploads.map(async (file) => (await sharp(file).metadata()).width)), [720, 720, 720]);
    assert.deepEqual(await send(text('nice'), tap('mix:ok')), [say.myPosts(saved).text]);
});

test('an ad lead gets the short hello, and a link in the first message is used at once', async () => {
    assert.deepEqual(await send(text('Hi', LEAD, { referral: { source_id: '1' } })), [say.welcome('ctwa_ad')]);
    assert.match(say.welcome(), /^Hi! We are Averybit Content Factory\. /);
    assert.doesNotMatch(say.welcome('ctwa_ad'), /We are/);
    assert.deepEqual(await send(text('Hi, my site is https://acme.example', '1000001')), [say.checking('acme.example'), ASK_GOAL]);
});

test('website: no link, a private address, a shared site without a page, a refused site and a refused category', async () => {
    process.env.BLOCKED_DOMAINS = 'rival.example';
    assert.deepEqual(await send(text('hi'), text('what is this?'), image()), [say.welcome('direct'), say.ASK_WEBSITE, say.ASK_WEBSITE]);
    assert.deepEqual(await send(text('https://acme.example:8443/')), [say.checking('acme.example'), say.BAD_LINK]);
    assert.deepEqual(await send(text('instagram.com')), [say.NEED_PAGE]);
    assert.deepEqual(await send(text('shop.rival.example')), [say.WEBSITE_REFUSED]);
    world.ai = answers({ category: () => ({ category: 'gambling', industry: '' }) });
    assert.deepEqual(await send(text('acme.example')), [say.checking('acme.example'), say.WEBSITE_REFUSED]);
    assert.equal((await lead()).block_reason, 'category:gambling');
    assert.equal(asked('brand') + asked('strategy'), 0, 'nothing is paid for before the check');
    world.ai = answers({ category: () => { throw new Error('down'); } });
    assert.deepEqual(await send(text('acme.example')), [say.checking('acme.example'), say.TRY_LATER]);
    world.ai = answers();
    assert.equal((await send(text('acme.example'))).at(-1), ASK_GOAL);
    assert.equal((await lead()).block_reason, null);
});

test('one website, one trial, also when two leads send it at the same moment', async () => {
    await send(text('hi', '1000001'), text('hi', '1000002'), text('hi', '1000003'));
    const before = world.sent.length;
    await deliver(text('acme.example', '1000001'), text('www.acme.example/about', '1000002'));
    world.pages['https://www.acme.example/about'] = PAGE;
    await settle();
    const replies = world.sent.slice(before).map(said);
    assert.equal(replies.filter((reply) => reply === ASK_GOAL).length, 1, replies.join('\n'));
    assert.deepEqual(await send(text('acme.example', '1000003')), [say.WEBSITE_USED]);
    const [rows] = await pool.query("SELECT id FROM brands WHERE website_domain = 'acme.example'");
    assert.equal(rows.length, 1);
});

test('a site that tells nothing: one line from the lead is checked and used, and the website is not used up', async () => {
    assert.deepEqual((await send(text('hi'), text('closed.example'))).slice(1), [say.checking('closed.example'), say.askDescription('closed.example')]);
    assert.deepEqual(await send(text('shoes')), [say.DESCRIPTION_SHORT]);
    world.ai = answers({ category: ({ prompt }) => ({ category: /casino/.test(prompt) ? 'gambling' : 'none', industry: 'Retail' }) });
    assert.deepEqual(await send(text('We run an online casino')), [say.DESCRIPTION_REFUSED]);
    assert.deepEqual(await send(text('We sell handmade shoes online')), [ASK_GOAL]);
    const row = await lead();
    assert.deepEqual([row.website_domain, row.description, row.industry], [null, 'We sell handmade shoes online', 'Retail']);
    await send(...answerAll());
    assert.match(world.aiCalls.find(({ kind }) => kind === 'strategy').prompt, /handmade shoes/);
    await send(tap('template:skip'), tap('mix:ok'));
    assert.doesNotMatch((await lead()).posts_json, /Learn more|closed\.example/, 'a link that did not open is not printed');
});

test('a wrong link can be corrected instead of answering the question', async () => {
    await send(text('hi'), text('acmee.example'));
    assert.deepEqual(await send(text('sorry, acme.example')), [say.checking('acme.example'), ASK_GOAL]);
    assert.equal((await lead()).website_domain, 'acme.example');
});

test('template: skip in words, a bad file, and an album counts as one answer', async () => {
    await send(text('hi'), text('acme.example'), ...answerAll());
    assert.deepEqual(await send(text('what?'), image('99'), { id: id(), from: LEAD, type: 'document' }), [ASK_TEMPLATE, say.BAD_TEMPLATE.text, say.BAD_TEMPLATE.text]);
    const before = world.sent.length;
    await deliver(image('11'), image('12'), image('11'));
    await settle();
    assert.equal(world.sent.length - before, 1);
    assert.equal((await lead()).step, 'awaiting_platforms');
    assert.deepEqual(await send(image('12'), tap('template:skip')), []);

    await send(text('hi', '1000001'), text('other.example', '1000001'), text('We sell handmade shoes online', '1000001'), ...answerAll('1000001'));
    assert.match((await send(text('Skip.', '1000001')))[0], /Is that OK\?/);
    assert.equal((await lead('1000001')).template_image_path, null);
});

test('platforms: words and made-up choices get the list; a double tap starts one run', async () => {
    await toPlatforms();
    const list = say.choosePlatforms([], ['Instagram']).text;
    assert.deepEqual(await send(text('two for linkedin'), tap('mix:l9i0f0'), tap('mix:l1i1f0')), [list, list, list]);
    assert.equal((await lead()).step, 'awaiting_platforms');
    const before = world.sent.length;
    await deliver(tap('mix:ok'), tap('mix:ok'), tap('mix:l3i0f0'));
    await settle();
    const replies = world.sent.slice(before).map(said);
    assert.equal(replies.filter((reply) => reply.startsWith('Creating')).length, 1);
    assert.equal(replies.filter((reply) => reply.startsWith('[image]')).length, 3);
    assert.equal(asked('hooks'), 1);
    assert.equal(asked('post'), 3);
});

test('a switched-off platform is not offered and not accepted; with one platform there is no question', async () => {
    process.env.LAUNCH_CHANNELS = 'linkedin,facebook';
    const question = (await toPlatforms()).at(-1);
    assert.match(question, /2 LinkedIn, 1 Facebook/);
    assert.doesNotMatch(question, /Instagram/);
    await send(tap('mix:l1i1f1'));
    assert.equal(world.sent.at(-1).interactive.action.sections[0].rows.length, 4);
    process.env.LAUNCH_CHANNELS = 'linkedin';
    await send(text('hi', '1000001'), text('We are at other.example', '1000001'), text('We sell handmade shoes online', '1000001'), ...answerAll('1000001'), tap('template:skip', '1000001'));
    const row = await lead('1000001');
    assert.deepEqual([row.step, JSON.parse(row.platform_mix_json)], ['preview_sent', [{ platform: 'LinkedIn', count: 3 }]]);
});

test('only one post: the lead picks the platform, and one post is made, sent and spoken about', async () => {
    const question = (await toPlatforms()).at(-1);
    assert.match(question, /3 posts/);
    assert.deepEqual(world.sent.at(-1).interactive.action.buttons.map(({ reply }) => reply.title), ['Looks good', 'Change', 'Only 1 post']);
    assert.deepEqual(await send(tap('mix:one')), [say.choosePlatform(['LinkedIn', 'Instagram', 'Facebook']).text]);
    assert.deepEqual(world.sent.at(-1).interactive.action.buttons.map(({ reply }) => reply.id), ['mix:l1i0f0', 'mix:l0i1f0', 'mix:l0i0f1']);
    const before = world.sent.length;
    await deliver(tap('mix:l0i1f0'), tap('mix:l0i1f0'), tap('mix:l0i0f1'));
    await settle();
    const replies = world.sent.slice(before).map(said);
    const row = await lead();
    const [{ platform }] = JSON.parse(row.platform_mix_json);
    assert.deepEqual([row.step, JSON.parse(row.posts_json).length, asked('post'), world.pictures.length], ['preview_sent', 1, 1, 1]);
    assert.deepEqual(replies.map((reply) => reply.split('\n')[0]), [say.creating([{ platform, count: 1 }]), `[image] Your ${platform} post`, 'Your post is ready! Tap Post now or Schedule under it.']);
    assert.doesNotMatch(replies.join('\n'), /\b3\b|posts/);
});

test('one post when a platform is switched off: it is not offered and not accepted', async () => {
    process.env.LAUNCH_CHANNELS = 'linkedin,facebook';
    await toPlatforms();
    await send(tap('mix:one'));
    assert.deepEqual(world.sent.at(-1).interactive.action.buttons.map(({ reply }) => reply.title), ['LinkedIn', 'Facebook']);
    await send(tap('mix:l0i1f0'));
    assert.equal((await lead()).step, 'awaiting_platforms');
});
