import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { BASE, connect, connectMeta, inDays, mediaRoute, openPage, pickPage, plan, pool, publishDue, readyLead, request, row, say, schedule, sign, statuses } from '../support/launch.mjs';
import { said } from '../support/bot.mjs';
import { graphError } from '../support/fake-meta.mjs';
import { world } from '../support/network.mjs';

const { publishToInstagram } = await import('@/lib/meta/graph.server');
const calls = (name) => world.metaCalls.filter((call) => call.name === name);
const image = await sharp({ create: { width: 1600, height: 2000, channels: 4, background: '#00aa5580' } }).png().toBuffer();
async function metaLead(platforms, options) {
    const lead = await readyLead({ platforms, image, ...options });
    const cookie = await openPage(lead);
    if (platforms.includes('LinkedIn')) await connect(cookie);
    if ((await connectMeta(cookie)).endsWith('/pages')) await pickPage(cookie, 'p1');
    return { ...lead, cookie };
}
const media = (link) => mediaRoute(request(new URL(link).pathname), { params: Promise.resolve({ link: decodeURIComponent(new URL(link).pathname.split('/').at(-1)) }) });
const fiveMinutesLater = (lead) => pool.query("UPDATE campaigns SET posts_json = JSON_SET(posts_json, '$[0].scheduled_at', ?), next_publish_at = ? WHERE brand_id = ?", [inDays(-1), new Date(inDays(-1)), lead.id]);

test('all three platforms: LinkedIn now, the others later, each on its own account', async () => {
    const lead = await metaLead(['LinkedIn', 'Instagram', 'Facebook']);
    await schedule(lead, { 1: null, 2: inDays(1), 3: inDays(2) });
    await publishDue();
    assert.deepEqual(await statuses(lead), ['published', 'scheduled', 'scheduled']);
    await plan(lead, [null, inDays(-1), inDays(-1)]);
    await publishDue();
    const { posts, status } = await row(lead);
    assert.deepEqual(posts.map(({ status: state, platform_post_id: id, platform_post_url: url }) => [state, id, url]).slice(1), [
        ['published', 'igpost-1', 'https://www.instagram.com/p/igpost-1/'],
        ['published', 'p1_1', 'https://www.facebook.com/p1_1/x'],
    ]);
    assert.equal(status, 'completed');
    assert.deepEqual(world.sent.slice(-2).map(said), [say.postLive('Instagram', 'https://www.instagram.com/p/igpost-1/', false), say.postLive('Facebook', 'https://www.facebook.com/p1_1/x', true)]);

    const [photo] = calls('photo');
    assert.deepEqual([photo.path, photo.auth, photo.body.caption], ['p1/photos', 'Bearer token-of-p1', posts[2].caption]);
    assert.ok(Buffer.from(await photo.body.source.arrayBuffer()).equals(image), 'the real image, sent along');
    const [container] = calls('container');
    assert.deepEqual([container.path, container.auth, container.body.caption], ['ig-p1/media', 'Bearer long-short-good', posts[1].caption]);
    assert.deepEqual(calls('publish')[0].body, { creation_id: 'container-1' });
});

test('Instagram gets a JPEG through a link for this image only, which ends after an hour', async (t) => {
    const lead = await metaLead(['Instagram', 'Instagram', 'Instagram']);
    await plan(lead, [inDays(-1)]);
    await publishDue();
    const link = calls('container')[0].body.image_url;
    assert.match(link, /^https:\/\/go\.example\/media\/.+\.jpg$/);
    const response = await media(link);
    const { format, width, height, hasAlpha } = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    assert.deepEqual([response.headers.get('content-type'), format, width, height, hasAlpha], ['image/jpeg', 'jpeg', 1440, 1800, false]);

    assert.equal((await media(`${BASE}/media/${sign('launch', `${lead.id}/post-1.png`, new Date(inDays(1)))}`)).status, 404, 'signed for something else');
    assert.equal((await media(`${BASE}/media/x.jpg`)).status, 404);
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3_600_001 });
    assert.equal((await media(link)).status, 404);
});

test('Instagram takes a moment to prepare the image', async () => {
    const waits = [];
    const post = (states) => {
        world.meta = { check: () => Response.json({ status_code: states.shift() ?? 'IN_PROGRESS' }) };
        return publishToInstagram({ accountId: 'ig-p1', username: 'acme', token: 't', text: 'x', imageUrl: 'https://x.example/a.jpg', wait: async (ms) => waits.push(ms) });
    };
    assert.equal((await post(['IN_PROGRESS', 'IN_PROGRESS', 'FINISHED'])).id, 'igpost-1');
    assert.deepEqual(waits, [3000, 3000]);
    for (const states of [['ERROR'], ['EXPIRED'], []]) await assert.rejects(post(states), { kind: 'retry' });
    assert.equal(calls('publish').length, 1, 'nothing was posted without a finished image');
});

test('what each error from Meta means', async () => {
    const cases = [
        // [platform, call that fails, answer, what happens to the post]
        ['Facebook', 'photo', () => graphError(190), 'draft'],
        ['Facebook', 'photo', () => graphError(200, 403), 'draft'],
        ['Facebook', 'photo', () => graphError(32), 'scheduled'],
        ['Facebook', 'photo', () => graphError(100), 'failed'],
        ['Facebook', 'photo', () => graphError(1, 500), 'needs_check'],
        ['Facebook', 'photo', () => { throw new Error('timeout'); }, 'needs_check'],
        ['Facebook', 'photo', () => Response.json({}), 'needs_check'],
        ['Instagram', 'container', () => graphError(190), 'draft'],
        ['Instagram', 'container', () => graphError(100), 'failed'],
        ['Instagram', 'container', () => { throw new Error('timeout'); }, 'scheduled'],
        ['Instagram', 'check', () => graphError(2, 500), 'scheduled'],
        ['Instagram', 'publish', () => graphError(9007), 'scheduled'],
        ['Instagram', 'publish', () => graphError(4, 403), 'scheduled'],
        ['Instagram', 'publish', () => graphError(2, 500), 'needs_check'],
        ['Instagram', 'publish', () => { throw new Error('timeout'); }, 'needs_check'],
    ];
    for (const [platform, name, answer, expected] of cases) {
        const lead = await metaLead(Array(3).fill(platform));
        await plan(lead, [inDays(-1)]);
        world.meta = { [name]: answer };
        await publishDue();
        world.meta = {};
        const label = `${platform} ${name} -> ${expected}`;
        assert.equal((await statuses(lead))[0], expected, label);
        const before = calls('photo').length + calls('publish').length;
        await fiveMinutesLater(lead);
        await publishDue();
        assert.equal(calls('photo').length + calls('publish').length - before, expected === 'scheduled' ? 1 : 0, `${label}, afterwards`);
        await pool.query('DELETE FROM brands');
    }
});

test('the post address is only extra: without it the post is still live', async () => {
    const lead = await metaLead(['Instagram', 'Instagram', 'Facebook']);
    await plan(lead, [inDays(-1), null, inDays(-1)]);
    world.meta = { address: () => { throw new Error('down'); } };
    await publishDue();
    const { posts } = await row(lead);
    assert.deepEqual([posts[0].platform_post_url, posts[2].platform_post_url], ['https://www.instagram.com/acme/', 'https://www.facebook.com/p1_1']);
});

test('one ended login does not stop the other platforms', async () => {
    const lead = await metaLead(['LinkedIn', 'Instagram', 'Facebook']);
    await plan(lead, [inDays(-1), inDays(-1), inDays(-1)]);
    world.meta = { container: () => graphError(190) };
    await publishDue();
    assert.deepEqual(await statuses(lead), ['published', 'draft', 'published']);
    const found = await row(lead);
    assert.deepEqual([found.instagram_connected_at, found.meta_user_token_enc], [null, null]);
    assert.ok(found.facebook_connected_at && found.linkedin_connected_at);
    assert.ok(world.sent.map(said).includes(say.reconnect('Instagram').text));
    world.meta = {};
    assert.match(await connectMeta(lead.cookie), /pages$/);
    await pickPage(lead.cookie, 'p1');
    await schedule(lead, { 2: inDays(1) });
    assert.deepEqual(await statuses(lead), ['published', 'scheduled', 'published']);
});

test('a Facebook post without an image goes out as text; Instagram needs one and a public address', async () => {
    const lead = await metaLead(['Facebook', 'Instagram', 'Instagram']);
    const { posts } = await row(lead);
    for (const post of posts.slice(0, 2)) delete post.image_path;
    await pool.query('UPDATE campaigns SET posts_json = ? WHERE brand_id = ?', [JSON.stringify(posts), lead.id]);
    await plan(lead, [inDays(-1), inDays(-1), inDays(-1)]);
    process.env.PUBLIC_BASE_URL = 'http://localhost:3000';
    await publishDue();
    process.env.PUBLIC_BASE_URL = BASE;
    assert.deepEqual(await statuses(lead), ['published', 'failed', 'failed']);
    assert.deepEqual(calls('feed').map(({ body }) => body), [{ message: posts[0].caption }]);
    assert.equal(calls('container').length, 0);
});

test('days later the template names the platform', async () => {
    const lead = await metaLead(['Facebook', 'Facebook', 'Facebook'], { ageDays: 3, lastMessage: 2 });
    await plan(lead, [inDays(-1)]);
    await publishDue();
    assert.deepEqual(world.sent.at(-1).template.components[0].parameters.map(({ text }) => text), ['Asha', 'Facebook', 'https://www.facebook.com/p1_1/x']);
});
