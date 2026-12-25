import 'server-only';
import crypto from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { after } from 'next/server';
import { UnsafeUrlError } from '@/core/lib/utils/safe-fetch.server';
import { readHomepage } from '@/core/lib/brand/scrape.server';
import * as say from '@/lib/bot/messages';
import { answerReady } from '@/lib/bot/posting.server';
import { tell } from '@/lib/bot/tell.server';
import { findWebsite, hostOf, isBlockedHost, websiteKey } from '@/lib/bot/website';
import { checkCategory } from '@/lib/brand/category-check.server';
import { enabledPlatforms, imagePlatforms, mixOptions, singleOptions, TOTAL_POSTS } from '@/lib/campaign/platforms';
import { runCampaign } from '@/lib/campaign/run-campaign.server';
import { prepareTemplate, templateList } from '@/lib/campaign/template-image.server';
import { db } from '@/lib/db';
import { createLogger } from '@/lib/logger';
import { saveFile } from '@/lib/storage.server';
import { trialEnd } from '@/lib/trial';
import { downloadMedia, sendButtons, sendList, sendText } from '@/lib/whatsapp/client.server';

const logger = createLogger({ area: 'bot' });
const MIN_DESCRIPTION = 10;
const ALBUM_PAUSE_MS = 1500; // Pictures of one album arrive as messages of their own, and get one answer.
const DONE = /^\s*(?:done|next|ok|okay|continue|go on|that's all)[.!]?\s*$/i;
const SKIP = /^\s*(?:skip|no|none|no image|you decide|not sure)[.!]?\s*$/i;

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

/** Long work goes on after the message is answered. `forReply` marks work that ends with an answer, which the website waits for. A failure is logged and the lead is asked to try again. */
function inBackground(lead, background, work) {
    background(async () => {
        try {
            await work();
        } catch (error) {
            logger.error('Background work failed', { brandId: lead.id, error: error.message });
            await tellText(lead, say.TRY_LATER).catch((failure) => logger.warn('Reply failed', { brandId: lead.id, error: failure.message }));
        }
    }, { forReply: true });
}

const WEBSITE_STEPS = ['awaiting_website', 'awaiting_description'];

/** The website passed: ask what the posts are for, and read the website meanwhile. */
async function acceptWebsite(lead, from, fields, background) {
    await db.query(
        `INSERT INTO campaigns (id, brand_id, created_at, updated_at) VALUES (?, ?, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))
         ON DUPLICATE KEY UPDATE brand_id = VALUES(brand_id)`,
        [crypto.randomUUID(), lead.id],
    );
    if (!await move(lead, from, 'awaiting_goal', fields)) return;
    background(() => runCampaign(lead.id));
    await tellButtons(lead, say.ASK_GOAL);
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

// What the lead wants from the posts. `choices` turns a button into the answer the brief gets, and an empty one leaves it to the
// AI. A question with `max` also takes the lead's own words, up to that many characters.
const QUESTIONS = {
    awaiting_goal: { key: 'goal', ask: say.ASK_GOAL, next: 'awaiting_offer', choices: { 'goal:leads': 'Lead generation', 'goal:sales': 'Sales', 'goal:known': 'Brand awareness' } },
    awaiting_offer: { key: 'offer', ask: say.ASK_OFFER, next: 'awaiting_action', choices: { 'offer:skip': '' }, max: 300 },
    awaiting_action: { key: 'action', ask: say.ASK_ACTION, next: 'awaiting_template', choices: { 'action:visit': 'Visit our website', 'action:message': 'Message us', 'action:call': 'Book a call' }, max: 120 },
};

/** The lead's words on one line, without the marks that separate data in our prompts, and cut between two words. */
function ownWords(text, max) {
    const words = text.replace(/[<>\s]+/g, ' ').trim();
    return words.length <= max ? words : words.slice(0, max + 1).replace(/\s\S*$/, '').slice(0, max);
}

/** Saves the answer and the step in one statement, so the first answer counts. After the last one the campaign can be planned. */
async function saveAnswer(lead, { key, next }, answer, background) {
    const [{ affectedRows }] = await db.query(
        `UPDATE brands b JOIN campaigns c ON c.brand_id = b.id
         SET b.step = ?, b.updated_at = UTC_TIMESTAMP(6), c.brief_json = JSON_SET(COALESCE(c.brief_json, '{}'), ?, ?)
         WHERE b.id = ? AND b.step = ?`,
        [next, `$.${key}`, answer, lead.id, lead.step],
    );
    if (!affectedRows) return;
    if (!QUESTIONS[next]) background(() => runCampaign(lead.id));
    await tellButtons(lead, QUESTIONS[next]?.ask ?? say.askTemplates(imagePlatforms()));
}

async function answerQuestion(lead, message, background) {
    const question = QUESTIONS[lead.step];
    const { ask, choices, max } = question;
    const typed = message.type === 'text' ? message.text || '' : '';
    const button = message.buttonId || ask.buttons.find(({ title }) => title.toLowerCase() === typed.trim().toLowerCase())?.id;
    const answer = choices[button] ?? (max && SKIP.test(typed) ? '' : undefined);
    if (answer !== undefined) {
        await saveAnswer(lead, question, answer, background);
        return;
    }
    const words = max ? ownWords(typed, max) : '';
    if (!/[\p{L}\p{N}]{2}/u.test(words)) {
        await tellButtons(lead, ask);
        return;
    }
    inBackground(lead, background, async () => {
        const { status } = await checkCategory({ url: lead.website_url, about: words });
        if (status === 'allowed') await saveAnswer(lead, question, words, background);
        else await tellText(lead, status === 'blocked' ? say.ANSWER_REFUSED : say.TRY_LATER);
    });
}

/** The template question is answered. With one platform there is nothing left to choose. */
async function askPlatforms(lead, background) {
    if (!await move(lead, ['awaiting_template'], 'awaiting_platforms')) return;
    const platforms = enabledPlatforms();
    const [best] = mixOptions(platforms);
    if (platforms.length === 1) await chooseMix(lead, best.mix, background);
    else await tellButtons(lead, say.askPlatforms(best.mix, platforms));
}

const savedTemplates = async (lead) => {
    const [[row]] = await db.query('SELECT step, template_image_path FROM brands WHERE id = ?', [lead.id]);
    return { step: row?.step, saved: row?.template_image_path || '' };
};

/** Tells the lead which image comes next, or shows what was wrong with the last one. */
async function askNextTemplate(lead, question) {
    const { step, saved } = await savedTemplates(lead);
    if (step === 'awaiting_template') await tellButtons(lead, question(templateList(saved).length, imagePlatforms()));
}

async function takeTemplate(lead, message, background) {
    const name = `template-${String(message.timestamp || 0).padStart(10, '0')}-${Date.now()}-${message.mediaId}.png`;
    let template;
    try {
        // The website sends the picture itself, WhatsApp only its number.
        template = await prepareTemplate(message.file ?? (await downloadMedia(message.mediaId)).buffer);
    } catch (error) {
        logger.warn('Template not usable', { brandId: lead.id, error: error.message });
        await askNextTemplate(lead, say.badTemplate);
        return;
    }
    const path = await saveFile(lead.id, name, template);
    // Also when the lead tapped Done while this one was still downloading. The same message can come twice.
    const [{ affectedRows }] = await db.query(
        `UPDATE brands SET template_image_path = CONCAT_WS(',', template_image_path, ?), updated_at = UTC_TIMESTAMP(6)
         WHERE id = ? AND step IN ('awaiting_template', 'awaiting_platforms') AND INSTR(IFNULL(template_image_path, ''), ?) = 0
           AND (template_image_path IS NULL OR LENGTH(template_image_path) - LENGTH(REPLACE(template_image_path, ',', '')) < ?)`,
        [path, lead.id, `-${message.mediaId}.png`, TOTAL_POSTS - 1],
    );
    if (!affectedRows) return;
    if (templateList((await savedTemplates(lead)).saved).length >= TOTAL_POSTS) {
        await askPlatforms(lead, background);
        return;
    }
    inBackground(lead, background, async () => {
        await wait(ALBUM_PAUSE_MS);
        // Another picture came after this one, and answers for both.
        if ((await savedTemplates(lead)).saved.endsWith(path)) await askNextTemplate(lead, say.nextTemplate);
    });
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
    // More pictures than we asked for, or one that came after Done.
    if (message.type === 'image') return;
    const platforms = enabledPlatforms();
    const options = mixOptions(platforms);
    const chosen = message.buttonId === 'mix:ok' ? options[0] : [...options, ...singleOptions(platforms)].find(({ id }) => id === message.buttonId);
    if (chosen) {
        await chooseMix(lead, chosen.mix, background);
        return;
    }
    if (message.buttonId === 'mix:one') {
        await tellButtons(lead, say.choosePlatform(platforms));
        return;
    }
    const { text, button, rows } = say.choosePlatforms(options, platforms);
    await tell(lead.id, (waId) => sendList(waId, text, button, rows));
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
    awaiting_goal: answerQuestion,
    awaiting_offer: answerQuestion,
    awaiting_action: answerQuestion,
    async awaiting_template(lead, message, background) {
        if (message.type === 'image') await takeTemplate(lead, message, background);
        else if (message.buttonId) await askPlatforms(lead, background);
        else if (message.type !== 'text') await askNextTemplate(lead, say.badTemplate);
        // An "ok" before the first image only means that they are looking for one.
        else if (SKIP.test(message.text) || (DONE.test(message.text) && (await savedTemplates(lead)).saved)) await askPlatforms(lead, background);
        else await askNextTemplate(lead, (count, platforms) => (count ? say.nextTemplate(count, platforms) : say.askTemplates(platforms)));
    },
    awaiting_platforms: answerPlatforms,
    generating: (lead, message) => (message.type === 'image' ? undefined : tellText(lead, message.buttonId ? say.NEARLY_READY : say.STILL_CREATING)),
    preview_sent: answerReady,
    link_opened: answerReady,
    connected: answerReady,
    scheduled: answerReady,
    live: answerReady,
};
const BUTTON_STEPS = {
    goal: ['awaiting_goal'], offer: ['awaiting_offer'], action: ['awaiting_action'], template: ['awaiting_template'], mix: ['awaiting_platforms'],
    post: ['generating', 'preview_sent', 'link_opened', 'connected', 'scheduled', 'live'],
};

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
