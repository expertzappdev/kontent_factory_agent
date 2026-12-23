import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASE, DAY, connect, connectMeta, metaCallbackRoute, metaConnectRoute, openPage, pickPage, readyLead, request, row, sign, where } from '../support/launch.mjs';
import { SCOPES, graphError, page } from '../support/fake-meta.mjs';
import { said } from '../support/bot.mjs';
import { world } from '../support/network.mjs';

const notice = (name) => `${BASE}/launch?notice=${name}`;
const onlyPages = (...data) => ({ pages: () => Response.json({ data }) });
const without = (...missing) => ({ permissions: () => Response.json({ data: SCOPES.map((permission) => ({ permission, status: missing.includes(permission) ? 'declined' : 'granted' })) }) });
const ALL = ['LinkedIn', 'Instagram', 'Facebook'];
async function visitor(platforms = ALL) {
    const lead = await readyLead({ platforms });
    return { ...lead, cookie: await openPage(lead) };
}
const saved = async (lead) => { const found = await row(lead); return { page: found.meta_page_id, ig: found.meta_ig_id, facebook: Boolean(found.facebook_connected_at), instagram: Boolean(found.instagram_connected_at) }; };

test('one login asks only for the platforms the lead chose', async () => {
    const scopes = async (platforms) => {
        const { cookie } = await visitor(platforms);
        const url = new URL(where(await metaConnectRoute(request('/api/meta/connect', { cookie }))));
        assert.equal(url.origin + url.pathname, 'https://www.facebook.com/v23.0/dialog/oauth');
        assert.deepEqual([url.searchParams.get('client_id'), url.searchParams.get('redirect_uri')], ['meta-app', `${BASE}/api/meta/callback`]);
        return url.searchParams.get('scope').split(',').sort();
    };
    const facebook = ['business_management', 'pages_manage_posts', 'pages_read_engagement', 'pages_show_list', 'public_profile'];
    const instagram = ['business_management', 'instagram_basic', 'instagram_content_publish', 'pages_read_engagement', 'pages_show_list', 'public_profile'];
    assert.deepEqual(await scopes(['Facebook', 'Facebook', 'LinkedIn']), facebook);
    assert.deepEqual(await scopes(['Instagram', 'Instagram', 'Instagram']), instagram);
    assert.deepEqual(await scopes(ALL), [...new Set([...facebook, ...instagram])].sort());

    const { cookie, id } = await visitor(['LinkedIn', 'LinkedIn', 'LinkedIn']);
    assert.equal((await metaConnectRoute(request('/api/meta/connect', { cookie }))).status, 403);
    const state = sign('meta', id, new Date(Date.now() + DAY));
    assert.equal(where(await metaCallbackRoute(request(`/api/meta/callback?${new URLSearchParams({ code: 'x', state })}`, { cookie }))), notice('meta_failed'));
    assert.equal(world.metaCalls.length, 0);
});

test('one Page is taken at once: Facebook and Instagram are connected, tokens are encrypted', async () => {
    const lead = await visitor();
    world.meta = onlyPages(page('p1', 'Acme', 'acme'));
    assert.equal(await connectMeta(lead.cookie), notice('meta_connected'));
    assert.deepEqual(await saved(lead), { page: 'p1', ig: 'ig-p1', facebook: true, instagram: true });
    const found = await row(lead);
    assert.equal(found.step, 'connected');
    assert.ok(![found.meta_user_token_enc, found.meta_page_token_enc].some((text) => /long|token-of/.test(text)));
    assert.ok(found.meta_token_expires_at > new Date(Date.now() + 59 * DAY));
    const [short, long, permissions] = world.metaCalls;
    assert.deepEqual([short.query.code, long.query.fb_exchange_token, permissions.auth], ['good', 'short-good', 'Bearer long-short-good']);
    assert.ok(world.metaCalls.slice(2).every(({ query }) => !JSON.stringify(query).includes('long')), 'no token in an address');
});

test('several Pages: nothing is connected until one is chosen, and only an own Page can be', async () => {
    const lead = await visitor();
    assert.equal(await connectMeta(lead.cookie), `${BASE}/launch/pages`);
    assert.deepEqual(await saved(lead), { page: null, ig: null, facebook: false, instagram: false });
    assert.equal(where(await pickPage(lead.cookie, 'p9')), notice('meta_failed'));
    assert.equal((await pickPage(lead.cookie, 'p1', 'https://evil.example')).status, 403);
    assert.equal((await pickPage('kg_launch=x', 'p1')).status, 403);
    assert.equal((await saved(lead)).page, null);

    assert.equal(where(await pickPage(lead.cookie, 'p2')), notice('instagram_missing'), 'Beta has no Instagram account');
    assert.deepEqual(await saved(lead), { page: 'p2', ig: null, facebook: true, instagram: false });
    assert.equal(where(await pickPage(lead.cookie, 'p1')), notice('meta_connected'));
    assert.deepEqual(await saved(lead), { page: 'p1', ig: 'ig-p1', facebook: true, instagram: true });
    // A new login may be another person's, so the old Page must not stay with it.
    await connectMeta(lead.cookie, 'code=other');
    assert.deepEqual(await saved(lead), { page: null, ig: null, facebook: false, instagram: false });
});

test('only Instagram: just the Pages with an Instagram account count', async () => {
    const lead = await visitor(['Instagram', 'Instagram', 'Instagram']);
    assert.equal(await connectMeta(lead.cookie), notice('meta_connected'), 'one of the two Pages fits');
    assert.deepEqual(await saved(lead), { page: 'p1', ig: 'ig-p1', facebook: false, instagram: true });
    world.meta = onlyPages(page('p2', 'Beta'), page('p3', 'Gamma'));
    const other = await visitor(['Instagram', 'Instagram', 'Instagram']);
    assert.equal(await connectMeta(other.cookie), notice('instagram_missing'));
    assert.equal((await row(other)).meta_user_token_enc, null);
});

test('no usable Page', async () => {
    const lead = await visitor();
    world.meta = onlyPages();
    assert.equal(await connectMeta(lead.cookie), notice('meta_no_page'));
    world.meta = onlyPages(page('p1', 'Read only', 'acme', { tasks: ['ANALYZE'] }));
    assert.equal(await connectMeta(lead.cookie), notice('meta_no_page'));
    world.meta = onlyPages(page('p1', 'New kind', 'acme', { tasks: ['PROFILE_PLUS_CREATE_CONTENT'] }));
    assert.equal(await connectMeta(lead.cookie), notice('meta_connected'));
});

test('Pages come in batches', async () => {
    const lead = await visitor(['Facebook', 'Facebook', 'Facebook']);
    world.meta = { pages: ({ query }) => Response.json(query.after ? { data: [page('p150', 'Last')] } : { data: [page('p1', 'Acme')], paging: { next: 'x', cursors: { after: 'c1' } } }) };
    await connectMeta(lead.cookie);
    await pickPage(lead.cookie, 'p150');
    assert.equal((await row(lead)).meta_page_name, 'Last');
});

test('a permission that was switched off: the other platform still works', async () => {
    const lead = await visitor();
    world.meta = { ...onlyPages(page('p1', 'Acme', 'acme')), ...without('instagram_content_publish') };
    assert.equal(await connectMeta(lead.cookie), notice('meta_partial'));
    assert.match(said(world.sent.at(-1)), /^\[image\] Facebook \(Acme\) is connected\./, 'the bot names only the account that works');
    assert.deepEqual(await saved(lead), { page: 'p1', ig: null, facebook: true, instagram: false });
    world.meta = { ...onlyPages(page('p1', 'Acme', 'acme')), ...without('pages_manage_posts') };
    assert.equal(await connectMeta(lead.cookie), notice('meta_partial'));
    assert.deepEqual(await saved(lead), { page: 'p1', ig: 'ig-p1', facebook: false, instagram: true });

    const refused = await visitor();
    world.meta = without(...SCOPES);
    assert.equal(await connectMeta(refused.cookie), notice('meta_permission'));
    assert.equal((await row(refused)).meta_user_token_enc, null);
});

test('Meta refuses the login: a clear message, and LinkedIn goes on', async () => {
    const [lead, other] = [await visitor(), await visitor()];
    assert.equal(await connectMeta(lead.cookie, 'error=access_denied&error_reason=user_denied'), notice('meta_cancelled'));
    assert.equal(await connectMeta(lead.cookie, 'error=server_error'), notice('meta_failed'));
    world.meta = { login: () => graphError(100) };
    assert.equal(await connectMeta(lead.cookie), notice('meta_failed'));
    world.meta = { pages: () => { throw new Error('timeout'); } };
    assert.equal(await connectMeta(lead.cookie), notice('meta_failed'));
    world.meta = {};
    // A login that another lead started, or that was made for LinkedIn.
    for (const state of [sign('meta', other.id, new Date(Date.now() + DAY)), sign('linkedin', lead.id, new Date(Date.now() + DAY)), sign('meta', lead.id, new Date(Date.now() - 1)), '']) {
        assert.equal(where(await metaCallbackRoute(request(`/api/meta/callback?${new URLSearchParams({ code: 'x', state })}`, { cookie: lead.cookie }))), notice('meta_failed'));
    }
    assert.equal((await row(lead)).meta_user_token_enc, null);
    assert.equal(await connect(lead.cookie), notice('linkedin_connected'));
});
