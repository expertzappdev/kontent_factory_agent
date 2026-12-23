/** The order leads see their posts in. The names are the ones KontentGro uses. */
export const PLATFORMS = ['LinkedIn', 'Instagram', 'Facebook'];
export const TOTAL_POSTS = 3;

/** Checks the lead's choice and puts it in our order: [{ platform, count }]. Throws when it is not exactly 3 posts. */
export function normalizeMix(mix) {
    const counts = Object.fromEntries(PLATFORMS.map((platform) => [platform, 0]));
    for (const { platform, count } of mix) {
        if (!PLATFORMS.includes(platform) || !Number.isInteger(count) || count < 0) throw new Error('Unknown platform or post count');
        counts[platform] += count;
    }
    const chosen = PLATFORMS.filter((platform) => counts[platform]).map((platform) => ({ platform, count: counts[platform] }));
    if (chosen.reduce((sum, { count }) => sum + count, 0) !== TOTAL_POSTS) throw new Error(`The mix must add up to ${TOTAL_POSTS} posts`);
    return chosen;
}
