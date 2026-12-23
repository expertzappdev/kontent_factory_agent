import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { CREATING, HOOKS, asked, deliver, holdImages, lead, minutesLater, pool, posts, resumeCampaigns, said, say, send, settle, tap, text, toPlatforms } from '../support/bot.mjs';
import { world } from '../support/network.mjs';

test('a long step keeps its lease', async () => {
    await toPlatforms();
    const { letGo, drawing } = holdImages();
    mock.timers.enable({ apis: ['setInterval'] });
    try {
        await deliver(tap('mix:ok'));
        await drawing();
        const before = (await lead()).generation_started_at;
        mock.timers.tick(60_000);
        for (let tries = 0; tries < 100 && (await lead()).generation_started_at.getTime() === before.getTime(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));
        assert.ok((await lead()).generation_started_at > before);
        letGo();
        await settle();
    } finally {
        mock.timers.reset();
    }
    assert.equal((await lead()).step, 'preview_sent');
});

test('nothing unsafe or unchecked reaches the lead', async () => {
    await toPlatforms();
    let bad = true;
    world.unsafe = (post) => (bad && post.includes(HOOKS[0]) ? 'nudity' : '');
    assert.deepEqual(await send(tap('mix:ok')), [CREATING, say.TAKING_LONGER]);
    await minutesLater(5);
    bad = false;
    world.aiCalls = [];
    assert.deepEqual(await resumeCampaigns(), ['ready']);
    assert.equal(asked('post'), 1, 'the unsafe post is written again');

    await pool.query('DELETE FROM brands');
    await toPlatforms();
    world.unsafe = () => { throw new Error('down'); };
    await send(tap('mix:ok'));
    await minutesLater(5);
    const before = world.sent.length;
    assert.deepEqual(await resumeCampaigns(), ['failed']);
    assert.deepEqual(world.sent.slice(before).map(said), [say.FAILED]);
});

test('no image: LinkedIn and Facebook go out as text with quality low, Instagram does not go out', async () => {
    await toPlatforms();
    world.picture = () => ({ status: 400 });
    await send(tap('mix:ok'));
    await minutesLater(5);
    const before = world.sent.length;
    assert.deepEqual(await resumeCampaigns(), ['ready']);
    assert.deepEqual(world.sent.slice(before).map((message) => said(message).split('\n')[0]), ['Post 1 of 2: LinkedIn', 'Post 2 of 2: Facebook', say.previewsDone(2).split('\n')[0]]);
    assert.deepEqual((await posts()).map(({ status, quality }) => [status, quality]), [['draft', 'low'], ['failed', (await posts())[1].quality], ['draft', 'low']]);
});

test('WhatsApp fails halfway: the retry sends only the previews that are missing', async () => {
    await toPlatforms();
    world.send = ({ interactive }) => !interactive?.body.text.startsWith('Post 2');
    await send(tap('mix:ok'));
    world.send = () => true;
    await minutesLater(5);
    assert.deepEqual(await resumeCampaigns(), ['ready']);
    const previews = world.sent.map(said).filter((reply) => reply.startsWith('[image]')).map((reply) => reply.slice(8, 14));
    assert.deepEqual(previews, ['Post 1', 'Post 2', 'Post 3']);
    assert.equal(asked('post'), 3);
});

test('STOP while the posts are being made: nothing more is sent; after START they arrive', async () => {
    await toPlatforms();
    const { letGo, drawing } = holdImages();
    await deliver(tap('mix:ok'));
    await drawing();
    await deliver(text('STOP'));
    const before = world.sent.length;
    letGo();
    await settle();
    assert.equal(world.sent.length, before);
    assert.deepEqual(await resumeCampaigns(), []);
    await send(text('START'));
    assert.deepEqual(await resumeCampaigns(), ['ready']);
    assert.equal(world.sent.map(said).at(-1), say.previewsDone(3));
});

test('a long post arrives as a text message, and then the picture with the buttons', async () => {
    await toPlatforms();
    world.send = ({ interactive }) => !interactive?.header;
    await send(tap('mix:ok'));
    world.send = () => true;
    const saved = await posts();
    saved[0].caption = `The first line\n\n${'A long story. '.repeat(150)}The end.`;
    await pool.query('UPDATE campaigns SET posts_json = ?', [JSON.stringify(saved)]);
    await minutesLater(5);
    const before = world.sent.length;
    assert.deepEqual(await resumeCampaigns(), ['ready']);
    const [first, second] = world.sent.slice(before);
    assert.equal(first.text.body, `Post 1 of 3: LinkedIn\n\n${saved[0].caption}`);
    assert.match(said(second), /^\[image\] Post 1 of 3: LinkedIn\n\nThe full text is in the message above\.$/);
    assert.deepEqual(second.interactive.action.buttons.map(({ reply }) => reply.title), ['Post now', 'Schedule']);
});
