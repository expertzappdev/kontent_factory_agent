import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { preview } from '@/lib/bot/messages';
import { findWebsite, isBlockedHost, websiteKey } from '@/lib/bot/website';
import { enabledPlatforms, matchImages, mixOptions, singleOptions } from '@/lib/campaign/platforms';
import { makePreview } from '@/lib/campaign/preview.server';

test('finding a website in a message', () => {
    for (const [text, url] of [
        ['acme.com', 'https://acme.com/'], ['My site is www.Acme.co.in, thanks', 'https://www.acme.co.in/'], ['(http://acme.com/shop?a=1).', 'http://acme.com/shop?a=1'],
        ['https://münchen.example/', 'https://xn--mnchen-3ya.example/'], ['mail me@acme.com or acme.org', 'https://acme.org/'], ['acme.com:8080/x', 'https://acme.com:8080/x'],
    ]) assert.equal(findWebsite(text), url, text);
    for (const text of ['', null, 'Hi, I want 3 free posts (ref: lp-home)', 'me@acme.com', 'first.last@mail.acme.com', 'Hello.', 'version 1.2.3', 'ok...', '192.168.0.1', `acme.com/${'x'.repeat(600)}`]) assert.equal(findWebsite(text), null, String(text));
    const started = Date.now();
    for (const text of ['a.'.repeat(500), 'a-'.repeat(500), '@'.repeat(1000), `${'a.'.repeat(499)}@`]) findWebsite(text);
    assert.ok(Date.now() - started < 500, 'a hostile message must not stall the server');
});

test('one website, one trial: the host counts, or the page on a shared host', () => {
    for (const [url, key] of [
        ['https://www.acme.com/shop', 'acme.com'], ['https://shop.acme.com', 'shop.acme.com'], ['https://www.instagram.com/Acme/', 'instagram.com/acme'], ['https://m.facebook.com/profile.php?id=7&x=1', 'facebook.com/profile.php?id=7'],
        ['https://in.linkedin.com/company/acme', 'linkedin.com/company/acme'], ['https://bit.ly/abc', 'bit.ly/abc'], ['https://instagram.com/', null], ['https://acme.notion.site/x', 'acme.notion.site'],
    ]) assert.equal(websiteKey(url), key, url);
    assert.ok(isBlockedHost('https://shop.bad.example/x', 'other.example, Bad.example'));
    assert.ok(!isBlockedHost('https://notbad.example', 'bad.example') && !isBlockedHost('https://acme.com', ''));
});

test('platform choices fit a WhatsApp list, always add up to 3, and follow the switched-on platforms', () => {
    const all = mixOptions(enabledPlatforms(''));
    assert.equal(all.length, 10);
    assert.equal(new Set(all.map(({ id }) => id)).size, 10);
    for (const { title, mix } of all) {
        assert.ok(title.length <= 24, title);
        assert.equal(mix.reduce((sum, { count }) => sum + count, 0), 3);
    }
    assert.deepEqual([all[0].id, all[0].title], ['mix:l1i1f1', '1 each (recommended)']);
    assert.ok(all.some(({ id, title }) => id === 'mix:l2i1f0' && title === '2 LinkedIn + 1 Instagram'));
    const two = mixOptions(enabledPlatforms('facebook, LinkedIn'));
    assert.deepEqual(two.map(({ title }) => title), ['2 LinkedIn + 1 Facebook', '3 LinkedIn', '3 Facebook', '1 LinkedIn + 2 Facebook']);
    assert.equal(mixOptions(enabledPlatforms('instagram,facebook'))[0].title, '2 Instagram + 1 Facebook');
    assert.deepEqual(mixOptions(enabledPlatforms('instagram')).map(({ id }) => id), ['mix:l0i3f0']);
    const single = singleOptions(enabledPlatforms(''));
    assert.deepEqual(single.map(({ id, title }) => [id, title]), [['mix:l1i0f0', 'LinkedIn'], ['mix:l0i1f0', 'Instagram'], ['mix:l0i0f1', 'Facebook']]);
    assert.deepEqual(single[1].mix, [{ platform: 'Instagram', count: 1 }]);
    assert.ok(single.every(({ id }) => !all.some((option) => option.id === id)));
    for (const wrong of ['tiktok', 'linkedin,facebok', ',']) assert.throws(() => enabledPlatforms(wrong), /LAUNCH_CHANNELS/);
});

test('the preview is small, and has our logo in the bottom right corner only', async () => {
    for (const [width, height, background] of [[1080, 1350, '#ffffff'], [1024, 1024, '#111111'], [1792, 1008, '#3366cc']]) {
        const preview = await makePreview(await sharp({ create: { width, height, channels: 3, background } }).png().toBuffer());
        const small = { width: 720, height: Math.round(720 * height / width) };
        const { format, ...size } = await sharp(preview).metadata();
        assert.deepEqual([size.width, size.height, format], [small.width, small.height, 'jpeg']);
        const contrast = async (area) => (await sharp(await sharp(preview).extract(area).toBuffer()).stats()).channels[0].stdev;
        const corner = { left: 540, top: small.height - 110, width: 180, height: 110 };
        assert.ok(await contrast(corner) > 5, `the logo shows on ${background}`);
        assert.ok(await contrast({ left: 0, top: 0, width: 720, height: corner.top }) < 1, 'nothing above it');
        assert.ok(await contrast({ left: 0, top: 0, width: corner.left, height: small.height }) < 1, 'nothing left of it');
    }
});

test('a post comes with its full text: above the buttons when it fits there, otherwise in messages before them', () => {
    const post = { idx: 3, platform: 'LinkedIn', status: 'draft' };
    const short = preview(post, 'One\n\nTwo', 2, 3);
    assert.deepEqual([short.before, short.text], [[], 'Post 2 of 3: LinkedIn\n\nOne\n\nTwo']);
    assert.deepEqual(short.buttons.map(({ id, title }) => [id, title]), [['post:send:3', 'Post now'], ['post:plan:3', 'Schedule']]);
    for (const size of [1001, 1002, 1003, 4073, 4074, 5000, 9000]) {
        const text = 'word '.repeat(size / 5).trim().padEnd(size, 'x');
        const { before, text: body } = preview(post, text, 2, 3);
        assert.ok(body.length <= 1024 && before.every((part) => part.length <= 4096), String(size));
        assert.equal([...before, ...(before.length ? [] : [body])].join(' '), `Post 2 of 3: LinkedIn\n\n${text}`, 'nothing is lost');
    }
    assert.ok(preview(post, 'x'.repeat(9000), 1, 1).before.every((part) => part.length <= 4096), 'also without a single space');
});

test('which reference image each post gets', () => {
    const match = (platforms, images) => matchImages(platforms.map((platform) => ({ platform })), images, ['LinkedIn', 'Instagram', 'Facebook']).map((image) => image || '-').join('');
    const all = ['LinkedIn', 'Instagram', 'Facebook'];
    assert.deepEqual([[], ['a'], ['a', 'b'], ['a', 'b', 'c']].map((images) => match(all, images)), ['---', 'aaa', 'aba', 'abc']);
    assert.equal(match(['LinkedIn', 'LinkedIn', 'Facebook'], ['a', 'b', 'c']), 'abc');
    assert.equal(match(['Instagram', 'Instagram', 'Instagram'], ['a', 'b', 'c']), 'bac');
    assert.equal(match(['Facebook'], ['a', 'b', 'c']), 'c');
    assert.equal(match(['Facebook'], ['a', 'b']), 'a');
});
