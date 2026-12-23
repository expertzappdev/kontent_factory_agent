// The rules for posting times. The page uses them for its suggestions and the server to check what the page sent.
export class ScheduleError extends Error {}

/** The posts the lead gets to see. One that could not be made is left out; one that the platform refused is not. */
export const shownPosts = (posts) => posts.filter(({ status, publish_started_at: tried }) => status !== 'failed' || tried);

/** Whether the post has not gone out yet, so that it can be sent or get another time. */
export const isOpen = ({ status, scheduled_at: at }, now) => status === 'draft' || (status === 'scheduled' && Date.parse(at) > now);

/** The posts that the lead can still send or set a time for. */
export const openPosts = (posts, connected, now) => posts.filter((post) => connected.includes(post.platform) && isOpen(post, now));

const DAYS = [1, 2, 5]; // Post 1 tomorrow, then day 3 and day 6, counted from today.
const atTen = (time, days) => { const date = new Date(time); date.setDate(date.getDate() + days); date.setHours(10, 0, 0, 0); return date; };

/** The suggested time for the post at this place (0 to 2), 10 in the morning where the lead is: a Date, or null when none is left. */
export function suggestTime(place, now, until) {
    const wanted = atTen(now, DAYS[place]);
    if (wanted.getTime() < until) return wanted;
    const sameDay = atTen(until, 0);
    const last = sameDay.getTime() < until ? sameDay : atTen(until, -1);
    return last.getTime() > now ? last : null;
}

/** Puts the times on the posts. `wanted` is [{ idx, at }], with `at: null` for a post that goes out now. Other posts stay as they are. `zone` is the time zone, when the lead chose the time in the chat. */
export function applySchedule(posts, wanted, { connected, now, until, zone }) {
    const open = openPosts(posts, connected, now);
    const byIdx = new Map((Array.isArray(wanted) ? wanted : []).map((entry) => [entry?.idx, entry?.at]));
    if (!byIdx.size || byIdx.size !== wanted.length) throw new ScheduleError('Please choose a time.');
    for (const [idx, at] of byIdx) {
        const post = open.find((one) => one.idx === idx);
        if (!post) throw new ScheduleError('This page is out of date. Please reload it.');
        // The page sends UTC. Any other text could mean another moment on this server.
        const time = at === null ? now : typeof at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(at) ? Date.parse(at) : NaN;
        if (Number.isNaN(time)) throw new ScheduleError('Please choose a time.');
        if (at !== null && time <= now) throw new ScheduleError('Please choose a time in the future.');
        if (time >= until) throw new ScheduleError('Please choose a time before your trial ends.');
        Object.assign(post, { status: 'scheduled', scheduled_at: new Date(time).toISOString(), ...(zone && { time_zone: zone }) });
        delete post.error;
        delete post.publish_attempts;
    }
}
