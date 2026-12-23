import 'server-only';
import { architectContentPlan, developContentStrategy, performDeepResearch } from '@/core/lib/ai/engine/core/orchestrator_hooks_v2';
import { writeBrief } from '@/lib/brand/auto-brief.server';
import { createLogger } from '@/lib/logger';
import { brokenRule } from '@/lib/campaign/house-rules';
import { countPosts, normalizeMix } from '@/lib/campaign/platforms';

const logger = createLogger({ area: 'campaign-plan' });
// Where KontentGro puts 3 posts in a 7 day campaign. The day also picks the structure of the post.
const DAYS = [1, 4, 7];

/** Runs a step again once when its result is a stand-in. KontentGro shows stand-ins to a person; a lead must never get one. */
async function twice(step, run, problemWith) {
    for (let attempt = 1; ; attempt += 1) {
        const result = await run();
        const problem = problemWith(result, attempt);
        if (!problem) return result;
        logger.warn(`${step} not usable`, { attempt, problem });
        if (attempt === 2) throw new Error(`${step} failed: ${problem}`);
    }
}

/** developContentStrategy hides an AI failure behind this generic strategy. */
const isStandInStrategy = (strategy, brand) => strategy.theme === `${brand.name || 'Brand'} growth plan` && strategy.key_messages?.[0] === 'We solve a real business problem.';

/** Everything that does not depend on the lead's platforms, so it can run while they are still answering. */
export async function prepareCampaign(brand, answers) {
    const [research, campaign] = await Promise.all([performDeepResearch({}, brand), writeBrief(brand, answers)]);
    const strategy = await twice('Strategy', () => developContentStrategy(campaign, brand, research), (result) => isStandInStrategy(result, brand) && 'the AI gave no strategy');
    return { campaign, research, strategy };
}

const bare = (text) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** architectContentPlan fills gaps with names such as "LinkedIn Content Update #4", which would become the first line of a post. */
function hookProblem(posts, wanted) {
    if (posts.length !== wanted) return `${posts.length} hooks instead of ${wanted}`;
    const hooks = posts.map(({ title }) => title?.trim() || '');
    if (hooks.some((hook) => hook.length < 10)) return 'a hook is empty or too short';
    if (hooks.some((hook) => /\b(?:content update|insight) #\d+/i.test(hook))) return 'a hook is a stand-in name';
    if (hooks.some((hook) => /\[[^\]]+\]|\{\{/.test(hook))) return 'a hook has an unfilled blank';
    if (new Set(hooks.map(bare)).size !== hooks.length) return 'two hooks are the same';
    return null;
}

/** The hooks for the lead's mix, written in one call so they differ: [{ type, title, day }] in platform order. */
export async function planHooks({ brand, campaign, research, strategy }, mix) {
    const distribution = normalizeMix(mix).map((entry) => ({ ...entry, frequency: 'Custom' }));
    const platforms = distribution.map(({ platform }) => platform);
    const posts = await twice('Hooks', () => architectContentPlan({ ...campaign, platforms, distribution_plan: distribution }, brand, research, strategy),
        // The post starts with its hook, so a rule broken here cannot be put right later. It is worth a new try, but not a failure.
        (hooks, attempt) => hookProblem(hooks, countPosts(distribution)) || (attempt === 1 && hooks.map(({ title }) => brokenRule(title)).find(Boolean)));
    // KontentGro gives each post the platform it asked for, even when the AI labels it "LinkedIn Post".
    const typeOf = (post) => platforms.find((platform) => post.type.toLowerCase().includes(platform.toLowerCase()));
    return posts.map((post) => ({ type: typeOf(post), title: post.title.trim() }))
        .sort((a, b) => platforms.indexOf(a.type) - platforms.indexOf(b.type))
        .map((post, index) => ({ ...post, day: `Day ${DAYS[index]}` }));
}
