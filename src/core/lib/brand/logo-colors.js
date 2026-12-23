import sharp from "sharp";

const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

const toHex = (r, g, b) =>
  `#${[r, g, b]
    .map((channel) => Math.max(0, Math.min(255, channel)).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;

const colorDistance = (a, b) =>
  Math.sqrt(
    Math.pow((a.r || 0) - (b.r || 0), 2) +
      Math.pow((a.g || 0) - (b.g || 0), 2) +
      Math.pow((a.b || 0) - (b.b || 0), 2),
  );

/** The two main colours of a logo, as KontentGro reads them. */
export async function logoColors(imageBuffer) {
  const { data } = await sharp(imageBuffer)
    .ensureAlpha()
    .resize(96, 96, { fit: "inside", withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const counts = new Map();
  for (let index = 0; index < data.length; index += 4) {
    const r = data[index];
    const g = data[index + 1];
    const b = data[index + 2];
    const a = data[index + 3];
    if (a < 30) continue;

    const key = `${r}:${g}:${b}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  const ranked = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([key, count]) => {
      const [r, g, b] = key.split(":").map((part) => Number(part) || 0);
      return { r, g, b, count, hex: toHex(r, g, b) };
    });

  if (!ranked.length) {
    return { colors: [], primary: "", secondary: "" };
  }

  const primary = ranked[0];
  let secondary = ranked.find((candidate) => colorDistance(candidate, primary) >= 64);
  if (!secondary) secondary = ranked[1] || ranked[0];

  const colors = [primary?.hex, secondary?.hex].filter(
    (color) => HEX_COLOR_PATTERN.test(color),
  );

  return {
    colors,
    primary: colors[0] || "",
    secondary: colors[1] || colors[0] || "",
  };
}
