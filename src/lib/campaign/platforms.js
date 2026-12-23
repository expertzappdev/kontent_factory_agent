/** The order leads see their posts in. The names are the ones KontentGro uses. */
export const PLATFORMS = ['LinkedIn', 'Instagram', 'Facebook'];
export const TOTAL_POSTS = 3;
export const countPosts = (mix) => mix.reduce((sum, { count }) => sum + count, 0);

/** Checks the lead's choice and puts it in our order: [{ platform, count }]. Throws when it is not 3 posts, or just 1. */
export function normalizeMix(mix) {
    const counts = Object.fromEntries(PLATFORMS.map((platform) => [platform, 0]));
    for (const { platform, count } of mix) {
        if (!PLATFORMS.includes(platform) || !Number.isInteger(count) || count < 0) throw new Error('Unknown platform or post count');
        counts[platform] += count;
    }
    const chosen = PLATFORMS.filter((platform) => counts[platform]).map((platform) => ({ platform, count: counts[platform] }));
    if (![1, TOTAL_POSTS].includes(countPosts(chosen))) throw new Error(`The mix must add up to ${TOTAL_POSTS} posts, or 1`);
    return chosen;
}

/** The platforms that are switched on (LAUNCH_CHANNELS), in our order. All of them when it is not set. */
export function enabledPlatforms(setting = process.env.LAUNCH_CHANNELS) {
    if (!setting?.trim()) return PLATFORMS;
    const wanted = setting.split(',').map((name) => name.trim().toLowerCase()).filter(Boolean);
    const known = PLATFORMS.filter((platform) => wanted.includes(platform.toLowerCase()));
    // A typing mistake must not quietly switch a platform off.
    if (!known.length || known.length !== new Set(wanted).size) throw new Error('LAUNCH_CHANNELS must list linkedin, instagram or facebook');
    return known;
}

export const mixText = (mix, separator = ' + ') => mix.map(({ platform, count }) => `${count} ${platform}`).join(separator);

function option(...picks) {
    const mix = normalizeMix(picks.map((platform) => ({ platform, count: 1 })));
    const id = `mix:${PLATFORMS.map((platform) => `${platform[0].toLowerCase()}${mix.find((entry) => entry.platform === platform)?.count || 0}`).join('')}`;
    return { id, title: mixText(mix), mix };
}

/** Which platform each of the lead's reference images is for, in the order the bot asks for them. */
export const imagePlatforms = (platforms = enabledPlatforms()) => mixOptions(platforms)[0].mix.flatMap(({ platform, count }) => Array(count).fill(platform));

/**
 * The reference image for each post, or null when there is none. A post gets the image that was sent for its platform. The
 * lead may then have chosen other platforms, or sent fewer images: a post without one gets an image nobody uses, else the first.
 */
export function matchImages(posts, images, meantFor = imagePlatforms()) {
    const free = images.map((image, index) => ({ image, platform: meantFor[index] }));
    const own = posts.map(({ platform }) => {
        const place = free.findIndex((entry) => entry.platform === platform);
        return place < 0 ? null : free.splice(place, 1)[0].image;
    });
    return own.map((image) => image ?? free.shift()?.image ?? images[0] ?? null);
}

/** Only one post, on one of these platforms. It has its own question, because the list below is full. */
export const singleOptions = (platforms = enabledPlatforms()) => platforms.map((platform) => ({ ...option(platform), title: platform }));

/**
 * Every way to split the posts over these platforms, the recommended one first: [{ id, title, mix }]. With 3 platforms
 * there are 10, as many as a WhatsApp list can show, and every title fits its 24 characters.
 */
export function mixOptions(platforms = enabledPlatforms()) {
    const options = [
        ...platforms.map((platform) => option(platform, platform, platform)),
        ...platforms.flatMap((most) => platforms.filter((other) => other !== most).map((other) => option(most, most, other))),
    ];
    if (platforms.length === 3) return [{ ...option(...platforms), title: '1 each (recommended)' }, ...options];
    if (platforms.length === 1) return options;
    const best = options.find(({ mix }) => mix[0].platform === platforms[0] && mix[0].count === 2);
    return [best, ...options.filter((entry) => entry !== best)];
}
