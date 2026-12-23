// Shared rules for campaign fields after the field clean-up. No server imports: forms and prompts both use this.

/** What the campaign is for. Stored in campaigns.objective. */
export const CAMPAIGN_OBJECTIVES = [
  "Lead generation",
  "Brand awareness",
  "Engagement",
  "SEO growth",
  "Authority building",
  "Sales",
];

const clean = (value) => String(value ?? "").trim();
const flat = (value) => clean(value).toLowerCase().replace(/\s+/g, " ");

/** True when the text is already part of the description, so it is not added or repeated. */
export function isInDescription(description, text) {
  const needle = flat(text);
  return Boolean(needle) && flat(description).includes(needle);
}

/**
 * The description an older campaign shows after goal and outcome were folded into it. The goal and outcome
 * columns are left as they are, so undoing the change restores the old view exactly.
 */
export function descriptionWithLegacyFields({ description, campaign_goal, primary_outcome }) {
  let merged = clean(description);
  const add = (label, text) => {
    if (!clean(text) || isInDescription(merged, text)) return;
    merged = merged ? `${merged}\n\n${label}: ${clean(text)}` : `${label}: ${clean(text)}`;
  };
  add("Goal", campaign_goal);
  add("Outcome", primary_outcome);
  return merged;
}

/** Business size and decision maker only matter when the campaign sells to businesses. */
export function sellsToBusinesses(audienceType) {
  const type = clean(audienceType).toUpperCase();
  return type === "B2B" || type === "BOTH" || type.includes("B2B");
}

/** Splits a brand rule field into short items for read-only chips. */
export function brandRuleItems(value) {
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === "object" && item ? clean(item.name) : clean(item))).filter(Boolean);
  }
  const text = clean(value);
  if (!text) return [];
  if (text.startsWith("[")) {
    try {
      return brandRuleItems(JSON.parse(text));
    } catch {
      // Not JSON: treat it as plain text.
    }
  }
  return text.split(/\n|,|;/).map(clean).filter(Boolean);
}
