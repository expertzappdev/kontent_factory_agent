import 'server-only';
import { mixText } from '@/lib/campaign/platforms';
import { db } from '@/lib/db';
import { isWebLead } from '@/lib/funnel/web-lead.server';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ area: 'notion' });
const API = 'https://api.notion.com/v1';
const TIMEOUT_MS = 15_000;
const BATCH = 50;
const PAUSE_MS = 350; // Notion allows about 3 requests a second.
const MAX_TEXT = 2000;

class NotionError extends Error {
    constructor(status, message) {
        super(`${status} ${message}`);
        this.status = status;
    }
}

async function notion(method, path, body) {
    const response = await fetch(`${API}/${path}`, {
        method,
        headers: { Authorization: `Bearer ${process.env.NOTION_TOKEN}`, 'Notion-Version': '2025-09-03', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new NotionError(response.status, data.message || '');
    return data;
}

const text = (value) => ({ rich_text: value ? [{ text: { content: String(value).slice(0, MAX_TEXT) } }] : [] });
const select = (name) => ({ select: name ? { name } : null });
const date = (value) => ({ date: value ? { start: value } : null });

const STAGES = {
    started: 'Started', awaiting_website: 'Started', awaiting_description: 'Website shared',
    awaiting_goal: 'Website shared', awaiting_offer: 'Website shared', awaiting_action: 'Website shared', awaiting_template: 'Website shared', awaiting_platforms: 'Website shared', generating: 'Website shared',
    preview_sent: 'Creatives delivered', link_opened: 'Link opened', connected: 'Connected', scheduled: 'Scheduled', live: 'Live',
};
const STATUSES = { active: 'Active', completed: 'Completed', blocked: 'Blocked', abandoned: 'Abandoned', cleaned: 'Cleaned up' };
/** ctwa_ad is "Ad", landing_page is "Landing page". A new gate gets its own option in Notion by itself. */
const sourceName = (source) => (source === 'ctwa_ad' ? 'Ad' : `${source[0].toUpperCase()}${source.slice(1)}`.replaceAll('_', ' '));

/** What the team should look at, in words. */
function reason(lead, posts) {
    const troubles = posts.filter(({ status }) => ['failed', 'needs_check'].includes(status))
        .map(({ idx, platform, status, error }) => `Post ${idx} (${platform}) ${status === 'failed' ? 'failed' : 'needs a check'}${error ? `: ${error}` : ''}`);
    return [lead.block_reason, lead.opted_out_at && 'Said STOP', lead.campaign_error, ...troubles].filter(Boolean).join('\n');
}

/** A lead's row for the team. Without a campaign, for example after the cleanup, the columns about posts keep what they had. */
export function leadProperties(lead) {
    const posts = lead.posts_json ? JSON.parse(lead.posts_json) : [];
    const properties = {
        Name: { title: [{ text: { content: (lead.display_name || lead.name || 'WhatsApp lead').slice(0, MAX_TEXT) } }] },
        WhatsApp: { phone_number: isWebLead(lead.wa_id) ? null : `+${lead.wa_id}` },
        Email: { email: lead.email || null },
        Website: { url: lead.website_url || null },
        Brand: text(lead.name),
        Stage: select(STAGES[lead.step]),
        Status: select(lead.status === 'active' && lead.campaign_status === 'failed' ? 'Failed' : STATUSES[lead.status]),
        Reason: text(reason(lead, posts)),
        'Ad Source ID': text(lead.ad_source_id),
        'Ad Headline': text(lead.ad_headline),
        'Entry Source': select(sourceName(lead.entry_source)),
        'Entry Ref': text(lead.entry_ref),
        'KG Lead ID': text(lead.id),
    };
    if (!lead.campaign_status) return properties;
    const written = posts.filter(({ quality }) => quality);
    properties['Template Given'] = { checkbox: Boolean(lead.template_image_path) };
    properties.Platforms = text(lead.platform_mix_json && mixText(JSON.parse(lead.platform_mix_json), ', '));
    properties.Quality = select(written.length ? (written.some(({ quality }) => quality === 'low') ? 'Low' : 'OK') : null);
    for (const place of [1, 2, 3]) {
        const post = posts.find(({ idx }) => idx === place);
        properties[`Post ${place} URL`] = { url: post?.platform_post_url || null };
        properties[`Post ${place} Date`] = date(post?.published_at || post?.scheduled_at);
    }
    return properties;
}

/** The lead's page. Looked up first, because an earlier answer may have been lost after Notion made the page. */
async function createPage(lead, source) {
    const { results } = await notion('POST', `data_sources/${source}/query`, { filter: { property: 'KG Lead ID', rich_text: { equals: lead.id } }, page_size: 1 });
    if (results?.length) {
        await notion('PATCH', `pages/${results[0].id}`, { properties: leadProperties(lead) });
        return results[0].id;
    }
    return (await notion('POST', 'pages', { parent: { type: 'data_source_id', data_source_id: source }, properties: leadProperties(lead) })).id;
}

/** Saves up to which change Notion has the lead. A change made during the sync is newer, so it goes with the next one. */
const markSynced = (lead, pageId) => db.query(
    'UPDATE brands SET notion_page_id = ?, notion_synced_at = ?, updated_at = updated_at WHERE id = ?',
    [pageId, lead.changed_at, lead.id],
);

let running = null;
/** One sync at a time, because two at once could both make a page for the same new lead. */
export function syncNotion() {
    running ??= syncLeads().finally(() => { running = null; });
    return running;
}

/**
 * Brings the team's list in Notion up to date with every lead that changed. Called by the cron, so when Notion is down
 * the leads simply wait for the next call. Returns how many were written.
 */
async function syncLeads() {
    const source = process.env.NOTION_LEADS_DATA_SOURCE_ID;
    if (!process.env.NOTION_TOKEN || !source) return 0;
    const [leads] = await db.query(
        // As text, because a JavaScript date would lose the microseconds. In random order, so a row that Notion refuses never holds up the others.
        `SELECT leads.*, CAST(changed AS CHAR) AS changed_at FROM (
           SELECT b.id, b.wa_id, b.display_name, b.name, b.email, b.website_url, b.step, b.status, b.block_reason, b.opted_out_at, b.entry_source, b.entry_ref, b.ad_source_id, b.ad_headline,
             b.template_image_path, b.notion_page_id, b.notion_synced_at, c.status AS campaign_status, c.platform_mix_json, c.posts_json, c.error AS campaign_error,
             GREATEST(b.updated_at, COALESCE(c.updated_at, b.updated_at)) AS changed
           FROM brands b LEFT JOIN campaigns c ON c.brand_id = b.id) AS leads
         WHERE notion_synced_at IS NULL OR notion_synced_at < changed ORDER BY RAND() LIMIT ?`,
        [BATCH],
    );
    let written = 0;
    for (const lead of leads) {
        try {
            let pageId = lead.notion_page_id;
            if (pageId) await notion('PATCH', `pages/${pageId}`, { properties: leadProperties(lead) });
            else pageId = await createPage(lead, source);
            await markSynced(lead, pageId);
            written += 1;
        } catch (error) {
            logger.warn('Lead not written to Notion', { brandId: lead.id, error: error.message });
            const removed = lead.notion_page_id && (error.status === 404 || (error.status === 400 && /archived|trash/i.test(error.message)));
            if (removed) await markSynced(lead, lead.notion_page_id); // The team deleted the row. It stays deleted.
            else if (![400, 409].includes(error.status)) return written; // Notion is down, busy or refuses us: the next call goes on.
        }
        await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
    return written;
}
