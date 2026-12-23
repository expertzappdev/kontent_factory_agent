import assert from 'node:assert/strict';
import { test } from 'node:test';
import config from '../../src/core/core-config.json' with { type: 'json' };
import { briefAnswer, strategyAnswer, world } from '../support/network.mjs';

// OpenRouter has no credit, so its key is left empty.
process.env.OPENROUTER_API_KEY = '';
const { prepareCampaign } = await import('@/lib/campaign/plan.server');
const { writePosts } = await import('@/lib/campaign/write-post.server');

config.tables.ai_settings = [{ active: 1, config_payload: { retry: { maxAttempts: 2, baseDelayMs: 1 } } }];
const brand = { name: 'Acme', industry: 'Retail', description: 'Garden tools for busy people.', allowed_tones: ['bold'], website_url: 'https://acme.example' };

test('without an OpenRouter key, a failure at Merge is tried again at Merge and nothing goes to OpenRouter', async () => {
    const failed = new Set();
    world.ai = ({ kind, prompt }) => {
        // Merge refuses the first request of every kind. The AI library does not repeat a 403 by itself, so our code has to.
        if (!failed.has(kind)) {
            failed.add(kind);
            throw Object.assign(new Error('Merge refused'), { status: 403 });
        }
        if (kind === 'brief') return briefAnswer();
        if (kind === 'strategy') return strategyAnswer();
        if (kind === 'post') return `${/verbatim with this text:\n(.+)/.exec(prompt)[1]}\n\nWe bought the cheap one and it bent in wet clay, so we lost a whole morning. Now I check the weld first, and I buy once.`;
        throw new Error('Not needed here');
    };
    const plan = { brand, ...await prepareCampaign(brand) };
    const [post] = await writePosts([{ type: 'LinkedIn', title: 'One spade broke at 7 am.', day: 'Day 1' }], plan);
    assert.match(post.caption, /check the weld first/);
    assert.ok(failed.has('brief') && failed.has('strategy') && failed.has('post'));
    assert.deepEqual([...new Set(world.aiCalls.map(({ provider }) => provider))], ['merge']);
    assert.equal(world.aiCalls.filter(({ kind }) => kind === 'post')[0].model, 'anthropic/claude-sonnet-5-5');
});
