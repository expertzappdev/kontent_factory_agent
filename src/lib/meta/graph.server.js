import 'server-only';
import { publicUrl } from '@/lib/launch/link.server';
import { PublishError } from '@/lib/publish/publish-error';

const VERSION = 'v23.0';
const TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 60_000;
const MAX_PAGE_BATCHES = 20;
const IMAGE_CHECKS = 10;
const callbackUrl = () => publicUrl('/api/meta/callback');

class GraphError extends Error {
    constructor(action, message, { status = 0, code = 0 } = {}) {
        super(`${action}: ${message}`);
        this.status = status;
        this.code = code;
    }
}

/** One call to Meta. The token goes in a header, so it is in no address and no log. Nothing is repeated here. */
async function graph(action, path, { token, query, body, timeout = TIMEOUT_MS } = {}) {
    let response;
    try {
        response = await fetch(`https://graph.facebook.com/${VERSION}/${path}${query ? `?${new URLSearchParams(query)}` : ''}`, {
            method: body ? 'POST' : 'GET',
            headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && !(body instanceof FormData) && { 'Content-Type': 'application/json' }) },
            body: body && !(body instanceof FormData) ? JSON.stringify(body) : body,
            signal: AbortSignal.timeout(timeout),
        });
    } catch (error) {
        throw new GraphError(action, `no answer, ${error.message}`);
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.error) throw new GraphError(action, `${response.status} ${data.error?.message || ''}`.trim(), { status: response.status, code: Number(data.error?.code) || 0 });
    return data;
}

export function metaLoginUrl(state, scopes) {
    if (!process.env.META_APP_ID) throw new Error('META_APP_ID is not set');
    return `https://www.facebook.com/${VERSION}/dialog/oauth?${new URLSearchParams({
        client_id: process.env.META_APP_ID, redirect_uri: callbackUrl(), state, scope: scopes.join(','), response_type: 'code', auth_type: 'rerequest', display: 'page',
    })}`;
}

/** Finishes the login with a token that lasts about 60 days, much longer than a trial. */
export async function finishMetaLogin(code) {
    const app = { client_id: process.env.META_APP_ID, client_secret: process.env.META_APP_SECRET };
    const short = await graph('Meta login', 'oauth/access_token', { query: { ...app, redirect_uri: callbackUrl(), code } });
    const long = await graph('Meta long login', 'oauth/access_token', { query: { ...app, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token } });
    if (!long.access_token) throw new Error('Meta login gave no token');
    return { token: long.access_token, expiresAt: long.expires_in > 0 ? new Date(Date.now() + long.expires_in * 1000) : null };
}

/** The permissions that were really given. People can switch some off in Meta's window. */
export async function grantedScopes(token) {
    const { data = [] } = await graph('Meta permissions', 'me/permissions', { token });
    return data.filter(({ status }) => status === 'granted').map(({ permission }) => permission);
}

/** The Pages this person may post to: [{ id, name, token, instagram: { id, username } | null }], by name. */
export async function listPages(token) {
    const pages = new Map();
    let after;
    for (let batch = 0; batch < MAX_PAGE_BATCHES; batch += 1) {
        const { data = [], paging } = await graph('Meta Pages', 'me/accounts', { token, query: { fields: 'id,name,access_token,tasks,instagram_business_account{id,username}', limit: 100, ...(after && { after }) } });
        for (const page of data) pages.set(page.id, page);
        const next = paging?.next ? paging.cursors?.after : null;
        if (!next || next === after) break;
        after = next;
    }
    return [...pages.values()]
        // Newer Pages name the task PROFILE_PLUS_CREATE_CONTENT.
        .filter(({ access_token: pageToken, tasks }) => pageToken && (!tasks || tasks.some((task) => task.endsWith('CREATE_CONTENT'))))
        .map(({ id, name, access_token: pageToken, instagram_business_account: instagram }) => ({ id, name: name || id, token: pageToken, instagram: instagram?.id ? { id: instagram.id, username: instagram.username || null } : null }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

const isLogin = (code) => [10, 102, 190].includes(code) || (code >= 200 && code <= 299);
const isRateLimit = (code) => [4, 17, 32, 613].includes(code) || (code >= 80_000 && code <= 80_014);
const isTrouble = ({ status, code }) => status === 0 || status >= 500 || code === 1 || code === 2;

/** `trouble` is what a lost answer means: "retry" while nothing can be live yet, "unknown" for the call that posts. */
async function explain(trouble, call) {
    try {
        return await call();
    } catch (error) {
        if (!(error instanceof GraphError)) throw error;
        const kind = isLogin(error.code) || error.status === 401 ? 'reconnect' : isRateLimit(error.code) || error.status === 429 ? 'retry' : isTrouble(error) ? trouble : 'refused';
        throw Object.assign(new PublishError(kind, error.message), { code: error.code });
    }
}

/** The post is live, so a missing address must not turn it into a failure. */
async function addressOf(id, field, token, fallback) {
    try {
        return (await graph('Post address', id, { token, query: { fields: field } }))[field] || fallback;
    } catch {
        return fallback; // Still leads to the post or the profile.
    }
}

/** Posts to the lead's Facebook Page. The image is sent along, so it needs no public link. */
export async function publishToFacebook({ pageId, token, text, image }) {
    let request = { path: `${pageId}/feed`, body: { message: text } };
    if (image) {
        const body = new FormData();
        body.append('source', new Blob([image], { type: 'image/png' }), 'post.png');
        body.append('caption', text);
        request = { path: `${pageId}/photos`, body };
    }
    const data = await explain('unknown', () => graph('Facebook post', request.path, { token, body: request.body, timeout: UPLOAD_TIMEOUT_MS }));
    const id = data.post_id || data.id;
    if (!id) throw new PublishError('unknown', 'Facebook accepted the post but gave no id');
    return { id, url: await addressOf(id, 'permalink_url', token, `https://www.facebook.com/${id}`) };
}

/** Posts to the lead's Instagram account. Instagram fetches the image itself from `imageUrl`, which must be a JPEG. */
export async function publishToInstagram({ accountId, username, token, text, imageUrl, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    const { id: container } = await explain('retry', () => graph('Instagram image', `${accountId}/media`, { token, body: { image_url: imageUrl, caption: text } }));
    if (!container) throw new PublishError('retry', 'Instagram gave no image id');
    for (let check = 1; ; check += 1) {
        const { status_code: status } = await explain('retry', () => graph('Instagram image check', container, { token, query: { fields: 'status_code' } }));
        if (status === 'FINISHED') break;
        if (status === 'ERROR' || status === 'EXPIRED' || check >= IMAGE_CHECKS) throw new PublishError('retry', `Instagram could not prepare the image: ${status}`);
        await wait(3000);
    }
    let data;
    try {
        data = await explain('unknown', () => graph('Instagram post', `${accountId}/media_publish`, { token, body: { creation_id: container } }));
    } catch (error) {
        if (error.code === 9007) error.kind = 'retry'; // "The media is not ready": nothing was posted.
        throw error;
    }
    if (!data.id) throw new PublishError('unknown', 'Instagram accepted the post but gave no id');
    return { id: data.id, url: await addressOf(data.id, 'permalink', token, username ? `https://www.instagram.com/${username}/` : 'https://www.instagram.com/') };
}
