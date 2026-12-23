// Runs against the built app (`next start`). The lead posts from the chat: signed webhook calls in, WhatsApp messages out.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import mysql from 'mysql2/promise';
import { payload, sign } from '../support/whatsapp.mjs';

const { APP_URL } = process.env;
const waId = '919800077001';
const replies = () => fs.readFileSync(process.env.SENT_FILE, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter(({ to }) => to === waId);
let count = 0;
/** Taps a button and waits until the bot has sent this many messages in all. */
async function tap(buttonId, total) {
    count += 1;
    const body = JSON.stringify(payload([{ id: `e2e-chat-${count}`, from: waId, type: 'interactive', interactive: { button_reply: { id: buttonId, title: 'x' } } }]));
    assert.equal((await fetch(`${APP_URL}/api/webhooks/whatsapp`, { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body) } })).status, 200);
    for (let attempt = 0; attempt < 80 && replies().length < total; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(replies().length, total);
    return replies().at(-1);
}

test('the built app: schedule and post from the chat', async () => {
    const db = await mysql.createConnection({ uri: process.env.DATABASE_URL, timezone: 'Z' });
    try {
        const id = crypto.randomUUID();
        const posts = [1, 2, 3].map((idx) => ({ idx, platform: 'LinkedIn', status: 'draft', caption: `Chat line ${idx}` }));
        await db.query("INSERT INTO brands (id, wa_id, step, created_at, rate_window_start) VALUES (?, ?, 'preview_sent', UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))", [id, waId]);
        await db.query("INSERT INTO campaigns (id, brand_id, status, platform_mix_json, posts_json) VALUES (?, ?, 'ready', ?, ?)", [crypto.randomUUID(), id, JSON.stringify([{ platform: 'LinkedIn', count: 3 }]), JSON.stringify(posts)]);

        const link = new URL((await tap('post:send:1', 1)).interactive.action.parameters.url);
        const claimed = await fetch(`${APP_URL}/api/launch/claim`, { method: 'POST', redirect: 'manual', headers: { origin: APP_URL }, body: new URLSearchParams({ t: link.searchParams.get('t'), connect: 'LinkedIn', post: link.searchParams.get('post') }) });
        const cookie = claimed.headers.getSetCookie().map((one) => one.split(';')[0]).join('; ');
        const login = await fetch(claimed.headers.get('location'), { redirect: 'manual', headers: { cookie } });
        const { searchParams } = new URL(login.headers.get('location'));
        await fetch(`${APP_URL}/api/linkedin/callback?${new URLSearchParams({ code: 'x', state: searchParams.get('state') })}`, { redirect: 'manual', headers: { cookie } });
        assert.match(replies()[1].interactive.body.text, /is connected\.\n\nPost 1 /);

        const days = (await tap('post:plan:2', 3)).interactive.action.sections[0].rows;
        const times = (await tap(days.find(({ title }) => title === 'Tomorrow').id, 4)).interactive.action.sections[0].rows;
        assert.match((await tap(times[2].id, 6)).interactive.body.text, /^Now your next post\.\n\nPost 1 /);
        assert.match(replies()[4].interactive.body.text, /10:00 AM, India Standard Time/);
        assert.match((await tap('post:send:1', 9)).interactive.body.text, /^Now your next post\.\n\nPost 3 /);
        assert.match(replies()[7].text.body, /^Your LinkedIn post is live/);
        const [[{ posts_json: saved }]] = await db.query('SELECT posts_json FROM campaigns WHERE brand_id = ?', [id]);
        assert.deepEqual(JSON.parse(saved).map(({ status }) => status), ['published', 'scheduled', 'draft']);
    } finally {
        await db.end();
    }
});
