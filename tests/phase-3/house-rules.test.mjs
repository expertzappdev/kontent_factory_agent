import assert from 'node:assert/strict';
import { test } from 'node:test';

const { brokenRule, withWebsite } = await import('@/lib/campaign/house-rules');

test('house rules: one person speaking and a link in the bio are found, and nothing else', () => {
    for (const text of ["I've audited enough teams.", 'The teams I advise do this.', 'Ask me how.', 'My clients love it.', '𝐈 𝐥𝐞𝐚𝐫𝐧𝐞𝐝 𝐭𝐡𝐢𝐬 𝐥𝐚𝐭𝐞.']) assert.equal(brokenRule(text), 'speaks as one person', text);
    for (const text of ['Book through the link in bio.', 'Link in our bio!', 'Links in the profile.']) assert.match(brokenRule(text), /bio/, text);
    for (const text of ['We sharpen every spade.', 'AI drafts it.', 'Ever asked "Where is my spade?" at 7 am?', 'She said “I give up”.', 'Fast I/O for teams.', 'The ME region and MY brand', 'A biography with links in it.']) assert.equal(brokenRule(text), null, text);
});

test('the website goes above the hashtags, once', () => {
    const text = 'Hook\n\nBook a call.';
    assert.equal(withWebsite(`${text}\n\n#a #b\n\n#Acme`, 'LinkedIn', 'https://www.acme.example/'), `${text}\n\nLearn more: https://www.acme.example\n\n#a #b\n\n#Acme`);
    assert.equal(withWebsite(`${text}\n#a`, 'Instagram', 'https://www.acme.example/'), `${text}\n\nLearn more: acme.example\n\n#a`);
    assert.equal(withWebsite(text, 'Facebook', 'http://acme.example/shop/?utm_source=x#top'), `${text}\n\nLearn more: http://acme.example/shop`);
    assert.equal(withWebsite('#1 rule: dig.\n\nWe are #first in line.', 'Facebook', 'https://acme.example'), '#1 rule: dig.\n\nWe are #first in line.\n\nLearn more: https://acme.example');
    for (const none of ['', null, undefined]) assert.equal(withWebsite(text, 'Facebook', none), text);
    for (const there of ['Book at https://acme.example today.', 'See www.ACME.example.', 'See acme.example/sale']) assert.equal(withWebsite(there, 'Facebook', 'https://acme.example/'), there);
    for (const other of ['Write to hi@acme.example', 'See acme.example.org', 'See my-acme.example']) assert.match(withWebsite(other, 'Facebook', 'https://acme.example/'), /\n\nLearn more: https:\/\/acme\.example$/);
});
