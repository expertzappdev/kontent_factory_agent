import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';

const PREFIX = 'web:';
const answers = new AsyncLocalStorage();

/**
 * A lead from the website has this in `brands.wa_id` instead of a WhatsApp number, made from the email address. The column
 * is unique, so an email address gets one trial, just as a number does.
 */
export const webId = (email) => `${PREFIX}${crypto.createHash('sha256').update(email).digest('hex').slice(0, 28)}`;
export const isWebLead = (waId) => String(waId).startsWith(PREFIX);

/** Runs a part of the conversation and returns what the bot said to a website lead meanwhile, because the page shows it. */
export async function collectReplies(run) {
    const replies = [];
    await answers.run(replies, run);
    return replies;
}

/** Where a reply to a website lead goes, or undefined when nobody is waiting for one. Then the page shows the news by itself. */
export const openReplies = () => answers.getStore();
