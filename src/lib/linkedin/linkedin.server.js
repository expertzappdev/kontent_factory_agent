import 'server-only';
import { publicUrl } from '@/lib/launch/link.server';
import { PublishError } from '@/lib/publish/publish-error';

// The same calls as KontentGro. Unlike there, creating a post is never repeated: a lost answer could mean a second post.
const API = 'https://api.linkedin.com/v2';
const SCOPES = 'openid profile email w_member_social';
const TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 60_000;
const callbackUrl = () => publicUrl('/api/linkedin/callback');

export function loginUrl(state) {
    if (!process.env.LINKEDIN_CLIENT_ID) throw new Error('LINKEDIN_CLIENT_ID is not set');
    return `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({
        response_type: 'code', client_id: process.env.LINKEDIN_CLIENT_ID, redirect_uri: callbackUrl(), state, scope: SCOPES, prompt: 'login', max_age: '0',
    })}`;
}

async function readJson(response, action) {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${action} failed: ${response.status} ${data.error_description || data.message || ''}`.trim());
    return data;
}

/** Finishes the login: the token and who it belongs to. */
export async function finishLogin(code) {
    const token = await readJson(await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
        method: 'POST',
        body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: process.env.LINKEDIN_CLIENT_ID, client_secret: process.env.LINKEDIN_CLIENT_SECRET, redirect_uri: callbackUrl() }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
    }), 'LinkedIn login');
    if (!token.access_token || !(token.expires_in > 0)) throw new Error('LinkedIn login gave no token');
    if (token.scope && !token.scope.split(/[\s,]+/).includes('w_member_social')) throw new Error('LinkedIn did not allow posting');
    const member = await readJson(await fetch(`${API}/userinfo`, { headers: { Authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) }), 'LinkedIn profile');
    if (!member.sub) throw new Error('LinkedIn profile has no id');
    return { token: token.access_token, expiresAt: new Date(Date.now() + token.expires_in * 1000), urn: `urn:li:person:${member.sub}`, email: member.email || null };
}

const headers = (token, more = {}) => ({ Authorization: `Bearer ${token}`, 'X-Restli-Protocol-Version': '2.0.0', ...more });
const asJson = { 'Content-Type': 'application/json' };

/** Nothing is posted yet while the image is uploaded, so any passing trouble here may be tried again. */
async function beforePosting(action, request) {
    let response;
    try {
        response = await request();
    } catch (error) {
        throw new PublishError('retry', `${action}: ${error.message}`);
    }
    if (response.ok) return response;
    const { message = '' } = await response.json().catch(() => ({}));
    const kind = response.status === 401 ? 'reconnect' : response.status === 429 || response.status >= 500 ? 'retry' : 'refused';
    throw new PublishError(kind, `${action}: ${response.status} ${message}`.trim());
}

async function uploadImage({ token, urn, image }) {
    const registered = await beforePosting('Image registration', () => fetch(`${API}/assets?action=registerUpload`, {
        method: 'POST', headers: headers(token, asJson), signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({ registerUploadRequest: {
            recipes: ['urn:li:digitalmediaRecipe:feedshare-image'], owner: urn,
            serviceRelationships: [{ relationshipType: 'OWNER', identifier: 'urn:li:userGeneratedContent' }],
        } }),
    }));
    const { value } = await registered.json().catch(() => ({}));
    const uploadUrl = value?.uploadMechanism?.['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest']?.uploadUrl;
    // The token goes along, so it must be LinkedIn's own address.
    if (!value?.asset || !uploadUrl || !/^https:\/\/(?:[\w-]+\.)*linkedin\.com\//.test(uploadUrl)) throw new PublishError('retry', 'Image registration gave no upload address');
    await beforePosting('Image upload', () => fetch(uploadUrl, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, body: image, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) }));
    return value.asset;
}

/** Posts to the member's own profile. Returns the post's id and address, or throws a PublishError. */
export async function publishToLinkedIn({ token, urn, text, image }) {
    const asset = image ? await uploadImage({ token, urn, image }) : null;
    let response;
    try {
        response = await fetch(`${API}/ugcPosts`, {
            method: 'POST', headers: headers(token, asJson), signal: AbortSignal.timeout(TIMEOUT_MS),
            body: JSON.stringify({
                author: urn,
                lifecycleState: 'PUBLISHED',
                specificContent: { 'com.linkedin.ugc.ShareContent': {
                    shareCommentary: { text },
                    shareMediaCategory: asset ? 'IMAGE' : 'NONE',
                    ...(asset && { media: [{ status: 'READY', media: asset, description: { text: 'Post Media' }, title: { text: 'Image' } }] }),
                } },
                visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' },
            }),
        });
    } catch (error) {
        throw new PublishError('unknown', `No answer from LinkedIn: ${error.message}`);
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const message = `${response.status} ${data.message || ''}`.trim();
        if (response.status === 401 || /\/author\b[^\n]*does not match/i.test(message)) throw new PublishError('reconnect', message);
        if (response.status === 429) throw new PublishError('retry', message);
        throw new PublishError(response.status >= 500 ? 'unknown' : 'refused', message);
    }
    const id = data.id || response.headers.get('x-restli-id');
    if (!id) throw new PublishError('unknown', 'LinkedIn accepted the post but gave no id');
    return { id, url: `https://www.linkedin.com/feed/update/${id}` };
}
