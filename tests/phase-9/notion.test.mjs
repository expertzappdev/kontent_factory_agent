import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { draft, inDays, plan, pool, readyLead } from '../support/launch.mjs';
import { send, text } from '../support/bot.mjs';
import { world } from '../support/network.mjs';

const { syncNotion } = await import('@/lib/crm/notion.server');
beforeEach(() => Object.assign(process.env, { NOTION_TOKEN: 'test', NOTION_LEADS_DATA_SOURCE_ID: 'list' }));
const plain = (value) => value.rich_text?.map((part) => part.text.content).join('') ?? value.select?.name ?? value.url ?? value.date?.start ?? value.title?.[0].text.content ?? value.phone_number ?? value.checkbox ?? null;
const pageOf = ({ id }) => Object.fromEntries(Object.entries([...world.notionPages.values()].find((page) => plain(page['KG Lead ID']) === id)).map(([name, value]) => [name, plain(value)]));

test('a lead is listed from the first message, and only changes are sent again', async () => {
    await send(text('Hi (ref: demo)', '919800099999'));
    assert.equal(await syncNotion(), 1);
    const [[lead]] = await pool.query('SELECT id, updated_at, notion_page_id FROM brands');
    const page = pageOf(lead);
    assert.deepEqual([page.WhatsApp, page.Stage, page.Status, page['Entry Source'], page['Entry Ref'], page.Name], ['+919800099999', 'Started', 'Active', 'Demo', 'demo', 'Asha']);
    assert.equal(lead.notion_page_id, 'page-1');
    assert.equal(await syncNotion(), 0, 'nothing changed');
    await pool.query("UPDATE brands SET step = 'awaiting_template', website_url = 'https://acme.example/', updated_at = UTC_TIMESTAMP(6)");
    assert.equal(await syncNotion(), 1);
    assert.deepEqual([pageOf(lead).Stage, pageOf(lead).Website, world.notionPages.size], ['Website shared', 'https://acme.example/', 1]);
});

test('posts, platforms, quality and trouble are shown', async () => {
    const at = inDays(1);
    const lead = await readyLead({ posts: [
        draft(1, 'LinkedIn', { status: 'published', platform_post_url: 'https://l.example/1', published_at: at }),
        draft(2, 'Instagram', { status: 'scheduled', scheduled_at: at, quality: 'low' }),
        draft(3, 'Facebook', { status: 'needs_check', error: 'No answer' }),
    ] });
    await syncNotion();
    const page = pageOf(lead);
    assert.deepEqual([page.Platforms, page.Quality, page['Post 1 URL'], page['Post 1 Date'], page['Post 2 URL'], page['Post 2 Date']], ['1 LinkedIn, 1 Instagram, 1 Facebook', 'Low', 'https://l.example/1', at, null, at]);
    assert.equal(page.Reason, 'Post 3 (Facebook) needs a check: No answer');
    await pool.query("UPDATE campaigns SET status = 'failed', posts_json = NULL, error = 'No credit', updated_at = UTC_TIMESTAMP(6)");
    await syncNotion();
    assert.deepEqual([pageOf(lead).Status, pageOf(lead).Reason], ['Failed', 'No credit']);
    await pool.query('DELETE FROM campaigns');
    await pool.query("UPDATE brands SET status = 'cleaned', updated_at = UTC_TIMESTAMP(6)");
    await syncNotion();
    assert.deepEqual([pageOf(lead).Status, pageOf(lead).Platforms], ['Cleaned up', '1 LinkedIn, 1 Instagram, 1 Facebook'], 'old facts stay');
});

test('Notion down: no lead is lost, and none is listed twice', async () => {
    const leads = [await readyLead(), await readyLead()];
    for (const answer of [() => { throw new Error('timeout'); }, () => Response.json({}, { status: 503 }), () => Response.json({}, { status: 429 }), () => Response.json({}, { status: 401 })]) {
        world.notion = answer;
        world.notionCalls = [];
        assert.equal(await syncNotion(), 0);
        assert.equal(world.notionCalls.length, 1, 'it stops at once');
    }
    // Notion makes the page, but its answer is lost.
    let lost = 0;
    world.notion = ({ path, body }) => { if (path === 'pages') { lost += 1; world.notionPages.set(`lost-${lost}`, body.properties); throw new Error('timeout'); } };
    await syncNotion();
    world.notion = null;
    await syncNotion();
    await readyLead();
    world.notion = () => new Promise((resolve) => setTimeout(resolve, 100)); // Slow, so that two would overlap.
    await Promise.all([syncNotion(), syncNotion()]);
    assert.equal(world.notionPages.size, 3, 'also with two syncs at once');
    for (const lead of leads) assert.equal(pageOf(lead).Stage, 'Creatives delivered');
});

test('one row that Notion refuses does not stop the others', async () => {
    const [bad, worse, good] = [await readyLead(), await readyLead(), await readyLead()];
    world.notion = ({ body }) => ([bad, worse].some(({ id }) => JSON.stringify(body).includes(id)) ? Response.json({ message: 'invalid' }, { status: 400 }) : null);
    assert.equal(await syncNotion(), 1);
    assert.ok(pageOf(good));
    assert.equal(world.notionCalls.length, 4, 'one call for each bad row, two for the good one');
    world.notion = null;
    assert.equal(await syncNotion(), 2, 'they are tried again');
});

test('a change during the sync goes with the next one', async () => {
    const lead = await readyLead();
    await syncNotion();
    await plan(lead, [inDays(1)]);
    await pool.query('UPDATE brands SET updated_at = UTC_TIMESTAMP(6)');
    world.notion = async () => { world.notion = null; await pool.query("UPDATE brands SET step = 'live', updated_at = UTC_TIMESTAMP(6)"); };
    await syncNotion();
    assert.equal(pageOf(lead).Stage, 'Scheduled');
    await syncNotion();
    assert.equal(pageOf(lead).Stage, 'Live');
});

test('a row the team deleted stays deleted, and without settings nothing is sent', async () => {
    await readyLead();
    await syncNotion();
    await pool.query('UPDATE brands SET updated_at = UTC_TIMESTAMP(6)');
    world.notion = () => Response.json({ message: "Can't edit block that is archived." }, { status: 400 });
    await syncNotion();
    world.notionCalls = [];
    await syncNotion();
    assert.equal(world.notionCalls.length, 0);
    await readyLead();
    process.env.NOTION_LEADS_DATA_SOURCE_ID = '';
    assert.equal(await syncNotion(), 0);
    assert.equal(world.notionCalls.length, 0);
});
