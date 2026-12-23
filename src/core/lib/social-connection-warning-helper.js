/**
 * Normalizes any platform string (from campaign.platforms or content_item.type)
 * into a canonical platform key.
 */
export function normalizePlatformKey(raw) {
  if (!raw || typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  if (s.includes("linkedin")) return "linkedin";
  if (s.includes("instagram") || s.includes("meta_ig") || s === "ig" || s.startsWith("ig_")) return "instagram";
  if (s.includes("facebook") || s === "meta_fb_page" || s === "meta") return "facebook";
  if (s.includes("twitter") || /\bx\b/i.test(s)) return "x";
  if (s.includes("wordpress") || s.includes("blog") || s.includes("article")) return "wordpress";
  return null;
}
