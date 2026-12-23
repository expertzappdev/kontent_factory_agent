import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { buildPage, checkPost, imageProblem } from '../../scripts/quality.mjs';
import { costOf, limitImages, trackUsage } from '../../scripts/usage.mjs';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-quality-'));
process.env.STORAGE_DIR = folder;
test.after(() => fs.rmSync(folder, { recursive: true }));

const caption = 'One spade broke at 7 am.\n\nIt bent in wet clay, and we lost a whole morning. We tested 12 spades since, and one stood up to it all.';
const post = { platform: 'Facebook', hook: 'One spade broke at 7 am.', caption };
const brand = { forbidden_words: 'cheap, low-quality' };

test('score: a clean post has no problems, and each slip is named', () => {
    assert.deepEqual(checkPost(post, brand, 'We tested 12 spades').problems, []);
    assert.match(checkPost(post, brand, 'We test spades').problems.join(), /numbers nobody gave us: 12/);
    assert.match(checkPost({ ...post, caption: `We tested 12 spades this year, in clay and in sand. ${caption}` }, brand, '12').problems.join(), /hook is not the first line/);
    assert.deepEqual(checkPost({ ...post, hook: 'One shovel broke at 7 am.' }, brand, '12').problems, []);
    assert.match(checkPost({ ...post, caption: `${caption} Never low-quality.` }, brand, '12').problems.join(), /forbidden words: low-quality/);
    assert.match(checkPost({ ...post, caption: `${caption} [link here]` }, brand, '12').problems.join(), /blank/);
    assert.ok(checkPost(post, brand, '12').score > 0);
});

test('image shape follows the platform', async () => {
    const picture = (width, height) => sharp({ create: { width, height, channels: 3, background: '#eee' } }).png().toBuffer();
    assert.equal(await imageProblem('LinkedIn', await picture(1792, 1008)), null);
    assert.equal(await imageProblem('Instagram', await picture(1080, 1350)), null);
    assert.match(await imageProblem('Facebook', await picture(1080, 1350)), /wrong shape for Facebook/);
});

test('the comparison page hides which side is which, and the key tells', async () => {
    const pairs = Array.from({ length: 40 }, (_, index) => ({ site: 'acme.example', platform: 'Facebook', agent: { caption: `ours ${index} <script>`, image: 'none.png' }, kg: { caption: `theirs ${index}`, image: 'none.png' } }));
    const { html, key } = await buildPage(pairs);
    assert.doesNotMatch(html, /<script>|agent|kg|KontentGro/);
    assert.equal(new Set(key.map(({ left }) => left)).size, 2);
    const shown = [...html.matchAll(/<\/p><p>(ours|theirs) \d+/g)].map((match) => match[1]);
    assert.deepEqual(shown, key.flatMap(({ left, right }) => [left, right].map((side) => (side === 'agent' ? 'ours' : 'theirs'))));
    const alone = await buildPage([{ ...pairs[0], kg: null }]);
    assert.deepEqual(alone.key, [{ pair: 1, site: 'acme.example', platform: 'Facebook', left: 'agent', right: null }]);
});

test('cost: known prices are used and an unknown cost is never zero', async () => {
    const call = { message: 'AI call', status: 'success', prompt_tokens: 1000, completion_tokens: 100 };
    assert.equal(costOf({ ...call, model: 'gpt-4o' }), 0.0035);
    for (const model of ['anthropic/claude-sonnet-5-5', 'anthropic/claude-sonnet-5.5']) assert.equal(costOf({ ...call, model }), 0.003);
    assert.equal(costOf({ ...call, model: 'new-model' }), null);
    assert.equal(costOf({ message: 'Image made', cost: 0.05 }), 0.05);
    const write = console.info;
    console.info = () => {};
    const save = trackUsage('posts');
    console.info(JSON.stringify({ ...call, phase: 'writing', model: 'gpt-4o', duration_ms: 2100 }));
    console.info('plain text');
    console.info = write;
    await save('check-acme.example');
    const { calls } = JSON.parse(fs.readFileSync(path.join(folder, 'check-acme.example/usage-posts.json'), 'utf8'));
    assert.deepEqual(calls, [{ phase: 'writing', model: 'gpt-4o', ok: true, seconds: 2, cost: 0.0035 }]);
});

test('no image request leaves the computer above the limit', async () => {
    const real = globalThis.fetch;
    const sent = [];
    globalThis.fetch = async (url) => { sent.push(url); return new Response('ok'); };
    try {
        limitImages(1);
        const statuses = [];
        for (const url of ['https://x.example/images/edits', 'https://x.example/images/generations', 'https://x.example/images/edits', 'https://x.example/chat']) statuses.push((await fetch(url)).status);
        assert.deepEqual(statuses, [200, 402, 402, 200]);
        assert.deepEqual(sent, ['https://x.example/images/edits', 'https://x.example/chat']);
    } finally {
        globalThis.fetch = real;
    }
});
