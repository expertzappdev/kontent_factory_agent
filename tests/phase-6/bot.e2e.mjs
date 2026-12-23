// Runs against the built app (`next start`). scripts/gate.mjs sets APP_URL and SENT_FILE, and blocks the network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { payload, sign, textMessage } from '../support/whatsapp.mjs';

test('the built app answers a lead on WhatsApp', async () => {
    const from = '447700900123';
    const body = JSON.stringify(payload([textMessage('e2e-bot-1', 'Hi', from)]));
    assert.equal((await fetch(`${process.env.APP_URL}/api/webhooks/whatsapp`, { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body) } })).status, 200);
    const replies = () => (fs.existsSync(process.env.SENT_FILE) ? fs.readFileSync(process.env.SENT_FILE, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter(({ to }) => to === from) : []);
    for (let attempt = 0; attempt < 50 && !replies().length; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.match(replies()[0]?.text.body || '', /We are Averybit Content Factory[\s\S]*website link/);
});

test('the built app runs its cron only with the secret', async () => {
    const call = (secret) => fetch(`${process.env.APP_URL}/api/cron/tick`, { method: 'POST', headers: { authorization: `Bearer ${secret}` } });
    assert.equal((await call('wrong')).status, 403);
    assert.deepEqual(await (await call('test-cron-secret')).json(), { ok: true, enabled: true });
});
