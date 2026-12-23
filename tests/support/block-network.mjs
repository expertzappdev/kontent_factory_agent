// Loaded into the built app by scripts/gate.mjs. No request leaves the computer: WhatsApp messages are written to a file,
// anything else fails.
import fs from 'node:fs';

globalThis.fetch = async (input, init) => {
    const url = String(input?.url || input);
    if (!/^https:\/\/graph\.facebook\.com\/v[\d.]+\/\d+\/messages$/.test(url)) throw new Error(`Blocked in the gate: ${url}`);
    fs.appendFileSync(process.env.SENT_FILE, `${init.body}\n`);
    return Response.json({ messages: [{ id: 'out' }] });
};
