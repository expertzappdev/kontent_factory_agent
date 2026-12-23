const MAX_TAGS = 10000;
const MAX_OPEN = 400;
const MAX_OPEN_FORMATTING = 30;
const names = (list) => new Set(list.split(' '));
const NEVER_NESTS = names('area base br col embed hr img input link meta source track wbr p li td th tr dt dd option thead tbody tfoot');
const FORMATTING = names('a b big code em font i nobr s small strike strong tt u');
const BLOCKS = names('address article aside blockquote body button center details dialog dir div dl fieldset figcaption figure footer form header hgroup html iframe main menu nav ol pre section select summary ul');
const BARRIERS = names('applet caption marquee object svg math table template');

/**
 * Cuts a page where its markup turns abusive. HTML parsers slow down badly on very deep nesting (100 KB of "<div>"
 * blocks the server for seconds), and the lead chooses which page we open. Normal pages come back unchanged.
 */
export function limitMarkup(html) {
    const open = [];
    let tags = 0;
    let formatting = 0;
    for (const { 1: closing, 2: rawName, 3: rest, index } of html.matchAll(/<(\/?)([a-z][^\s/<>]*)([^<>]*)/gi)) {
        const name = rawName.toLowerCase();
        if (closing) {
            // Like a browser: a closing tag is ignored when it would have to close something it may not reach across.
            const start = open.lastIndexOf(name);
            if (start < 0) continue;
            const crossed = open.slice(start + 1);
            if (crossed.some((other) => BARRIERS.has(other) || (BLOCKS.has(other) && !BLOCKS.has(name))) && !BARRIERS.has(name)) continue;
            open.length = start;
            if (FORMATTING.has(name)) formatting -= 1;
            continue;
        }
        tags += 1;
        if (tags > MAX_TAGS) return html.slice(0, index);
        // "/>" closes only SVG and custom tags; browsers read "<b/>" as "<b>".
        if (NEVER_NESTS.has(name) || (rest.endsWith('/') && !BLOCKS.has(name) && !FORMATTING.has(name))) continue;
        open.push(name);
        // Formatting left open is reopened in every later paragraph, so only its own closing tag lowers this count.
        if (FORMATTING.has(name)) formatting += 1;
        if (open.length > MAX_OPEN || formatting > MAX_OPEN_FORMATTING) return html.slice(0, index);
    }
    return html;
}
