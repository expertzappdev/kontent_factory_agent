// Makes the images for the posts from `npm run posts`: npm run images -- example.com [template image] [--only=Facebook] [--limit=3]
// Without a template the style is described in words. Each image costs about 5 US cents, and a correction is one more image,
// so --limit is the most that may be paid for.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { makeImages } from '@/lib/campaign/make-image.server';
import { prepareTemplate } from '@/lib/campaign/template-image.server';
import { saveFile } from '@/lib/storage.server';
import { limitImages, trackUsage } from './usage.mjs';

const { positionals: [host, templateFile], values: { only, limit } } = parseArgs({ allowPositionals: true, options: { only: { type: 'string' }, limit: { type: 'string', default: '3' } } });
const folder = `check-${host}`;
const root = path.join(process.env.STORAGE_DIR || 'storage', folder);
if (!host || !fs.existsSync(path.join(root, 'posts.json')) || (templateFile && !fs.existsSync(templateFile)) || !/^\d+$/.test(limit)) {
    console.error('Usage: npm run brand, then npm run posts, then: npm run images -- example.com [template image] [--only=Facebook] [--limit=3]');
    process.exit(2);
}
const read = (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const { campaign, strategy, posts } = read('posts.json');
// The number in the file name stays the post's own place.
const chosen = posts.map((post, index) => ({ post, index })).filter(({ post }) => !only || post.platform === only);
if (!chosen.length) throw new Error(`No ${only} post in posts.json`);
const logoFile = path.join(root, 'logo.png');
const started = Date.now();
const saveUsage = trackUsage('images');
limitImages(Number(limit));
const template = templateFile ? await prepareTemplate(fs.readFileSync(templateFile)) : null;
const images = await makeImages(chosen.map(({ post }) => ({ ...post, template })), { brand: read('brand.json').brand, campaign, strategy }, {
    logo: fs.existsSync(logoFile) ? fs.readFileSync(logoFile) : null,
});
for (const [place, { image, aspectRatio, quality, headline, error }] of images.entries()) {
    const { post, index } = chosen[place];
    const name = `image-${index + 1}-${post.platform.toLowerCase()}.png`;
    if (image) await saveFile(folder, name, image);
    console.info(image ? `${name}: ${aspectRatio}, quality ${quality}, "${headline}"` : `${post.platform}: no image (${error})`);
}
await saveUsage(folder);
console.info(`Saved in storage/${folder} after ${Math.round((Date.now() - started) / 1000)} s`);
if (images.some(({ image }) => !image)) process.exitCode = 1;
