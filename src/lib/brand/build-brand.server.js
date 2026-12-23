import 'server-only';
import { normalizePrimaryFont, normalizeVisualStyle } from '@/core/components/brand/brandFormConfig';
import { logoColors } from '@/core/lib/brand/logo-colors';
import { scrapeBrand } from '@/core/lib/brand/scrape.server';
import { mapScrapedDataToForm } from '@/core/lib/utils/brand-utils';
import { loadLogo } from '@/lib/brand/logo.server';

const NO_INDUSTRY = 'Others (Manual)';

/** White, black and grey come from the logo's background or lettering, not from the brand's palette. */
const isNeutral = (hex) => {
    const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
    return Math.max(...channels) - Math.min(...channels) < 24;
};

/**
 * KontentGro replaces the scraped colours with the two logo colours, and a person then corrects them. Nobody does that
 * here, so a colour wins over a neutral, and a logo without any colour leaves the scraped ones alone.
 */
async function brandColors(scraped, logo) {
    const found = logo ? (await logoColors(logo)).colors : [];
    const [primary, secondary = primary] = found.toSorted((a, b) => isNeutral(a) - isNeutral(b));
    if (!primary || isNeutral(primary)) return { ...scraped, accent: scraped.secondary };
    return { primary, secondary, accent: secondary };
}

/**
 * What a user gets in KontentGro after "fetch from website", the browser's own steps and Save: a row shaped like
 * KontentGro's `brands` table. `needsDescription` means the site told us nothing, so the lead must say what they do.
 */
export async function buildBrand(homepage, { industry = '' } = {}) {
    let scraped = await scrapeBrand(homepage);
    if (scraped._aiError && scraped.hasFacts) scraped = await scrapeBrand(homepage);
    const form = mapScrapedDataToForm(scraped);
    const logo = await loadLogo(scraped.logoCandidates);
    const colors = await brandColors(form.colors, logo);
    const { brand_voice, google_my_business, ...fields } = form;
    // This is a guess that can be a customer's logo. Only the checked `logo` may be used.
    delete fields.logo_url;
    return {
        needsDescription: !scraped.hasFacts,
        logo,
        brand: {
            ...fields,
            name: form.name.slice(0, 100),
            industry: (form.industry && form.industry !== NO_INDUSTRY ? form.industry : industry || 'General Business').slice(0, 120),
            description: form.description.slice(0, 2000),
            tones: brand_voice,
            gmb: google_my_business,
            colors: JSON.stringify(colors),
            font: normalizePrimaryFont(form.font),
            secondary_font: 'Inter',
            visual_style: normalizeVisualStyle(form.visual_style),
            language: 'English',
        },
    };
}
