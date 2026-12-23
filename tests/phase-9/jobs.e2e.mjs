// Runs against the built app (`next start`). scripts/gate.mjs sets APP_URL, DATABASE_URL, SENT_FILE and STORAGE_DIR, and fakes Notion and Meta.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import mysql from 'mysql2/promise';

test('the built app: the cron lists the lead, tells Meta once and cleans up', async () => {
    const db = await mysql.createConnection({ uri: process.env.DATABASE_URL, timezone: 'Z' });
    try {
        const [unused, ad] = [crypto.randomUUID(), crypto.randomUUID()];
        const click = `click-${ad}`;
        await db.query("INSERT INTO brands (id, wa_id, name, step, created_at) VALUES (?, '447700900991', 'Old', 'preview_sent', UTC_TIMESTAMP(6) - INTERVAL 8 DAY)", [unused]);
        await db.query("INSERT INTO campaigns (id, brand_id, status, platform_mix_json, posts_json) VALUES (?, ?, 'ready', '[]', '[]')", [crypto.randomUUID(), unused]);
        await db.query("INSERT INTO brands (id, wa_id, name, step, created_at, entry_source, ctwa_clid) VALUES (?, '447700900992', 'Ad lead', 'awaiting_template', UTC_TIMESTAMP(6), 'ctwa_ad', ?)", [ad, click]);
        const folder = `${process.env.STORAGE_DIR}/${unused}`;
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(`${folder}/post-1.png`, 'png');

        const tick = () => fetch(`${process.env.APP_URL}/api/cron/tick`, { method: 'POST', headers: { authorization: 'Bearer test-cron-secret' } });
        assert.equal((await tick()).status, 200);
        const sent = () => fs.readFileSync(process.env.SENT_FILE, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
        const event = () => sent().filter(({ adEvent }) => adEvent?.user_data.ctwa_clid === click);
        const listed = (id) => sent().filter(({ notion }) => notion?.['KG Lead ID'].rich_text[0].text.content === id);
        const campaigns = async () => (await db.query('SELECT id FROM campaigns WHERE brand_id = ?', [unused]))[0].length;
        // Called again every second, as the crontab does: a call may join a sync that began before this lead came.
        for (let attempt = 1; attempt < 100 && !(event().length && listed(unused).length && listed(ad).length && !await campaigns()); attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (attempt % 10 === 0) await tick();
        }
        assert.deepEqual([event().length, event()[0]?.adEvent.event_name, await campaigns(), fs.existsSync(folder)], [1, 'LeadSubmitted', 0, false]);
        assert.ok(listed(unused).length && listed(ad).length);
        assert.equal((await db.query('SELECT status FROM brands WHERE id = ?', [unused]))[0][0].status, 'cleaned');
    } finally {
        await db.end();
    }
});
