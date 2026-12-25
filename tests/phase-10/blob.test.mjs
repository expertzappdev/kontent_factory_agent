import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';

process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_teststore_fake';
process.env.VERCEL_BLOB_RETRIES = '0';
const { deleteFolder, readSavedFile, saveFile } = await import('@/lib/storage.server');
const LEAD = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-2222-3333-4444-555555555555';

// A private Blob store in memory. It lists one file a page, so paging is tested too.
const files = new Map();
let calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input?.url || input));
    const headers = new Headers(init.headers);
    const method = init.method || 'GET';
    calls.push({ method, url, headers });
    if (url.hostname.endsWith('.private.blob.vercel-storage.com')) {
        const found = files.get(url.pathname.slice(1));
        return found ? new Response(found, { headers: { 'content-type': 'image/png', 'content-length': String(found.length) } }) : new Response(null, { status: 404 });
    }
    assert.equal(url.hostname, 'vercel.com');
    const blob = (pathname) => ({ pathname, url: `https://teststore.private.blob.vercel-storage.com/${pathname}`, downloadUrl: '', size: 1, uploadedAt: new Date().toISOString(), etag: 'x' });
    if (method === 'PUT') {
        const pathname = url.searchParams.get('pathname');
        files.set(pathname, Buffer.from(await new Response(init.body).arrayBuffer()));
        return Response.json({ ...blob(pathname), contentType: 'image/png', contentDisposition: '' });
    }
    if (method === 'POST') {
        for (const name of JSON.parse(init.body).urls) files.delete(name);
        return Response.json(null);
    }
    const names = [...files.keys()].filter((name) => name.startsWith(url.searchParams.get('prefix')));
    return Response.json({ blobs: names.slice(0, 1).map(blob), cursor: 'next', hasMore: names.length > 1 });
};
beforeEach(() => { files.clear(); calls = []; });
after(() => { globalThis.fetch = realFetch; });

test('a file is saved privately, can be replaced and is read back without the cache', async () => {
    assert.equal(await saveFile(LEAD, 'post-1.png', Buffer.from('old')), `${LEAD}/post-1.png`);
    const saved = await saveFile(LEAD, 'post-1.png', Buffer.from('new'));
    assert.equal(calls[1].headers.get('x-vercel-blob-access'), 'private');
    assert.equal(calls[1].headers.get('x-allow-overwrite'), '1');
    const read = await readSavedFile(saved);
    assert.ok(Buffer.isBuffer(read));
    assert.equal(read.toString(), 'new');
    assert.equal(calls.at(-1).url.searchParams.get('cache'), '0');
    await assert.rejects(readSavedFile(`${LEAD}/missing.png`), /not found/);
});

test("deleting a lead's folder removes every page of files and nobody else's", async () => {
    for (const name of ['logo.png', 'post-1.png', 'post-2.png']) await saveFile(LEAD, name, Buffer.from('x'));
    await saveFile(OTHER, 'logo.png', Buffer.from('x'));
    await deleteFolder(LEAD);
    assert.deepEqual([...files.keys()], [`${OTHER}/logo.png`]);
});

test('unsafe names never reach the store', async () => {
    await assert.rejects(saveFile('..', 'a.png', Buffer.from('x')), /Unsafe/);
    await assert.rejects(readSavedFile('../secret'), /Unsafe/);
    await assert.rejects(deleteFolder(''), /Unsafe/);
    assert.equal(calls.length, 0);
});
