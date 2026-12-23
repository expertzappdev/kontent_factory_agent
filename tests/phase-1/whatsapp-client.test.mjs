import assert from 'node:assert/strict';
import test from 'node:test';

process.env.WHATSAPP_PHONE_NUMBER_ID = '1000000000001';
process.env.WHATSAPP_ACCESS_TOKEN = 'test-access-token';
const client = await import('../../src/lib/whatsapp/client.server.js');

async function withFetch(handler, run) {
    const original = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return handler(String(url), init); };
    try { return await run(calls); } finally { globalThis.fetch = original; }
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);

test('downloadMedia: checks type, size, host and file signature', async () => {
    const lookup = (meta) => (url) => (url.includes('graph.facebook.com') ? json(meta) : new Response(JPEG));
    await withFetch(lookup({ url: 'https://lookaside.fbsbx.com/x', mime_type: 'image/jpeg', file_size: JPEG.length }), async (calls) => {
      const out = await client.downloadMedia('123456');
      assert.equal(out.mimeType, 'image/jpeg');
      assert.equal(out.buffer.length, JPEG.length);
      assert.equal(calls[1].init.headers.Authorization, 'Bearer test-access-token');
    });
    const rejects = [
      [{ url: 'https://lookaside.fbsbx.com/x', mime_type: 'image/gif', file_size: 10 }, /type not allowed/],
      [{ url: 'https://lookaside.fbsbx.com/x', mime_type: 'image/jpeg', file_size: 9e9 }, /larger than/],
      [{ url: 'https://evil.example/x', mime_type: 'image/jpeg', file_size: 10 }, /not a Meta host/],
      [{ url: 'http://lookaside.fbsbx.com/x', mime_type: 'image/jpeg', file_size: 10 }, /not a Meta host/],
      [{ url: 'https://lookaside.fbsbx.com/x', mime_type: 'image/png', file_size: 10 }, /does not match/],
    ];
    for (const [meta, pattern] of rejects) {
      await withFetch(lookup(meta), () => assert.rejects(client.downloadMedia('123456'), pattern));
    }
    await assert.rejects(client.downloadMedia('../me'), /Invalid media id/);
    await withFetch(() => new Response(Buffer.alloc(10)), () =>
      assert.rejects(client.downloadMedia('123456', { maxBytes: 5 }), /./));
});

test('downloadMedia caps bytes even when the declared size lies', async () => {
    const huge = Buffer.concat([JPEG, Buffer.alloc(2000)]);
    await withFetch((url) => (url.includes('graph.facebook.com')
      ? json({ url: 'https://lookaside.fbsbx.com/x', mime_type: 'image/jpeg', file_size: 10 })
      : new Response(huge)), () => assert.rejects(client.downloadMedia('123456', { maxBytes: 500 }), /larger than 500/));
});

test('sendText / uploadMedia: correct request, Meta error surfaced without the token', async () => {
    await withFetch(() => json({ messages: [{ id: 'wamid.out' }] }), async (calls) => {
      const out = await client.sendText('919876543210', 'hello');
      assert.equal(out.messageId, 'wamid.out');
      const body = JSON.parse(calls[0].init.body);
      assert.deepEqual(body, { messaging_product: 'whatsapp', to: '919876543210', type: 'text', text: { body: 'hello', preview_url: false } });
      assert.match(calls[0].url, /\/1000000000001\/messages$/);
    });
    await withFetch(() => json({ error: { message: 'Recipient not in allowed list', code: 131030 } }, 400), async () => {
      await assert.rejects(client.sendText('919876543210', 'x'), (error) =>
        error instanceof client.WhatsAppApiError && error.code === 131030 && !error.message.includes('test-access-token'));
    });
    await withFetch(() => json({ id: 'media-1' }), async (calls) => {
      assert.equal(await client.uploadMedia(JPEG, 'image/jpeg', 'post.jpg'), 'media-1');
      assert.ok(calls[0].init.body instanceof FormData);
      assert.equal(calls[0].init.body.get('messaging_product'), 'whatsapp');
    });
});

test('sends are not retried; media lookups retry transient errors only', async () => {
    let n = 0;
    await withFetch(() => { n += 1; return json({ error: { message: 'busy' } }, 503); }, async () => {
      await assert.rejects(client.sendText('919876543210', 'x'));
    });
    assert.equal(n, 1);
    n = 0;
    await withFetch((url) => { n += 1; return n < 3 && url.includes('graph.facebook.com') ? json({ error: { message: 'busy' } }, 503)
      : url.includes('graph.facebook.com') ? json({ url: 'https://lookaside.fbsbx.com/x', mime_type: 'image/jpeg', file_size: 10 }) : new Response(JPEG); },
    async () => { await client.downloadMedia('123456'); });
    assert.equal(n, 4);
    n = 0;
    await withFetch(() => { n += 1; return json({ error: { message: 'bad' } }, 400); }, () => assert.rejects(client.downloadMedia('123456')));
    assert.equal(n, 1);
});
