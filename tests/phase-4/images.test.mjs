import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import sharp from 'sharp';
import config from '../../src/core/core-config.json' with { type: 'json' };
import { resetWorld, strategyAnswer, world } from '../support/network.mjs';

config.tables.ai_settings = [{ active: 1, config_payload: { retry: { maxAttempts: 1, baseDelayMs: 1 } } }];
config.env = { IMAGE_DEFAULT_MODEL: 'openai/gpt-image-2.5-flare' };
delete process.env.IMAGE_DEFAULT_MODEL;
const { makeImages } = await import('@/lib/campaign/make-image.server');
const { prepareTemplate } = await import('@/lib/campaign/template-image.server');

const flat = (width, height, background) => sharp({ create: { width, height, channels: 3, background } });
const logo = await flat(300, 100, '#ff0000').png().toBuffer();
const template = await prepareTemplate(await flat(640, 640, '#00aa55').png().toBuffer());
/** A plain picture in the size the app asked for. */
const goodPicture = ({ size }) => { const [width, height] = size.split('x').map(Number); return flat(width, height, '#eeeeee').png().toBuffer(); };

const brand = { name: 'Acme', description: 'Garden tools for busy people.', colors: '{"primary":"#112233","secondary":"#445566"}', font: 'Inter', secondary_font: 'Inter', forbidden_words: 'cheap' };
const plan = { brand, campaign: { objective: 'Sales', audience_description: 'City gardeners', image_tone: 'auto', primary_cta: 'Shop the tools' }, strategy: strategyAnswer() };
const post = (platform, aspectRatio, headlines = [{ angle: 'pain', text: `Your ${platform} spade is slowing you down`, cta: 'Check the weld' }]) => ({
    platform, hook: 'One spade broke at 7 am.', caption: 'One spade broke at 7 am.\n\nIt bent in wet clay, and we lost a whole morning. Check the weld first.', imageText: { aspectRatio, headlines },
});
const facebook = [post('Facebook', '1:1')];
const sizeOf = async (image) => { const { width, height } = await sharp(image).metadata(); return `${width}x${height}`; };
const redPixels = async (image) => {
    const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let count = 0;
    for (let at = 0; at < data.length; at += info.channels) if (data[at] > 200 && data[at + 1] < 60 && data[at + 2] < 60) count += 1;
    return count;
};

beforeEach(() => { resetWorld(); world.picture = goodPicture; });

test('every platform gets its own size, the template, its headline and the real logo', async () => {
    const images = await makeImages([post('LinkedIn', '16:9'), post('Instagram', '4:5'), post('Facebook', '4:5')].map((entry) => ({ ...entry, template })), plan, { logo });
    assert.deepEqual(await Promise.all(images.map(({ image }) => sizeOf(image))), ['1792x1008', '1080x1350', '1024x1024']);
    assert.deepEqual(images.map(({ aspectRatio, quality, imageRequired }) => [aspectRatio, quality, imageRequired]), [['16:9', 'ok', false], ['4:5', 'ok', true], ['1:1', 'ok', false]]);
    assert.equal(world.pictures.length, 3);
    for (const platform of ['LinkedIn', 'Instagram', 'Facebook']) {
        const { prompt, template: sent, model } = world.pictures.find((call) => call.prompt.includes(`${platform} post image`));
        assert.equal(model, 'openai/gpt-image-2.5-flare'); // From the snapshot.
        assert.deepEqual(sent, template);
        assert.match(prompt, new RegExp(`exactly this headline: "Your ${platform} spade is slowing you down"`));
        assert.match(prompt, /The attached image is the design reference/);
        assert.match(prompt, /City gardeners/);
        assert.match(prompt, /main #112233/);
        assert.match(prompt, /for the brand logo/);
    }
    for (const { image } of images) assert.ok(await redPixels(image) > 1000);
    assert.deepEqual(world.reviews.map(({ headline, logoApplied }) => [headline.startsWith('Your '), logoApplied]), [[true, true], [true, true], [true, true]]);
});

test('no template and no logo: the style is described in words', async () => {
    const [{ image }] = await makeImages([post('LinkedIn', undefined)], plan);
    assert.equal(await sizeOf(image), '1024x1024');
    assert.equal(world.pictures[0].template, null);
    assert.match(world.pictures[0].prompt, /Visual style:/);
    assert.doesNotMatch(world.pictures[0].prompt, /attached image|brand logo/);
    assert.equal(await redPixels(image), 0);
});

test('a picture that comes back in another shape is still cut to the platform', async () => {
    world.picture = () => flat(1536, 1024, '#eeeeee').png().toBuffer();
    const images = await makeImages([post('LinkedIn', '16:9'), post('Instagram', '4:5'), post('Facebook', '1:1')], plan);
    assert.deepEqual(await Promise.all(images.map(({ image }) => sizeOf(image))), ['1600x900', '1080x1350', '1080x1080']);
});

test('a flaw gets one correction; if a flaw remains, the image is kept and marked low', async () => {
    let looks = 0;
    world.review = () => (looks++ ? 'none' : 'lettering');
    assert.equal((await makeImages(facebook, plan))[0].quality, 'ok');
    assert.equal(world.pictures.length, 2);
    assert.doesNotMatch(world.pictures[0].prompt, /Quality correction/);
    assert.match(world.pictures[1].prompt, /Quality correction for this render: Follow the text policy exactly.*Seen top left/);

    world.pictures.length = 0;
    world.review = () => 'artifact';
    const [low] = await makeImages(facebook, plan);
    assert.equal(low.quality, 'low');
    assert.ok(low.image);
    assert.equal(world.pictures.length, 2);

    let made = 0;
    world.picture = (call) => (made++ ? { status: 400 } : goodPicture(call));
    const [first] = await makeImages(facebook, plan);
    assert.equal(first.quality, 'low');
    assert.ok(first.image);
});

test('an image nobody could review is marked low; an unsure reviewer is not a flaw', async () => {
    world.review = () => null;
    assert.equal((await makeImages(facebook, plan))[0].quality, 'low');
    assert.equal(world.reviews.length, 2);
    assert.equal(world.pictures.length, 1);
    world.review = () => 'uncertain';
    assert.equal((await makeImages(facebook, plan))[0].quality, 'ok');
});

test('a passing problem is tried once more, a refusal is not, and one failure keeps the other images', async () => {
    for (const failure of [{ status: 500 }, { status: 429, headers: { 'retry-after': '1' } }, Buffer.from('not an image')]) {
        let made = 0;
        world.picture = (call) => (made++ ? goodPicture(call) : failure);
        assert.ok((await makeImages(facebook, plan))[0].image);
        assert.equal(made, 2);
    }
    world.pictures.length = 0;
    world.picture = (call) => (call.prompt.includes('Instagram post image') ? { status: 400 } : goodPicture(call));
    const [linkedin, instagram] = await makeImages([post('LinkedIn', '1:1'), post('Instagram', '1:1')], plan);
    assert.ok(linkedin.image);
    assert.equal(instagram.image, null);
    assert.equal(instagram.imageRequired, true);
    assert.match(instagram.error, /400/);
    assert.equal(world.pictures.length, 2);
});

test('headlines that fail the checks are written again; with none left the image model writes one', async () => {
    const line = (text) => ({ angle: 'pain', text, opens: 'the fix', cta: 'Check the weld' });
    const invented = [post('Facebook', '1:1', [line('Save 90 minutes every week'), line('Unlock your garden')])];
    world.ai = ({ kind }) => (kind === 'headline'
        ? { readerTruth: 'a', tension: 'b', sharpestDetail: 'c', headlines: Array.from({ length: 12 }, () => line('Wet clay found the weak weld')) }
        : { picks: [{ ...line('Wet clay found the weak weld'), reason: 'r' }] });
    assert.equal((await makeImages(invented, plan))[0].headline, 'Wet clay found the weak weld');
    assert.match(world.pictures[0].prompt, /exactly this headline: "Wet clay found the weak weld"/);
    world.ai = () => { throw new Error('down'); };
    const [own] = await makeImages(invented, plan);
    assert.equal(own.headline, null);
    assert.ok(own.image);
    assert.match(world.pictures[1].prompt, /Add one short headline based on the post hook/);
});

test('a model that cannot use the template is refused before anything is paid for', async () => {
    process.env.IMAGE_DEFAULT_MODEL = '@cf/black-forest-labs/flux-1-schnell';
    try {
        await assert.rejects(makeImages(facebook, plan), /cannot use a template image/);
    } finally {
        process.env.IMAGE_DEFAULT_MODEL = 'openai/gpt-image-2.5-flare';
    }
    assert.equal(world.pictures.length, 0);
});

test('template: real content decides, private data is removed, size is limited', async () => {
    const photo = await flat(3000, 1000, '#336699').withExif({ IFD0: { Make: 'SecretCamera' }, IFD3: { GPSLatitude: '1/1 2/1 3/1' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    assert.ok((await sharp(photo).metadata()).exif);
    const clean = await prepareTemplate(photo);
    const { format, width, height, exif } = await sharp(clean).metadata();
    assert.deepEqual([format, width, height, exif], ['png', 683, 2048, undefined]); // Turned upright.
    assert.equal(await sizeOf(await prepareTemplate(await flat(300, 200, '#336699').webp().toBuffer())), '300x200');

    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500"><rect width="500" height="500"/></svg>');
    const noise = await sharp({ create: { width: 800, height: 800, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 30 } } }).png().toBuffer();
    for (const [name, bytes] of Object.entries({
        svg, gif: await flat(300, 300, '#336699').gif().toBuffer(), text: Buffer.from('hello'), empty: Buffer.alloc(0),
        'cut short': noise.subarray(0, noise.length / 2), 'too heavy': Buffer.concat([noise, Buffer.alloc(5 * 1024 * 1024)]), 'too many pixels': await flat(6000, 6000, '#336699').png().toBuffer(),
    })) await assert.rejects(prepareTemplate(bytes), undefined, name);
});
