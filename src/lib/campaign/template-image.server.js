import 'server-only';
import sharp from 'sharp';

const MAX_BYTES = 5 * 1024 * 1024;
const FORMATS = new Set(['jpeg', 'png', 'webp']);

// The lead's images are one text in `brands.template_image_path`. Their names start with the time they were sent.
const sentAt = (saved) => saved.split('/').at(-1);
/** The saved images in the order the lead sent them. Pictures of one album can finish downloading in any order. */
export const templateList = (saved) => (saved ? saved.split(',').sort((a, b) => (sentAt(a) < sentAt(b) ? -1 : 1)) : []);

/**
 * Checks the lead's template image and returns it as KontentGro sends one to the image model. The real file content
 * decides, not its name. The new PNG has no location or camera data. Throws when the file cannot be used.
 */
export async function prepareTemplate(bytes) {
    if (!bytes.length || bytes.length > MAX_BYTES) throw new Error('Template must be 5 MB or smaller');
    const image = sharp(bytes, { failOn: 'warning', limitInputPixels: 25_000_000 });
    const { format } = await image.metadata();
    if (!FORMATS.has(format)) throw new Error(`Template format not supported: ${format}`);
    return image.rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
}
