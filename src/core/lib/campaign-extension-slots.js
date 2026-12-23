import { normalizePlatformKey } from "./social-connection-warning-helper.js";

export const campaignSlotPlatform = (platform) =>
  normalizePlatformKey(platform) || String(platform || "").trim().toLowerCase();

export function campaignDistributionEntries(override, saved) {
  if (Array.isArray(override) && override.length > 0) return override;
  if (Array.isArray(saved)) return saved;
  if (typeof saved !== "string") return [];
  try {
    const parsed = JSON.parse(saved);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return [];
  }
}

export function retainedCampaignSlots(items) {
  const slots = new Map();
  for (const item of items || []) {
    if (String(item?.status || "").trim().toLowerCase() === "archived") continue;
    const match = String(item?.day ?? "").trim().match(/^(?:day\s+)?(\d+)$/i);
    const platform = campaignSlotPlatform(item?.type || item?.platform);
    if (!match || !platform) continue;
    if (!slots.has(platform)) slots.set(platform, new Set());
    slots.get(platform).add(Number(match[1]));
  }
  return slots;
}

export function assertAvailableExtensionSlots(platforms, first, last, items) {
  const retained = retainedCampaignSlots(items);
  for (const platform of new Set(platforms.map(campaignSlotPlatform).filter(Boolean))) {
    const occupied = retained.get(platform);
    if (occupied && [...occupied].filter(day => day >= first && day <= last).length >= last - first + 1) {
      throw new Error(`No free ${platform} dates in the extension window. Choose a wider date range.`);
    }
  }
}

export function hasRetainedSlotConflict(plan, retainedItems) {
  const retained = retainedCampaignSlots(retainedItems);
  for (const [platform, days] of retainedCampaignSlots(plan)) {
    if ([...days].some(day => retained.get(platform)?.has(day))) return true;
  }
  return false;
}
