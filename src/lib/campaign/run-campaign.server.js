import 'server-only';
import { FAILED, preview, previewsDone, TAKING_LONGER } from '@/lib/bot/messages';
import { tell } from '@/lib/bot/tell.server';
import { buildBrand } from '@/lib/brand/build-brand.server';
import { visibleText } from '@/lib/brand/category-check.server';
import { makeImages } from '@/lib/campaign/make-image.server';
import { findUnsafe } from '@/lib/campaign/moderate.server';
import { planHooks, prepareCampaign } from '@/lib/campaign/plan.server';
import { matchImages } from '@/lib/campaign/platforms';
import { makePreview, uploadPreview } from '@/lib/campaign/preview.server';
import { templateList } from '@/lib/campaign/template-image.server';
import { writePosts } from '@/lib/campaign/write-post.server';
import { readHomepage } from '@/core/lib/brand/scrape.server';
import { db } from '@/lib/db';
import { shownPosts } from '@/lib/launch/schedule';
import { createLogger } from '@/lib/logger';
import { postText } from '@/lib/publish/post-text';
import { readSavedFile, saveFile } from '@/lib/storage.server';
import { sendButtons, sendText } from '@/lib/whatsapp/client.server';

const logger = createLogger({ area: 'run-campaign' });
/** A run renews its lease every minute. One that is this old belonged to a server that stopped. */
export const LEASE_MS = 5 * 60_000;
const HEARTBEAT_MS = 60_000;
export const MAX_ATTEMPTS = 2;

class LeaseLost extends Error {}
class LeadGone extends Error {}

/**
 * Takes the campaign for this run. `generation_started_at` is the lease: its time changes whenever it is renewed, and only
 * the run that knows the current value may write. Returns null when another run has it or there is nothing to do.
 */
async function take(brandId) {
    const token = new Date();
    const [{ affectedRows }] = await db.query(
        // A lease that is still set belonged to a run that died, which counts as an attempt.
        `UPDATE campaigns SET generation_attempts = generation_attempts + IF(generation_started_at IS NULL, 0, 1), generation_started_at = ?, updated_at = UTC_TIMESTAMP(6)
         WHERE brand_id = ? AND status IN ('preparing', 'generating') AND (generation_started_at IS NULL OR generation_started_at < ?)
           AND EXISTS (SELECT 1 FROM brands WHERE id = ? AND status = 'active' AND opted_out_at IS NULL)`,
        [token, brandId, new Date(token.getTime() - LEASE_MS), brandId],
    );
    if (!affectedRows) return null;
    const [[row]] = await db.query(
        `SELECT c.id, c.brand_id, c.platform_mix_json, c.brief_json, c.posts_json, c.generation_attempts,
           b.website_url, b.website_domain, b.industry, b.description, b.profile_json, b.logo_path, b.template_image_path
         FROM campaigns c JOIN brands b ON b.id = c.brand_id WHERE c.brand_id = ? LIMIT 1`,
        [brandId],
    );
    return { ...row, token, last: Promise.resolve() };
}

/** Everything that uses the lease goes one after another, because a renewal changes the value the next one needs. */
function inTurn(job, action) {
    const turn = job.last.then(action);
    job.last = turn.catch(() => {}); // The caller gets the error; the next one in line must still run.
    return turn;
}

/** Saves a finished step and renews the lease. */
const save = (job, fields = {}) => inTurn(job, async () => {
    const token = new Date(Math.max(Date.now(), job.token.getTime() + 1));
    const [{ affectedRows }] = await db.query(
        'UPDATE campaigns SET ?, updated_at = UTC_TIMESTAMP(6) WHERE id = ? AND generation_started_at = ?',
        [{ ...fields, generation_started_at: token }, job.id, job.token],
    );
    if (!affectedRows) throw new LeaseLost();
    job.token = token;
});

const release = (job, condition = '') => inTurn(job, async () => {
    const [{ affectedRows }] = await db.query(
        `UPDATE campaigns SET generation_started_at = NULL, updated_at = UTC_TIMESTAMP(6) WHERE id = ? AND generation_started_at = ? ${condition}`,
        [job.id, job.token],
    );
    return affectedRows > 0;
});

/** The brand profile and logo, from the website. Saved, so a retry does not pay for it again. */
async function loadBrand(job) {
    if (job.profile_json) return JSON.parse(job.profile_json);
    const homepage = await readHomepage(job.website_url);
    const { brand, logo, needsDescription } = await buildBrand(homepage, { industry: job.industry || '' });
    // Without facts the profile only guesses, so the lead's own line is used, or the few words on the page.
    if (needsDescription) brand.description = job.description || visibleText(homepage.html) || brand.description;
    // A page that did not open may be a typing mistake, and must not be printed in a post.
    if (!job.website_domain) brand.website_url = '';
    const logoPath = logo ? await saveFile(job.brand_id, 'logo.png', logo) : null;
    const profile = JSON.stringify(brand);
    await save(job);
    await db.query(
        'UPDATE brands SET name = ?, industry = ?, description = ?, profile_json = ?, logo_path = ?, updated_at = UTC_TIMESTAMP(6) WHERE id = ?',
        [brand.name, brand.industry, brand.description, profile, logoPath, job.brand_id],
    );
    Object.assign(job, { profile_json: profile, logo_path: logoPath });
    return brand;
}

const NO_ANSWERS = "JSON_EXTRACT(brief_json, '$.action') IS NULL"; // The last question the lead answers.
const NO_PLATFORMS = 'platform_mix_json IS NULL';

/**
 * Ends this run when the lead has not answered yet; their answer starts the next one. They may answer at this very moment.
 * Then the lease stays, and this run goes on with what they said.
 */
async function pause(job, missing) {
    if (await release(job, `AND ${missing}`)) return true;
    const [[row]] = await db.query(`SELECT brief_json, platform_mix_json FROM campaigns WHERE id = ? AND NOT (${missing})`, [job.id]);
    if (!row) throw new LeaseLost();
    Object.assign(job, row);
    return false;
}

/** Everything that does not need the lead's platforms: brand, research, brief and strategy. Null while questions are open. */
async function loadPlan(job) {
    const brand = await loadBrand(job);
    const answered = () => JSON.parse(job.brief_json || '{}');
    if (answered().action === undefined && await pause(job, NO_ANSWERS)) return null;
    // First only the lead's answers, later the finished plan as well.
    const { strategy, ...answers } = answered();
    if (strategy) return { brand, strategy, ...answers };
    const prepared = await prepareCampaign(brand, answers);
    // Posts get attempts of their own.
    await save(job, { brief_json: JSON.stringify({ ...answers, ...prepared }), generation_attempts: 0 });
    job.generation_attempts = 0;
    return { brand, ...prepared };
}

/** Writes the captions that are missing, each on its own, so one failure does not lose the others. */
async function writeCaptions(posts, plan) {
    await Promise.all(posts.filter(({ caption }) => !caption).map(async (post) => {
        try {
            const [{ caption, quality, imageText }] = await writePosts([{ type: post.platform, title: post.hook, day: post.day }], plan);
            Object.assign(post, { caption, quality, image_text: imageText });
        } catch (error) {
            post.error = error.message;
        }
    }));
}

async function addImages(job, posts, plan) {
    const missing = posts.filter((post) => post.caption && !post.image_done);
    if (!missing.length) return;
    // Matched over all posts, so a retry of one post gives it the same image again.
    const templates = matchImages(posts, templateList(job.template_image_path));
    const load = (saved) => (saved ? readSavedFile(saved) : null);
    const images = await makeImages(
        await Promise.all(missing.map(async (post) => ({
            platform: post.platform, hook: post.hook, caption: post.caption, imageText: post.image_text, template: await load(templates[posts.indexOf(post)]),
        }))), plan, { logo: await load(job.logo_path) },
    );
    for (const [index, { image, quality, aspectRatio, imageRequired, error }] of images.entries()) {
        const post = missing[index];
        if (!image && imageRequired) {
            post.error = `No image: ${error}`;
            continue;
        }
        // LinkedIn and Facebook posts can go out as text.
        if (!image || quality === 'low') post.quality = 'low';
        if (image) {
            post.image_path = await saveFile(job.brand_id, `post-${post.idx}.png`, image);
            post.preview_path = await saveFile(job.brand_id, `preview-${post.idx}.jpg`, await makePreview(image));
        }
        Object.assign(post, { image_size: aspectRatio, image_done: true });
    }
}

/** Nothing reaches the lead unchecked. An unsafe post loses its content, so the next attempt writes it again. */
async function moderate(posts) {
    await Promise.all(posts.filter((post) => post.image_done && !post.checked).map(async (post) => {
        try {
            const unsafe = await findUnsafe({ caption: post.caption, image: post.image_path && await readSavedFile(post.image_path) });
            if (!unsafe) {
                post.checked = true;
                return;
            }
            post.error = `Unsafe: ${unsafe}`;
            for (const field of ['caption', 'quality', 'image_text', 'image_path', 'preview_path', 'image_size', 'image_done']) delete post[field];
        } catch (error) {
            post.error = `Not checked: ${error.message}`;
        }
    }));
}

/** Makes the posts and returns the ones that are ready. Every step is saved, so a retry continues from there. */
async function makePosts(job, plan) {
    let posts = job.posts_json ? JSON.parse(job.posts_json) : null;
    if (!posts) {
        const hooks = await planHooks(plan, JSON.parse(job.platform_mix_json));
        posts = hooks.map(({ type, title, day }, index) => ({ idx: index + 1, platform: type, hook: title, day, status: 'draft' }));
    }
    for (const post of posts) delete post.error;
    const saveProgress = () => save(job, { posts_json: JSON.stringify(posts) });
    await saveProgress();
    await writeCaptions(posts, plan);
    await saveProgress();
    await addImages(job, posts, plan);
    await saveProgress();
    await moderate(posts);
    const broken = posts.filter(({ error }) => error);
    const lastAttempt = job.generation_attempts >= MAX_ATTEMPTS - 1;
    if (lastAttempt && broken.length < posts.length) for (const post of broken) post.status = 'failed';
    await saveProgress();
    for (const { platform, error } of broken) logger.warn('Post not ready', { platform, error });
    if (broken.length && (!lastAttempt || broken.length === posts.length)) throw new Error(`${broken.length} of ${posts.length} posts not ready. ${broken[0].error}`);
    return posts;
}

async function sendPreviews(job, posts) {
    const ready = shownPosts(posts);
    for (const [index, post] of ready.entries()) {
        if (post.preview_sent) continue;
        const { before, text, buttons } = preview(post, postText(post.caption, post.platform), index + 1, ready.length);
        const sent = await tell(job.brand_id, async (waId) => {
            const image = await uploadPreview(post);
            for (const part of before) await sendText(waId, part);
            await sendButtons(waId, text, buttons, image);
        });
        if (!sent) throw new LeadGone();
        post.preview_sent = true;
        await save(job, { posts_json: JSON.stringify(posts) });
    }
    const [{ affectedRows }] = await inTurn(job, () => db.query(
        `UPDATE campaigns c JOIN brands b ON b.id = c.brand_id
         SET c.status = 'ready', c.generated_at = UTC_TIMESTAMP(6), c.generation_started_at = NULL, c.error = NULL, c.updated_at = UTC_TIMESTAMP(6),
             b.step = 'preview_sent', b.updated_at = UTC_TIMESTAMP(6)
         WHERE c.id = ? AND c.generation_started_at = ?`,
        [job.id, job.token],
    ));
    if (!affectedRows) throw new LeaseLost();
    await tellQuietly(job, (waId) => sendText(waId, previewsDone(ready.length, posts.length)));
}

/** For a message that must not turn finished or failed work into something else when WhatsApp is down. */
async function tellQuietly(job, send) {
    try {
        await tell(job.brand_id, send);
    } catch (error) {
        logger.warn('Message not sent', { brandId: job.brand_id, error: error.message });
    }
}

/** One failed attempt leaves the campaign for the cron, which tries once more. After that the lead is told. */
async function recordFailure(job, error) {
    const attempts = job.generation_attempts + 1;
    const final = attempts >= MAX_ATTEMPTS;
    logger.error('Campaign attempt failed', { brandId: job.brand_id, attempts, error: error.message });
    const [{ affectedRows }] = await inTurn(job, () => db.query(
        `UPDATE campaigns SET generation_attempts = ?, status = IF(?, 'failed', status), error = ?, generation_started_at = NULL, updated_at = UTC_TIMESTAMP(6)
         WHERE id = ? AND generation_started_at = ?`,
        [Math.min(attempts, MAX_ATTEMPTS), final, error.message.slice(0, 255), job.id, job.token],
    ));
    if (!affectedRows) return 'lease_lost';
    if (final) await tellQuietly(job, (waId) => sendText(waId, FAILED));
    else if (job.platform_mix_json) await tellQuietly(job, (waId) => sendText(waId, TAKING_LONGER));
    return final ? 'failed' : 'retry_later';
}

/**
 * Does whatever is left to do for a lead's posts: prepare, then make and send them once the platforms are chosen. Safe to
 * call at any time and more than once; only one run works on a campaign. Returns what happened, for the logs and tests.
 */
export async function runCampaign(brandId) {
    const job = await take(brandId);
    if (!job) return 'nothing_to_do';
    const heartbeat = setInterval(() => save(job).catch((error) => logger.warn('Lease not renewed', { brandId, error: error.message || 'taken over' })), HEARTBEAT_MS);
    try {
        if (job.generation_attempts >= MAX_ATTEMPTS) throw new Error('The server stopped while the posts were being made');
        const plan = await loadPlan(job);
        if (!plan) return 'waiting_for_answers';
        if (!job.platform_mix_json && await pause(job, NO_PLATFORMS)) return 'waiting_for_platforms';
        const [[lead]] = await db.query('SELECT template_image_path FROM brands WHERE id = ?', [job.brand_id]);
        job.template_image_path = lead?.template_image_path;
        await sendPreviews(job, await makePosts(job, plan));
        return 'ready';
    } catch (error) {
        if (error instanceof LeaseLost) {
            logger.warn('Another run took over', { brandId });
            return 'lease_lost';
        }
        if (error instanceof LeadGone) {
            // They said STOP. If they come back, the cron finishes the job.
            await release(job);
            return 'lead_gone';
        }
        return await recordFailure(job, error);
    } finally {
        clearInterval(heartbeat);
    }
}

const BATCH = 5;
const RETRY_AFTER_MS = 4 * 60_000;

/** Finds campaigns that nobody is working on although something is left to do: a failed attempt, or a server that stopped. */
export async function resumeCampaigns() {
    const now = Date.now();
    const [rows] = await db.query(
        `SELECT c.brand_id FROM campaigns c JOIN brands b ON b.id = c.brand_id
         WHERE c.status IN ('preparing', 'generating')
           AND (c.status = 'generating' OR b.profile_json IS NULL OR (JSON_EXTRACT(c.brief_json, '$.action') IS NOT NULL AND JSON_EXTRACT(c.brief_json, '$.strategy') IS NULL))
           AND (c.generation_started_at < ? OR (c.generation_started_at IS NULL AND (c.generation_attempts = 0 OR c.updated_at < ?)))
           AND b.status = 'active' AND b.opted_out_at IS NULL AND b.step IN ('awaiting_goal', 'awaiting_offer', 'awaiting_action', 'awaiting_template', 'awaiting_platforms', 'generating')
         ORDER BY c.updated_at LIMIT ?`,
        [new Date(now - LEASE_MS), new Date(now - RETRY_AFTER_MS), BATCH],
    );
    return Promise.all(rows.map(({ brand_id: brandId }) => runCampaign(brandId)));
}
