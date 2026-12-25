import 'server-only';
import crypto from 'node:crypto';
import { handleMessage } from '@/lib/bot/bot.server';
import { ASK_ACTION, ASK_GOAL, ASK_OFFER } from '@/lib/bot/messages';
import { findWebsite, hostOf } from '@/lib/bot/website';
import { enabledPlatforms, mixOptions, singleOptions } from '@/lib/campaign/platforms';
import { templateList } from '@/lib/campaign/template-image.server';
import { db } from '@/lib/db';
import { missingWebsite, websiteExists } from '@/lib/funnel/exists.server';
import { collectReplies, webId } from '@/lib/funnel/web-lead.server';
import { fingerprint } from '@/lib/secrets.server';
import { trialEnd } from '@/lib/trial';

const ASKING = ['started', 'awaiting_website', 'awaiting_description', 'awaiting_goal', 'awaiting_offer', 'awaiting_action', 'awaiting_template', 'awaiting_platforms'];
const ANSWERS_PER_MINUTE = 20;
const STARTS_PER_ADDRESS = 2;
const DEFAULT_STARTS_PER_DAY = 50;

/** Something the visitor can put right. The message is shown on the page. */
export class FunnelError extends Error {}

/** How far the posts are, for the waiting screen. */
function progress({ posts_json: json }) {
    const posts = json ? JSON.parse(json).filter(({ status }) => status !== 'failed') : [];
    if (!posts.length) return 'plan';
    if (posts.some(({ caption }) => !caption)) return 'write';
    return posts.some((post) => !post.image_done) ? 'design' : 'check';
}

/** The buttons of a question: [{ id, title }]. */
function choicesOf(step, platforms) {
    const asked = { awaiting_goal: ASK_GOAL, awaiting_offer: ASK_OFFER, awaiting_action: ASK_ACTION }[step];
    if (asked) return asked.buttons;
    if (step !== 'awaiting_platforms') return [];
    return [...mixOptions(platforms), ...singleOptions(platforms).map(({ id, title }) => ({ id, title: `Only 1 post: ${title}` }))].map(({ id, title }) => ({ id, title }));
}

/** What the page shows a website lead right now, fresh from the database, or null when there is nothing to go on with. */
export async function loadFunnel(brandId) {
    const [[lead]] = await db.query(
        `SELECT b.step, b.status, b.website_url, b.template_image_path, b.created_at, c.status AS campaign_status, c.generation_attempts, c.posts_json
         FROM brands b LEFT JOIN campaigns c ON c.brand_id = b.id WHERE b.id = ? LIMIT 1`,
        [brandId],
    );
    if (!lead || !['active', 'completed'].includes(lead.status) || trialEnd(lead.created_at) <= new Date()) return null;
    if (lead.campaign_status === 'failed') return { step: 'failed' };
    const site = lead.website_url && hostOf(lead.website_url);
    if (lead.step === 'generating') return { step: 'generating', site, progress: progress(lead), slow: lead.generation_attempts > 0 };
    if (!ASKING.includes(lead.step)) return { step: 'ready' };
    const platforms = enabledPlatforms();
    const step = lead.step === 'started' ? 'awaiting_website' : lead.step;
    return { step, site, platforms, images: templateList(lead.template_image_path).length, choices: choicesOf(step, platforms) };
}

/** Counts the answer. False when this lead sends far more than a person can. */
async function countAnswer(brandId) {
    // rate_count is set first because it reads the old rate_window_start.
    await db.query(
        `UPDATE brands SET rate_count = IF(rate_window_start > UTC_TIMESTAMP(6) - INTERVAL 60 SECOND, rate_count + 1, 1),
           rate_window_start = IF(rate_window_start > UTC_TIMESTAMP(6) - INTERVAL 60 SECOND, rate_window_start, UTC_TIMESTAMP(6)), updated_at = UTC_TIMESTAMP(6) WHERE id = ?`,
        [brandId],
    );
    const [[lead]] = await db.query('SELECT wa_id, rate_count FROM brands WHERE id = ?', [brandId]);
    return lead.rate_count <= ANSWERS_PER_MINUTE && lead.wa_id;
}

/**
 * Gives the lead's answer to the bot, the same one as on WhatsApp, and returns the next screen, with the bot's words when
 * the answer could not be used. `later` gets the long work that nobody waits for.
 */
export async function answerFunnel(brandId, message, later) {
    const before = await loadFunnel(brandId);
    if (!before?.platforms) return { state: before };
    const waId = await countAnswer(brandId);
    if (!waId) throw new FunnelError('That was very quick. Please wait a minute and try again.');
    const url = before.step === 'awaiting_website' && message.type === 'text' ? findWebsite(message.text) : null;
    if (url && !await websiteExists(url)) return { state: before, notice: missingWebsite(url) };
    const long = [];
    const replies = await collectReplies(async () => {
        const waiting = [];
        await handleMessage({ brand: { id: brandId }, message: { ...message, waId } }, (run, { forReply } = {}) => (forReply ? waiting : long).push(run));
        for (const run of waiting) await run();
    });
    // Started only here, outside `collectReplies`, because nobody waits for what the bot says during this work.
    for (const run of long) later(run);
    const state = await loadFunnel(brandId);
    const moved = state?.step !== before.step || state.images !== before.images;
    return { state, ...(!moved && replies.length && { notice: replies.at(-1).replaceAll('*', '') }) };
}

/**
 * Creates the lead for this email address and returns its id. An address that was used before works only in the browser that
 * used it (`current`), because nobody has proved that it is theirs.
 */
export async function startLead({ email, address, current }) {
    const waId = webId(email);
    const [[known]] = await db.query('SELECT id FROM brands WHERE wa_id = ? LIMIT 1', [waId]);
    if (known?.id === current && current) return current;
    if (known) throw new FunnelError('This email address has already been used. To go on, open this page in the browser you started with.');

    // Every trial costs us money and an email address is easy to invent, so there are limits for each day.
    const origin = `ip:${fingerprint(address)}`;
    const [[{ total, here }]] = await db.query(
        "SELECT COUNT(*) AS total, COALESCE(SUM(last_message_id = ?), 0) AS here FROM brands WHERE entry_source = 'website' AND created_at > UTC_TIMESTAMP(6) - INTERVAL 1 DAY",
        [origin],
    );
    if (Number(here) >= STARTS_PER_ADDRESS || total >= Number(process.env.WEB_LEADS_PER_DAY || DEFAULT_STARTS_PER_DAY)) {
        throw new FunnelError("We can't start more free posts today. Please try again tomorrow.");
    }
    const id = crypto.randomUUID();
    try {
        // The email address is also the display name, because a LinkedIn login replaces `email`. A website lead has no messages, so `last_message_id` holds where it came from.
        await db.query(
            `INSERT INTO brands (id, wa_id, display_name, email, entry_source, last_message_id, created_at, updated_at) VALUES (?, ?, ?, ?, 'website', ?, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))`,
            [id, waId, email, email, origin],
        );
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new FunnelError('We are already working on this. Please wait a moment.');
        throw error;
    }
    return id;
}
