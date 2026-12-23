import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASE, claimRoute, connect, connectMeta, connectedLead, cookieOf, draft, inDays, openPage, pickPage, plan, pool, publishDue, readyLead, request, row, say, statuses, where } from '../support/launch.mjs';
import { deliver, image, said, send, settle, tap, text } from '../support/bot.mjs';
import { world } from '../support/network.mjs';

const last = () => world.sent.at(-1).interactive.action;
const buttons = () => last().buttons.map(({ reply }) => [reply.id, reply.title]);
const rows = () => last().sections[0].rows;
const url = () => last().parameters.url;
/** Taps the row or button with this title, in the bot's last message or an earlier one. */
async function choose(lead, title, { interactive: { action } } = world.sent.at(-1)) {
    await pool.query('UPDATE brands SET rate_count = 0 WHERE id = ?', [lead.id]);
    const options = action.buttons ? action.buttons.map(({ reply }) => reply) : action.sections[0].rows;
    return send(tap(options.find((option) => option.title === title).id, lead.waId));
}
const created = () => world.linkedinCalls.filter(({ name }) => name === 'create').length;
const useNumber = (lead, waId) => pool.query('UPDATE brands SET wa_id = ? WHERE id = ?', [waId, lead.id]).then(() => Object.assign(lead, { waId }));

test('not connected: a link straight to the login, the bot says which account it is, and the lead goes on in the chat', async () => {
    const lead = await readyLead({ platforms: ['LinkedIn', 'Instagram', 'Facebook'] });
    assert.deepEqual(await send(tap('post:send:1', lead.waId)), [say.connect('LinkedIn').text]);
    assert.equal(last().parameters.display_text, 'Connect LinkedIn');
    assert.equal(created(), 0);

    const link = new URL(url());
    assert.equal(link.searchParams.get('connect'), 'LinkedIn');
    const form = (connectTo) => claimRoute(request('/api/launch/claim', { method: 'POST', origin: BASE, body: new URLSearchParams({ t: link.searchParams.get('t'), connect: connectTo, post: link.searchParams.get('post') }) }));
    const response = await form('LinkedIn');
    assert.equal(where(response), `${BASE}/api/linkedin/connect`);
    assert.equal(where(await form('LinkedIn')), `${BASE}/launch`, 'the link works once');
    const before = world.sent.length;
    assert.equal(await connect(cookieOf(response)), `${BASE}/launch?notice=linkedin_connected`);
    assert.equal(world.sent.length - before, 1);
    assert.match(said(world.sent.at(-1)), /^\[image\] LinkedIn \(asha@acme\.example\) is connected\.\n\nPost 1 \(LinkedIn\): Hook 1/);
    assert.deepEqual(buttons(), [['post:send:1', 'Post now'], ['post:plan:1', 'Schedule']]);
    assert.deepEqual(await statuses(lead), ['draft', 'draft', 'draft'], 'connecting posts nothing by itself');

    const replies = await choose(lead, 'Post now');
    assert.equal(replies[0], "Post 1 (LinkedIn) is being posted now. We'll send you the link in a moment.");
    assert.match(replies[1], /^Your LinkedIn post is live: https:/);
    assert.deepEqual(await statuses(lead), ['published', 'draft', 'draft']);
});

test('the login that a link goes on to can only be one of ours', async () => {
    const lead = await readyLead();
    for (const target of ['https://evil.example', 'constructor', '']) {
        await send(tap('post:send:1', lead.waId));
        const body = new URLSearchParams({ t: new URL(url()).searchParams.get('t'), connect: target });
        assert.equal(where(await claimRoute(request('/api/launch/claim', { method: 'POST', origin: BASE, body }))), `${BASE}/launch`);
    }
});

test('schedule in two taps, change the time later, and the post goes out', async () => {
    const lead = await connectedLead();
    await send(tap('post:plan:2', lead.waId));
    assert.equal(said(world.sent.at(-1)), 'On which day should Post 2 (LinkedIn) go live?');
    assert.ok(rows().length >= 8 && rows().length <= 10 && rows().every(({ id, title, description = '' }) => id.length <= 200 && title.length <= 24 && description.length <= 72));
    assert.match((await choose(lead, 'Tomorrow'))[0], /at what time\? Times are in India Standard Time\.$/);
    assert.equal(rows().length, 10);
    assert.match((await choose(lead, '10:00 AM'))[0], /^Post 2 \(LinkedIn\) is scheduled for \w{3}, \w{3} \d+, 10:00 AM, India Standard Time\./);
    const saved = await row(lead);
    assert.deepEqual([saved.step, saved.campaign, saved.posts.map(({ status }) => status)], ['scheduled', 'scheduled', ['draft', 'scheduled', 'draft']]);
    assert.match(saved.posts[1].scheduled_at, /T04:30:00\.000Z$/);
    assert.equal(saved.next_publish_at.toISOString(), saved.posts[1].scheduled_at);

    assert.match(said(world.sent.at(-1)), /^\[image\] Now your next post\.\n\nPost 1 \(LinkedIn\): Hook 1/);
    const sent = world.sent.length;
    await choose(lead, 'Change time', world.sent.at(-2));
    await choose(lead, 'Tomorrow');
    await choose(lead, '6:00 PM');
    assert.match((await row(lead)).posts[1].scheduled_at, /T12:30:00\.000Z$/);
    assert.equal(world.sent.length - sent, 3, 'a changed time does not show the next post again');
    await choose(lead, 'My posts');
    assert.deepEqual(rows().map(({ title }) => title), ['Post 1: LinkedIn', 'Post 2: LinkedIn', 'Post 3: LinkedIn']);
    assert.match(rows()[1].description, /^Scheduled for .*6:00 PM$/);
    await choose(lead, 'Post 2: LinkedIn');
    assert.deepEqual(buttons(), [['post:plan:2', 'Change time'], ['post:send:2', 'Post now']]);

    await plan(lead, [null, inDays(-1)]);
    await publishDue();
    assert.deepEqual(await statuses(lead), ['draft', 'published', 'draft']);
});

test('a double tap posts once, and buttons of a post that went out only tell how it is', async () => {
    const lead = await connectedLead();
    const before = world.sent.length;
    await deliver(tap('post:send:1', lead.waId), tap('post:send:1', lead.waId), tap('post:send:1', lead.waId));
    await settle();
    assert.equal(created(), 1);
    assert.equal(world.sent.slice(before).map(said).filter((reply) => reply.startsWith('Your LinkedIn post is live')).length, 1);
    for (const button of ['post:send:1', 'post:plan:1', 'post:open:1', `post:at:1:Asia/Kolkata:${Math.floor(Date.parse(inDays(1)) / 1000)}`]) assert.match((await send(tap(button, lead.waId)))[0], /^Post 1 \(LinkedIn\) is already live: https:/);
    assert.equal(created(), 1);
    const { posts } = await row(lead);
    Object.assign(posts[1], { status: 'needs_check' });
    Object.assign(posts[2], { status: 'failed', publish_started_at: inDays(-1) });
    await pool.query('UPDATE campaigns SET posts_json = ? WHERE brand_id = ?', [JSON.stringify(posts), lead.id]);
    assert.deepEqual(await send(tap('post:send:2', lead.waId), tap('post:send:3', lead.waId)), [say.postUnsure('LinkedIn'), say.postFailed('LinkedIn')]);
});

test('old and made-up buttons change nothing', async () => {
    const lead = await connectedLead();
    const seconds = (days) => Math.floor(Date.parse(inDays(days)) / 1000);
    const passed = 'That time has passed. On which day should Post 1 (LinkedIn) go live?';
    const menu = say.myPosts([]).text;
    const day = 'On which day should Post 1 (LinkedIn) go live?';
    for (const [button, answer] of [
        [`post:at:1:Asia/Kolkata:${seconds(-1)}`, passed], [`post:at:1:Asia/Kolkata:${seconds(8)}`, passed], ['post:at:1:Asia/Kolkata:soon', passed], ['post:at:1:Asia/Kolkata', passed],
        ['post:day:1:Asia/Kolkata:2020-01-01', passed], ['post:day:1:Asia/Kolkata:x', passed], ['post:day:1:Asia/Kolkata', passed],
        [`post:at:1:Europe/London:${seconds(1)}`, day], ['post:zone:1:Mars/Base', day],
        ['post:send:9', menu], ['post:send', menu], ['post:constructor:1', menu], ['post:', menu], ['post:connect:TikTok', menu],
    ]) {
        await pool.query('UPDATE brands SET rate_count = 0 WHERE id = ?', [lead.id]);
        assert.deepEqual(await send(tap(button, lead.waId)), [answer], button);
    }
    assert.deepEqual(await statuses(lead), ['draft', 'draft', 'draft']);
    assert.equal(created(), 0);
});

test('a country with several time zones: asked once, then remembered', async () => {
    const lead = await useNumber(await connectedLead(), '15550001111');
    await send(tap('post:plan:1', lead.waId));
    assert.equal(rows().length, 10);
    await choose(lead, 'Los Angeles');
    await choose(lead, 'Tomorrow');
    assert.match(said(world.sent.at(-1)), /Pacific Time\.$/);
    await choose(lead, '10:00 AM');
    const [first] = (await row(lead)).posts;
    assert.equal(first.time_zone, 'America/Los_Angeles');
    assert.equal(new Date(first.scheduled_at).toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles' }), '10:00:00');
    assert.match((await send(tap('post:plan:2', lead.waId)))[0], /^On which day/);
});

test('an unknown country, and "Another time", lead to the page', async () => {
    const lead = await useNumber(await connectedLead(), '79260001111');
    assert.deepEqual(await send(tap('post:plan:1', lead.waId)), [say.CHOOSE_ON_PAGE]);
    assert.ok(cookieOf(await claimRoute(request('/api/launch/claim', { method: 'POST', origin: BASE, body: new URLSearchParams({ t: new URL(url()).searchParams.get('t') }) }))));
    assert.deepEqual(await send(tap('post:page', lead.waId)), [say.LAUNCH_LINK.text]);
});

test('no time left before the trial ends: post now is still possible', async () => {
    const lead = await connectedLead();
    await pool.query('UPDATE brands SET created_at = UTC_TIMESTAMP(6) - INTERVAL 7 DAY + INTERVAL 4 MINUTE WHERE id = ?', [lead.id]);
    assert.deepEqual(await send(tap('post:plan:1', lead.waId)), [say.noTimesLeft({ idx: 1 }).text]);
    await choose(lead, 'Post now');
    assert.equal((await statuses(lead))[0], 'published');
});

test('the word link opens the page at every later step, and anything else shows the posts', async () => {
    const lead = await readyLead();
    for (const step of ['preview_sent', 'link_opened', 'connected', 'scheduled', 'live']) {
        await pool.query('UPDATE brands SET step = ?, rate_count = 0 WHERE id = ?', [step, lead.id]);
        assert.deepEqual(await send(text('Link', lead.waId), text(' new link. ', lead.waId)), [say.LAUNCH_LINK.text, say.LAUNCH_LINK.text]);
        assert.deepEqual(await send(text('is this a linkedin post', lead.waId), image('11', lead.waId)), Array(2).fill(say.myPosts([]).text));
        assert.deepEqual(rows().map(({ id, description }) => [id, description]), [1, 2, 3].map((idx) => [`post:open:${idx}`, 'Not posted yet']));
    }
    assert.equal((await row(lead)).step, 'live', 'asking changes no step');
});

test('a tap before all the posts have arrived, after the trial, and on a post that could not be made', async () => {
    const lead = await readyLead();
    await pool.query("UPDATE brands SET step = 'generating' WHERE id = ?", [lead.id]);
    assert.deepEqual(await send(tap('post:send:1', lead.waId)), [say.NEARLY_READY]);
    await pool.query("UPDATE brands SET step = 'live', status = 'completed' WHERE id = ?", [lead.id]);
    assert.deepEqual(await send(tap('post:send:1', lead.waId)), [say.TRIAL_USED]);
    await pool.query("UPDATE brands SET status = 'active', created_at = created_at - INTERVAL 7 DAY WHERE id = ?", [lead.id]);
    assert.deepEqual(await send(tap('post:send:1', lead.waId)), [say.TRIAL_USED]);
    assert.equal((await row(lead)).launch_token_hash, null);

    const other = await readyLead({ posts: [draft(1, 'LinkedIn'), draft(2, 'Instagram', { status: 'failed' }), draft(3, 'Facebook')] });
    assert.deepEqual(await send(tap('post:send:2', other.waId)), [say.myPosts([]).text]);
    assert.deepEqual(rows().map(({ id, title }) => [id, title]), [['post:open:1', 'Post 1: LinkedIn'], ['post:open:3', 'Post 2: Facebook']], 'numbered as in the previews');
});

test('one Meta login from the page: both accounts are named, and both posts come with their buttons', async () => {
    const lead = await readyLead({ platforms: ['LinkedIn', 'Instagram', 'Facebook'] });
    const cookie = await openPage(lead);
    assert.match(await connectMeta(cookie), /pages$/);
    assert.equal(world.sent.length, 0, 'nothing is connected before the Page is chosen');
    await pickPage(cookie, 'p1');
    assert.deepEqual(world.sent.map(said).map((reply) => reply.split(':')[0]), ['[image] Instagram (@acme) and Facebook (Acme) are connected.\n\nPost 2 (Instagram)', '[image] Post 3 (Facebook)']);
    await choose(lead, 'Post now');
    assert.deepEqual(await statuses(lead), ['draft', 'draft', 'published']);
});

test('after the login the lead gets the post they had tapped, and no other', async () => {
    const lead = await readyLead({ platforms: ['Instagram', 'Instagram', 'Facebook'] });
    for (const idx of [2, 3]) {
        await send(tap(`post:plan:${idx}`, lead.waId));
        const link = new URL(url());
        const response = await claimRoute(request('/api/launch/claim', { method: 'POST', origin: BASE, body: link.searchParams }));
        const cookie = cookieOf(response);
        const before = world.sent.length;
        await connectMeta(cookie);
        await pickPage(cookie, 'p1');
        const cards = world.sent.slice(before);
        assert.equal(cards.length, 1);
        assert.ok(cards[0].interactive.header.image.id);
        assert.match(said(cards[0]), new RegExp(`are connected\\.\\n\\nPost ${idx} `));
        assert.deepEqual(buttons().map(([id]) => id), [`post:send:${idx}`, `post:plan:${idx}`]);
        await pool.query('UPDATE brands SET instagram_connected_at = NULL, facebook_connected_at = NULL WHERE id = ?', [lead.id]);
    }
});

test('a card goes out without its picture when that is gone', async () => {
    const lead = await connectedLead();
    const { posts } = await row(lead);
    posts[0].preview_path = 'missing/preview.jpg';
    await pool.query('UPDATE campaigns SET posts_json = ? WHERE brand_id = ?', [JSON.stringify(posts), lead.id]);
    assert.match((await send(tap('post:open:1', lead.waId)))[0], /^Post 1 \(LinkedIn\): Hook 1/);
});

test('after each post the bot brings the next one, connected platforms first, until every post is out or has a time', async () => {
    const lead = await readyLead({ platforms: ['LinkedIn', 'Instagram', 'Facebook'] });
    const login = async (go) => { const cookie = cookieOf(await claimRoute(request('/api/launch/claim', { method: 'POST', origin: BASE, body: new URL(url()).searchParams }))); await go(cookie); return cookie; };
    await send(tap('post:send:1', lead.waId));
    await login(connect);
    assert.match((await choose(lead, 'Post now'))[1], /^Your LinkedIn post is live/);
    // Instagram is not connected yet: its picture, and the link to the login itself.
    assert.match(said(world.sent.at(-1)), /^\[image\] Now your next post\.\n\nPost 2 \(Instagram\): Hook 2\n\nConnect your Instagram account[\s\S]*Business or Creator/);
    assert.equal(new URL(url()).searchParams.get('post'), '2');
    await pickPage(await login(connectMeta), 'p1');
    assert.match(said(world.sent.at(-1)), /are connected\.\n\nPost 2 /);
    await choose(lead, 'Schedule');
    await choose(lead, 'Tomorrow');
    await choose(lead, '10:00 AM');
    assert.match(said(world.sent.at(-1)), /^\[image\] Now your next post\.\n\nPost 3 \(Facebook\)[\s\S]*Post it now, or choose a time\?$/);
    const replies = await choose(lead, 'Post now');
    assert.match(replies[1], /^Your Facebook post is live/);
    assert.equal(replies[2], say.ALL_SET);
    assert.equal(replies.length, 3);
    assert.deepEqual(await statuses(lead), ['published', 'scheduled', 'published']);
});

test('a connected platform comes before an unconnected one, and the last post of all ends the trial without another message', async () => {
    const lead = await connectedLead({ platforms: ['LinkedIn', 'Instagram', 'LinkedIn'] });
    await send(tap('post:send:1', lead.waId));
    assert.match(said(world.sent.at(-1)), /Post 3 \(LinkedIn\)/);
    const { posts } = await row(lead);
    posts[1].status = 'failed';
    await pool.query('UPDATE campaigns SET posts_json = ? WHERE brand_id = ?', [JSON.stringify(posts), lead.id]);
    assert.match((await choose(lead, 'Post now')).at(-1), /That was the last one/);
});

test('a refused post still brings the next one; a login that ended only its own button', async () => {
    const lead = await connectedLead();
    world.linkedin = { register: () => Response.json({ message: 'no' }, { status: 422 }) };
    const refused = await send(tap('post:send:1', lead.waId));
    assert.deepEqual([refused[1], refused.length], [say.postFailed('LinkedIn'), 3]);
    assert.match(refused[2], /Now your next post\.\n\nPost 2 /);
    world.linkedin = { register: () => Response.json({ message: 'revoked' }, { status: 401 }) };
    const ended = await send(tap('post:send:2', lead.waId));
    assert.deepEqual(ended.slice(1), [say.reconnect('LinkedIn').text]);
});

test('WhatsApp refuses the picture above a link: the link goes out without it, and nothing else is sent twice', async () => {
    const lead = await connectedLead({ platforms: ['LinkedIn', 'Instagram', 'Facebook'] });
    world.send = ({ interactive }) => (interactive?.type === 'cta_url' && interactive.header ? 400 : true);
    const replies = await send(tap('post:send:1', lead.waId));
    assert.match(replies.at(-1), /^Now your next post\.\n\nPost 2 \(Instagram\)/);
    let tries = 0;
    world.send = ({ interactive }) => { if (interactive?.type !== 'cta_url') return true; tries += 1; return false; };
    await pool.query("UPDATE campaigns SET posts_json = JSON_SET(posts_json, '$[0].status', 'draft') WHERE brand_id = ?", [lead.id]);
    assert.match((await send(tap('post:send:1', lead.waId))).at(-1), /^Your LinkedIn post is live/);
    assert.equal(tries, 1, 'after a lost answer it may have arrived');
});

test('the bot\'s message fails, or the lead said STOP: the account is connected all the same', async () => {
    const lead = await readyLead();
    const cookie = await openPage(lead);
    world.send = () => false;
    assert.equal(await connect(cookie), `${BASE}/launch?notice=linkedin_connected`);
    world.send = () => true;
    await pool.query('UPDATE brands SET opted_out_at = UTC_TIMESTAMP(6) WHERE id = ?', [lead.id]);
    assert.equal(await connect(cookie), `${BASE}/launch?notice=linkedin_connected`);
    assert.equal(world.sent.length, 0);
    assert.ok((await row(lead)).linkedin_connected_at);
});

test('a login that ended: one button connects again, and the posts go on', async () => {
    const lead = await connectedLead();
    await plan(lead, [inDays(-1)]);
    world.linkedin = { register: () => Response.json({ message: 'revoked' }, { status: 401 }) };
    await publishDue();
    world.linkedin = {};
    assert.deepEqual(buttons(), [['post:connect:LinkedIn', 'Connect LinkedIn']]);
    assert.deepEqual(await choose(lead, 'Connect LinkedIn'), [say.connect('LinkedIn').text]);
    const before = world.sent.length;
    await connect(lead.cookie);
    assert.deepEqual(world.sent.slice(before).map((message) => said(message).match(/Post \d/)[0]), ['Post 1', 'Post 2', 'Post 3']);
    await send(tap('post:send:1', lead.waId));
    assert.equal((await statuses(lead))[0], 'published');
});
