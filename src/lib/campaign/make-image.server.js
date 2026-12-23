import 'server-only';
import { setTimeout as wait } from 'node:timers/promises';
import config from '@/core/core-config.json' with { type: 'json' };
import { getProviderImageSize, resolveImageModel, supportsImageReference } from '@/core/lib/ai/adapters/image/MergeImageAdapter';
import { artworkCorrections, buildImagePrompt, buildImagePromptInput, checkFinishedArtwork, finishProviderImage, prepareImageRender } from '@/core/lib/ai/image-generation.server';
import { buildHeadlineBrief, selectHeadlines, suggestHeadlines } from '@/core/lib/ai/image-headlines.server';
import { pickImageSize } from '@/core/lib/ai/image-text-rules';
import { classifyProviderError, retryDelaySeconds } from '@/core/lib/jobs/image-job-policy';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ area: 'make-image' });
const RENDER_TIMEOUT_MS = 180_000;
const MAX_WAIT_SECONDS = 60;

// KontentGro's image code reads these from the environment. The snapshot holds its production values.
for (const name of ['IMAGE_DEFAULT_MODEL', 'IMAGE_DEFAULT_QUALITY', 'IMAGE_DEFAULT_STYLE', 'IMAGE_REVIEW_MODEL']) {
    if (!process.env[name] && config.env[name]) process.env[name] = config.env[name];
}

/** The headline for each post's image: the writer's best one that passes KontentGro's checks, else its headline writer. */
async function chooseHeadlines(posts, { brand, campaign }) {
    const choices = posts.map(({ platform, hook, caption, imageText }) => {
        const input = buildImagePromptInput({ contentItem: { title: hook, content: caption, type: platform }, brand, campaign, generation: {} });
        return { input, content: caption, headline: selectHeadlines(imageText?.headlines, { input, content: caption })[0]?.text };
    });
    const written = choices.map(({ headline }) => headline).filter(Boolean);
    return Promise.all(choices.map(async ({ input, content, headline }) => {
        if (headline) return headline;
        const brief = buildHeadlineBrief({ input, brand, campaign, content });
        // Without a suggestion the image model writes the headline from the hook, as in KontentGro.
        return (await suggestHeadlines(brief, { input, content, usedInCampaign: written })).options[0]?.text;
    }));
}

/** One finished image: the model's picture, cut to the platform's size, with the real logo on it. */
async function render(prompt, { template, logo }) {
    const { gateway, generate, renderPrompt } = prepareImageRender(prompt, { referenceImage: template });
    for (let attempt = 1; ; attempt += 1) {
        const started = Date.now();
        try {
            const response = await generate(AbortSignal.timeout(RENDER_TIMEOUT_MS));
            logger.info('Image made', { model: prompt.model, attempt, cost: response.cost ?? null, duration_ms: Date.now() - started });
            const artwork = await finishProviderImage(response.data?.[0], {
                platform: prompt.platform, brandingMetadata: prompt.brandingMetadata, gateway, logo, signal: AbortSignal.timeout(30_000),
            });
            return { artwork, renderPrompt };
        } catch (error) {
            const kind = classifyProviderError(error);
            logger.warn('Image attempt failed', { attempt, kind, status: error.status ?? null, error: error.message.slice(0, 200) });
            // 'failed' is a refusal, such as a blocked prompt or no credit. Asking again gives the same answer.
            if (kind === 'failed' || attempt === 2) throw error;
            await wait(1000 * (kind === 'rate_limited' ? Math.min(MAX_WAIT_SECONDS, retryDelaySeconds(error, attempt)) : 1));
        }
    }
}

/** What the AI reviewer found: a key of artworkCorrections, 'none', 'uncertain', or 'unavailable' when it did not answer twice. */
async function review({ artwork, renderPrompt }, { brandingMetadata }, logo) {
    let result;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
        result = await checkFinishedArtwork({
            artwork, brief: renderPrompt, reference: null, logoApplied: Boolean(logo),
            headline: brandingMetadata.rendered_text, headlineMode: brandingMetadata.text_mode,
        }, undefined, Date.now() + 60_000, new AbortController().signal);
        if (result.issue !== 'unavailable') break;
    }
    return result;
}

/** Makes and reviews one image. A flaw gets one correction; if a flaw remains, the image is kept and marked low. */
async function makeImage(prompt, assets) {
    let picture = await render(prompt, assets);
    let { issue, evidence } = await review(picture, prompt, assets.logo);
    if (Object.hasOwn(artworkCorrections, issue)) {
        logger.warn('Image has a flaw, making it again', { issue, evidence });
        try {
            const corrected = { ...prompt, qualityCorrection: issue, qualityCorrectionEvidence: evidence };
            picture = await render(corrected, assets);
            ({ issue, evidence } = await review(picture, corrected, assets.logo));
        } catch (error) {
            logger.warn('Correction failed, the first image is kept', { error: error.message.slice(0, 200) });
        }
    }
    const good = ['none', 'uncertain'].includes(issue);
    if (!good) logger.warn('Image kept with quality low', { issue, evidence });
    return { image: picture.artwork, quality: good ? 'ok' : 'low' };
}

/**
 * The images for the posts from writePosts, side by side and in the same order. A post's `template` comes from
 * prepareTemplate and `logo` from the brand; both can be missing. A post whose image fails gets `image: null` and the error, so the other
 * images are not lost. `imageRequired` says whether that post can go out without one.
 */
export async function makeImages(posts, plan, { logo = null } = {}) {
    const model = resolveImageModel();
    // The others ignore the lead's template or cannot write a headline, such as the FLUX model KontentGro uses in development.
    if (!supportsImageReference(model)) throw new Error(`IMAGE_DEFAULT_MODEL ${model} cannot use a template image`);
    const { brand } = plan;
    // KontentGro keeps the strategy on the campaign row.
    const campaign = { ...plan.campaign, strategy_brief: plan.strategy };
    const headlines = await chooseHeadlines(posts, { brand, campaign });
    return Promise.all(posts.map(async ({ platform, hook, caption, imageText, template = null }, index) => {
        const aspectRatio = pickImageSize(platform, imageText?.aspectRatio);
        const base = { headline: headlines[index] || null, aspectRatio, imageRequired: platform === 'Instagram' };
        try {
            const input = buildImagePromptInput({
                contentItem: { title: hook, content: caption, type: platform }, brand, campaign,
                generation: {
                    aspectRatio, textMode: 'auto', headline: headlines[index], includeBrandLogo: Boolean(logo),
                    ...(template && { referenceAssetId: 'template', referenceMode: 'style' }),
                },
            });
            const prompt = { ...buildImagePrompt(input), model, platform: aspectRatio, size: getProviderImageSize(model, aspectRatio) };
            return { ...base, ...await makeImage(prompt, { template, logo }) };
        } catch (error) {
            logger.error('Image failed', { platform, error: error.message.slice(0, 200) });
            return { ...base, image: null, quality: null, error: error.message };
        }
    }));
}
