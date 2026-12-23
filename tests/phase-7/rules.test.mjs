import assert from 'node:assert/strict';
import { test } from 'node:test';

Object.assign(process.env, { LAUNCH_COOKIE_SECRET: 'a'.repeat(64), TOKEN_ENCRYPTION_KEY: 'b'.repeat(64), TZ: 'Asia/Kolkata' });
const { applySchedule, openPosts, ScheduleError, suggestTime } = await import('@/lib/launch/schedule');
const { decrypt, encrypt, readSigned, sign } = await import('@/lib/secrets.server');
const { postText } = await import('@/lib/publish/post-text');

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-23T06:30:00Z'); // Noon in India.
const UNTIL = NOW + 7 * 24 * HOUR;
const iso = (time) => new Date(time).toISOString();
const three = (platforms = ['LinkedIn', 'LinkedIn', 'LinkedIn']) => platforms.map((platform, index) => ({ idx: index + 1, platform, status: 'draft' }));
const apply = (posts, wanted, more = {}) => { applySchedule(posts, wanted, { connected: ['LinkedIn'], now: NOW, until: UNTIL, ...more }); return posts; };
const refused = (posts, wanted, more) => assert.throws(() => apply(posts, wanted, more), ScheduleError);

test('any post goes out now or at the chosen time, and the others stay as they are', () => {
    const posts = apply(three(), [{ idx: 1, at: null }, { idx: 2, at: iso(NOW + HOUR) }, { idx: 3, at: iso(NOW + 2 * HOUR) }]);
    assert.deepEqual(posts.map(({ status, scheduled_at: at }) => [status, at]), [['scheduled', iso(NOW)], ['scheduled', iso(NOW + HOUR)], ['scheduled', iso(NOW + 2 * HOUR)]]);
    assert.deepEqual(apply(three(), [{ idx: 3, at: null }]).map(({ status, scheduled_at: at }) => [status, at]), [['draft', undefined], ['draft', undefined], ['scheduled', iso(NOW)]]);
    assert.deepEqual(apply(three(), [{ idx: 1, at: iso(NOW + HOUR) }]).map(({ status }) => status), ['scheduled', 'draft', 'draft']);
});

test('a time must be after now and before the end of the trial, to the millisecond', () => {
    const at = (time) => [{ idx: 1, at: null }, { idx: 2, at: time }];
    const two = () => three(['LinkedIn', 'LinkedIn']);
    for (const time of [NOW, NOW - 1, UNTIL, UNTIL + 1]) refused(two(), at(iso(time)));
    for (const time of [NOW + 1, UNTIL - 1]) assert.equal(apply(two(), at(iso(time)))[1].scheduled_at, iso(time));
    // A time without a zone could mean another moment on the server.
    for (const time of ['2026-12-25T10:00', '2026-12-25T10:00:00', '2026-12-25T10:00:00+05:30', 'tomorrow', '', undefined, 1, {}]) refused(two(), at(time));
});

test('wrong lists are refused', () => {
    const now = { idx: 1, at: null };
    for (const wanted of [undefined, null, [], 'x', {}, [null], [now, now, { idx: 2, at: iso(NOW + HOUR) }], [now, { idx: 2, at: iso(NOW + HOUR) }, { idx: 9, at: iso(NOW + HOUR) }]]) refused(three(), wanted);
});

test('only connected platforms, and nothing that is already on its way', () => {
    const mixed = () => three(['LinkedIn', 'Instagram', 'Facebook']);
    refused(mixed(), [{ idx: 1, at: null }, { idx: 2, at: iso(NOW + HOUR) }]);
    assert.deepEqual(apply(mixed(), [{ idx: 1, at: null }]).map(({ status }) => status), ['scheduled', 'draft', 'draft']);
    for (const status of ['publishing', 'published', 'failed', 'needs_check']) refused([{ idx: 1, platform: 'LinkedIn', status }], [{ idx: 1, at: iso(NOW + HOUR) }]);
    refused([{ idx: 1, platform: 'LinkedIn', status: 'scheduled', scheduled_at: iso(NOW) }], [{ idx: 1, at: iso(NOW + HOUR) }]);
});

test('a planned time can be changed, or the post sent at once', () => {
    const posts = [{ idx: 1, platform: 'LinkedIn', status: 'published' }, { idx: 2, platform: 'LinkedIn', status: 'scheduled', scheduled_at: iso(NOW + HOUR) }, { idx: 3, platform: 'LinkedIn', status: 'draft' }];
    assert.deepEqual(openPosts(posts, ['LinkedIn'], NOW).map(({ idx }) => idx), [2, 3]);
    apply(posts, [{ idx: 2, at: iso(NOW + 5 * HOUR) }, { idx: 3, at: iso(NOW + 6 * HOUR) }]);
    assert.deepEqual(posts.map(({ scheduled_at: at }) => at), [undefined, iso(NOW + 5 * HOUR), iso(NOW + 6 * HOUR)]);
    assert.equal(apply(posts, [{ idx: 2, at: null }])[1].scheduled_at, iso(NOW));
});

test('suggested times: tomorrow, day 3 and day 6 at 10 AM where the lead is, inside the trial', () => {
    const local = (time) => time && time.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' });
    assert.equal(local(suggestTime(0, NOW, UNTIL)), '24/12/2026, 10:00:00');
    assert.equal(local(suggestTime(1, NOW, UNTIL)), '25/12/2026, 10:00:00');
    assert.equal(local(suggestTime(2, NOW, UNTIL)), '28/12/2026, 10:00:00');
    // The trial ends first: the last 10 AM before the end.
    assert.equal(local(suggestTime(2, NOW, Date.parse('2026-12-27T08:00:00Z'))), '27/12/2026, 10:00:00');
    assert.equal(local(suggestTime(2, NOW, Date.parse('2026-12-27T04:30:00Z'))), '26/12/2026, 10:00:00', 'exactly 10 AM is not before the end');
    assert.equal(suggestTime(0, NOW, Date.parse('2026-12-24T04:00:00Z')), null, 'no 10 AM left');
});

test('a signed value cannot be changed, reused elsewhere or used too late', () => {
    const later = new Date(Date.now() + 1000);
    const text = sign('launch', 'lead-1', later);
    assert.equal(readSigned('launch', text), 'lead-1');
    const [body, mark] = text.split('.');
    const other = Buffer.from(JSON.stringify({ value: 'lead-2', expires: later.getTime() })).toString('base64url');
    for (const bad of [`${other}.${mark}`, `${body}.${mark}x`, `${body}.`, body, `${text}.x`, '', null, undefined]) assert.equal(readSigned('launch', bad), null);
    assert.equal(readSigned('linkedin', text), null);
    assert.equal(readSigned('launch', sign('launch', 'lead-1', new Date(Date.now() - 1))), null);
});

test('tokens are encrypted, and need the same key', () => {
    const sealed = encrypt('secret-token');
    assert.ok(!sealed.includes('secret'));
    assert.notEqual(sealed, encrypt('secret-token'));
    assert.equal(decrypt(sealed), 'secret-token');
    for (const part of [0, 1, 2]) {
        const parts = sealed.split('.').map((text) => Buffer.from(text, 'base64url'));
        parts[part][0] ^= 1;
        assert.throws(() => decrypt(parts.map((bytes) => bytes.toString('base64url')).join('.')));
    }
    process.env.TOKEN_ENCRYPTION_KEY = 'c'.repeat(64);
    assert.throws(() => decrypt(sealed));
    process.env.TOKEN_ENCRYPTION_KEY = 'short';
    assert.throws(() => encrypt('x'), /64 hex/);
    process.env.TOKEN_ENCRYPTION_KEY = 'b'.repeat(64);
});

test('the posted text keeps links and hashtags whole and fits LinkedIn', () => {
    assert.equal(postText('Hook\n\n> Quote with `code`\n\n\n\nSee [our site](https://a.example/x_y_z) #home_tools_now', 'LinkedIn'), 'Hook\n\nQuote with code\n\nSee our site (https://a.example/x_y_z) #home_tools_now');
    const long = postText(`${'a'.repeat(2986)}${'𝐇'.repeat(20)}`, 'LinkedIn');
    assert.ok(long.length <= 2990 && long.endsWith('...') && long.isWellFormed());
});
