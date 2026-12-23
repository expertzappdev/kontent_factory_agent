import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY, connect, connectedLead, draft, inDays, plan, pool, publishCampaign, publishDue, row, say, schedule, statuses } from '../support/launch.mjs';
import { said } from '../support/bot.mjs';
import { world } from '../support/network.mjs';

const { db } = await import('@/lib/db');

const calls = (name) => world.linkedinCalls.filter((call) => call.name === name);
const publish = async (lead) => publishCampaign((await row(lead)).campaign_id, lead.id);
/** Moves every saved time of the posts into the past, as if the clock had run on. */
async function minutesLater(lead, minutes) {
    const shift = (time) => new Date(Date.parse(time) - minutes * 60_000).toISOString();
    const { posts, next_publish_at: next } = await row(lead);
    for (const post of posts) for (const field of ['scheduled_at', 'publish_started_at']) if (post[field]) post[field] = shift(post[field]);
    await pool.query('UPDATE campaigns SET posts_json = ?, next_publish_at = ? WHERE brand_id = ?', [JSON.stringify(posts), next && new Date(shift(next.toISOString())), lead.id]);
}
const LIVE = 'https://www.linkedin.com/feed/update/urn:li:share:';

test('the lead schedules: the first post is live at once, the others wait for their time', async () => {
    const lead = await connectedLead();
    const times = [null, inDays(2), inDays(5)];
    await schedule(lead, { 1: times[0], 2: times[1], 3: times[2] });
    assert.equal((await row(lead)).step, 'scheduled');
    await publish(lead);

    const saved = await row(lead);
    assert.deepEqual(saved.posts.map(({ status, scheduled_at: at }) => [status, at]).slice(1), [['scheduled', times[1]], ['scheduled', times[2]]]);
    assert.deepEqual([saved.posts[0].status, saved.posts[0].platform_post_id, saved.posts[0].platform_post_url], ['published', 'urn:li:share:1', `${LIVE}1`]);
    assert.deepEqual([saved.step, saved.status, saved.campaign, saved.next_publish_at.toISOString()], ['live', 'active', 'scheduled', times[1]]);
    assert.deepEqual(world.sent.map(said), [say.postLive('LinkedIn', `${LIVE}1`, false)]);
    assert.equal(world.sent[0].text.preview_url, true, 'WhatsApp shows the post under its link');

    // What LinkedIn got: the lead's image, the approved text, as the lead, in public.
    const [create] = calls('create');
    assert.equal(create.auth, 'Bearer token-1');
    assert.equal(create.body.author, 'urn:li:person:abc');
    assert.deepEqual(create.body.visibility, { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' });
    const share = create.body.specificContent['com.linkedin.ugc.ShareContent'];
    assert.equal(share.shareCommentary.text, 'Hook 1\n\nThe whole post number 1. See https://acme.example/a_b_c');
    assert.deepEqual([share.shareMediaCategory, share.media[0].media], ['IMAGE', 'urn:li:digitalmediaAsset:1']);
    assert.equal(calls('upload')[0].body.toString(), `image 1 of ${lead.id}`, 'the real image, not the preview');

    assert.equal(await publishDue(), 0, 'nothing else is due');
    assert.equal(calls('create').length, 1);
});

test('the cron at the same time as the button, and many times over: one post', async () => {
    const lead = await connectedLead();
    await schedule(lead, { 1: null, 2: inDays(1), 3: inDays(2) });
    await Promise.all([publish(lead), publishDue(), publishDue(), publish(lead)]);
    await publishDue();
    assert.equal(calls('create').length, 1);
    assert.deepEqual(await statuses(lead), ['published', 'scheduled', 'scheduled']);
});

test('two runs read the same due post at the same moment: only one sends it, and no change is lost', async (t) => {
    const lead = await connectedLead();
    await plan(lead, [inDays(-1), inDays(1)]);
    const changed = inDays(3);
    const query = db.query;
    let first = true;
    // Between this run's read and its save, another run posts and the lead changes a time.
    t.mock.method(db, 'query', async (sql, params) => {
        const result = await query(sql, params);
        if (first && sql.startsWith('SELECT posts_json, version')) {
            first = false;
            await publish(lead);
            await schedule(lead, { 2: changed, 3: inDays(4) });
        }
        return result;
    });
    await publish(lead);
    assert.equal(first, false);
    assert.equal(calls('create').length, 1);
    const { posts } = await row(lead);
    assert.deepEqual([posts[0].status, posts[1].scheduled_at, posts[2].status], ['published', changed, 'scheduled']);
});

test('the lead changes a time while a post goes out: nothing is lost', async () => {
    const lead = await connectedLead();
    await schedule(lead, { 1: null, 2: inDays(1), 3: inDays(2) });
    const changed = inDays(3);
    world.linkedin = { create: async () => { await schedule(lead, { 2: changed }); } };
    await publish(lead);
    const { posts } = await row(lead);
    assert.deepEqual([posts[0].status, posts[1].scheduled_at], ['published', changed]);
});

test('the last post completes the trial and says where to go next', async () => {
    const lead = await connectedLead({ posts: [draft(1, 'LinkedIn'), draft(2, 'LinkedIn'), draft(3, 'LinkedIn', { status: 'failed' })] });
    await plan(lead, [inDays(-1), inDays(-1)]);
    assert.equal(await publishDue(), 1);
    assert.deepEqual(world.sent.map(said), [say.postLive('LinkedIn', `${LIVE}1`, false), say.postLive('LinkedIn', `${LIVE}2`, true)]);
    const saved = await row(lead);
    assert.deepEqual([saved.status, saved.campaign, saved.next_publish_at], ['completed', 'completed', null]);
});

test('a platform that is not connected keeps the trial open', async () => {
    const lead = await connectedLead({ platforms: ['LinkedIn', 'Instagram', 'Facebook'] });
    await schedule(lead, { 1: null });
    await publish(lead);
    assert.deepEqual(await statuses(lead), ['published', 'draft', 'draft']);
    assert.equal((await row(lead)).status, 'active');
});

test('no answer or a server error after sending: the post is never sent again', async () => {
    for (const create of [() => { throw new Error('timeout'); }, () => Response.json({ message: 'oops' }, { status: 500 }), () => Response.json({}, { status: 201 })]) {
        const lead = await connectedLead();
        await plan(lead, [inDays(-1)]);
        world.linkedin = { create };
        const [before, sent] = [calls('create').length, world.sent.length];
        await publishDue();
        await minutesLater(lead, 60);
        await publishDue();
        world.linkedin = {};
        assert.equal(calls('create').length, before + 1);
        assert.deepEqual(await statuses(lead), ['needs_check', 'draft', 'draft']);
        assert.deepEqual(world.sent.slice(sent).map(said), [say.postUnsure('LinkedIn')]);
    }
});

test('live, but our database fails: the post is not sent again', async (t) => {
    const lead = await connectedLead();
    await plan(lead, [inDays(-1)]);
    const errors = t.mock.method(console, 'error', () => {});
    // The answer arrives, and then the campaign cannot be saved.
    world.linkedin = { create: async () => { await pool.query('RENAME TABLE campaigns TO away'); } };
    await publishDue();
    await pool.query('RENAME TABLE away TO campaigns');
    world.linkedin = {};
    assert.ok(errors.mock.calls.some(({ arguments: [line] }) => line.includes('live but could not be saved') && line.includes('urn:li:share:1')), 'the id is in the log');
    await publishDue();
    assert.deepEqual((await statuses(lead))[0], 'publishing');
    await minutesLater(lead, 9);
    await publishDue();
    assert.deepEqual((await statuses(lead))[0], 'publishing', 'not given up too early');
    await minutesLater(lead, 2);
    await publishDue();
    assert.deepEqual((await statuses(lead))[0], 'needs_check');
    assert.equal(calls('create').length, 1);
});

test('trouble before anything was sent is tried 3 times, 5 minutes apart', async () => {
    const lead = await connectedLead();
    await plan(lead, [inDays(-1)]);
    world.linkedin = { upload: () => new Response(null, { status: 503 }) };
    await publishDue();
    await publishDue();
    assert.equal(calls('upload').length, 1);
    assert.deepEqual([(await statuses(lead))[0], world.sent.length], ['scheduled', 0]);
    await minutesLater(lead, 6);
    await publishDue();
    await minutesLater(lead, 6);
    await publishDue();
    assert.equal(calls('upload').length, 3);
    assert.equal((await statuses(lead))[0], 'failed');
    assert.equal(calls('create').length, 0);
    assert.deepEqual(world.sent.map(said), [say.postFailed('LinkedIn')]);

    const lucky = await connectedLead();
    await plan(lucky, [inDays(-1)]);
    world.linkedin = { create: () => Response.json({ message: 'slow down' }, { status: 429 }) };
    await publishDue();
    world.linkedin = {};
    await minutesLater(lucky, 6);
    await publishDue();
    assert.equal((await statuses(lucky))[0], 'published', '429 means it was not posted');
});

test('LinkedIn says no: not tried again', async () => {
    const lead = await connectedLead();
    await plan(lead, [inDays(-1)]);
    world.linkedin = { create: () => Response.json({ message: 'duplicate' }, { status: 422 }) };
    await publishDue();
    assert.deepEqual(await statuses(lead), ['failed', 'draft', 'draft']);
    assert.deepEqual(world.sent.map(said), [say.postFailed('LinkedIn')]);
});

test('the login ended: posts wait, the lead connects again and goes on', async () => {
    for (const end of ['refused', 'expired', 'unreadable']) {
        const lead = await connectedLead();
        await plan(lead, [inDays(-1), inDays(2)]);
        const sent = world.sent.length;
        if (end === 'refused') world.linkedin = { register: () => Response.json({ message: 'revoked' }, { status: 401 }) };
        if (end === 'expired') await pool.query('UPDATE brands SET linkedin_token_expires_at = UTC_TIMESTAMP(6) WHERE id = ?', [lead.id]);
        if (end === 'unreadable') await pool.query("UPDATE brands SET linkedin_token_enc = 'AAAA.BBBB.CCCC' WHERE id = ?", [lead.id]);
        await publishDue();
        world.linkedin = {};
        const saved = await row(lead);
        assert.deepEqual(saved.posts.map(({ status, scheduled_at: at }) => [status, at]), Array(3).fill(['draft', undefined]), end);
        assert.deepEqual([saved.linkedin_token_enc, saved.linkedin_connected_at, saved.next_publish_at], [null, null, null]);
        assert.deepEqual(world.sent.slice(sent).map(said), [say.reconnect('LinkedIn').text]);
        await assert.rejects(schedule(lead, { 1: null, 2: inDays(1), 3: inDays(2) }), /out of date/);
        await connect(lead.cookie);
        await schedule(lead, { 1: null, 2: inDays(1), 3: inDays(2) });
        await publish(lead);
        assert.deepEqual(await statuses(lead), ['published', 'scheduled', 'scheduled']);
    }
});

test('a new login during a failing post is kept', async () => {
    const lead = await connectedLead();
    await plan(lead, [inDays(-1)]);
    world.linkedin = { register: async () => { world.linkedin = {}; await connect(lead.cookie); return Response.json({}, { status: 401 }); } };
    await publishDue();
    assert.ok((await row(lead)).linkedin_token_enc);
});

test('the token goes only to LinkedIn', async () => {
    const lead = await connectedLead();
    await plan(lead, [inDays(-1)]);
    for (const uploadUrl of ['https://evil.example/linkedin.com/', 'http://api.linkedin.com/x', 'https://notlinkedin.com/x', undefined]) {
        world.linkedin = { register: () => Response.json({ value: { asset: 'a', uploadMechanism: { 'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest': { uploadUrl } } } }) };
        await publish(lead);
        await minutesLater(lead, 6);
    }
    assert.equal(calls('upload').length + calls('create').length, 0);
});

test('days later WhatsApp gets the approved template; STOP gets nothing but the post still goes out', async () => {
    const lead = await connectedLead({ ageDays: 3, lastMessage: 1.01 });
    await plan(lead, [inDays(-1)]);
    await publishDue();
    const [{ to, template }] = world.sent;
    assert.equal(to, lead.waId);
    assert.deepEqual([template.name, template.language.code, template.components[0].parameters.map(({ text }) => text)], ['post_live', 'en', ['Asha', 'LinkedIn', `${LIVE}1`]]);

    const quiet = await connectedLead();
    await plan(quiet, [inDays(-1)]);
    await pool.query('UPDATE brands SET opted_out_at = UTC_TIMESTAMP(6) WHERE id = ?', [quiet.id]);
    await publishDue();
    assert.equal((await statuses(quiet))[0], 'published');
    assert.equal(world.sent.length, 1);
});

test('WhatsApp down: the post is live all the same. A blocked lead gets no posts', async () => {
    const lead = await connectedLead();
    await plan(lead, [inDays(-1)]);
    world.send = () => false;
    await publishDue();
    assert.equal((await statuses(lead))[0], 'published');

    const blocked = await connectedLead();
    await plan(blocked, [new Date(Date.now() - DAY).toISOString()]);
    await pool.query("UPDATE brands SET status = 'blocked' WHERE id = ?", [blocked.id]);
    assert.equal(await publishDue(), 0);
});
