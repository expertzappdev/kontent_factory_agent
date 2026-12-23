export const FONT_OPTIONS = [
  "Stack Sans Headline",
  "Mont",
  "Lexa",
  "Inter",
  "Playfair Display",
  "DM Sans",
  "Roboto",
];

export const VISUAL_STYLE_OPTIONS = [
  "Minimalist",
  "Modern & Sleek",
  "Classic & Elegant",
  "Bold & Vibrant",
  "Professional & Corporate",
  "Playful & Creative",
];

export const LOGO_ALLOWED_TYPES_LABEL = "SVG, PNG, JPG";

export const normalizePrimaryFont = (fontValue = "") => {
  const value = String(fontValue || "").trim();
  if (!value) return "Stack Sans Headline";
  return value;
};

export const normalizeVisualStyle = (styleValue = "") => {
  const value = String(styleValue || "").trim();
  if (!value) return "Minimalist";
  if (!VISUAL_STYLE_OPTIONS.includes(value)) return "Minimalist";
  return value;
};
