import { countPosts, mixText, singleOptions, TOTAL_POSTS } from '@/lib/campaign/platforms';
import { clock, dayName, when, zoneName } from '@/lib/launch/chat-times';

// Everything the bot says. A button's `id` starts with the step it belongs to.
const HOME = 'https://kontentgro.com/';

export const ASK_WEBSITE = 'Please send your website link, for example www.yourbrand.com.';
const BOT_NAME = 'Averybit Content Factory';
const INTRO = `Hi! We are ${BOT_NAME}. We create 3 ready-to-post social media posts for your business, free.\nIt takes a few minutes, right here on WhatsApp.`;
/** Leads from an ad or our website already know what this is. */
export const welcome = (source) => (['ctwa_ad', 'landing_page'].includes(source) ? `Hi! Let's create your 3 free posts. ${ASK_WEBSITE}` : `${INTRO}\n\n${ASK_WEBSITE}`);

export const checking = (host) => `Thanks! Looking at ${host} now. This takes a few seconds.`;
export const BAD_LINK = `We can't open that link. ${ASK_WEBSITE}`;
export const NEED_PAGE = 'Please send the full link to your own page or website, not just the main site.';
export const WEBSITE_USED = `This website has already had its free posts. You can create more at ${HOME}, or send another website.`;
export const WEBSITE_REFUSED = "Sorry, we can't create posts for this kind of business. If you have another website, send its link.";
export const askDescription = (host) => `We couldn't read enough on ${host}. Please tell us in one line what your business does.\n\nIf the link was wrong, send the right one.`;
export const DESCRIPTION_REFUSED = "Sorry, we can't create posts for this kind of business.";
export const DESCRIPTION_SHORT = 'Please tell us in one line what your business does, for example "We sell handmade shoes online".';
export const TRY_LATER = 'Sorry, something went wrong on our side. Please send that again in a few minutes.';

export const ASK_GOAL = {
    text: 'Great, got it! Now 3 quick questions, so the posts fit your business.\n\n*1 of 3:* What is the goal of these posts?',
    buttons: [{ id: 'goal:leads', title: 'Get enquiries' }, { id: 'goal:sales', title: 'Sell more' }, { id: 'goal:known', title: 'Get known' }],
};
export const ASK_OFFER = {
    text: '*2 of 3:* What should we promote? Tell us the product, service or offer in one message, for example "20% off on all running shoes this week".\n\nNothing special? Tap You decide.',
    buttons: [{ id: 'offer:skip', title: 'You decide' }],
};
export const ASK_ACTION = {
    text: '*3 of 3:* What should people do after seeing the post? Tap one, or write your own.',
    buttons: [{ id: 'action:visit', title: 'Visit website' }, { id: 'action:message', title: 'Message us' }, { id: 'action:call', title: 'Book a call' }],
};
export const ANSWER_REFUSED = "Sorry, we can't create posts for that. Please send a different answer.";

const SKIP_IMAGES = [{ id: 'template:skip', title: 'Skip' }];
const IMAGES_DONE = [{ id: 'template:done', title: 'Done' }];
const PLACES = ['1st', '2nd', '3rd'];
/** `platforms` says which platform each image is for, in order. */
export const askTemplates = (platforms) => ({
    text: `Thanks, that helps! Now send up to ${platforms.length} reference images, one by one. Each post follows the style of its own image:\n\n${platforms.map((platform, index) => `*${PLACES[index]} image:* ${platform}`).join('\n')}\n\nJust one image? Then all posts follow it. No image? Tap Skip.`,
    buttons: SKIP_IMAGES,
});
/** `count` images are here, and there is room for more. */
export const nextTemplate = (count, platforms) => ({
    text: `Got it, ${count} of ${platforms.length} images.\n\nNow send the *${PLACES[count]} image* for ${platforms[count]}, or tap Done to go on.`,
    buttons: IMAGES_DONE,
});
export const badTemplate = (count) => ({
    text: `We couldn't use that file. Please send a JPG, PNG or WebP photo up to 5 MB, or tap ${count ? 'Done' : 'Skip'}.`,
    buttons: count ? IMAGES_DONE : SKIP_IMAGES,
});

const instagramNote = (platforms) => (platforms.includes('Instagram') ? '\n\nInstagram needs a Business or Creator account linked to a Facebook Page.' : '');
export const askPlatforms = (mix, platforms) => ({
    text: `We'll create 3 posts: ${mixText(mix, ', ')}. Is that OK?${instagramNote(platforms)}`,
    buttons: [{ id: 'mix:ok', title: 'Looks good' }, { id: 'mix:change', title: 'Change' }, { id: 'mix:one', title: 'Only 1 post' }],
});
export const choosePlatform = (platforms) => ({
    text: `Where should your post go?${instagramNote(platforms)}`,
    buttons: singleOptions(platforms).map(({ id, title }) => ({ id, title })),
});
export const choosePlatforms = (options, platforms) => ({
    text: `Choose where your 3 posts should go.${instagramNote(platforms)}`,
    button: 'Choose',
    rows: options.map(({ id, title }, index) => ({ id, title, ...(index === 0 && platforms.length === 2 && { description: 'Recommended' }) })),
});

export const creating = (mix) => (countPosts(mix) === 1
    ? `Creating your ${mix[0].platform} post now. This takes a few minutes. We'll send it here.`
    : `Creating your 3 posts now: ${mixText(mix, ', ')}. This takes a few minutes. We'll send them here.`);
export const STILL_CREATING = "We're still creating your posts. We'll send them here as soon as they are ready.";
export const TAKING_LONGER = "Your posts are taking longer than usual. No need to do anything, we'll send them here.";
export const FAILED = `Sorry, we couldn't create your posts because of a problem on our side. You can try it at ${HOME}`;
export const TRIAL_USED = `Your free trial is over. You can create more posts at ${HOME}`;

const BODY = 1024; // The most text WhatsApp takes above buttons. A plain message can have 4,096.
const MESSAGE = 4096;
/** Cuts a long text into messages, between two lines or words. */
function pieces(text) {
    if (text.length <= MESSAGE) return [text];
    const part = text.slice(0, MESSAGE);
    const end = [part.lastIndexOf('\n'), part.lastIndexOf(' ')].find((place) => place > MESSAGE / 2) ?? MESSAGE;
    return [text.slice(0, end), ...pieces(text.slice(end).trim())];
}
const postButtons = ({ idx, status }) => {
    const now = { id: `post:send:${idx}`, title: 'Post now' };
    const plan = `post:plan:${idx}`;
    return status === 'scheduled' ? [{ id: plan, title: 'Change time' }, now] : [now, { id: plan, title: 'Schedule' }];
};

/** One finished post: the full `text` as it will be posted, and its buttons. What does not fit above the buttons goes `before`. */
export function preview(post, text, place, total) {
    const title = total === 1 ? `Your ${post.platform} post` : `Post ${place} of ${total}: ${post.platform}`;
    const whole = `${title}\n\n${text}`;
    const buttons = postButtons(post);
    return whole.length <= BODY ? { before: [], text: whole, buttons } : { before: pieces(whole), text: `${title}\n\nThe full text is in the message above.`, buttons };
}
/** `count` posts are ready of the `total` that the lead chose. */
export const previewsDone = (count, total = TOTAL_POSTS) => (total === 1
    ? 'Your post is ready! Tap Post now or Schedule under it.\n\nThe small KontentGro logo is only in this preview, not in your post.'
    : `${count === 3 ? 'Your 3 posts are ready!' : `Your posts are ready! We could finish ${count} of 3 this time.`} Tap Post now or Schedule under each post.\n\nThe small KontentGro logo is only in these previews, not in your posts.`);
export const NEARLY_READY = 'One moment, your other posts are still on their way. Please tap again when all of them are here.';

const named = ({ platform }, place) => `Post ${place} (${platform})`;
/** How a post is now, in a few words for the list. */
function shortState({ platform, status, scheduled_at: at }, zone) {
    if (status === 'scheduled') return `Scheduled for ${when(Date.parse(at), zone)}`;
    return { draft: 'Not posted yet', publishing: 'Being posted now', published: 'Live', failed: `Not accepted by ${platform}`, needs_check: `Please check your ${platform} profile` }[status];
}
/** A list with every post. */
export const myPosts = (posts, zone) => ({
    text: 'Your posts are ready. Choose one to post it, schedule it or change its time.\n\nTo see them all on a page, send "link".', button: 'My posts',
    rows: posts.map((post, index) => ({ id: `post:open:${post.idx}`, title: `Post ${index + 1}: ${post.platform}`, description: shortState(post, zone) })),
});
const opening = (post, place, intro) => `${intro ? `${intro}\n\n` : ''}${named(post, place)}: ${post.caption.trim().split('\n')[0].slice(0, 200)}`;
/** One post again with its buttons, after `intro` when there is one. */
export const postActions = (post, place, zone, intro) => ({
    text: `${opening(post, place, intro)}\n\n${post.status === 'scheduled' ? `${shortState(post, zone)}.` : 'Post it now, or choose a time?'}`,
    buttons: postButtons(post),
});
/** A post that is on its way or has gone out. */
export function postState(post, place) {
    if (post.status === 'published') return `${named(post, place)} is already live: ${post.platform_post_url}`;
    if (post.status === 'failed') return postFailed(post.platform);
    if (post.status === 'needs_check') return postUnsure(post.platform);
    return `${named(post, place)} is being posted now. We'll send you the link in a moment.`;
}

export const connect = (platform) => ({
    text: `To post on ${platform}, connect your account first. You log in at ${platform === 'LinkedIn' ? 'LinkedIn' : 'Facebook'} itself, and we never see your password.${platform === 'Instagram' ? instagramNote([platform]) : ''}\n\nThe link works once, for 15 minutes.`,
    button: `Connect ${platform}`,
});
/** The same for a post whose platform is not connected yet. */
export const connectFirst = (post, place, intro) => ({
    text: `${opening(post, place, intro)}\n\nConnect your ${post.platform} account to post or schedule it.${post.platform === 'Instagram' ? instagramNote([post.platform]) : ''}\n\nThe link works once, for 15 minutes.`,
    button: `Connect ${post.platform}`,
});
export const NEXT_POST = 'Now your next post.';
export const ALL_SET = 'All set! Every post is live or has a time. We send you the link each time one goes live.';
const list = (names) => names.join(' and ');
export const connected = (accounts) => `${list(accounts.map(({ platform, account }) => (account ? `${platform} (${account})` : platform)))} ${accounts.length > 1 ? 'are' : 'is'} connected.`;

export const askZone = (post, zones) => ({
    text: 'Which place has the same time as you?', button: 'Choose a place',
    rows: [...zones.map((zone) => ({ id: `post:zone:${post.idx}:${zone}`, title: zone.split('/').at(-1).replaceAll('_', ' '), description: `Now ${clock(Date.now(), zone)}` })), { id: 'post:page', title: 'Another place', description: 'Choose the time on a page' }],
});
export const askDay = (post, place, days, zone, intro) => ({
    text: `${intro ? `${intro} ` : ''}On which day should ${named(post, place)} go live?`, button: 'Choose a day',
    rows: [
        ...days.map(({ day, name, times }) => ({ id: `post:day:${post.idx}:${zone}:${day}`, title: name || dayName(times[0], zone), ...(name && { description: dayName(times[0], zone) }) })),
        { id: 'post:page', title: 'Another time', description: 'Choose any time on a page' },
    ],
});
export const askTime = (post, times, zone) => ({
    text: `${dayName(times[0], zone)}: at what time? Times are in ${zoneName(zone)}.`, button: 'Choose a time',
    rows: times.map((time) => ({ id: `post:at:${post.idx}:${zone}:${time / 1000}`, title: clock(time, zone) })),
});
export const scheduled = (post, place, time, zone) => ({
    text: `${named(post, place)} is scheduled for ${when(Date.parse(time), zone)}, ${zoneName(zone)}. We'll send you the link when it is live.`,
    buttons: [{ id: `post:plan:${post.idx}`, title: 'Change time' }, { id: 'post:list', title: 'My posts' }],
});
export const TIME_PASSED = 'That time has passed.';
export const noTimesLeft = (post) => ({ text: 'Your free trial ends soon, so there is no time left to choose. You can still post it now.', buttons: [postButtons({ ...post, status: 'draft' })[0]] });
export const CHOOSE_ON_PAGE = 'Choose the day and time on this page. The link works once, for 15 minutes.';
export const LAUNCH_LINK = { text: 'See all your posts on this page. You can also connect, post and choose any time there. The link works once, for 15 minutes. For a new one, send "link".', button: 'Open my posts' };

export const postLive = (platform, url, done) => `Your ${platform} post is live: ${url}${done ? `\n\nThat was the last one. You can create more posts at ${HOME}` : ''}`;
export const postFailed = (platform) => `Sorry, ${platform} did not accept your post, so it was not published.`;
export const postUnsure = (platform) => `We couldn't confirm that your ${platform} post went live. Please look at your profile. We won't send it again, so it can't appear twice.`;
export const reconnect = (platform) => ({ text: `Your ${platform} login has ended, so your post is waiting. Please connect again.`, buttons: [{ id: `post:connect:${platform}`, title: `Connect ${platform}` }] });
