// Makes the 3 images for the posts from `npm run posts`: npm run images -- example.com [template image]
// Without a template the style is described in words. Costs a little for each run.
import fs from 'node:fs';
import path from 'node:path';
import { makeImages } from '@/lib/campaign/make-image.server';
import { prepareTemplate } from '@/lib/campaign/template-image.server';
import { saveFile } from '@/lib/storage.server';

const [host, templateFile] = process.argv.slice(2);
const folder = `check-${host}`;
const root = path.join(process.env.STORAGE_DIR || 'storage', folder);
if (!host || !fs.existsSync(path.join(root, 'posts.json')) || (templateFile && !fs.existsSync(templateFile))) {
    console.error('Usage: npm run brand, then npm run posts, then: npm run images -- example.com [template image]');
    process.exit(2);
}
const read = (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const { campaign, strategy, posts } = read('posts.json');
const logoFile = path.join(root, 'logo.png');
const started = Date.now();
const images = await makeImages(posts, { brand: read('brand.json').brand, campaign, strategy }, {
    template: templateFile ? await prepareTemplate(fs.readFileSync(templateFile)) : null,
    logo: fs.existsSync(logoFile) ? fs.readFileSync(logoFile) : null,
});
for (const [index, { image, aspectRatio, quality, headline, error }] of images.entries()) {
    const name = `image-${index + 1}-${posts[index].platform.toLowerCase()}.png`;
    if (image) await saveFile(folder, name, image);
    console.info(image ? `${name}: ${aspectRatio}, quality ${quality}, "${headline}"` : `${posts[index].platform}: no image (${error})`);
}
console.info(`Saved in storage/${folder} after ${Math.round((Date.now() - started) / 1000)} s`);
if (images.some(({ image }) => !image)) process.exitCode = 1;
