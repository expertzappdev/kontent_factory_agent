// Writes the 3 posts for a brand made with `npm run brand`: npm run posts -- example.com 1 1 1
// The numbers are how many posts for LinkedIn, Instagram and Facebook. Costs a little for each run.
import fs from 'node:fs';
import path from 'node:path';
import { PLATFORMS } from '@/lib/campaign/platforms';
import { planHooks, prepareCampaign } from '@/lib/campaign/plan.server';
import { writePosts } from '@/lib/campaign/write-post.server';
import { saveFile } from '@/lib/storage.server';
import { trackUsage } from './usage.mjs';

const [host, ...counts] = process.argv.slice(2);
const folder = `check-${host}`;
const brandFile = path.join(process.env.STORAGE_DIR || 'storage', folder, 'brand.json');
if (!host || !fs.existsSync(brandFile)) {
    console.error('Usage: npm run brand -- https://example.com, then: npm run posts -- example.com 1 1 1');
    process.exit(2);
}
const { brand } = JSON.parse(fs.readFileSync(brandFile, 'utf8'));
const mix = PLATFORMS.map((platform, index) => ({ platform, count: Number(counts[index] ?? 1) }));
const started = Date.now();
const saveUsage = trackUsage('posts');
const plan = { brand, ...await prepareCampaign(brand) };
const posts = await writePosts(await planHooks(plan, mix), plan);
await saveFile(folder, 'posts.json', JSON.stringify({ campaign: plan.campaign, strategy: plan.strategy, research: plan.research, posts }, null, 2));
await saveUsage(folder);
for (const { platform, quality, score, caption } of posts) console.info(`\n===== ${platform} (quality ${quality}, score ${score}) =====\n${caption}`);
console.info(`\nSaved in storage/${folder}/posts.json after ${Math.round((Date.now() - started) / 1000)} s`);
