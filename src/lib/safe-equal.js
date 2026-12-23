import crypto from 'node:crypto';

/** Compares two secrets without showing, by its speed, how much of them matches. */
export function safeEqual(a, b) {
    const left = Buffer.from(String(a));
    const right = Buffer.from(String(b));
    return left.length === right.length && crypto.timingSafeEqual(left, right);
}
