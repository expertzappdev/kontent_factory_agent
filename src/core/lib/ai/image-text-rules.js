// Rules for the text on a post image. Shared by the post writer and the separate headline writer.
// No imports here: the post prompt and the headline writer both load this file.

/** Headlines the post writer returns with each post. */
export const IMAGE_TEXT_HEADLINES = 12;
// Room in the post writer's reply for the 12 headlines, so a long post never cuts them off.
export const IMAGE_TEXT_TOKENS = 700;

export const HEADLINE_RULES = `- 3 to 8 words, and a complete thought for someone who has not read the post.
- Use only facts, numbers and outcomes stated in the post. Never invent or imply a result, statistic, deadline, penalty, customer or promise.
- Plain spoken words. If nobody would say it out loud, it is wrong.
- No marketing filler: unlock, elevate, transform, supercharge, seamless, game changer, secret, ultimate, level up, journey, landscape.
- Sentence case. No emojis, hashtags, quotation marks, exclamation marks or dashes. No call to action such as "Learn more".
- No stock openings such as "Are you", "Is your", "Did you know" or "Why you should". No hedging with could, might or may. A question ends with a question mark.
- The same language as the post. Never use a forbidden word or name a competitor.
- brand.advantage is background for you. Do not turn it into a claim.`;

export const CTA_RULES = `Calls to action (cta). Each headline gets its own, on a small button under it:
- The headline opens a question or a want. The button is how the reader closes it. Name the thing they now want, so tapping feels like the natural next move.
- It must only make sense under that headline. If it would fit under any other post, rewrite it.
- 2 to 5 words, starting with a verb: see, find, check, spot, get, read, compare, fix. Speak to the reader's want, not to what the brand wants.
- Promise only what the post or campaign.cta really gives them. Never invent a free item, discount, trial, demo, download, audit or deadline.
- Never generic: no "Learn more", "Read the full post", "Save this for later", "Share your experience", "Contact us".
- If campaign.cta is given, let it guide the action when it fits the headline, worded around what the headline opened.
- Do not repeat the words of the headline. Use a different action or payoff for each headline.
Examples from other industries, so never reuse them: "Nobody noticed when she stopped coming." -> "Spot who's about to leave". "You baked it. They still haven't paid." -> "See the three-line reminder".`;

const SIZE_GUIDE = {
  '1:1': 'square, for a single strong idea',
  '4:5': 'portrait, takes more of the feed, for a bold headline or a person',
  '16:9': 'wide, for a scene, a comparison or a link-style post',
};

/** The image sizes that suit a platform, best default first. Only these four sizes exist in the app. */
export function imageSizeChoices(platformType = '') {
  const type = String(platformType || '').toLowerCase();
  if (type.includes('blog') || type.includes('wordpress') || type.includes('linkedin-article')) return ['16:9'];
  if (type.includes('linkedin')) return ['1:1', '4:5', '16:9'];
  if (type.includes('instagram')) return ['1:1', '4:5'];
  if (type.includes('facebook')) return ['1:1'];
  if (type.includes('story') || type.includes('reel') || type.includes('tiktok') || type.includes('shorts')) return ['9:16'];
  if (type.includes('twitter') || /\bx\b/.test(type)) return ['16:9', '1:1'];
  return ['1:1'];
}

/** The writer's chosen size when it is allowed for the platform, otherwise the platform default. */
export function pickImageSize(platformType, chosen) {
  const choices = imageSizeChoices(platformType);
  return choices.includes(chosen) ? chosen : choices[0];
}

/** Added to the post writer's prompt, so the headlines, buttons and image size come from the same call. */
export function imageTextInstruction(platformType) {
  const sizes = imageSizeChoices(platformType);
  const sizeLine = sizes.length > 1
    ? `"aspect_ratio": one of ${sizes.map(size => `"${size}" (${SIZE_GUIDE[size] || size})`).join(', ')}. Pick what suits this post.`
    : `"aspect_ratio": "${sizes[0]}"`;
  return `
[IMAGE TEXT — MANDATORY OUTPUT]
After all other tags, add one more tag with JSON for the post's image: 12 headlines that sit on the image, each with its own call-to-action button.
The headline's only job is to make the right reader stop scrolling and read this post. It does not summarize the post or sell the brand.
Write the 12 from at least 8 different angles (pain, contrast, curiosity, specificity, mistake, identity, story, loss, callout, future pace, simplicity, pattern interrupt). At most two may be questions.
Put your strongest first: the first three are offered first, so make them three clearly different ideas.
Never reuse or shorten the first line of the post, because it already appears beside the image.
Keep the JSON compact: one headline object per line, a one-word angle.

Headline rules:
${HEADLINE_RULES}

${CTA_RULES}

<image_text>
{"aspect_ratio": "...", "headlines": [
{"angle": "...", "text": "...", "cta": "..."},
... 12 objects in all, strongest first ...
]}
</image_text>
${sizeLine}
`;
}
