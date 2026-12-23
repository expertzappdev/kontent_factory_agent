import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pool, readyLead } from '../support/launch.mjs';

const { db } = await import('@/lib/db');

test('times that MySQL fills in are UTC, whatever the time zone of the server', async () => {
    const [[{ server }]] = await pool.query('SELECT @@global.time_zone AS server');
    assert.equal(server, '+05:30', 'the test server is in another time zone on purpose');
    const { id } = await readyLead();
    // Several at once, so new connections are opened too.
    await Promise.all(Array.from({ length: 5 }, () => db.query('UPDATE brands SET industry = UUID() WHERE id = ?', [id])));
    const [[{ updated_at: updated }]] = await db.query('SELECT updated_at FROM brands WHERE id = ?', [id]);
    assert.ok(Math.abs(Date.now() - updated) < 60_000, updated.toISOString());
});
