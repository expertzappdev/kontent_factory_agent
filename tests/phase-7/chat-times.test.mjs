import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clock, daysLeft, timesOn, when, zoneName, zonesOf } from '@/lib/launch/chat-times';

const at = (text) => Date.parse(text);
const iso = (times) => times.map((time) => new Date(time).toISOString());

test('the phone number gives the time zone, or a choice, or nothing', () => {
    assert.deepEqual(zonesOf('919876543210'), ['Asia/Kolkata']);
    assert.deepEqual(zonesOf('971501234567'), ['Asia/Dubai']);
    assert.equal(zonesOf('15551234567').length, 9);
    assert.deepEqual([zonesOf('79261234567'), zonesOf('299123456')], [[], []]);
    // Every name is one this server knows, and every list has room for one more row.
    for (let code = 1; code < 1000; code += 1) {
        const zones = zonesOf(String(code));
        assert.ok(zones.length <= 9);
        for (const zone of zones) assert.ok(zoneName(zone) && clock(0, zone), zone);
    }
});

test('days and times are the ones on the lead\'s own clock', () => {
    const now = at('2026-12-23T20:00:00Z'); // Already the 24th, 1:30 AM, in India.
    const days = daysLeft('Asia/Kolkata', now, now + 7 * 86_400_000);
    assert.deepEqual(days.map(({ day }) => day), ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30']);
    assert.deepEqual(days.map(({ name }) => name).slice(0, 3), ['Today', 'Tomorrow', undefined]);
    assert.equal(days[0].times.length, 10);
    assert.deepEqual(iso(days[0].times.slice(0, 1)), ['2026-12-24T02:30:00.000Z']);
    assert.equal(when(days[0].times[2], 'Asia/Kolkata'), 'Thu, Dec 24, 10:00 AM');
    assert.equal(when(days[0].times[2]), 'Thu, Dec 24, 4:30 AM UTC');
    assert.equal(daysLeft('America/New_York', now, now + 7 * 86_400_000)[0].day, '2026-12-23');
});

test('only times that are still ahead and before the trial ends', () => {
    const kolkata = (now, until) => daysLeft('Asia/Kolkata', at(now), at(until)).map(({ day, times }) => [day, times.length]);
    assert.deepEqual(kolkata('2026-12-24T11:24:00Z', '2026-12-25T03:30:00Z'), [['2026-12-24', 4], ['2026-12-25', 1]], '4:54 PM: 5 PM is still in, and 9 AM is the very end');
    assert.deepEqual(kolkata('2026-12-24T11:25:00Z', '2026-12-25T03:30:00Z'), [['2026-12-24', 3], ['2026-12-25', 1]], '4:55 PM: 5 PM is too close');
    assert.deepEqual(kolkata('2026-12-24T16:00:00Z', '2026-12-24T18:00:00Z'), []);
});

test('the day the clocks change', () => {
    const [now, until] = [at('2026-03-01T00:00:00Z'), at('2026-12-01T00:00:00Z')];
    assert.equal(iso(timesOn('2026-03-07', 'America/New_York', now, until))[0], '2026-03-07T13:00:00.000Z');
    assert.equal(iso(timesOn('2026-03-08', 'America/New_York', now, until))[0], '2026-03-08T12:00:00.000Z');
    assert.equal(iso(timesOn('2026-03-08', 'America/Los_Angeles', now, until))[0], '2026-03-08T15:00:00.000Z');
    assert.equal(iso(timesOn('2026-11-01', 'America/New_York', now, until))[0], '2026-11-01T13:00:00.000Z');
    assert.equal(iso(timesOn('2026-10-04', 'Australia/Sydney', now, until))[0], '2026-10-03T21:00:00.000Z');
});
