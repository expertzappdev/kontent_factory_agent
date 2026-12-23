// The answer of a writer who did well: it passes KontentGro's quality check at once.
const HOOK = 'One spade broke at 7 am.';
export const BODY = `We bought the cheap one. Bad call.

It bent in wet clay, and we lost a whole morning. (The neighbour laughed.) That's when we learned to check the weld first.

• 30 minutes saved each week 🌱
• No sore wrists 💪
• One wipe and it's clean ✨

So here's our rule now 🌿. Buy once, then look after it 🌻. Most people don't.

Comment "spade" and we'll share the list.

#gardening #tools`;
export const reply = ({ hook = HOOK, body = BODY, score = 95, tail = '' } = {}) => `${hook}\n\n${body}\n\n<image_prompt>A spade</image_prompt>\n<video_prompt>Opening shot</video_prompt>
<self_audit>{"score": ${score}, "checks": {}, "feedback": "Sharper ending"}</self_audit>\n<image_text>{"aspect_ratio": "4:5", "headlines": [{"angle": "pain", "text": "Your spade is slowing you down", "cta": "Check the weld"}]}</image_text>${tail}`;
/** Answers a post request with the hook it was given. */
export const goodPost = ({ prompt }, options = {}) => reply({ hook: /verbatim with this text:\n(.+)/.exec(prompt)[1], ...options });
