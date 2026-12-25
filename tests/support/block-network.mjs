// Loaded into the built app by scripts/gate.mjs. No request leaves the computer: WhatsApp messages and LinkedIn posts are
// written to a file, so are Notion rows and ad events, LinkedIn and Meta logins work, anything else fails.
import dns from 'node:dns/promises';
import fs from 'node:fs';
import { metaReply } from './fake-meta.mjs';

// Only acme.example is a registered name.
const registered = (answer) => async (name) => { if (name === 'acme.example') return answer; throw Object.assign(new Error('No such name'), { code: 'ENOTFOUND' }); };
dns.lookup = registered({ address: '203.0.113.9', family: 4 });
dns.resolveMx = registered([{ exchange: 'mail.acme.example', priority: 1 }]);

globalThis.fetch = async (input, init) => {
    const url = String(input?.url || input);
    if (url === 'https://www.linkedin.com/oauth/v2/accessToken') return Response.json({ access_token: 'token', expires_in: 5000 });
    if (url === 'https://api.linkedin.com/v2/userinfo') return Response.json({ sub: 'e2e', email: 'lead@e2e.example' });
    if (url.startsWith('https://api.linkedin.com/v2/assets?')) return Response.json({ value: { asset: 'urn:li:digitalmediaAsset:e2e', uploadMechanism: { 'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest': { uploadUrl: 'https://api.linkedin.com/mediaUpload/e2e' } } } });
    if (url === 'https://api.linkedin.com/mediaUpload/e2e') return new Response(null, { status: 201 });
    if (url === 'https://api.linkedin.com/v2/ugcPosts') {
        fs.appendFileSync(process.env.SENT_FILE, `${init.body}\n`);
        return Response.json({ id: 'urn:li:share:e2e' });
    }
    if (/^https:\/\/graph\.facebook\.com\/v[\d.]+\/(?!\d+(?:\/|$))/.test(url)) {
        if (url.endsWith('/photos')) fs.appendFileSync(process.env.SENT_FILE, `${JSON.stringify({ photoOn: url.split('/').at(-2), caption: init.body.get('caption') })}\n`);
        if (url.endsWith('/events')) fs.appendFileSync(process.env.SENT_FILE, `${JSON.stringify({ adEvent: JSON.parse(init.body).data[0] })}\n`);
        return metaReply(url, init);
    }
    if (url.startsWith('https://api.notion.com/v1/')) {
        if (url.endsWith('/query')) return Response.json({ results: [] });
        fs.appendFileSync(process.env.SENT_FILE, `${JSON.stringify({ notion: JSON.parse(init.body).properties })}\n`);
        return Response.json({ id: 'page' });
    }
    if (!/^https:\/\/graph\.facebook\.com\/v[\d.]+\/\d+\/messages$/.test(url)) throw new Error(`Blocked in the gate: ${url}`);
    fs.appendFileSync(process.env.SENT_FILE, `${init.body}\n`);
    return Response.json({ messages: [{ id: 'out' }] });
};
