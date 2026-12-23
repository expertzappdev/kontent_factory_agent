// Runs against the built app (`next start`). scripts/gate.mjs sets APP_URL and DATABASE_URL.
import assert from 'node:assert/strict';
import test from 'node:test';
import mysql from 'mysql2/promise';
import { LEAD, payload, sign, textMessage } from '../support/whatsapp.mjs';

test('a signed message creates one lead through the real server; an unsigned one does not', async () => {
    const pool = mysql.createPool({ uri: process.env.DATABASE_URL });
    try {
        const body = JSON.stringify(payload([textMessage('e2e-1', 'Hi, I want 3 free posts (ref: lp-home)')]));
        const post = (signature) => fetch(`${process.env.APP_URL}/api/webhooks/whatsapp`, { method: 'POST', body, headers: { 'x-hub-signature-256': signature } });
        assert.equal((await post(sign(body, 'attacker'))).status, 401);
        assert.equal((await post(sign(body))).status, 200);
        assert.equal((await post(sign(body))).status, 200);
        let rows = [];
        for (let attempt = 0; attempt < 50 && !rows.length; attempt += 1) {
            [rows] = await pool.query('SELECT entry_source, rate_count FROM brands WHERE wa_id = ?', [LEAD]);
            if (!rows.length) await new Promise((resolve) => setTimeout(resolve, 100));
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
        [rows] = await pool.query('SELECT entry_source, rate_count FROM brands WHERE wa_id = ?', [LEAD]);
        assert.deepEqual(rows.map((row) => ({ ...row })), [{ entry_source: 'landing_page', rate_count: 1 }]);
    } finally {
        await pool.end();
    }
});
