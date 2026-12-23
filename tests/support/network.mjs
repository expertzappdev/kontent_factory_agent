// The outside world for tests. Every request the app makes ends here, so nothing can reach a real website or provider.
import http from 'node:http';
import https from 'node:https';
import { metaReply } from './fake-meta.mjs';

Object.assign(process.env, { LLM_PROVIDER: 'merge', MERGE_API_KEY: 'test', OPENROUTER_API_KEY: 'test', TAVILY_API_KEY: 'test', WHATSAPP_ACCESS_TOKEN: 'test', WHATSAPP_PHONE_NUMBER_ID: '1000000000001' });

export const world = {};
export function resetWorld() {
    // pages: address -> html, or { status, body }. search: query -> results. ai: call -> answer (throw for a refusal).
    // picture: call -> PNG, or { status, headers } for a failure. review: call -> what the image reviewer finds.
    // linkedin: call name (token, member, register, upload, create) -> a Response, or throw for a lost answer. Its calls are kept in linkedinCalls.
    // meta and metaCalls: the same for Facebook and Instagram, see fake-meta.mjs.
    // notion: call -> a Response, or throw. notionPages: page id -> properties.
    // unsafe: caption -> what the safety check finds, or ''. media: WhatsApp media id -> bytes. send: WhatsApp message -> true, or false or a status when it is not taken.
    Object.assign(world, { pages: {}, search: () => [], ai: () => { throw new Error('No AI answer set'); }, picture: () => { throw new Error('No image set'); }, review: () => 'none', unsafe: () => '', media: {}, linkedin: {}, linkedinCalls: [], meta: {}, metaCalls: [], notion: null, notionPages: new Map(), notionCalls: [], send: () => true, sent: [], uploads: [], checked: [], pictures: [], reviews: [], requests: [], searches: [], aiCalls: [] });
}
resetWorld();

const realRequest = http.request;
const server = http.createServer(async (req, res) => {
    const url = req.headers['x-test-url'];
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (url === 'https://api.tavily.com/search') {
        const { query } = JSON.parse(Buffer.concat(chunks));
        world.searches.push(query);
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ results: world.search(query) }));
    }
    world.requests.push(url);
    const page = world.pages[url];
    if (page === undefined) return res.writeHead(404).end();
    const { status = 200, headers = {}, body = '' } = typeof page === 'string' || Buffer.isBuffer(page) ? { body: page } : page;
    return res.writeHead(status, headers).end(body);
});
server.listen(0, '127.0.0.1').unref();
await new Promise((resolve) => server.once('listening', resolve));

function fakeRequest(protocol) {
    return (first, second, third) => {
        const options = first instanceof URL ? { ...second, hostname: first.hostname, path: `${first.pathname}${first.search}` } : first;
        const callback = typeof second === 'function' ? second : third;
        const url = `${protocol}//${options.hostname || options.host}${options.path}`;
        return realRequest({ host: '127.0.0.1', port: server.address().port, method: options.method, headers: { ...options.headers, 'x-test-url': url }, signal: options.signal, agent: false }, callback);
    };
}
http.request = fakeRequest('http:');
https.request = fakeRequest('https:');

// Words that only one kind of prompt has.
const KINDS = {
    headline: 'best direct-response copywriters', headlineEditor: 'ruthless creative director', brand: 'expert brand analyst', category: 'banned category', strategy: 'Chief Content Strategist', hooks: 'You build content schedules',
    post: 'You are the lead ghostwriter for', humanize: 'Senior Human Editor', validate: 'professional content editor', brief: 'campaign brief',
};

/** OpenAI refuses a strict answer format in which any field is optional. */
function checkFormat({ strict, schema } = {}) {
    if (!strict) return;
    JSON.stringify(schema, (key, value) => {
        const missing = Object.keys(value?.type === 'object' ? value.properties || {} : {}).filter((name) => !value.required?.includes(name));
        if (missing.length) throw new Error(`Invalid schema for response_format: missing ${missing.join(', ')}`);
        return value;
    });
}
/** Claude 5 refuses a changed temperature or top-p, and its thinking uses up a small reply limit. */
function checkClaude5({ model, temperature, top_p: topP, max_output_tokens: limit }) {
    if (!/claude-sonnet-5/.test(model)) return;
    if (temperature !== undefined || topP !== undefined) throw new Error('temperature and top_p are not supported by this model');
    if (!(limit >= 16000)) throw new Error('No room to think in this test');
}
/** Merge drops the JSON schema for Claude 5. Without the schema in the prompt it answers in plain words, and with it perhaps in a code fence. */
function asMergeSends({ model, text, input }, json) {
    if (!/claude-sonnet-5/.test(model)) return json;
    const asked = Object.keys(text.format.schema.properties).every((name) => JSON.stringify(input[0]).includes(`\\"${name}\\":{`));
    return asked ? `\`\`\`json\n${json}\n\`\`\`` : '1. **A title**\n2. **Another title**';
}
const refusal = (error) => Response.json({ error: { message: error.message, type: 'invalid_request_error', code: 'refused' } }, { status: error.status || 400 });

/** WhatsApp: sends are kept in world.sent, uploads in world.uploads. */
async function whatsappReply(url, { method = 'GET', body } = {}) {
    if (url.startsWith('https://lookaside.')) return new Response(await world.media[url.split('/').at(-1)]);
    if (url.endsWith('/messages')) {
        const message = JSON.parse(body);
        const answer = world.send(message);
        if (answer !== true) return Response.json({ error: { message: 'Refused', code: 1 } }, { status: answer || 500 });
        world.sent.push(message);
        return Response.json({ messages: [{ id: `out-${world.sent.length}` }] });
    }
    if (method === 'POST' && url.endsWith('/media')) {
        world.uploads.push(Buffer.from(await body.get('file').arrayBuffer()));
        return Response.json({ id: `up-${world.uploads.length}` });
    }
    const id = url.split('/').at(-1);
    return Response.json({ url: `https://lookaside.fbsbx.com/${id}`, mime_type: 'image/png', file_size: world.media[id]?.length });
}

/** The image model. An edit carries the template as a file; a plain request is JSON. */
async function pictureReply(body) {
    const fields = typeof body === 'string' ? JSON.parse(body) : Object.fromEntries(body);
    const call = { model: fields.model, prompt: fields.prompt, size: fields.size, template: fields.image ? Buffer.from(await fields.image.arrayBuffer()) : null };
    world.pictures.push(call);
    const picture = await world.picture(call);
    if (Buffer.isBuffer(picture)) return Response.json({ created: 1, data: [{ b64_json: picture.toString('base64') }] });
    return Response.json({ error: { message: 'refused' } }, picture);
}

/** The image reviewer sees the finished image and answers with one flaw, or 'none'. */
async function reviewReply(body) {
    const { messages, model, response_format: format } = JSON.parse(body);
    try { checkFormat(format?.json_schema); } catch (error) { return refusal(error); }
    const answer = (content) => Response.json({ id: 'r', created: 1, model, choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(content) }, finish_reason: 'stop' }] });
    if (messages[0].content.startsWith('Safety check')) {
        const parts = [messages.at(-1).content].flat();
        const caption = typeof parts[0] === 'string' ? parts[0] : parts[0].text;
        world.checked.push({ caption, hasImage: parts.length === 2 });
        try {
            const reason = await world.unsafe(caption);
            return answer({ verdict: reason ? 'unsafe' : 'ok', reason });
        } catch (error) { return refusal(error); }
    }
    const [facts, artwork] = messages.at(-1).content;
    const call = { ...JSON.parse(facts.text), artwork: Buffer.from(artwork.image_url.url.split(',')[1], 'base64') };
    world.reviews.push(call);
    const issue = await world.review(call);
    if (!issue) return Response.json({ error: { message: 'down' } }, { status: 500 });
    return answer({ issue, evidence: 'Seen top left' });
}

/** LinkedIn. Every call is kept, and answered as LinkedIn does unless the test sets another answer. */
async function linkedinReply(url, { headers = {}, body } = {}) {
    const name = url.endsWith('/accessToken') ? 'token' : url.endsWith('/userinfo') ? 'member' : url.includes('registerUpload') ? 'register' : url.endsWith('/ugcPosts') ? 'create' : 'upload';
    const call = { name, url, auth: headers.Authorization, body: name === 'token' ? Object.fromEntries(body) : typeof body === 'string' ? JSON.parse(body) : body };
    world.linkedinCalls.push(call);
    const custom = await world.linkedin[name]?.(call);
    if (custom) return custom;
    const count = world.linkedinCalls.filter((one) => one.name === name).length;
    return {
        token: () => Response.json({ access_token: `token-${count}`, expires_in: 5_184_000, scope: 'email,openid,profile,w_member_social' }),
        member: () => Response.json({ sub: 'abc', name: 'Asha', email: 'asha@acme.example' }),
        register: () => Response.json({ value: { asset: `urn:li:digitalmediaAsset:${count}`, uploadMechanism: { 'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest': { uploadUrl: 'https://api.linkedin.com/mediaUpload/x' } } } }),
        upload: () => new Response(null, { status: 201 }),
        create: () => Response.json({ id: `urn:li:share:${count}` }, { status: 201 }),
    }[name]();
}

/** Notion with one list. Pages are kept in world.notionPages. */
async function notionReply(url, { method, body }) {
    const call = { method, path: new URL(url).pathname.replace('/v1/', ''), body: JSON.parse(body) };
    world.notionCalls.push(call);
    const custom = await world.notion?.(call);
    if (custom) return custom;
    if (call.path.endsWith('/query')) {
        const wanted = call.body.filter.rich_text.equals;
        return Response.json({ results: [...world.notionPages].filter(([, page]) => page['KG Lead ID'].rich_text[0].text.content === wanted).map(([id]) => ({ id })) });
    }
    const id = method === 'POST' ? `page-${world.notionPages.size + 1}` : call.path.split('/')[1];
    world.notionPages.set(id, { ...world.notionPages.get(id), ...call.body.properties });
    return Response.json({ id });
}

globalThis.fetch = async (input, init) => {
    const url = String(input?.url || input);
    if (url.startsWith('https://api.notion.com/')) return notionReply(url, init);
    if (/^https:\/\/(?:www|api)\.linkedin\.com\//.test(url)) return linkedinReply(url, init);
    // WhatsApp's ids are numbers. The Pages and accounts in fake-meta.mjs have names.
    if (/^https:\/\/graph\.facebook\.com\/v[\d.]+\/(?!\d+(?:\/|$))/.test(url)) return metaReply(url, init, { calls: world.metaCalls, answers: world.meta });
    if (/^https:\/\/(?:graph\.facebook\.com|lookaside\.fbsbx\.com)\//.test(url)) return whatsappReply(url, init);
    const provider = url.includes('merge.dev') ? 'merge' : url.includes('openrouter.ai') ? 'openrouter' : null;
    if (!provider) throw new Error(`Unexpected request in a test: ${url}`);
    if (url.includes('/images/')) return pictureReply(init.body);
    if (url.endsWith('/chat/completions')) return reviewReply(init.body);
    const body = JSON.parse(init.body);
    const text = JSON.stringify(body.input);
    const kind = Object.keys(KINDS).find((name) => text.includes(KINDS[name])) || 'other';
    const call = { provider, model: body.model, kind, prompt: body.input.at(-1).content.map((part) => part.text).join('') };
    world.aiCalls.push(call);
    try {
        checkFormat(body.text?.format);
        checkClaude5(body);
        const reply = await world.ai(call);
        const answer = typeof reply === 'string' ? reply : asMergeSends(body, JSON.stringify(reply));
        return Response.json({ id: 'r', created_at: 1, model: body.model, output: [{ type: 'message', role: 'assistant', id: 'm', content: [{ type: 'output_text', text: answer, annotations: [] }] }], usage: { input_tokens: 10, output_tokens: 5 } });
    } catch (error) {
        return refusal(error);
    }
};

/** A complete, valid answer for the brand extraction. */
export const brandAnswer = (changes = {}) => ({
    brandName: 'Acme Clinics', industry: 'E-commerce/Retail', description: 'Acme sells garden tools online. It ships across India.', colors: '#112233, #445566', font: 'Inter',
    visualStyle: 'Minimalist, Modern', toneOfVoice: 'Friendly', allowedTones: ['bold', 'playful'], missionStatement: 'Better gardens for everyone', targetAudience: 'Home gardeners in Indian cities',
    social_facebook: '', social_linkedin: '', social_instagram: '', social_twitter: '', social_youtube: '', social_blog: '', social_gmb: '',
    dos: 'Be clear', donts: 'No slang', compliance: '', forbiddenWords: 'cheap', competitors: [{ name: 'Rival', socialLinks: 'https://www.rival.example/shop' }], defaultHashtag: '#Acme', ...changes,
});

export const briefAnswer = (changes = {}) => ({
    objective: 'Sales', description: 'Show home gardeners how the right tool saves an hour every weekend, so they browse the shop.', primary_cta: 'Shop the tools',
    audience: 'Home gardeners', audience_type: 'B2C', offering_type: 'Product', claim_restrictions: '', ...changes,
});

export const strategyAnswer = (changes = {}) => ({
    theme: 'Saturdays back', pillars: ['Time', 'Care', 'Tools'], angle: 'Tools that give time back', keywords: ['gardening'], audience_persona: 'Busy gardener',
    primary_objective: 'Sell more spades', target_audience_profile: 'City gardeners short on time', key_messages: ['Good tools save time', 'Built to last', 'Easy to clean'], ...changes,
});
