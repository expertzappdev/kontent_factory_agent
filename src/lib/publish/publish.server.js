import 'server-only';
import { postFailed, postLive, postUnsure, reconnect } from '@/lib/bot/messages';
import { tell } from '@/lib/bot/tell.server';
import { PUBLISH_LIMIT_MS, updatePosts } from '@/lib/campaign/posts.server';
import { db } from '@/lib/db';
import { publishToLinkedIn } from '@/lib/linkedin/linkedin.server';
import { createLogger } from '@/lib/logger';
import { postText } from '@/lib/publish/post-text';
import { PublishError } from '@/lib/publish/publish-error';
import { decrypt } from '@/lib/secrets.server';
import { readSavedFile } from '@/lib/storage.server';
import { sendTemplate, sendText } from '@/lib/whatsapp/client.server';

const logger = createLogger({ area: 'publish' });
const BATCH = 20;
const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 5 * 60_000;

/** One entry per platform. `send` posts, `disconnect` forgets a login that ended, unless the lead has logged in again since. */
const PLATFORMS = {
    LinkedIn: {
        async send(brandId, post) {
            const [[lead]] = await db.query('SELECT linkedin_member_urn, linkedin_token_enc, linkedin_token_expires_at FROM brands WHERE id = ? LIMIT 1', [brandId]);
            const reject = (message) => { throw Object.assign(new PublishError('reconnect', message), { login: lead?.linkedin_token_enc }); };
            if (!lead?.linkedin_token_enc || lead.linkedin_token_expires_at <= new Date()) reject('Not connected');
            let token;
            try {
                token = decrypt(lead.linkedin_token_enc);
            } catch (error) {
                reject(`Token not readable: ${error.message}`);
            }
            const image = post.image_path ? await readSavedFile(post.image_path).catch((error) => { throw new PublishError('refused', `Image not readable: ${error.message}`); }) : null;
            try {
                return await publishToLinkedIn({ token, urn: lead.linkedin_member_urn, text: postText(post.caption), image });
            } catch (error) {
                throw Object.assign(error, { login: lead.linkedin_token_enc });
            }
        },
        disconnect: (brandId, login) => db.query(
            `UPDATE brands SET linkedin_token_enc = NULL, linkedin_token_expires_at = NULL, linkedin_connected_at = NULL, updated_at = UTC_TIMESTAMP(6)
             WHERE id = ? AND linkedin_token_enc = ?`,
            [brandId, login],
        ),
    },
};

/** News about a post. Days later WhatsApp takes only an approved template, and we have one: for a post that is live. */
async function tellNews(brandId, text, url) {
    try {
        await tell(brandId, async (waId, { canChat, name }) => {
            if (canChat) await sendText(waId, text);
            else if (url) await sendTemplate(waId, 'post_live', 'en', [{ type: 'body', parameters: [name, url].map((value) => ({ type: 'text', text: value })) }]);
            else logger.warn('No template for this news, so the lead was not told', { brandId });
        });
    } catch (error) {
        logger.warn('News not sent', { brandId, error: error.message });
    }
}

/**
 * Takes the next due post. Only the run whose save succeeds has it, so two runs never send the same post. A post that is
 * still "publishing" after the limit was cut off, and nobody knows whether it is live: it is never sent again.
 */
async function takeNext(campaignId) {
    let next;
    let stuck;
    await updatePosts(campaignId, (posts) => {
        const now = Date.now();
        stuck = posts.filter(({ status, publish_started_at: started }) => status === 'publishing' && Date.parse(started) + PUBLISH_LIMIT_MS <= now);
        for (const post of stuck) Object.assign(post, { status: 'needs_check', error: 'The server stopped while this was being posted' });
        next = posts.find(({ status, scheduled_at: at }) => status === 'scheduled' && Date.parse(at) <= now);
        if (next) Object.assign(next, { status: 'publishing', publish_started_at: new Date(now).toISOString() });
        return Boolean(next || stuck.length);
    });
    return { next, stuck };
}

/** Writes down that the post is live. A failure here leaves it "publishing", so it ends as needs_check and not as a second post. */
async function recordLive({ campaignId, brandId }, post, { id, url }) {
    let posts;
    try {
        posts = await updatePosts(campaignId, (all) => {
            const mine = all.find(({ idx }) => idx === post.idx);
            Object.assign(mine, { status: 'published', platform_post_id: id, platform_post_url: url, published_at: new Date().toISOString() });
            delete mine.error;
        });
    } catch (error) {
        logger.error('A post is live but could not be saved', { brandId, idx: post.idx, postId: id, url, error: error.message });
        throw error;
    }
    const done = posts.every(({ status }) => ['published', 'failed'].includes(status));
    await db.query("UPDATE brands SET step = 'live', updated_at = UTC_TIMESTAMP(6) WHERE id = ?", [brandId]);
    await tellNews(brandId, postLive(post.platform, url, done), url);
    // Last, because a lead whose trial is completed gets no more messages.
    if (done) await db.query("UPDATE campaigns c JOIN brands b ON b.id = c.brand_id SET c.status = 'completed', b.status = 'completed', c.updated_at = UTC_TIMESTAMP(6), b.updated_at = UTC_TIMESTAMP(6) WHERE c.id = ? AND b.status = 'active'", [campaignId]);
}

async function recordProblem({ campaignId, brandId }, post, error) {
    const kind = error instanceof PublishError ? error.kind : 'unknown';
    const attempts = (post.publish_attempts || 0) + 1;
    const retry = kind === 'retry' && attempts < MAX_ATTEMPTS;
    logger.error('Post not published', { brandId, idx: post.idx, platform: post.platform, kind, attempts, error: error.message });
    if (kind === 'reconnect') await PLATFORMS[post.platform].disconnect(brandId, error.login);
    await updatePosts(campaignId, (posts) => {
        const mine = posts.find(({ idx }) => idx === post.idx);
        if (mine.status !== 'publishing' || mine.publish_started_at !== post.publish_started_at) return false;
        Object.assign(mine, { error: error.message.slice(0, 255), publish_attempts: attempts });
        if (kind === 'unknown') mine.status = 'needs_check';
        else if (retry) Object.assign(mine, { status: 'scheduled', scheduled_at: new Date(Date.now() + RETRY_AFTER_MS).toISOString() });
        else if (kind !== 'reconnect') mine.status = 'failed';
        else {
            // None of this platform's posts can go out until the lead logs in and chooses times again.
            for (const waiting of posts) {
                if (waiting !== mine && (waiting.platform !== post.platform || waiting.status !== 'scheduled')) continue;
                waiting.status = 'draft';
                delete waiting.scheduled_at;
            }
        }
        return true;
    });
    if (kind === 'reconnect') await tellNews(brandId, reconnect(post.platform));
    else if (kind === 'unknown') await tellNews(brandId, postUnsure(post.platform));
    else if (!retry) await tellNews(brandId, postFailed(post.platform));
}

/** Sends every due post of one campaign, one after another. Safe to call at any time and more than once. */
export async function publishCampaign(campaignId, brandId) {
    const ids = { campaignId, brandId };
    try {
        for (;;) {
            const { next, stuck } = await takeNext(campaignId);
            for (const post of stuck) {
                logger.error('Post needs a check', { brandId, idx: post.idx, platform: post.platform });
                await tellNews(brandId, postUnsure(post.platform));
            }
            if (!next) return;
            let live;
            try {
                live = await PLATFORMS[next.platform].send(brandId, next);
            } catch (error) {
                await recordProblem(ids, next, error);
                continue;
            }
            await recordLive(ids, next, live);
        }
    } catch (error) {
        logger.error('Publishing stopped', { brandId, error: error.message });
    }
}

/** For the cron: every campaign with a post that is due, or one that was cut off. */
export async function publishDue() {
    const [rows] = await db.query(
        `SELECT c.id, c.brand_id FROM campaigns c JOIN brands b ON b.id = c.brand_id
         WHERE c.next_publish_at <= UTC_TIMESTAMP(6) AND b.status = 'active' ORDER BY c.next_publish_at LIMIT ?`,
        [BATCH],
    );
    await Promise.all(rows.map(({ id, brand_id: brandId }) => publishCampaign(id, brandId)));
    return rows.length;
}
