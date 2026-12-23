// Prints the wa.me link of one gate, or of all of them: npm run entry-link -- demo
import fs from 'node:fs';
import { ENTRY_SOURCES, entryLink } from '../src/lib/entry/entry-sources.js';

if (fs.existsSync('.env.local')) process.loadEnvFile('.env.local');
const refs = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(ENTRY_SOURCES);
try {
    for (const ref of refs) console.info(`${ref}: ${entryLink(ref, process.env.WHATSAPP_PUBLIC_NUMBER)}`);
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
