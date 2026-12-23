import { mixText } from '@/lib/campaign/platforms';

// Everything the bot says. A button's `id` starts with the step it belongs to.
const HOME = 'https://kontentgro.com/';

export const ASK_WEBSITE = 'Please send your website link, for example www.yourbrand.com.';
const INTRO = 'Hi! We are KontentGro. We create 3 ready-to-post social media posts for your business, free.\nIt takes a few minutes, right here on WhatsApp.';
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

export const ASK_TEMPLATE = {
    text: 'Great, got it! Now send a template or reference image, and your posts will follow its style.\n\nNo image? Tap Skip.',
    buttons: [{ id: 'template:skip', title: 'Skip' }],
};
export const BAD_TEMPLATE = {
    text: "We couldn't use that file. Please send a JPG, PNG or WebP photo up to 5 MB, or tap Skip.",
    buttons: ASK_TEMPLATE.buttons,
};

const instagramNote = (platforms) => (platforms.includes('Instagram') ? '\n\nInstagram needs a Business or Creator account linked to a Facebook Page.' : '');
export const askPlatforms = (mix, platforms) => ({
    text: `We'll create 3 posts: ${mixText(mix, ', ')}. Is that OK?${instagramNote(platforms)}`,
    buttons: [{ id: 'mix:ok', title: 'Looks good' }, { id: 'mix:change', title: 'Change' }],
});
export const choosePlatforms = (options, platforms) => ({
    text: `Choose where your 3 posts should go.${instagramNote(platforms)}`,
    button: 'Choose',
    rows: options.map(({ id, title }, index) => ({ id, title, ...(index === 0 && platforms.length === 2 && { description: 'Recommended' }) })),
});

export const creating = (mix) => `Creating your 3 posts now: ${mixText(mix, ', ')}. This takes a few minutes. We'll send them here.`;
export const STILL_CREATING = "We're still creating your posts. We'll send them here as soon as they are ready.";
export const TAKING_LONGER = "Your posts are taking longer than usual. No need to do anything, we'll send them here.";
export const FAILED = `Sorry, we couldn't create your posts because of a problem on our side. You can try it at ${HOME}`;
export const TRIAL_USED = `Your free trial is over. You can create more posts at ${HOME}`;

/** The start of the caption, so the lead sees the post without being able to copy all of it. */
export function previewText({ platform, caption }, place, total) {
    const lines = caption.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 3).join('\n');
    const start = lines.length > 300 ? `${lines.slice(0, 300).replace(/\s+\S*$/u, '')}` : lines;
    return `Post ${place} of ${total}: ${platform}\n\n${start}…`;
}
const POST_NOW = [{ id: 'post:now', title: 'Post now' }];
export const previewsDone = (count) => ({
    text: `${count === 3 ? 'Your 3 posts are ready!' : `Your posts are ready! We could finish ${count} of 3 this time.`} Tap Post now to put them on your own page.`,
    buttons: POST_NOW,
});
export const PREVIEWS_SENT = { text: 'Your posts are ready. Tap Post now to put them on your own page.', buttons: POST_NOW };
export const POSTS_PLANNED = { text: 'To see your posts or change their times, tap the button.', buttons: [{ id: 'post:now', title: 'Open my posts' }] };
export const LAUNCH_LINK = { text: 'Open this page to connect your account and choose the times. The link works once, for 15 minutes. For a new one, send "link".', button: 'Open my posts' };

export const postLive = (platform, url, done) => `Your ${platform} post is live: ${url}${done ? `\n\nThat was the last one. You can create more posts at ${HOME}` : ''}`;
export const postFailed = (platform) => `Sorry, ${platform} did not accept your post, so it was not published.`;
export const postUnsure = (platform) => `We couldn't confirm that your ${platform} post went live. Please look at your profile. We won't send it again, so it can't appear twice.`;
export const reconnect = (platform) => `Your ${platform} login has ended, so your post is waiting. Send "link" to connect again.`;
