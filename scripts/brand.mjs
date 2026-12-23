// Builds one brand from a real website, to compare with KontentGro: npm run brand -- https://example.com
// Uses the AI and search keys from .env.local, so each run costs a little. Writes nothing to the database.
import { readHomepage } from '@/core/lib/brand/scrape.server';
import { writeBrief } from '@/lib/brand/auto-brief.server';
import { buildBrand } from '@/lib/brand/build-brand.server';
import { checkCategory } from '@/lib/brand/category-check.server';
import { saveFile } from '@/lib/storage.server';
import { trackUsage } from './usage.mjs';

const address = process.argv[2];
if (!address) {
    console.error('Usage: npm run brand -- https://example.com');
    process.exit(2);
}
const missing = ['MERGE_API_KEY', 'OPENROUTER_API_KEY', 'TAVILY_API_KEY'].filter((name) => !process.env[name]);
if (missing.length) {
    console.error(`Fill these in .env.local first: ${missing.join(', ')}`);
    process.exit(2);
}
const saveUsage = trackUsage('brand');
const homepage = await readHomepage(address);
const category = await checkCategory(homepage);
if (category.status === 'blocked') {
    console.info(`Refused: ${category.category}`);
    process.exit(0);
}
const { brand, logo, needsDescription } = await buildBrand(homepage, category);
const campaign = needsDescription ? null : await writeBrief(brand);
const folder = `check-${new URL(homepage.url).hostname}`;
const report = { category, needsDescription, brand, campaign };
await saveFile(folder, 'brand.json', JSON.stringify(report, null, 2));
if (logo) await saveFile(folder, 'logo.png', logo);
await saveUsage(folder);
console.info(JSON.stringify(report, null, 2));
console.info(`Saved in storage/${folder}${logo ? ' with logo.png' : '. No usable logo was found'}`);
