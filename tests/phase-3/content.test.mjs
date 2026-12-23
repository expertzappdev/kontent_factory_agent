import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import config from '../../src/core/core-config.json' with { type: 'json' };
import { briefAnswer, resetWorld, strategyAnswer, world } from '../support/network.mjs';

const { formatForPlatform } = await import('@/core/lib/ai/engine/postFormatter');
const { normalizeMix } = await import('@/lib/campaign/platforms');
const { planHooks, prepareCampaign } = await import('@/lib/campaign/plan.server');
const { captionProblem, writePosts } = await import('@/lib/campaign/write-post.server');

// KontentGro waits between tries; tests do not.
config.tables.ai_settings = [{ active: 1, config_payload: { retry: { maxAttempts: 2, baseDelayMs: 1 } } }];
config.tables.creative_styles = [{ name: 'bold, playful', prompt_logic: 'STYLE FROM SNAPSHOT' }];
config.tables.ai_detection_flags = [{ pattern: 'FLAG FROM SNAPSHOT', reason: '', active: 1 }];
Math.random = () => 0;

const brand = { name: 'Acme', industry: 'Retail', description: 'Garden tools for busy people.', target_audience: 'City gardeners', allowed_tones: ['bold', 'playful'], default_hashtag: '#Acme', website_url: 'https://acme.example' };
const mix = (linkedin, instagram, facebook) => [{ platform: 'Facebook', count: facebook }, { platform: 'LinkedIn', count: linkedin }, { platform: 'Instagram', count: instagram }];
const HOOKS = ['My spade broke at 7 am.', 'Three minutes. That is all weeding took.', 'Your knees are not the problem.'];
const hooksAnswer = (types = ['Facebook', 'LinkedIn Post', 'Instagram'], titles = HOOKS) => ({ posts: types.map((type, index) => ({ id: 'new', day: `Day ${index + 1}`, type, title: titles[index] })) });

const BODY = `I bought the cheap one. Bad call.

It bent in wet clay, and I lost a whole morning. (My neighbour laughed.) That's when I learned to check the weld first.

• 30 minutes saved each week 🌱
• No sore wrists 💪
• One wipe and it's clean ✨

So here's my rule now 🌿. Buy once, then look after it 🌻. Most people don't.

Comment "spade" and I'll share the list.

#gardening #tools`;
const reply = ({ hook = HOOKS[0], body = BODY, score = 95, tail = '' } = {}) => `${hook}\n\n${body}\n\n<image_prompt>A spade</image_prompt>\n<video_prompt>Opening shot</video_prompt>
<self_audit>{"score": ${score}, "checks": {}, "feedback": "Sharper ending"}</self_audit>\n<image_text>{"aspect_ratio": "4:5", "headlines": [{"angle": "pain", "text": "Your spade is slowing you down", "cta": "Check the weld"}]}</image_text>${tail}`;
/** Answers a post request with the hook it was given. */
const goodPost = ({ prompt }, options = {}) => reply({ hook: /verbatim with this text:\n(.+)/.exec(prompt)[1], ...options });
const answers = (changes = {}) => (call) => ({ brief: () => briefAnswer(), strategy: () => strategyAnswer(), hooks: () => hooksAnswer(), post: goodPost, ...changes })[call.kind](call);
const calls = (kind) => world.aiCalls.filter((call) => call.kind === kind);
const plan = { brand, campaign: { name: 'Acme - May', objective: 'Sales', description: 'Sell spades', calendar_duration: '7 Days', language: 'English', tone: 'Default Brand Tone' }, research: { trends: '', painPoints: '' }, strategy: strategyAnswer() };
const threePosts = [{ type: 'LinkedIn', title: HOOKS[0], day: 'Day 1' }, { type: 'Instagram', title: HOOKS[1], day: 'Day 4' }, { type: 'Facebook', title: HOOKS[2], day: 'Day 7' }];

beforeEach(() => { resetWorld(); world.ai = answers(); });

test('mix: our order, exactly 3 posts, only our platforms', () => {
    assert.deepEqual(normalizeMix(mix(1, 1, 1)), [{ platform: 'LinkedIn', count: 1 }, { platform: 'Instagram', count: 1 }, { platform: 'Facebook', count: 1 }]);
    assert.deepEqual(normalizeMix(mix(0, 2, 1)).map(({ platform }) => platform), ['Instagram', 'Facebook']);
    for (const bad of [[], mix(1, 1, 0), mix(2, 2, 2), mix(4, -1, 0), mix(1.5, 1.5, 0), [{ platform: 'X', count: 3 }], [{ platform: 'LinkedIn', count: '3' }]]) assert.throws(() => normalizeMix(bad));
});

test('from brand to 3 posts: right platforms, own prompts, settings from the snapshot', async () => {
    const prepared = { brand, ...await prepareCampaign(brand) };
    assert.equal(world.searches.length, 3);
    const hooks = await planHooks(prepared, mix(1, 1, 1));
    assert.deepEqual(hooks, [{ type: 'LinkedIn', title: HOOKS[1], day: 'Day 1' }, { type: 'Instagram', title: HOOKS[2], day: 'Day 4' }, { type: 'Facebook', title: HOOKS[0], day: 'Day 7' }]);
    assert.equal(calls('hooks').length, 1);
    assert.match(calls('hooks')[0].prompt, /STYLE FROM SNAPSHOT[\s\S]*LinkedIn: 1 posts/);

    const posts = await writePosts(hooks, prepared);
    assert.deepEqual(posts.map(({ platform, quality, hook }) => [platform, quality, hook]), [['LinkedIn', 'ok', HOOKS[1]], ['Instagram', 'ok', HOOKS[2]], ['Facebook', 'ok', HOOKS[0]]]);
    for (const [index, name] of ['LINKEDIN', 'INSTAGRAM', 'FACEBOOK'].entries()) {
        const { prompt } = calls('post')[index];
        assert.match(prompt, new RegExp(`\\[${name} RULES\\]`));
        assert.match(prompt, /FLAG FROM SNAPSHOT/);
        assert.match(prompt, /Show home gardeners how the right tool/);
        assert.doesNotMatch(posts[index].caption, /<|Opening shot|Sharper ending/);
        assert.match(posts[index].caption, /#Acme/);
        assert.deepEqual(posts[index].imageText.headlines[0], { angle: 'pain', text: 'Your spade is slowing you down', cta: 'Check the weld' });
    }
    assert.ok(posts[0].caption.normalize('NFKC').startsWith(HOOKS[1]));
});

test('Claude Sonnet 5.5 writes; when Merge does not have it, OpenRouter is asked', async () => {
    world.ai = answers({ post: (call) => {
        if (call.provider === 'merge') throw Object.assign(new Error('The model does not exist'), { status: 404 });
        return goodPost(call);
    } });
    const [post] = await writePosts(threePosts.slice(0, 1), plan);
    assert.equal(post.quality, 'ok');
    assert.deepEqual(calls('post').map(({ provider, model }) => [provider, model]), [['merge', 'anthropic/claude-sonnet-5-5'], ['openrouter', 'anthropic/claude-sonnet-5.5']]);
});

test('one platform for all 3 posts gives 3 different hooks', async () => {
    world.ai = answers({ hooks: () => hooksAnswer(['LinkedIn', 'LinkedIn', 'LinkedIn']) });
    assert.deepEqual((await planHooks(plan, mix(3, 0, 0))).map(({ type, title }) => [type, title]), HOOKS.map((hook) => ['LinkedIn', hook]));
});

test('a stand-in hook never gets through: one new try, then failure', async () => {
    const bad = {
        'AI is down': () => { throw new Error('down'); },
        'one hook missing': () => hooksAnswer(['Facebook', 'LinkedIn']),
        'wrong platform': () => hooksAnswer(['Facebook', 'LinkedIn', 'TikTok']),
        'empty hook': () => hooksAnswer(undefined, [HOOKS[0], ' ', HOOKS[2]]),
        'same hook twice': () => hooksAnswer(undefined, [HOOKS[0], 'my spade broke, at 7 AM', HOOKS[2]]),
        'unfilled blank': () => hooksAnswer(undefined, [HOOKS[0], 'We asked [NUMBER] gardeners.', HOOKS[2]]),
    };
    for (const [name, hooks] of Object.entries(bad)) {
        world.ai = answers({ hooks });
        await assert.rejects(planHooks(plan, mix(1, 1, 1)), /Hooks failed/, name);
    }
    let tries = 0;
    world.ai = answers({ hooks: () => { tries += 1; return tries === 1 ? hooksAnswer(['Facebook']) : hooksAnswer(); } });
    assert.equal((await planHooks(plan, mix(1, 1, 1))).length, 3);
    assert.equal(tries, 2);
});

test('a stand-in strategy never gets through', async () => {
    let failures = 2; // One full round of tries fails, the next works.
    world.ai = answers({ strategy: () => { if (failures-- > 0) throw new Error('down'); return strategyAnswer(); } });
    assert.equal((await prepareCampaign(brand)).strategy.theme, 'Saturdays back');
    world.ai = answers({ strategy: () => { throw new Error('down'); } });
    await assert.rejects(prepareCampaign(brand), /Strategy failed/);
});

test('a weak post gets one new attempt; the better one is kept and marked low', async () => {
    const scores = [40, 40, 60, 60, 99];
    let written = 0;
    world.ai = answers({ post: (call) => goodPost(call, { score: scores[written], body: `${BODY.replace('Bad call', `Version ${written++}`)}` }) });
    const [low] = await writePosts(threePosts.slice(2), plan);
    assert.equal(low.quality, 'low');
    assert.match(low.caption, /Version [23]/);
    assert.equal(written, 4); // KontentGro writes and corrects once per attempt.

    written = 0;
    world.ai = answers({ post: (call) => goodPost(call, { score: written++ < 2 ? 40 : 95 }) });
    assert.equal((await writePosts(threePosts.slice(2), plan))[0].quality, 'ok');
    written = 0;
    world.ai = answers({ post: (call) => { if (written++ < 2) return goodPost(call, { score: 40 }); throw new Error('down'); } });
    assert.equal((await writePosts(threePosts.slice(2), plan))[0].quality, 'low');
});

test('a word the brand forbids counts as weak', async () => {
    const strict = { ...plan, brand: { ...brand, forbidden_words: 'cheapest, sore wrists\nnever' } };
    let written = 0;
    world.ai = answers({ post: (call) => goodPost(call, written++ ? { body: BODY.replace('No sore wrists', 'Less strain') } : {}) });
    const [post] = await writePosts(threePosts.slice(2), strict);
    assert.equal(written, 2);
    assert.equal(post.quality, 'ok');
    assert.doesNotMatch(post.caption, /sore wrists/);
    world.ai = answers();
    assert.equal((await writePosts(threePosts.slice(2), strict))[0].quality, 'low');
    assert.equal((await writePosts(threePosts.slice(2), { ...plan, brand: { ...brand, forbidden_words: 'cheap one-off, wris' } }))[0].quality, 'ok');
});

test('text that is not a clean post is never shown, whatever its score', async () => {
    let written = 0;
    const passes = () => ({ checks: { cta_aligned: true, tone_match: true, platform_format: true, no_ai_cliches: true, unsubstantiated_claims: false, missing_disclaimers: false }, feedback: '', score: 99 });
    const cutShort = (call) => `${goodPost(call).split('</video_prompt>')[0]}`;
    world.ai = answers({ post: (call) => (written++ === 0 ? cutShort(call) : goodPost(call)), validate: passes });
    const [post] = await writePosts(threePosts.slice(2), plan);
    assert.doesNotMatch(post.caption, /video_prompt|Opening shot/);
    // Even a weak clean post beats a high-scoring one with writer notes in it.
    written = 0;
    world.ai = answers({ post: (call) => (written++ === 0 ? cutShort(call) : goodPost(call, { score: 40 })), validate: passes });
    const [weak] = await writePosts(threePosts.slice(2), plan);
    assert.equal(weak.quality, 'low');
    assert.doesNotMatch(weak.caption, /video_prompt|Opening shot/);
    world.ai = answers({ post: cutShort, validate: passes });
    await assert.rejects(writePosts(threePosts.slice(2), plan), /Facebook post failed: writer notes/);
    world.ai = answers({ post: () => 'I am sorry, I cannot assist' });
    await assert.rejects(writePosts(threePosts.slice(2), plan), /Facebook post failed/);
});

test('caption rules', () => {
    const words = (count) => 'word '.repeat(count).trim();
    assert.equal(captionProblem('LinkedIn', `${HOOKS[0]} ${BODY}`), null);
    assert.equal(captionProblem('Facebook', `Here's what nobody tells you about a spade. ${BODY}`), null);
    for (const [platform, caption, problem] of [
        ['Facebook', words(5), /short/], ['LinkedIn', words(601), /too long/], ['Instagram', words(441), /too long/],
        ['Instagram', `${words(20)} ${Array.from({ length: 31 }, (_, index) => `#tag${index}`).join(' ')}`, /hashtags/],
        ['Facebook', `${BODY} Read it here: [link to guide]`, /blank/], ['Facebook', `${BODY} {{name}}`, /blank/],
        ['Facebook', `Here is your Facebook post: ${BODY}`, /reply to us/], ['LinkedIn', `𝐋𝐢𝐧𝐤𝐞𝐝𝐈𝐧 𝐂𝐨𝐧𝐭𝐞𝐧𝐭 𝐔𝐩𝐝𝐚𝐭𝐞 #𝟒 ${BODY}`, /stand-in/],
        ['Facebook', `${BODY} <self_audit>{"score": 9`, /notes/],
    ]) assert.match(captionProblem(platform, caption), problem);
});

test('the word filter keeps sentences whole', () => {
    const line = (text) => formatForPlatform(`Hook\n\n${text}\n\n#a`, 'Facebook').split('\n')[2];
    for (const same of ['We reduce no-shows by 30%.', 'Reminders prevent missed visits.', 'Are you ready to grow?', 'Vital Care opened a new clinic.', 'It is an essential part of the job.']) assert.equal(line(same), same);
    for (const [before, after] of [
        ['Notably, sales rose 12%.', 'Sales rose 12%.'], ['We won. Ultimately, trust did it.', 'We won. Trust did it.'], ["It's worth noting that sales rose.", 'Sales rose.'],
        ['Harnessing data saved a week.', 'Using data saved a week.'], ['Sales skyrocketed in May.', 'Sales surged in May.'], ['Let that sink in. Then act.', 'Then act.'], ["In today's market, speed wins.", 'In the current market, speed wins.'],
    ]) assert.equal(line(before), after);
});
