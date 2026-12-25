import 'server-only';
import crypto from 'node:crypto';
import { safeEqual } from '@/lib/safe-equal';

/** How long a lead may take to log in at LinkedIn or Meta. */
export const LOGIN_MS = 15 * 60_000;

function key(name) {
    const value = process.env[name];
    if (!/^[0-9a-f]{64}$/i.test(value || '')) throw new Error(`${name} must be 64 hex characters (openssl rand -hex 32)`);
    return Buffer.from(value, 'hex');
}

/** Encrypts an access token for the database. */
export function encrypt(text) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key('TOKEN_ENCRYPTION_KEY'), iv);
    const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url')).join('.');
}

/** Throws when the text was changed or the key is another one. */
export function decrypt(sealed) {
    const [iv, tag, data] = sealed.split('.').map((part) => Buffer.from(part, 'base64url'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', key('TOKEN_ENCRYPTION_KEY'), iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

const signature = (purpose, body) => crypto.createHmac('sha256', key('LAUNCH_COOKIE_SECRET')).update(`${purpose}:${body}`).digest('base64url');

/** A fixed code for a text, from which nobody without our key can find the text. */
export const fingerprint = (text) => signature('fingerprint', text);

/** A value that a browser can carry but not change. It works only for its own `purpose` and until `expires`. */
export function sign(purpose, value, expires) {
    const body = Buffer.from(JSON.stringify({ value, expires: expires.getTime() })).toString('base64url');
    return `${body}.${signature(purpose, body)}`;
}

/** The value, or null when it was changed, is for something else or has expired. */
export function readSigned(purpose, text) {
    const [body, mark, ...rest] = String(text || '').split('.');
    if (!body || !mark || rest.length || !safeEqual(mark, signature(purpose, body))) return null;
    const { value, expires } = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return Date.now() < expires ? value : null;
}
