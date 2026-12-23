// The quality proof, without any AI call: npm run quality
// Reads every storage/check-<site> folder, prints the automatic score, time and cost, and writes storage/quality/ab.html.
// To compare with KontentGro, put its 3 posts for the same site in storage/kg-<site>/ as 1.txt, 1.png, 2.txt, 2.png, 3.txt, 3.png
// (LinkedIn, Instagram, Facebook). The page then shows both versions without names; ab-key.json says which is which.
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { extractKeyFacts, runLocalHeuristics } from '@/core/lib/ai/engine/core/post_processor_v3';
import { imageSizeChoices } from '@/core/lib/ai/image-text-rules';
import { captionProblem, forbiddenWordsIn } from '@/lib/campaign/write-post.server';
import { saveFile } from '@/lib/storage.server';

const SHAPES = { '1:1': 1, '4:5': 4 / 5, '16:9': 16 / 9 };
const bare = (text) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The word filter may swap a word or two of the hook, so four in five of its words must open the post. */
function startsWithHook(text, hook) {
    const words = bare(hook).split(' ');
    const opening = bare(text).split(' ').slice(0, words.length + 2);
    return words.filter((word) => opening.includes(word)).length >= words.length * 0.8;
}

/** KontentGro's own text score, plus the slips a person would point at. `facts` is everything the writer was given. */
export function checkPost({ platform, caption, hook }, brand, facts) {
    const { score, flags } = runLocalHeuristics(caption, platform.toLowerCase());
    const text = caption.normalize('NFKC');
    const known = extractKeyFacts(facts).metrics;
    const invented = extractKeyFacts(text).metrics.filter((number) => !known.includes(number));
    const banned = forbiddenWordsIn(caption, brand);
    const problems = [
        captionProblem(platform, caption),
        hook && !startsWithHook(text, hook) && 'the hook is not the first line',
        banned.length && `forbidden words: ${banned.join(', ')}`,
        invented.length && `numbers nobody gave us: ${invented.join(', ')}`,
    ].filter(Boolean);
    return { score, flags, problems };
}

/** Null when the picture has a shape its platform allows. */
export async function imageProblem(platform, file) {
    const { width, height } = await sharp(file).metadata();
    const fits = imageSizeChoices(platform).some((ratio) => Math.abs(width / height / SHAPES[ratio] - 1) < 0.02);
    return fits ? null : `wrong shape for ${platform}: ${width}x${height}`;
}

const escape = (text) => text.replace(/[&<>"]/g, (char) => `&#${char.codePointAt(0)};`);
// Inside the page, so no file name gives the side away.
const picture = async (file) => (fs.existsSync(file)
    ? `<img alt="" src="data:image/jpeg;base64,${(await sharp(file).resize(720, 720, { fit: 'inside' }).jpeg({ quality: 82 }).toBuffer()).toString('base64')}">` : '<p class="none">No image</p>');

/** Pairs in random left/right order. Without KontentGro's version a post is shown alone, to be read. */
export async function buildPage(posts) {
    const key = [];
    const rows = [];
    for (const [index, { site, platform, agent, kg }] of posts.entries()) {
        const sides = !kg ? ['agent'] : randomInt(2) ? ['agent', 'kg'] : ['kg', 'agent'];
        key.push({ pair: index + 1, site, platform, left: sides[0], right: sides[1] || null });
        const cards = await Promise.all(sides.map(async (side) => {
            const { caption, image } = { agent, kg }[side];
            return `<article>${await picture(image)}<p>${escape(caption)}</p></article>`;
        }));
        rows.push(`<h2>${index + 1}. ${escape(site)}, ${platform}</h2><div>${cards.join('')}</div>`);
    }
    const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Which post is better?</title>
<style>body{font:16px/1.5 system-ui;margin:24px auto;max-width:1040px;padding:0 16px}div{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:24px}article{border:1px solid #ccc;border-radius:8px;padding:16px}img{width:100%}p{white-space:pre-wrap}.none{color:#777}</style>
<h1>Which post is better?</h1><p>For each number, write down: left, right or equal.</p>${rows.join('')}</html>`;
    return { html, key };
}

async function report() {
    const root = process.env.STORAGE_DIR || 'storage';
    const sites = fs.existsSync(root) ? fs.readdirSync(root).filter((name) => name.startsWith('check-') && fs.existsSync(path.join(root, name, 'posts.json'))).map((name) => name.slice(6)) : [];
    if (!sites.length) {
        console.error('Nothing to check. Run npm run brand, npm run posts and npm run images for a few sites first.');
        process.exit(2);
    }
    const posts = [];
    let problemCount = 0;
    for (const site of sites) {
        const folder = path.join(root, `check-${site}`);
        const read = (name) => JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'));
        const { brand } = read('brand.json');
        const saved = read('posts.json');
        const facts = JSON.stringify([brand, saved.campaign, saved.strategy, saved.research]);
        console.info(`\n${site}`);
        for (const [index, post] of saved.posts.entries()) {
            const image = path.join(folder, `image-${index + 1}-${post.platform.toLowerCase()}.png`);
            const { score, flags, problems } = checkPost(post, brand, facts);
            if (fs.existsSync(image)) problems.push(...[await imageProblem(post.platform, image)].filter(Boolean));
            problemCount += problems.length;
            console.info(`  ${post.platform}: text ${score}/100, quality ${post.quality}, ${fs.existsSync(image) ? 'image' : 'no image'}${problems.length ? `\n    PROBLEM ${problems.join('\n    PROBLEM ')}` : ''}${flags.length ? `\n    note: ${flags.join('; ')}` : ''}`);
            const theirs = path.join(root, `kg-${site}`, String(index + 1));
            posts.push({ site, platform: post.platform, agent: { caption: post.caption, image }, kg: fs.existsSync(`${theirs}.txt`) ? { caption: fs.readFileSync(`${theirs}.txt`, 'utf8'), image: `${theirs}.png` } : null });
        }
        for (const step of ['brand', 'posts', 'images']) {
            if (!fs.existsSync(path.join(folder, `usage-${step}.json`))) continue;
            const { seconds, calls } = read(`usage-${step}.json`);
            const unknown = calls.filter(({ cost }) => cost === null).length;
            console.info(`  ${step}: ${seconds} s, ${calls.length} calls, $${calls.reduce((sum, { cost }) => sum + (cost || 0), 0).toFixed(3)}${unknown ? ` + ${unknown} calls with unknown cost` : ''}`);
        }
    }
    const { html, key } = await buildPage(posts);
    await saveFile('quality', 'ab.html', html);
    await saveFile('quality', 'ab-key.json', JSON.stringify(key, null, 2));
    const pairs = posts.filter(({ kg }) => kg).length;
    console.info(`\n${posts.length} posts, ${problemCount} problems. ${pairs} can be compared with KontentGro. Page: ${root}/quality/ab.html`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) await report();
