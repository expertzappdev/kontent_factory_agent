// Time and cost of one hand-run step, taken from the log lines the app already writes.
import { saveFile } from '@/lib/storage.server';

// US dollars per 1 million tokens, from the providers' price lists.
const PRICES = { 'gpt-4o': [2.5, 10], 'gpt-4o-mini': [0.15, 0.6], 'claude-sonnet-5-5': [2, 10] };

/** The cost of a call, or null when it is not known. An unknown cost must never look like a free call. */
export function costOf({ message, status, cost, cost_estimate, model, prompt_tokens, completion_tokens }) {
    if (message === 'Image made') return cost;
    if (status !== 'success') return null;
    if (Number.isFinite(cost_estimate)) return cost_estimate;
    const price = PRICES[model?.replace(/^\w+\//, '').replace('sonnet-5.5', 'sonnet-5-5')];
    return price ? (prompt_tokens * price[0] + completion_tokens * price[1]) / 1e6 : null;
}

/** Starts watching. The returned function saves usage-<step>.json in the folder. */
export function trackUsage(step) {
    const started = Date.now();
    const calls = [];
    const write = console.info;
    console.info = (...args) => {
        write(...args);
        if (!/^\{.*"message":"(?:AI call|Image made)"/.test(args[0])) return;
        const entry = JSON.parse(args[0]);
        calls.push({ phase: entry.phase || 'image', model: entry.model, ok: entry.status !== 'error', seconds: Math.round(entry.duration_ms / 1000), cost: costOf(entry) });
    };
    return (folder) => saveFile(folder, `usage-${step}.json`, JSON.stringify({ seconds: Math.round((Date.now() - started) / 1000), calls }, null, 2));
}

/** Refuses image requests above the limit before they are sent, retries and corrections included. */
export function limitImages(limit) {
    const send = globalThis.fetch;
    let sent = 0;
    globalThis.fetch = (input, init) => {
        if (!String(input?.url || input).includes('/images/')) return send(input, init);
        sent += 1;
        if (sent > limit) return Promise.resolve(Response.json({ error: { message: `Limit of ${limit} images reached` } }, { status: 402 }));
        return send(input, init);
    };
}
