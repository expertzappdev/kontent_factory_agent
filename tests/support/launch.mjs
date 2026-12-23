// A lead whose posts are ready, and the browser that opens the posting page: the real routes, a fake LinkedIn and WhatsApp.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { beforeEach } from 'node:test';
import { pool, say } from './bot.mjs';
import { world } from './network.mjs';

export const BASE = 'https://go.example';
Object.assign(process.env, { PUBLIC_BASE_URL: BASE, LAUNCH_COOKIE_SECRET: 'a'.repeat(64), TOKEN_ENCRYPTION_KEY: 'b'.repeat(64), LINKEDIN_CLIENT_ID: 'client', LINKEDIN_CLIENT_SECRET: 'hidden', META_APP_ID: 'meta-app', META_APP_SECRET: 'meta-hidden' });
export { pool, say };
export const { publishCampaign, publishDue } = await import('@/lib/publish/publish.server');
export const { createLaunchLink } = await import('@/lib/launch/link.server');
export const { sign } = await import('@/lib/secrets.server');
const { saveFile } = await import('@/lib/storage.server');
export const { POST: claimRoute } = await import('@/app/api/launch/claim/route');
export const { GET: connectRoute } = await import('@/app/api/linkedin/connect/route');
export const { GET: callbackRoute } = await import('@/app/api/linkedin/callback/route');
export const { POST: scheduleRoute } = await import('@/app/api/launch/schedule/route');
const { saveSchedule } = await import('@/lib/launch/save-schedule.server');
const { findLead } = await import('@/lib/launch/session.server');
export const { GET: metaConnectRoute } = await import('@/app/api/meta/connect/route');
export const { GET: metaCallbackRoute } = await import('@/app/api/meta/callback/route');
export const { POST: pageRoute } = await import('@/app/api/meta/page/route');
export const { GET: mediaRoute } = await import('@/app/media/[link]/route');
export const { GET: previewRoute } = await import('@/app/api/launch/preview/[idx]/route');

beforeEach(() => { process.env.LAUNCH_AGENT_ENABLED = 'true'; });

export const DAY = 86_400_000;
export const inDays = (days) => new Date(Date.now() + days * DAY).toISOString();
export const draft = (idx, platform, more = {}) => ({ idx, platform, hook: `Hook ${idx}`, day: `Day ${idx}`, status: 'draft', caption: `Hook ${idx}\n\nThe whole post number ${idx}. See https://acme.example/a_b_c`, quality: 'ok', ...more });

let count = 0;
/** A lead at `preview_sent` with posts for `platforms`. The files exist and hold the lead's own name. */
export async function readyLead({ platforms = ['LinkedIn', 'LinkedIn', 'LinkedIn'], posts, ageDays = 0, lastMessage = 0, image } = {}) {
    count += 1;
    const id = crypto.randomUUID();
    const waId = `9198000${String(count).padStart(5, '0')}`;
    const list = posts || platforms.map((platform, index) => draft(index + 1, platform));
    for (const post of list) {
        post.image_path = await saveFile(id, `post-${post.idx}.png`, image || Buffer.from(`image ${post.idx} of ${id}`));
        post.preview_path = await saveFile(id, `preview-${post.idx}.jpg`, Buffer.from(`preview ${post.idx} of ${id}`));
    }
    const mix = Object.entries(Object.groupBy(list, ({ platform }) => platform)).map(([platform, { length }]) => ({ platform, count: length }));
    await pool.query("INSERT INTO brands (id, wa_id, display_name, name, step, created_at, rate_window_start) VALUES (?, ?, 'Asha', 'Acme', 'preview_sent', ?, ?)", [id, waId, new Date(Date.now() - ageDays * DAY), new Date(Date.now() - lastMessage * DAY)]);
    await pool.query("INSERT INTO campaigns (id, brand_id, status, platform_mix_json, posts_json) VALUES (?, ?, 'ready', ?, ?)", [crypto.randomUUID(), id, JSON.stringify(mix), JSON.stringify(list)]);
    return { id, waId };
}
export async function row({ id }) {
    const [[found]] = await pool.query('SELECT b.*, c.id AS campaign_id, c.status AS campaign, c.posts_json, c.next_publish_at, c.version FROM brands b JOIN campaigns c ON c.brand_id = b.id WHERE b.id = ?', [id]);
    return { ...found, posts: JSON.parse(found.posts_json) };
}
export const statuses = async (lead) => (await row(lead)).posts.map(({ status }) => status);

export const request = (path, { cookie, origin, method, body, headers } = {}) => new Request(`${BASE}${path}`, { method, body, headers: { ...headers, ...(cookie && { cookie }), ...(origin && { origin }) } });
export const claim = (link, origin = BASE) => claimRoute(request('/api/launch/claim', { method: 'POST', origin, body: new URLSearchParams({ t: new URL(link).searchParams.get('t') }) }));
/** The cookies a browser would send back: the session and the tapped post. Undefined without a session. */
export const cookieOf = (response) => response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ') || undefined;
export const where = (response) => response.headers.get('location');
/** Opens a new link for the lead and returns the session cookie. */
export async function openPage(lead) {
    const response = await claim(await createLaunchLink(lead.id));
    assert.equal(response.status, 303);
    return cookieOf(response);
}
/** The whole LinkedIn login. Returns where the lead ends up. */
export async function connect(cookie, answer = 'code=good') {
    const login = new URL(where(await connectRoute(request('/api/linkedin/connect', { cookie }))));
    return where(await callbackRoute(request(`/api/linkedin/callback?${answer}&state=${encodeURIComponent(login.searchParams.get('state'))}`, { cookie })));
}
/** A lead with LinkedIn connected, ready to schedule. */
export async function connectedLead(options) {
    const lead = await readyLead(options);
    const cookie = await openPage(lead);
    const before = world.sent.length;
    assert.equal(await connect(cookie), `${BASE}/launch?notice=linkedin_connected`);
    world.sent.length = before; // What the bot says about the login has its own tests.
    return { ...lead, cookie };
}
/** The whole Meta login. Returns where the lead ends up. */
export async function connectMeta(cookie, answer = 'code=good') {
    const login = new URL(where(await metaConnectRoute(request('/api/meta/connect', { cookie }))));
    return where(await metaCallbackRoute(request(`/api/meta/callback?${answer}&state=${encodeURIComponent(login.searchParams.get('state'))}`, { cookie })));
}
export const pickPage = async (cookie, page, origin = BASE) => pageRoute(request('/api/meta/page', { method: 'POST', cookie, origin, body: new URLSearchParams({ page }) }));
/** The Schedule button: `times` is { idx: time }, null for now. In the app the route does this and then starts publishing. */
export async function schedule({ cookie }, times) {
    await saveSchedule(await findLead(/kg_launch=([^;]+)/.exec(cookie)[1]), Object.entries(times).map(([idx, at]) => ({ idx: Number(idx), at })));
}
/** Puts times on the posts directly, as if the lead had saved them earlier, and lets the clock run on. */
export async function plan(lead, times) {
    const { posts } = await row(lead);
    posts.forEach((post, index) => { if (times[index]) Object.assign(post, { status: 'scheduled', scheduled_at: times[index] }); });
    await pool.query("UPDATE campaigns SET posts_json = ?, next_publish_at = ?, status = 'scheduled' WHERE brand_id = ?", [JSON.stringify(posts), new Date(Math.min(...times.filter(Boolean).map((time) => Date.parse(time)))), lead.id]);
    await pool.query("UPDATE brands SET step = 'scheduled' WHERE id = ?", [lead.id]);
}
