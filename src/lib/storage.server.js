import 'server-only';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const SAFE_NAME = /^[a-z0-9][a-z0-9.-]*$/i;

/** Saves a file under STORAGE_DIR and returns its path relative to that folder, for the database. */
export async function saveFile(folder, name, data) {
    if (![folder, name].every((part) => SAFE_NAME.test(part) && !part.includes('..'))) throw new Error('Unsafe file name');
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
    await fs.rm(path.join(process.env.STORAGE_DIR || 'storage', id), { recursive: true, force: true });
}

/** Reads a file by the path saveFile returned. */
export function readSavedFile(saved) {
    const parts = String(saved).split('/');
    if (parts.length !== 2 || !parts.every((part) => SAFE_NAME.test(part) && !part.includes('..'))) throw new Error('Unsafe file name');
    return fs.readFile(path.join(process.env.STORAGE_DIR || 'storage', ...parts));
}
