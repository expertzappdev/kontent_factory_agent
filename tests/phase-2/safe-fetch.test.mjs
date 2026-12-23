import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import test from 'node:test';

const { createSafeFetch, isPublicAddress, safeFetch, UnsafeUrlError } = await import('@/core/lib/utils/safe-fetch.server');

test('isPublicAddress blocks private, loopback, link-local and special ranges', () => {
  const blocked = [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8',
    '2001:db8::1', '2002:7f00:1::1', 'ff02::1', 'not-an-ip', '',
  ];
  for (const address of blocked) assert.equal(isPublicAddress(address), false, address);
  for (const address of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111', '2a00:1450:4001::200e']) {
    assert.equal(isPublicAddress(address), true, address);
  }
});

test('safeFetch rejects unsafe URLs before any connection', async () => {
  const cases = [
    'ftp://example.com/', 'file:///etc/passwd', 'http://user:pass@example.com/',
    'http://example.com:8080/', 'https://example.com:22/',
    'http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/',
    'http://2130706433/', 'http://0x7f.1/', 'http://[::ffff:127.0.0.1]/', 'not a url',
  ];
  for (const url of cases) {
    await assert.rejects(safeFetch(url), UnsafeUrlError, url);
  }
});

test('safeFetch blocks a hostname that resolves to a private address (checked at connect time)', async () => {
  const fetcher = createSafeFetch({
    dnsLookup: (hostname, options, callback) => callback(null, [{ address: '10.0.0.7', family: 4 }]),
  });
  await assert.rejects(fetcher('http://rebind.example/'), UnsafeUrlError);
  await assert.rejects(safeFetch('http://localhost/'), UnsafeUrlError);
});

test('safeFetch blocks when any resolved address is private', async () => {
  const fetcher = createSafeFetch({
    dnsLookup: (hostname, options, callback) => callback(null, [
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]),
  });
  await assert.rejects(fetcher('http://mixed.example/'), UnsafeUrlError);
});

async function withServer(handler, run) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  // Test policy: only the local test server counts as "public".
  const fetcher = createSafeFetch({
    isAddressAllowed: (address) => address === '127.0.0.1',
    allowedPorts: [port],
    dnsLookup: (hostname, options, callback) => {
      if (hostname === 'site.test') return callback(null, [{ address: '127.0.0.1', family: 4 }]);
      if (hostname === 'internal.test') return callback(null, [{ address: '10.0.0.1', family: 4 }]);
      return callback(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }));
    },
  });
  try {
    return await run({ fetcher, base: `http://site.test:${port}` , port });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('safeFetch reads a normal page, follows safe redirects and decodes gzip', async () => {
  await withServer((req, res) => {
    if (req.url === '/start') { res.writeHead(302, { location: '/home' }); return res.end(); }
    if (req.url === '/home') {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
      return res.end(zlib.gzipSync('<html><body>Héllo brand</body></html>'));
    }
    res.writeHead(404); res.end('missing');
  }, async ({ fetcher, base }) => {
    const page = await fetcher(`${base}/start`);
    assert.equal(page.ok, true);
    assert.equal(page.status, 200);
    assert.equal(page.url, `${base}/home`);
    assert.match(page.text, /Héllo brand/);
    assert.equal(page.body.toString('utf8'), page.text);

    const missing = await fetcher(`${base}/nope`);
    assert.equal(missing.ok, false);
    assert.equal(missing.status, 404);
  });
});

test('safeFetch blocks redirects to private targets', async () => {
  await withServer((req, res) => {
    const targets = {
      '/to-ip': 'http://10.0.0.1/',
      '/to-metadata': 'http://169.254.169.254/latest/meta-data/',
      '/to-internal-host': `http://internal.test:${req.socket.localPort}/`,
      '/to-file': 'file:///etc/passwd',
    };
    res.writeHead(302, { location: targets[req.url] || '/' });
    res.end();
  }, async ({ fetcher, base }) => {
    for (const path of ['/to-ip', '/to-metadata', '/to-internal-host', '/to-file']) {
      await assert.rejects(fetcher(`${base}${path}`), UnsafeUrlError, path);
    }
  });
});

test('safeFetch stops after too many redirects', async () => {
  await withServer((req, res) => {
    res.writeHead(302, { location: '/loop' });
    res.end();
  }, async ({ fetcher, base }) => {
    await assert.rejects(fetcher(`${base}/loop`, { maxRedirects: 3 }), /Too many redirects/);
  });
});

test('safeFetch caps the body size (also after decompression)', async () => {
  const big = 'a'.repeat(3 * 1024 * 1024);
  await withServer((req, res) => {
    if (req.url === '/gzip') {
      res.writeHead(200, { 'content-encoding': 'gzip' });
      return res.end(zlib.gzipSync(big));
    }
    res.writeHead(200);
    res.end(big);
  }, async ({ fetcher, base }) => {
    const plain = await fetcher(`${base}/plain`, { maxBytes: 1024 });
    assert.equal(plain.text.length, 1024);
    assert.equal(plain.truncated, true);
    const zipped = await fetcher(`${base}/gzip`, { maxBytes: 2048 });
    assert.equal(zipped.text.length, 2048);
    assert.equal(zipped.truncated, true);
  });
});

test('safeFetch honours the abort signal', async () => {
  await withServer((req, res) => {
    setTimeout(() => { res.writeHead(200); res.end('late'); }, 2000).unref();
  }, async ({ fetcher, base }) => {
    await assert.rejects(fetcher(`${base}/slow`, { signal: AbortSignal.timeout(100) }), (error) => error.name === 'AbortError' || error.name === 'TimeoutError');
  });
});
