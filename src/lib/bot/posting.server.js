import 'server-only';
import * as say from '@/lib/bot/messages';
import { tell } from '@/lib/bot/tell.server';
import { uploadPreview } from '@/lib/campaign/preview.server';
import { daysLeft, timesOn, zonesOf } from '@/lib/launch/chat-times';
import { loadLead } from '@/lib/launch/lead.server';
import { createLaunchLink } from '@/lib/launch/link.server';
import { saveSchedule } from '@/lib/launch/save-schedule.server';
import { ScheduleError, isOpen, shownPosts } from '@/lib/launch/schedule';
import { createLogger } from '@/lib/logger';
import { publishCampaign } from '@/lib/publish/publish.server';
import { WhatsAppApiError, sendButtons, sendLink, sendList, sendText } from '@/lib/whatsapp/client.server';

const logger = createLogger({ area: 'posting' });
const ASKS_LINK = /^\W*(?:new\s+)?link\W*$/i;

/** Sends a sentence, or { text } with `buttons`, with `rows` to choose from, or with a `url` to open. */
const reply = ({ id }, message) => tell(id, (waId) => {
    const { text = message, buttons, button, rows, url } = message;
    if (buttons) return sendButtons(waId, text, buttons);
    if (rows) return sendList(waId, text, button, rows);
    return url ? sendLink(waId, text, button, url) : sendText(waId, text);
});

/** The lead's time zone: the only one of their country, or the one they chose for an earlier post. */
const zoneOf = ({ waId, posts }) => (zonesOf(waId).length === 1 ? zonesOf(waId)[0] : posts.find(({ time_zone: zone }) => zone)?.time_zone);

const sendPosts = (lead) => reply(lead, say.myPosts(shownPosts(lead.posts), zoneOf(lead)));
const sendPage = async (lead, text) => reply(lead, { ...say.LAUNCH_LINK, ...(text && { text }), url: await createLaunchLink(lead.id) });
const askToConnect = async (lead, platform, post) => reply(lead, { ...say.connect(platform), url: await createLaunchLink(lead.id, { connect: platform, post }) });

/** One post with its picture and buttons, or with the link to connect its platform. The picture only helps to recognise it, so the card also goes out without it. */
const sendCard = (lead, post, intro) => tell(lead.id, async (waId) => {
    const place = shownPosts(lead.posts).findIndex(({ idx }) => idx === post.idx) + 1;
    const withoutPicture = (error) => logger.warn('Card without picture', { brandId: lead.id, error: error.message });
    const image = await uploadPreview(post).catch(withoutPicture);
    if (lead.connected.includes(post.platform)) {
        const { text, buttons } = say.postActions(post, place, zoneOf(lead), intro);
        return sendButtons(waId, text, buttons, image);
    }
    const { text, button } = say.connectFirst(post, place, intro);
    const url = await createLaunchLink(lead.id, { connect: post.platform, post: post.idx });
    try {
        return await sendLink(waId, text, button, url, image);
    } catch (error) {
        // Only when WhatsApp refused the message. After a lost answer a second one could arrive twice.
        if (!image || !(error instanceof WhatsAppApiError) || error.status !== 400) throw error;
        withoutPicture(error);
        return sendLink(waId, text, button, url);
    }
});

/**
 * Goes on with the next post when one is out or has a time, until every post has. A platform that is connected already comes first.
 * What the lead asked for is done by then, so a failure is only logged.
 */
async function sendNext(brandId, idx) {
    try {
        const lead = await loadLead(brandId);
        const posts = shownPosts(lead?.posts || []);
        const drafts = posts.filter(({ status }) => status === 'draft');
        // The login of this post ended, and the lead has just got a button for that.
        if (drafts.some((post) => post.idx === idx)) return;
        const next = drafts.find(({ platform }) => lead.connected.includes(platform)) || drafts[0];
        if (next) await sendCard(lead, next, say.NEXT_POST);
        else if (posts.some(({ status }) => status === 'scheduled')) await reply(lead, say.ALL_SET);
    } catch (error) {
        logger.warn('Next post not shown', { brandId, error: error.message });
    }
}

function askDay({ lead, post, place }, zone, text) {
    const known = zonesOf(lead.waId);
    if (!known.length) return sendPage(lead, say.CHOOSE_ON_PAGE);
    if (!zone) return reply(lead, say.askZone(post, known));
    const days = daysLeft(zone, Date.now(), lead.until.getTime());
    return reply(lead, days.length ? say.askDay(post, place, days, zone, text) : say.noTimesLeft(post));
}

/** Saves a time, or now when `at` is null. False when the post or the time is no longer free. */
async function save({ lead, post }, at, zone) {
    try {
        await saveSchedule(lead, [{ idx: post.idx, at }], zone);
        return true;
    } catch (error) {
        if (error instanceof ScheduleError) return false;
        throw error;
    }
}

/** A tap that came too late, for example the second one of a double tap: says how the post is now. */
async function answerLate({ lead, post, place }, zone) {
    const now = (await loadLead(lead.id))?.posts.find(({ idx }) => idx === post.idx);
    if (now && isOpen(now, Date.now())) return askDay({ lead, post, place }, zone, say.TIME_PASSED);
    return reply(lead, say.postState(now || post, place));
}

// What a button does: `post:<action>:<post>` and more after it. Times and zones travel in the button, so nothing is kept between two taps.
const ACTIONS = {
    open: ({ lead, post }) => sendCard(lead, post),
    async send(context) {
        const { lead, post, place, background } = context;
        if (!await save(context, null)) return answerLate(context, zoneOf(lead));
        // The cron sends the post when this reply fails.
        await reply(lead, say.postState({ ...post, status: 'publishing' }, place));
        return background(async () => {
            await publishCampaign(lead.campaignId, lead.id);
            await sendNext(lead.id, post.idx);
        });
    },
    plan: (context) => askDay(context, zoneOf(context.lead)),
    zone: (context, zone) => askDay(context, zone),
    day({ lead, post, place }, zone, day) {
        const times = /^\d{4}-\d\d-\d\d$/.test(day) ? timesOn(day, zone, Date.now(), lead.until.getTime()) : [];
        return times.length ? reply(lead, say.askTime(post, times, zone)) : askDay({ lead, post, place }, zone, say.TIME_PASSED);
    },
    async at(context, zone, seconds) {
        const { lead, post, place } = context;
        const time = /^\d{10}$/.test(seconds) ? new Date(seconds * 1000).toISOString() : '';
        if (!await save(context, time, zone)) return answerLate(context, zone);
        await reply(lead, say.scheduled(post, place, time, zone));
        // Not after a changed time: then the lead has seen the next post before.
        return post.status === 'draft' ? sendNext(lead.id, post.idx) : undefined;
    },
};
const NEEDS_ZONE = ['zone', 'day', 'at'];

/** The posts are made. The lead posts or schedules each one with the buttons; the word "link" opens the posting page instead. */
export async function answerReady({ id }, message, background) {
    const lead = await loadLead(id);
    if (!lead) return reply({ id }, say.TRY_LATER);
    const [, action, value, zone, ...rest] = (message.buttonId || '').split(':');
    if (action === 'page' || (message.type === 'text' && ASKS_LINK.test(message.text))) return sendPage(lead);
    if (action === 'connect' && lead.platforms.includes(value)) return askToConnect(lead, value);
    const posts = shownPosts(lead.posts);
    const post = posts.find(({ idx }) => String(idx) === value);
    if (!post || !Object.hasOwn(ACTIONS, action)) return sendPosts(lead);
    const context = { lead, post, place: posts.indexOf(post) + 1, background };
    if (!isOpen(post, Date.now())) return reply(lead, say.postState(post, context.place));
    if (!lead.connected.includes(post.platform)) return askToConnect(lead, post.platform, post.idx);
    if (NEEDS_ZONE.includes(action) && !zonesOf(lead.waId).includes(zone)) return askDay(context, zoneOf(lead));
    return ACTIONS[action](context, zone, ...rest);
}

/**
 * After a login: says in the chat which account is connected and shows the post the lead had tapped, or else every post that can
 * go out now. The login is saved, so a failure is only logged.
 */
export async function tellConnected(brandId, platforms, tapped) {
    try {
        const lead = await loadLead(brandId);
        const connected = platforms.filter((platform) => lead?.connected.includes(platform));
        if (!connected.length) return;
        const text = say.connected(connected.map((platform) => ({ platform, account: lead.accounts[platform] })));
        const waiting = shownPosts(lead.posts).filter((post) => connected.includes(post.platform) && isOpen(post, Date.now()));
        const cards = waiting.some(({ idx }) => idx === tapped) ? waiting.filter(({ idx }) => idx === tapped) : waiting;
        if (!cards.length) await reply(lead, text);
        for (const [index, post] of cards.entries()) await sendCard(lead, post, index === 0 && text);
    } catch (error) {
        logger.warn('Connected, but the lead was not told', { brandId, error: error.message });
    }
}
