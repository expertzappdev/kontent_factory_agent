import 'server-only';
import path from 'node:path';
import sharp from 'sharp';
import { readSavedFile } from '@/lib/storage.server';
import { uploadMedia } from '@/lib/whatsapp/client.server';

const WIDTH = 720;
// KontentGro's logo in its own colours. A soft white glow behind it keeps the purple end visible on dark pictures.
const MARK = path.join(process.cwd(), 'src/assets/kontentgro-mark.png');
const MARK_SHARE = 0.2; // Of the picture's width.
const MARGIN_SHARE = 0.02;

/** The small copy a lead sees before posting, with our logo in the bottom right corner. The real image has no mark. */
export async function makePreview(image) {
    const { data, info: { width, height } } = await sharp(image).flatten({ background: '#ffffff' }).resize({ width: WIDTH, withoutEnlargement: true }).toBuffer({ resolveWithObject: true });
    const mark = await sharp(MARK).resize({ width: Math.round(width * MARK_SHARE) }).toBuffer({ resolveWithObject: true });
    const margin = Math.round(width * MARGIN_SHARE);
    return sharp(data).composite([{ input: mark.data, left: width - mark.info.width - margin, top: height - mark.info.height - margin }]).jpeg({ quality: 80 }).toBuffer();
}

/** Sends a post's preview to WhatsApp and returns its media id, or undefined for a post without a picture. */
export async function uploadPreview({ idx, preview_path: file }) {
    return file ? uploadMedia(await readSavedFile(file), 'image/jpeg', `preview-${idx}.jpg`) : undefined;
}
