import 'server-only';
import sharp from 'sharp';
import { db } from '@/lib/db';
import { publicUrl } from '@/lib/launch/link.server';
import { publishToLinkedIn } from '@/lib/linkedin/linkedin.server';
import { publishToFacebook, publishToInstagram } from '@/lib/meta/graph.server';
import { postText } from '@/lib/publish/post-text';
import { PublishError } from '@/lib/publish/publish-error';
import { decrypt, sign } from '@/lib/secrets.server';
import { readSavedFile, saveFile } from '@/lib/storage.server';

const LINK_MS = 3_600_000;

async function readImage(post) {
    if (!post.image_path) return null;
    try {
        return await readSavedFile(post.image_path);
    } catch (error) {
        throw new PublishError('refused', `Image not readable: ${error.message}`);
    }
}

/** A link to the post's image as Instagram wants it: a JPEG, at most 1440 pixels wide. */
async function instagramImage(brandId, post) {
    const image = await readImage(post);
    if (!image) throw new PublishError('refused', 'Instagram needs an image');
    if (!publicUrl('/').startsWith('https:')) throw new PublishError('refused', 'Instagram can fetch the image only from a public https address (PUBLIC_BASE_URL)');
    const jpeg = await sharp(image).flatten({ background: '#ffffff' }).resize({ width: 1440, withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
    const saved = await saveFile(brandId, `instagram-${post.idx}.jpg`, jpeg);
    return publicUrl(`/media/${sign('media', saved, new Date(Date.now() + LINK_MS))}.jpg`);
}

/**
 * How each platform posts. `token` is the column with its login, `connected` the one that says it may be used, and
 * `expires` when the login ends. A Page's own token does not end by itself.
 */
const PLATFORMS = {
    LinkedIn: {
        token: 'linkedin_token_enc', connected: 'linkedin_connected_at', expires: 'linkedin_token_expires_at',
        send: async ({ lead, token, post, text }) => publishToLinkedIn({ token, urn: lead.linkedin_member_urn, text, image: await readImage(post) }),
    },
    Facebook: {
        token: 'meta_page_token_enc', connected: 'facebook_connected_at', expires: null,
        send: async ({ lead, token, post, text }) => publishToFacebook({ token, pageId: lead.meta_page_id, text, image: await readImage(post) }),
    },
    Instagram: {
        token: 'meta_user_token_enc', connected: 'instagram_connected_at', expires: 'meta_token_expires_at',
        send: async ({ lead, token, post, text }) => publishToInstagram({ token, accountId: lead.meta_ig_id, username: lead.meta_ig_username, text, imageUrl: await instagramImage(lead.id, post) }),
    },
};

/** Posts as the lead. Returns the post's id and address, or throws; `login` on the error is the login that was used. */
export async function sendPost(brandId, post) {
    const { token: tokenColumn, connected, expires, send } = PLATFORMS[post.platform];
    const [[lead]] = await db.query(`SELECT id, linkedin_member_urn, linkedin_token_enc, linkedin_connected_at, linkedin_token_expires_at, meta_page_id, meta_page_token_enc, facebook_connected_at,
           meta_user_token_enc, meta_token_expires_at, meta_ig_id, meta_ig_username, instagram_connected_at FROM brands WHERE id = ? LIMIT 1`, [brandId]);
    const login = lead?.[tokenColumn];
    try {
        if (!login || !lead[connected] || (expires && lead[expires] && lead[expires] <= new Date())) throw new PublishError('reconnect', 'Not connected');
        let token;
        try {
            token = decrypt(login);
        } catch (error) {
            throw new PublishError('reconnect', `Token not readable: ${error.message}`);
        }
        return await send({ lead, token, post, text: postText(post.caption, post.platform) });
    } catch (error) {
        throw Object.assign(error, { login });
    }
}

/** Forgets a login that ended, unless the lead has logged in again since. */
export async function disconnect(brandId, platform, login) {
    const { token, connected } = PLATFORMS[platform];
    await db.query('UPDATE brands SET ?? = NULL, ?? = NULL, updated_at = UTC_TIMESTAMP(6) WHERE id = ? AND ?? = ?', [token, connected, brandId, token, login]);
}
