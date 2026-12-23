import assert from 'node:assert/strict';
import test from 'node:test';
import { APP_SECRET, PHONE_ID, payload, sign, textMessage } from '../support/whatsapp.mjs';

process.env.WHATSAPP_APP_SECRET = APP_SECRET;
process.env.WHATSAPP_VERIFY_TOKEN = 'test-verify-token';
process.env.WHATSAPP_PHONE_NUMBER_ID = PHONE_ID;
const route = await import('../../src/app/api/webhooks/whatsapp/route.js');
const inbound = await import('../../src/lib/whatsapp/inbound.server.js');

test('GET verification: correct token echoes the challenge, anything else is 403', async () => {
  const url = (params) => new Request(`https://agent.test/api/webhooks/whatsapp?${new URLSearchParams(params)}`);
  const ok = await route.GET(url({ 'hub.mode': 'subscribe', 'hub.verify_token': 'test-verify-token', 'hub.challenge': '12345' }));
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '12345');
  for (const params of [
    { 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '1' },
    { 'hub.mode': 'unsubscribe', 'hub.verify_token': 'test-verify-token', 'hub.challenge': '1' },
    { 'hub.mode': 'subscribe', 'hub.challenge': '1' },
  ]) {
    assert.equal((await route.GET(url(params))).status, 403);
  }
  const saved = process.env.WHATSAPP_VERIFY_TOKEN;
  delete process.env.WHATSAPP_VERIFY_TOKEN;
  try {
    assert.equal((await route.GET(url({ 'hub.mode': 'subscribe', 'hub.verify_token': 'undefined', 'hub.challenge': '1' }))).status, 403);
  } finally {
    process.env.WHATSAPP_VERIFY_TOKEN = saved;
  }
});

function post(body, headers = {}) {
  return new Request('https://agent.test/api/webhooks/whatsapp', { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } });
}

test('POST refuses unsigned, wrongly signed, oversized and broken requests', async () => {
  const body = JSON.stringify(payload([textMessage('wamid.p', 'hi')]));
  assert.equal((await route.POST(post(body))).status, 401);
  assert.equal((await route.POST(post(body, { 'x-hub-signature-256': sign(body, 'attacker') }))).status, 401);

  const big = 'x'.repeat(1024 * 1024 + 10);
  assert.equal((await route.POST(post(big, { 'x-hub-signature-256': sign(big) }))).status, 413);

  const broken = '{not json';
  assert.equal((await route.POST(post(broken, { 'x-hub-signature-256': sign(broken) }))).status, 400);

  const saved = process.env.WHATSAPP_APP_SECRET;
  delete process.env.WHATSAPP_APP_SECRET;
  try {
    assert.equal((await route.POST(post(body, { 'x-hub-signature-256': sign(body, saved) }))).status, 503);
  } finally {
    process.env.WHATSAPP_APP_SECRET = saved;
  }
});

test('POST with kill switch off answers 200 and processes nothing', async () => {
  delete process.env.LAUNCH_AGENT_ENABLED;
  assert.equal(inbound.isAgentEnabled(), false);
  process.env.LAUNCH_AGENT_ENABLED = 'yes';
  assert.equal(inbound.isAgentEnabled(), false);
  process.env.LAUNCH_AGENT_ENABLED = 'false';
  const body = JSON.stringify(payload([textMessage('wamid.k', 'hi')]));
  const res = await route.POST(post(body, { 'x-hub-signature-256': sign(body) }));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'EVENT_RECEIVED');
});
