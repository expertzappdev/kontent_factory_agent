// One lead talking to the real bot code: a fake WhatsApp, fake AI and a throwaway MySQL.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach } from 'node:test';
import sharp from 'sharp';
import config from '../../src/core/core-config.json' with { type: 'json' };
import { brandAnswer, briefAnswer, resetWorld, strategyAnswer, world } from './network.mjs';
import { freshDatabase } from './throwaway-mysql.mjs';
import { goodPost } from './good-post.mjs';
import { LEAD, PHONE_ID, payload, textMessage } from './whatsapp.mjs';

const { url: databaseUrl, pool } = await freshDatabase();
export { pool };
process.env.DATABASE_URL = databaseUrl;
process.env.STORAGE_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'kgaa-bot-'));
export const say = await import('@/lib/bot/messages');
const { handleMessage } = await import('@/lib/bot/bot.server');
export const { resumeCampaigns, runCampaign } = await import('@/lib/campaign/run-campaign.server');
const { parseWebhookPayload, processInboundMessages } = await import('@/lib/whatsapp/inbound.server');
config.tables.ai_settings = [{ active: 1, config_payload: { retry: { maxAttempts: 1, baseDelayMs: 1 } } }];
Math.random = () => 0;
config.env = { IMAGE_DEFAULT_MODEL: 'openai/gpt-image-2.5-flare' };

after(async () => {
    await pool.end();
    await globalThis[Symbol.for('kg-ad-agent.db-pool')].end();
    await fs.rm(process.env.STORAGE_DIR, { recursive: true, force: true });
});

const SITE = 'https://acme.example/';
export const PAGE = `<html><head><title>Acme</title><meta name="description" content="Garden tools for busy people."></head><body>${'We make sturdy garden tools. '.repeat(20)}</body></html>`;
export const HOOKS = ['One spade broke at 7 am.', 'Three minutes. That is all weeding took.', 'Your knees are not the problem.'];
const photo = (background, width = 640) => sharp({ create: { width, height: 640, channels: 3, background } }).png().toBuffer();
export const answers = (changes = {}) => (call) => {
    const reply = {
        category: () => ({ category: 'none', industry: 'Retail' }), brand: () => brandAnswer({ forbiddenWords: '' }), brief: () => briefAnswer(), strategy: () => strategyAnswer(), post: (call) => goodPost(call),
        // The hooks follow the mix in the prompt.
        hooks: ({ prompt }) => ({ posts: [...prompt.matchAll(/(LinkedIn|Instagram|Facebook): (\d) posts/g)].flatMap(([, type, count]) => Array(Number(count)).fill(type)).map((type, index) => ({ id: 'new', day: `Day ${index + 1}`, type, title: HOOKS[index] })) }),
        ...changes,
    }[call.kind];
    if (!reply) throw new Error('Not needed here');
    return reply(call);
};

beforeEach(async () => {
    resetWorld();
    delete process.env.LAUNCH_CHANNELS;
    delete process.env.BLOCKED_DOMAINS;
    world.pages = { [SITE]: PAGE };
    world.ai = answers();
    world.picture = async ({ size }) => { const [width, height] = size.split('x').map(Number); return sharp({ create: { width, height, channels: 3, background: '#eeeeee' } }).png().toBuffer(); };
    world.media = { 11: await photo('#00aa55'), 12: await photo('#aa0055'), 13: await photo('#0055aa'), 14: await photo('#555555'), 99: Buffer.from('not an image') };
    await pool.query('DELETE FROM brands');
});

let count = 0;
export const id = () => `m${count += 1}`;
export const text = (body, from = LEAD, extra) => textMessage(id(), body, from, extra);
export const tap = (buttonId, from = LEAD) => ({ id: id(), from, type: 'interactive', interactive: { button_reply: { id: buttonId, title: 'x' } } });
export const image = (mediaId = '11', from = LEAD, timestamp = '1797940000') => ({ id: id(), from, timestamp, type: 'image', image: { id: mediaId, mime_type: 'image/png' } });

let work = [];
export const background = (run) => { work.push(run()); };
/** Delivers messages, each as its own webhook call and all at the same time, without waiting for background work. */
export const deliver = async (...messages) => {
    const outcomes = await Promise.all(messages.map((message) => processInboundMessages(parseWebhookPayload(payload([message]), PHONE_ID).messages, { handleMessage: (input) => handleMessage(input, background) })));
    assert.ok(outcomes.flat().every(({ outcome }) => outcome !== 'error'), JSON.stringify(outcomes));
};
export const settle = async () => { while (work.length) { const running = work; work = []; await Promise.all(running); } };
/** Delivers one message after another and returns what the bot said meanwhile. */
export async function send(...messages) {
    const before = world.sent.length;
    for (const message of messages) { await deliver(message); await settle(); }
    return world.sent.slice(before).map(said);
}
export const said = ({ type, text: body, interactive }) => (type === 'text' ? body.body : interactive.header ? `[image] ${interactive.body.text}` : interactive.body.text);
export const lead = async (waId = LEAD) => (await pool.query('SELECT b.*, c.status AS campaign, c.platform_mix_json, c.brief_json, c.posts_json, c.generation_attempts, c.generation_started_at, c.error FROM brands b LEFT JOIN campaigns c ON c.brand_id = b.id WHERE b.wa_id = ?', [waId]))[0][0];
export const posts = async () => JSON.parse((await lead()).posts_json);
export const asked = (kind) => world.aiCalls.filter((call) => call.kind === kind).length;
export const minutesLater = (minutes) => pool.query('UPDATE campaigns SET updated_at = updated_at - INTERVAL ? MINUTE, generation_started_at = generation_started_at - INTERVAL ? MINUTE', [minutes, minutes]);
/** The lead taps an answer to each of the 3 questions. */
export const answerAll = (from) => [tap('goal:sales', from), tap('offer:skip', from), tap('action:visit', from)];
export const toPlatforms = () => send(text('hi'), text('acme.example'), ...answerAll(), tap('template:skip'));
export const PLATFORMS = ['LinkedIn', 'Instagram', 'Facebook'];
export const { text: ASK_TEMPLATE } = say.askTemplates(PLATFORMS);
export const { text: ASK_GOAL } = say.ASK_GOAL;
export const MIX = [{ platform: 'LinkedIn', count: 1 }, { platform: 'Instagram', count: 1 }, { platform: 'Facebook', count: 1 }];
export const CREATING = say.creating(MIX);

/** Makes every image wait. Returns the function that lets them go on; `drawing` resolves when all 3 have been asked for. */
export function holdImages() {
    let letGo;
    const held = new Promise((resolve) => { letGo = resolve; });
    const draw = world.picture;
    world.picture = async (call) => { await held; return draw(call); };
    const drawing = async () => { while (world.pictures.length < 3) await new Promise((resolve) => setTimeout(resolve, 10)); };
    return { letGo, drawing, draw };
}
