import 'server-only';
import crypto from 'node:crypto';
import { after } from 'next/server';
import { UnsafeUrlError } from '@/core/lib/utils/safe-fetch.server';
import { readHomepage } from '@/core/lib/brand/scrape.server';
import * as say from '@/lib/bot/messages';
import { tell } from '@/lib/bot/tell.server';
import { findWebsite, hostOf, isBlockedHost, websiteKey } from '@/lib/bot/website';
import { checkCategory } from '@/lib/brand/category-check.server';
import { enabledPlatforms, mixOptions } from '@/lib/campaign/platforms';
import { runCampaign } from '@/lib/campaign/run-campaign.server';
import { prepareTemplate } from '@/lib/campaign/template-image.server';
import { db } from '@/lib/db';
import { createLogger } from '@/lib/logger';
import { createLaunchLink } from '@/lib/launch/link.server';
import { saveFile } from '@/lib/storage.server';
import { trialEnd } from '@/lib/trial';
import { downloadMedia, sendButtons, sendLink, sendList, sendText } from '@/lib/whatsapp/client.server';

const logger = createLogger({ area: 'bot' });
const MIN_DESCRIPTION = 10;
const ASKS_LINK = /^\W*(?:new\s+)?link\W*$/i;
const SKIP = /^\s*(?:skip|no|none|no image)[.!]?\s*$/i;

const tellText = (lead, text) => tell(lead.id, (waId) => sendText(waId, text));
const tellButtons = (lead, { text, buttons }) => tell(lead.id, (waId) => sendButtons(waId, text, buttons));

/**
 * Moves the lead to the next step, only if they are still on one of the `from` steps. False means another message got there
 * first, and then the caller stays silent. This is what makes double taps, repeats and late messages harmless.
 */
async function move(lead, from, step, fields = {}) {
    const [{ affectedRows }] = await db.query(
        'UPDATE brands SET ?, updated_at = UTC_TIMESTAMP(6) WHERE id = ? AND step IN (?)',
        [{ ...fields, step }, lead.id, from],
    );
    return affectedRows > 0;
}

/** Long work goes on after the message is answered. A failure is logged and the lead is asked to try again. */
function inBackground(lead, background, work) {
    background(async () => {
        try {
            await work();
        } catch (error) {
            logger.error('Background work failed', { brandId: lead.id, error: error.message });
            await tellText(lead, say.TRY_LATER).catch((failure) => logger.warn('Reply failed', { brandId: lead.id, error: failure.message }));
        }
    });
}

const WEBSITE_STEPS = ['awaiting_website', 'awaiting_description'];

/** The website passed: ask for the template, and prepare the campaign while the lead looks for one. */
async function acceptWebsite(lead, from, fields, background) {
    await db.query(
        `INSERT INTO campaigns (id, brand_id, created_at, updated_at) VALUES (?, ?, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))
         ON DUPLICATE KEY UPDATE brand_id = VALUES(brand_id)`,
        [crypto.randomUUID(), lead.id],
    );
    if (!await move(lead, from, 'awaiting_template', fields)) return;
    background(() => runCampaign(lead.id));
    await tellButtons(lead, say.ASK_TEMPLATE);
}

async function checkWebsite(lead, url, background) {
    const domain = websiteKey(url);
    if (!domain) return tellText(lead, say.NEED_PAGE);
    if (isBlockedHost(url)) return tellText(lead, say.WEBSITE_REFUSED);
    const [used] = await db.query('SELECT id FROM brands WHERE website_domain = ? AND id <> ? LIMIT 1', [domain, lead.id]);
    if (used.length) return tellText(lead, say.WEBSITE_USED);

    await tellText(lead, say.checking(hostOf(url)));
    let homepage;
    try {
        homepage = await readHomepage(url);
    } catch (error) {
        if (error instanceof UnsafeUrlError) return tellText(lead, say.BAD_LINK);
        throw error;
    }
    const { status, category, industry } = await checkCategory(homepage);
    // A page that did not open may be a typing mistake, and must not use up someone else's website.
    const site = { website_url: url, website_domain: homepage.html || homepage.isSocial ? domain : null, description: null };
    try {
        if (status === 'allowed') return await acceptWebsite(lead, WEBSITE_STEPS, { ...site, industry: industry.slice(0, 120), block_reason: null }, background);
        if (status === 'no_text') {
            if (await move(lead, WEBSITE_STEPS, 'awaiting_description', site)) await tellText(lead, say.askDescription(hostOf(url)));
            return undefined;
        }
    } catch (error) {
        // Two leads sent the same website at the same moment; the database lets only one of them have it.
        if (error.code === 'ER_DUP_ENTRY') return tellText(lead, say.WEBSITE_USED);
        throw error;
    }
    if (status !== 'blocked') return tellText(lead, say.TRY_LATER);
    await db.query('UPDATE brands SET block_reason = ?, updated_at = UTC_TIMESTAMP(6) WHERE id = ?', [`category:${category}`, lead.id]);
    return tellText(lead, say.WEBSITE_REFUSED);
}

async function checkDescription(lead, about, background) {
    const { status, category, industry } = await checkCategory({ url: lead.website_url, about });
    if (status === 'allowed') return acceptWebsite(lead, ['awaiting_description'], { description: about, industry: industry.slice(0, 120), block_reason: null }, background);
    if (status !== 'blocked') return tellText(lead, say.TRY_LATER);
    await db.query('UPDATE brands SET block_reason = ?, updated_at = UTC_TIMESTAMP(6) WHERE id = ?', [`category:${category}`, lead.id]);
    return tellText(lead, say.DESCRIPTION_REFUSED);
}

/** The template question is answered. With one platform there is nothing left to choose. */
async function askPlatforms(lead, fields, background) {
    if (!await move(lead, ['awaiting_template'], 'awaiting_platforms', fields)) return;
    const platforms = enabledPlatforms();
    const [best] = mixOptions(platforms);
    if (platforms.length === 1) await chooseMix(lead, best.mix, background);
    else await tellButtons(lead, say.askPlatforms(best.mix, platforms));
}

async function takeTemplate(lead, message, background) {
    let template;
    try {
        const { buffer } = await downloadMedia(message.mediaId);
        template = await prepareTemplate(buffer);
    } catch (error) {
        logger.warn('Template not usable', { brandId: lead.id, error: error.message });
        await tellButtons(lead, say.BAD_TEMPLATE);
        return;
    }
    // Named after the message's picture, so a second picture of an album cannot replace the chosen one.
    await askPlatforms(lead, { template_image_path: await saveFile(lead.id, `template-${message.mediaId}.png`, template) }, background);
}

/** Saves the choice and the step in one statement, so the first tap counts and the posts can start only once. */
async function chooseMix(lead, mix, background) {
    const [{ affectedRows }] = await db.query(
        `UPDATE brands b JOIN campaigns c ON c.brand_id = b.id
         SET b.step = 'generating', b.updated_at = UTC_TIMESTAMP(6), c.platform_mix_json = ?, c.status = IF(c.status = 'preparing', 'generating', c.status), c.updated_at = UTC_TIMESTAMP(6)
         WHERE b.id = ? AND b.step = 'awaiting_platforms'`,
        [JSON.stringify(mix), lead.id],
    );
    if (!affectedRows) return;
    background(() => runCampaign(lead.id));
    await tellText(lead, say.creating(mix));
}

async function answerPlatforms(lead, message, background) {
    // More pictures of an album. The first one became the template.
    if (message.type === 'image') return;
    const platforms = enabledPlatforms();
    const options = mixOptions(platforms);
    const chosen = message.buttonId === 'mix:ok' ? options[0] : options.find(({ id }) => id === message.buttonId);
    if (chosen) {
        await chooseMix(lead, chosen.mix, background);
        return;
    }
    const { text, button, rows } = say.choosePlatforms(options, platforms);
    await tell(lead.id, (waId) => sendList(waId, text, button, rows));
}

/** The posts are made: the lead gets a link to the page where they are posted, as often as they ask. */
async function answerReady(lead, message) {
    if (message.buttonId === 'post:now' || (message.type === 'text' && ASKS_LINK.test(message.text))) {
        const url = await createLaunchLink(lead.id);
        await tell(lead.id, (waId) => sendLink(waId, say.LAUNCH_LINK.text, say.LAUNCH_LINK.button, url));
        return;
    }
    await tellButtons(lead, ['scheduled', 'live'].includes(lead.step) ? say.POSTS_PLANNED : say.PREVIEWS_SENT);
}

const steps = {
    async started(lead, message, background) {
        if (!await move(lead, ['started'], 'awaiting_website')) return;
        if (findWebsite(message.text)) await steps.awaiting_website(lead, message, background);
        else await tellText(lead, say.welcome(lead.entry_source));
    },
    async awaiting_website(lead, message, background) {
        const url = findWebsite(message.text);
        if (url) inBackground(lead, background, () => checkWebsite(lead, url, background));
        else await tellText(lead, say.ASK_WEBSITE);
    },
    async awaiting_description(lead, message, background) {
        if (findWebsite(message.text)) return steps.awaiting_website(lead, message, background);
        const about = message.type === 'text' ? message.text?.trim() || '' : '';
        if (about.length < MIN_DESCRIPTION) return tellText(lead, say.DESCRIPTION_SHORT);
        return inBackground(lead, background, () => checkDescription(lead, about, background));
    },
    async awaiting_template(lead, message, background) {
        if (message.type === 'image') await takeTemplate(lead, message, background);
        else if (message.buttonId === 'template:skip' || (message.type === 'text' && SKIP.test(message.text))) await askPlatforms(lead, {}, background);
        else await tellButtons(lead, message.type === 'text' ? say.ASK_TEMPLATE : say.BAD_TEMPLATE);
    },
    awaiting_platforms: answerPlatforms,
    generating: (lead, message) => (message.type === 'image' ? undefined : tellText(lead, say.STILL_CREATING)),
    preview_sent: answerReady,
    link_opened: answerReady,
    connected: answerReady,
    scheduled: answerReady,
    live: answerReady,
};
const BUTTON_STEPS = { template: ['awaiting_template'], mix: ['awaiting_platforms'], post: ['preview_sent', 'link_opened', 'connected', 'scheduled', 'live'] };

/** Answers one message from a lead. `background` runs work after the reply; in the app it is Next's `after`. */
export async function handleMessage({ brand, message }, background = after) {
    const [[lead]] = await db.query(
        `SELECT b.id, b.step, b.status, b.created_at, b.entry_source, b.website_url, c.status AS campaign_status
         FROM brands b LEFT JOIN campaigns c ON c.brand_id = b.id WHERE b.id = ? LIMIT 1`,
        [brand.id],
    );
    // A button from an earlier question, tapped again or late.
    if (message.buttonId && !BUTTON_STEPS[message.buttonId.split(':')[0]]?.includes(lead.step)) return;
    if (lead.status !== 'active') {
        // `tell` is silent for a lead that is not active, and this one still deserves an answer.
        await sendText(message.waId, say.TRIAL_USED);
        return;
    }
    if (trialEnd(lead.created_at) <= new Date()) await tellText(lead, say.TRIAL_USED);
    else if (lead.campaign_status === 'failed') await tellText(lead, say.FAILED);
    else await steps[lead.step](lead, message, background);
}
