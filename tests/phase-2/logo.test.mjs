import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import sharp from 'sharp';
import { resetWorld, world } from '../support/network.mjs';

const { loadLogo, prepareLogo } = await import('@/lib/brand/logo.server');
const HOST = 'https://acme.example';

const svg = (width, height) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 24 12"><circle cx="6" cy="6" r="5" fill="#0A7"/></svg>`);
const raster = (width, height, format) => sharp(svg(24, 12)).resize(width, height, { fit: 'fill' }).toFormat(format).toBuffer();
const size = async (png) => { const { format, width, height } = await sharp(png).metadata(); return `${format} ${width}x${height}`; };

beforeEach(resetWorld);

test('every accepted format becomes PNG; a small SVG is drawn large and sharp', async () => {
    for (const format of ['png', 'jpeg', 'webp', 'gif']) assert.equal(await size(await prepareLogo(await raster(240, 120, format))), 'png 240x120');
    assert.equal(await size(await prepareLogo(await raster(4000, 2000, 'png'))), 'png 1024x512');
    const drawn = await prepareLogo(svg(24, 12));
    assert.equal(await size(drawn), 'png 1024x512');
    // Blown-up pixels would leave a wide band of half-transparent edge; a real vector render has almost none.
    const alpha = await sharp(drawn).extractChannel(3).raw().toBuffer();
    assert.ok(alpha.filter((value) => value > 5 && value < 250).length / alpha.length < 0.01);
});

test('tiny, blank and fake images are refused', async () => {
    await assert.rejects(prepareLogo(await raster(32, 32, 'png')), /Too small/);
    await assert.rejects(prepareLogo(await sharp({ create: { width: 200, height: 200, channels: 3, background: '#fff' } }).png().toBuffer()), /Blank/);
    await assert.rejects(prepareLogo(await sharp({ create: { width: 200, height: 200, channels: 4, background: '#0000' } }).png().toBuffer()), /Blank/);
    await assert.rejects(prepareLogo(await raster(200, 100, 'tiff')), /not supported/);
    await assert.rejects(prepareLogo(Buffer.from('<html>404</html>')));
});

test('an SVG cannot pull in local files or other addresses', async () => {
    const link = (href) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><image href="${href}" width="200" height="200"/></svg>`);
    for (const href of ['file:///etc/hosts', `file://${process.cwd()}/node_modules/next/dist/docs/x.png`, 'http://169.254.169.254/']) await assert.rejects(prepareLogo(link(href)), /Blank/);
    assert.deepEqual(world.requests, []);
});

test('bad candidates are skipped until one works', async () => {
    const good = await raster(200, 100, 'png');
    world.pages = { [`${HOST}/huge.png`]: Buffer.concat([good, Buffer.alloc(6 * 1024 * 1024)]), [`${HOST}/tiny.png`]: await raster(16, 16, 'png'), [`${HOST}/logo.png`]: good };
    const logo = await loadLogo(['data:image/gif;base64,AAAA', 'http://127.0.0.1/logo.png', `${HOST}/huge.png`, `${HOST}/tiny.png`, `${HOST}/logo.png`]);
    assert.equal(await size(logo), 'png 200x100');
    assert.equal(world.requests.length, 3);
    assert.equal(await loadLogo([`${HOST}/missing.png`]), null);
    assert.equal(await loadLogo([]), null);
});
