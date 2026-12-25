import 'server-only';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { del, get, list, put } from '@vercel/blob';

const SAFE_NAME = /^[a-z0-9][a-z0-9.-]*$/i;

// Vercel has no lasting disk, so files go to its private Blob store there. Vercel sets one of these when a store is connected.
const usesBlob = () => Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);

/** Saves a file and returns its path relative to the storage folder, for the database. */
export async function saveFile(folder, name, data) {
    if (![folder, name].every((part) => SAFE_NAME.test(part) && !part.includes('..'))) throw new Error('Unsafe file name');
    if (usesBlob()) {
        await put(`${folder}/${name}`, data, { access: 'private', allowOverwrite: true });
        return `${folder}/${name}`;
    }
    const root = process.env.STORAGE_DIR || 'storage';
    await fs.mkdir(path.join(root, folder), { recursive: true });
    const target = path.join(root, folder, name);
    // Written beside the target and then renamed, so a crash never leaves half a file in place.
    const part = `${target}.${crypto.randomUUID()}.part`; // Two saves at the same moment must not share it.
    await fs.writeFile(part, data);
    await fs.rename(part, target);
    return `${folder}/${name}`;
}

/** Deletes a lead's whole folder. Only an id can name it, so this can never reach anything else. */
export async function deleteFolder(id) {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new Error('Unsafe folder name');
    if (usesBlob()) {
        for (let cursor, hasMore = true; hasMore;) {
            const page = await list({ prefix: `${id}/`, cursor });
            if (page.blobs.length) await del(page.blobs.map(({ pathname }) => pathname));
            ({ cursor, hasMore } = page);
        }
        return;
    }
    await fs.rm(path.join(process.env.STORAGE_DIR || 'storage', id), { recursive: true, force: true });
}

/** Reads a file by the path saveFile returned. */
export async function readSavedFile(saved) {
    const parts = String(saved).split('/');
    if (parts.length !== 2 || !parts.every((part) => SAFE_NAME.test(part) && !part.includes('..'))) throw new Error('Unsafe file name');
    if (usesBlob()) {
        // Past the cache, because a file that is made again keeps its name.
        const file = await get(parts.join('/'), { access: 'private', useCache: false });
        if (!file) throw new Error('Saved file not found');
        return Buffer.from(await new Response(file.stream).arrayBuffer());
    }
    return fs.readFile(path.join(process.env.STORAGE_DIR || 'storage', ...parts));
}
