import 'server-only';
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
    await fs.writeFile(`${target}.part`, data);
    await fs.rename(`${target}.part`, target);
    return `${folder}/${name}`;
}
