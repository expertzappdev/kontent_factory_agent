import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { brandAnswer, resetWorld, world } from '../support/network.mjs';

const { readHomepage, scrapeBrand } = await import('@/core/lib/brand/scrape.server');
const { limitMarkup } = await import('@/lib/brand/limit-markup');
const { UnsafeUrlError } = await import('@/core/lib/utils/safe-fetch.server');

const PAGE = `<html><head><title>Acme Clinics | Garden tools</title><meta name="description" content="Garden tools for busy people.">
<meta property="og:image" content="/banner.jpg"><link rel="apple-touch-icon" href="/touch.png"><link rel="icon" href="/fav.ico"></head>
<body><nav><img class="site-logo" src="data:image/gif;base64,AAAA" data-src="/logo.svg"><a href="https://www.instagram.com/acme">ig</a></nav>
<p>${'We make sturdy garden tools. '.repeat(20)}</p></body></html>`;
const AD = 'https://acme.example/';

beforeEach(resetWorld);

test('a normal site gives the full profile, with links from the page over the AI ones', async () => {
    world.pages = { [AD]: PAGE, 'https://acme.example/about': '<body>Founded by gardeners</body>' };
    world.ai = () => brandAnswer({ social_instagram: 'https://instagram.com/wrong' });
    const brand = await scrapeBrand(await readHomepage('acme.example'));
    assert.equal(brand.brandName, 'Acme Clinics');
    assert.equal(brand.socials.instagram, 'https://www.instagram.com/acme');
    assert.equal(brand.hasFacts, true);
    assert.equal(world.searches.length, 3);
    assert.match(world.aiCalls[0].prompt, /sturdy garden tools[\s\S]*Founded by gardeners/);
    // Neither the lazy-load placeholder nor the share banner.
    assert.deepEqual(brand.logoCandidates, ['https://acme.example/logo.svg', 'https://acme.example/touch.png', 'https://acme.example/fav.ico']);
});

test('only the business\'s own logo is offered, never a customer logo or a photo', async () => {
    const candidates = async (body) => (await scrapeBrand({ url: AD, isSocial: false, html: `<head><link rel="icon" href="/icon.png"></head><body>${body}</body>` })).logoCandidates;
    const icon = 'https://acme.example/icon.png';
    const customers = '<section><img class="logo" alt="Rolling Stone logo" src="/customers/rs.svg"><img alt="A street shaped like our logo" src="/street.jpg"></section>';
    assert.deepEqual(await candidates(customers), [icon]);
    assert.deepEqual(await candidates(`<header><img src="/hero.jpg"><a href="/pricing"><img src="/menu.png"></a></header>${customers}`), [icon]);
    for (const own of ['<header><img alt="Acme Logo" src="/own.svg"></header>', '<div><a href="https://acme.example"><img class="brand-logo" src="/own.svg"></a></div>', '<nav><a href="/"><img src="/own.svg"></a></nav>']) {
        assert.deepEqual(await candidates(customers + own), ['https://acme.example/own.svg', icon], own);
    }
});

test('when the first provider fails, the other one answers', async () => {
    world.pages = { [AD]: PAGE };
    world.ai = ({ provider }) => { if (provider === 'merge') throw new Error('down'); return brandAnswer(); };
    const brand = await scrapeBrand(await readHomepage(AD));
    assert.equal(brand._aiError, undefined);
    assert.deepEqual(world.aiCalls.map((call) => call.provider), ['merge', 'openrouter']);
});

test('when the AI is down, the page metadata is used', async () => {
    world.pages = { [AD]: PAGE };
    const brand = await scrapeBrand(await readHomepage(AD));
    assert.equal(brand._aiError, true);
    assert.equal(brand.brandName, 'Acme Clinics');
    assert.equal(brand.description, 'Garden tools for busy people.');
});

test('a dead site with nothing about it in search: the AI is not asked to guess', async () => {
    world.pages = { [AD]: { status: 503 } };
    world.search = () => [{ url: 'https://other.example', title: 'Acme Rockets', content: 'A different Acme' }];
    world.ai = () => brandAnswer();
    const brand = await scrapeBrand(await readHomepage(AD));
    assert.equal(brand.hasFacts, false);
    assert.equal(world.aiCalls.length, 0);
});

test('a dead site that search knows is still profiled', async () => {
    world.search = () => [{ url: 'https://www.acme.example/shop', title: 'Acme', content: 'Garden tools' }];
    world.ai = () => brandAnswer();
    const brand = await scrapeBrand(await readHomepage(AD));
    assert.equal(brand.hasFacts, true);
    assert.equal(world.searches.length, 4);
});

test('a social profile is searched, not opened; a domain that merely ends in "x.com" is opened', async () => {
    assert.deepEqual(await readHomepage('https://www.instagram.com/acme'), { url: 'https://www.instagram.com/acme', isSocial: true, html: '' });
    world.pages = { 'https://fedex.com/en': PAGE };
    const page = await readHomepage('https://fedex.com/en');
    assert.equal(page.isSocial, false);
    assert.match(page.html, /sturdy/);
    assert.deepEqual(world.requests, ['https://fedex.com/en']);
});

test('internal addresses are refused, also behind a redirect', async () => {
    world.pages = { [AD]: { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } } };
    for (const url of [AD, 'http://127.0.0.1/', 'http://10.0.0.1', 'https://user:pass@acme.example/', 'http://acme.example:8080/', 'not a url']) {
        await assert.rejects(readHomepage(url), UnsafeUrlError, url);
    }
    assert.deepEqual(world.requests, [AD]);
});

test('hostile markup is cut before it can stall the server, normal markup is untouched', async (t) => {
    assert.equal(limitMarkup(PAGE), PAGE);
    const icons = `<ul>${'<li><p>x<svg><path d="a"/><use href="#b"/></svg><br><img src="a">'.repeat(900)}</ul>`;
    assert.equal(limitMarkup(icons), icons);
    const formatting = Array.from({ length: 480 }, (_, index) => `<b a=${index}>`).join('');
    const names = ['<div>', '<svg>', '<b a=1>', '<a-x><div></a-x></div>', '<div/>'];
    const attacks = ['<div><table></div></table>'.repeat(9e4), '<b><div></b></div>'.repeat(9e4), names.join('').repeat(5e4),
        '<div>'.repeat(4e5), `<svg>${'<g>'.repeat(4e5)}`, '<p><b>'.repeat(3e5), '<a-x><div></a-x></div>'.repeat(9e4), `<div>${formatting}</div>${'<p>x</p>'.repeat(9e3)}`, `<div>${formatting.replaceAll('>', '/>')}</div>${'<p>x</p>'.repeat(9e3)}`, '<a'.repeat(1e6), '<table><tr><td>'.repeat(1e5)];
    let slowest = 0;
    for (const attack of attacks) {
        resetWorld();
        world.pages = { [AD]: attack };
        const started = performance.now();
        const brand = await scrapeBrand(await readHomepage(AD));
        assert.equal(brand._aiError, true);
        const took = Math.round(performance.now() - started);
        slowest = Math.max(slowest, took);
        assert.ok(took < 3000, `${attack.slice(0, 30)} took ${took} ms`);
    }
    t.diagnostic(`slowest hostile page: ${slowest} ms`);
});
