// Checks shown before a campaign is created, so missing or risky inputs are caught while they are cheap to fix.
// Pure: used by the Quick start screen and the review screen.

import { brandRuleItems } from "@/core/lib/campaign-fields";

const REGULATED = /health|medical|clinic|pharma|life science|dental|wellness|finance|bank|insurance|invest|fintech|legal|law|accounting|tax/i;
const ACTION_OBJECTIVES = new Set(["Lead generation", "Sales"]);
const text = (value) => String(value ?? "").trim();

/**
 * Returns `[{ level, field?, text }]`, most serious first. `block` stops the campaign until fixed;
 * `warn` is worth fixing; `info` is just so nothing surprises the user later.
 */
export function campaignSetupChecks({ formData = {}, brand = null, connectedPlatforms = null } = {}) {
  const checks = [];
  const add = (level, textValue, field) => checks.push({ level, text: textValue, ...(field && { field }) });

  if (!text(formData.audience)) add("block", "Say who this campaign is for. Posts written for everyone persuade no one.", "audience");
  if (!(formData.platforms || []).length) add("block", "Pick at least one channel.", "platforms");

  if (text(formData.description).length < 40) {
    add("warn", "The description is short. One or two sentences on the message and the result you want give much better posts.", "description");
  }
  if (ACTION_OBJECTIVES.has(formData.objective) && !text(formData.primary_cta)) {
    add("warn", `For ${formData.objective.toLowerCase()}, add the one action readers should take, such as "Book a demo".`, "primary_cta");
  }

  if (brand) {
    const hasRules = ["dos", "donts", "forbidden_words", "compliance"].some((field) => brandRuleItems(brand[field]).length);
    const campaignRules = text(formData.claim_restrictions) || text(formData.off_limit_topics);
    if (REGULATED.test(`${brand.industry || ""}`) && !brandRuleItems(brand.compliance).length && !campaignRules) {
      add("warn", `${brand.industry} content usually has claim rules. Add compliance notes to the brand, or claim restrictions in Advanced, before posts go out.`, "claim_restrictions");
    } else if (!hasRules && !campaignRules) {
      add("info", "Your brand has no content rules yet (words to avoid, compliance). Posts will follow general good practice.");
    }
    if (!brand.logo_url) add("info", "The brand has no logo, so images will be created without one.");
    if (brand.language && formData.language && brand.language !== formData.language) {
      add("info", `Posts will be written in ${formData.language}; the brand's usual language is ${brand.language}.`);
    }
  }

  if (connectedPlatforms) {
    const notConnected = (formData.platforms || []).filter((platform) => !connectedPlatforms.has(platform));
    if (notConnected.length) {
      add("info", `${notConnected.join(", ")} ${notConnected.length === 1 ? "is" : "are"} not connected yet. Posts are still written; connect before publishing.`);
    }
  }

  const order = { block: 0, warn: 1, info: 2 };
  return checks.sort((a, b) => order[a.level] - order[b.level]);
}
