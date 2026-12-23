import assert from 'node:assert/strict';
import test from 'node:test';
import { ENTRY_SOURCES, detectEntry, entryLink } from '../../src/lib/entry/entry-sources.js';

const said = (text, referral = null) => detectEntry({ text, referral });

test('ad, known ref, unknown ref and no ref', () => {
    assert.deepEqual(said('Hi (ref: demo)', { sourceId: '1' }), { source: 'ctwa_ad', ref: null });
    assert.deepEqual(said('Hi, I want 3 free posts (ref: lp-home)'), { source: 'landing_page', ref: 'lp-home' });
    assert.deepEqual(said('hi ( REF:Demo )'), { source: 'direct', ref: null });
    assert.deepEqual(said('hi (REF:Demo)'), { source: 'demo', ref: 'demo' });
    for (const text of ['hi', '', null, '(ref: nope)', '(ref: constructor)', '(ref: __proto__)', 'ref: demo']) {
        assert.deepEqual(said(text), { source: 'direct', ref: null }, String(text));
    }
});

test('every link leads back to its own gate', () => {
    for (const [ref, { source }] of Object.entries(ENTRY_SOURCES)) {
        const url = new URL(entryLink(ref, '919812345678'));
        assert.equal(url.origin + url.pathname, 'https://wa.me/919812345678');
        assert.deepEqual(said(url.searchParams.get('text')), { source, ref });
    }
    assert.throws(() => entryLink('nope', '919812345678'), /Unknown ref/);
    for (const number of [undefined, '', '+91 98123']) assert.throws(() => entryLink('demo', number), /digits only/);
});
