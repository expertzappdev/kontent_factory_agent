// The rules for posting times. The page uses them for its suggestions and the server to check what the page sent.
const STARTED = ['scheduled', 'publishing', 'published', 'needs_check'];

export class ScheduleError extends Error {}

/** Which posts the lead can set a time for, and which one goes out at once: the first, while nothing has been posted yet. */
export function openPosts(posts, connected, now) {
    const open = posts.filter(({ platform, status, scheduled_at: at }) => connected.includes(platform) && (status === 'draft' || (status === 'scheduled' && Date.parse(at) > now)));
    const first = posts.some(({ status }) => STARTED.includes(status)) ? null : open[0] ?? null;
    return { open, first };
}

const LATER_DAYS = [2, 5]; // Day 3 and day 6, counted from today.
const atTen = (time, days) => { const date = new Date(time); date.setDate(date.getDate() + days); date.setHours(10, 0, 0, 0); return date; };

/** The suggested time for the later posts, 10 in the morning where the lead is: a Date, or null when none is left. */
export function suggestTime(place, now, until) {
    const wanted = atTen(now, LATER_DAYS[Math.min(place, LATER_DAYS.length - 1)]);
    if (wanted.getTime() < until) return wanted;
    const sameDay = atTen(until, 0);
    const last = sameDay.getTime() < until ? sameDay : atTen(until, -1);
    return last.getTime() > now ? last : null;
}

/** Puts the times on the posts. `wanted` is [{ idx, at }], with `at: null` for the post that goes out now. */
export function applySchedule(posts, wanted, { connected, now, until }) {
    const { open, first } = openPosts(posts, connected, now);
    const byIdx = new Map((Array.isArray(wanted) ? wanted : []).map((entry) => [entry?.idx, entry?.at]));
    if (!byIdx.size || byIdx.size !== wanted.length) throw new ScheduleError('Please choose a time for every post.');
    if ([...byIdx.keys()].some((idx) => !open.some((post) => post.idx === idx))) throw new ScheduleError('This page is out of date. Please reload it.');
    for (const post of open) {
        if (!byIdx.has(post.idx)) {
            if (post.status === 'draft') throw new ScheduleError('Please choose a time for every post.');
            continue;
        }
        const at = byIdx.get(post.idx);
        if (post === first) {
            if (at !== null) throw new ScheduleError('This page is out of date. Please reload it.');
            post.scheduled_at = new Date(now).toISOString();
        } else {
            // The page sends UTC. Any other text could mean another moment on this server.
            const time = typeof at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(at) ? Date.parse(at) : NaN;
            if (Number.isNaN(time)) throw new ScheduleError('Please choose a time for every post.');
            if (time <= now) throw new ScheduleError('Please choose a time in the future.');
            if (time >= until) throw new ScheduleError('Please choose a time before your trial ends.');
            post.scheduled_at = new Date(time).toISOString();
        }
        post.status = 'scheduled';
        delete post.error;
        delete post.publish_attempts;
    }
}
