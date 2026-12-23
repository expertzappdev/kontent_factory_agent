import assert from 'node:assert/strict';
import fs from 'node:fs';
import { beforeEach, test } from 'node:test';
import { draft, pool, readyLead } from '../support/launch.mjs';
import { say, send, text } from '../support/bot.mjs';

const { cleanUp, findUnused } = await import('@/lib/cleanup/cleanup.server');
const { deleteFolder } = await import('@/lib/storage.server');
beforeEach(() => { process.env.CLEANUP_ENABLED = 'true'; });
const files = ({ id }) => fs.existsSync(`${process.env.STORAGE_DIR}/${id}`);
const state = async ({ id }) => { const [[found]] = await pool.query('SELECT b.status, c.id AS campaign FROM brands b LEFT JOIN campaigns c ON c.brand_id = b.id WHERE b.id = ?', [id]); return [found.status, Boolean(found.campaign), files({ id })]; };
const KEPT = ['active', true, true];

test('only unused leads after their 7 days lose posts and files; their row keeps the trial used', async () => {
    const old = await readyLead({ ageDays: 7.1 });
    const failed = await readyLead({ ageDays: 9 });
    await pool.query("UPDATE campaigns SET status = 'failed' WHERE brand_id = ?", [failed.id]);
    const keep = {
        young: await readyLead({ ageDays: 6.9 }), justOver: await readyLead({ ageDays: 7.01 }), working: await readyLead({ ageDays: 9 }), next: await readyLead({ ageDays: 9 }),
        scheduled: await readyLead({ ageDays: 9 }), posted: await readyLead({ ageDays: 9, posts: [draft(1, 'LinkedIn', { status: 'published' })] }),
    };
    await pool.query('UPDATE campaigns SET generation_started_at = UTC_TIMESTAMP(6) WHERE brand_id = ?', [keep.working.id]);
    await pool.query('UPDATE campaigns SET next_publish_at = UTC_TIMESTAMP(6) WHERE brand_id = ?', [keep.next.id]);
    await pool.query("UPDATE campaigns SET status = 'scheduled' WHERE brand_id = ?", [keep.scheduled.id]);
    const silent = await readyLead({ ageDays: 9 });
    await pool.query('DELETE FROM campaigns WHERE brand_id = ?', [silent.id]);

    assert.equal(await cleanUp(), 2);
    for (const lead of [old, failed]) assert.deepEqual(await state(lead), ['cleaned', false, false]);
    for (const [name, lead] of Object.entries(keep)) assert.deepEqual(await state(lead), KEPT, name);
    assert.equal((await state(silent))[0], 'abandoned');
    assert.equal(await cleanUp(), 0);
    assert.deepEqual(await send(text('hi', old.waId)), [say.TRIAL_USED]);
});

test('switched off it only looks', async () => {
    const lead = await readyLead({ ageDays: 9 });
    for (const setting of ['', 'false', 'yes']) {
        process.env.CLEANUP_ENABLED = setting;
        assert.equal(await cleanUp(), 0);
    }
    assert.deepEqual((await findUnused()).map(({ id }) => id), [lead.id]);
    assert.deepEqual(await state(lead), KEPT);
});

test('a cleanup that was cut off is finished by the next one', async () => {
    const lead = await readyLead({ ageDays: 9 });
    await pool.query("UPDATE brands SET status = 'cleaned' WHERE id = ?", [lead.id]);
    assert.equal(await cleanUp(), 1);
    assert.deepEqual(await state(lead), ['cleaned', false, false]);
});

test('only a lead id can name a folder to delete', async () => {
    for (const name of ['', '.', '..', '/', '../x', 'quality', undefined, null]) await assert.rejects(deleteFolder(name), /Unsafe/);
});
