import 'server-only';
import sharp from 'sharp';
import { safeFetch } from '@/core/lib/utils/safe-fetch.server';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ area: 'logo' });
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;
const MAX_SIDE = 1024;
const FORMATS = new Set(['png', 'jpeg', 'webp', 'gif', 'svg']);

/** Checks the image and returns it as PNG. Throws when it cannot serve as a logo. */
export async function prepareLogo(bytes) {
    const image = sharp(bytes, { limitInputPixels: MAX_PIXELS });
    const { format, width, height } = await image.metadata();
    if (!FORMATS.has(format)) throw new Error(`Format not supported: ${format}`);
    const isVector = format === 'svg';
    // A small favicon would look blurred on a post.
    if (!isVector && (Math.max(width, height) < 96 || Math.min(width, height) < 24)) throw new Error(`Too small: ${width}x${height}`);
    const png = await image.resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: !isVector }).png().toBuffer();
    // stdev 0 on every channel: a placeholder of one flat colour, or fully transparent.
    const { channels } = await sharp(png).stats();
    if (channels.every((channel) => channel.stdev < 1)) throw new Error('Blank image');
    return png;
}

/** The first candidate that downloads safely and works as a logo, as PNG. Null when none does. */
export async function loadLogo(urls) {
    for (const url of urls) {
        try {
            const response = await safeFetch(url, { signal: AbortSignal.timeout(12000), maxBytes: MAX_BYTES });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            if (response.truncated) throw new Error('Larger than 5 MB');
            return await prepareLogo(response.body);
        } catch (error) {
            logger.info('Logo candidate skipped', { reason: error.message });
        }
    }
    return null;
}
