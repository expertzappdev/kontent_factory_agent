/** What the posting page says after a login or a post, by the code in its address. */
export const NOTICES = {
    not_posted: 'This post was already sent, or the page was out of date. Please check it below.',
    linkedin_cancelled: 'LinkedIn was not connected. You can try again.',
    linkedin_failed: "We couldn't connect LinkedIn. Please try again.",
    meta_partial: 'One account is connected. For the other one, connect again and leave every permission switched on.',
    meta_cancelled: 'Your account was not connected. You can try again.',
    meta_failed: "We couldn't connect your account. Please try again.",
    meta_permission: "We didn't get permission to post. Please connect again and leave every permission switched on.",
    meta_no_page: 'We found no Facebook Page that you can post to. Connect again and choose your Page in the Facebook window.',
    instagram_missing: 'We found no Instagram account linked to your Page. Link your Instagram Business or Creator account to a Facebook Page, then connect again.',
};

/** The platforms behind each login that went well. */
const CONNECTED = { linkedin_connected: ['LinkedIn'], meta_connected: ['Instagram', 'Facebook'] };

/** The accounts that the login behind this code connected: [{ platform, account }]. */
export const newlyConnected = (lead, notice) => (Object.hasOwn(CONNECTED, notice) ? CONNECTED[notice].filter((platform) => lead.connected.includes(platform)).map((platform) => ({ platform, account: lead.accounts[platform] })) : []);
