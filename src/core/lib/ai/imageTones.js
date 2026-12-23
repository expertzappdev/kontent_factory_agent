/**
 * Universal Creative Style Registry & Centralized Deterministic Style Resolver.
 * Single source of truth for UI cards, campaign defaults, Art Director creative direction,
 * and deterministic fallback briefs.
 *
 * thumbnail: the card shown in the picker.
 * referenceImage: the finished design sent to the image model as the template. Put the file in
 * public/images/style-references/ and set '/images/style-references/<file>'. Use a design without
 * the style's name on it, because the model may copy that text. Without a referenceImage the style
 * is described in words (styleRecipe) instead.
 */

export const IMAGE_TONES = Object.freeze({
  auto: {
    id: 'auto',
    name: 'Smart Auto',
    description: 'Automatically selects the clearest creative style and medium for your post and brand.',
    styleRecipe: 'Select the clearest creative medium for the hook, channel, and brand colors (editorial graphic, photography, conceptual illustration, 3D study, collage, or schematic explainer) with clean focal hierarchy and generous negative space.',
    promptSuffix: 'Select the clearest creative medium for the topic, audience, and brand palette—editorial graphic, typography-led layout, photography, conceptual illustration, 3D object study, collage, or schematic explainer—without defaulting to generic templates.',
    artDirection: {
      medium: 'Dynamic selection matched to post hook, industry, and brand identity without photographic bias',
      composition: 'Purposeful focal hierarchy with generous negative space suited to the channel and aspect ratio',
      subjectTreatment: 'Concrete visual concept or metaphor derived strictly from the post message',
      typography: 'Clean brand-aligned hierarchy matching the selected textMode',
      lightingTexture: 'Cohesive material, light, and surface finish appropriate to the chosen medium',
      avoidCliches: 'Generic AI robots, glowing brains, handshakes, lightbulbs, and repetitive abstract glass cubes',
    },
  },
  clean_professional: {
    id: 'clean_professional',
    name: 'Clean Professional',
    thumbnail: '/images/style-presets/clean-professional.webp',
    description: 'Minimal, sophisticated editorial design with disciplined whitespace and crisp hierarchy.',
    styleRecipe: 'Minimalist editorial graphic or refined studio composition on clean matte surfaces with soft architectural daylight, balanced asymmetric whitespace, and restrained brand accents.',
    promptSuffix: 'Minimal, sophisticated editorial design with disciplined whitespace, crisp grid alignment, restrained brand accents, and refined surface clarity.',
    artDirection: {
      medium: 'Minimalist editorial graphic design or refined editorial studio composition',
      composition: 'Balanced asymmetric grid with generous open margin and uncluttered negative space',
      subjectTreatment: 'One crisp focal subject or structured editorial element anchored cleanly away from edges',
      typography: 'Refined editorial sans or serif hierarchy with crisp vertical or left alignment and subtle accent rule',
      lightingTexture: 'Clean architectural daylight, soft matte paper or smooth studio surfaces, restrained depth',
      avoidCliches: 'Busy gradients, neon glows, decorative filler icons, and crowded multi-card clutter',
    },
    cardGradient: 'linear-gradient(145deg, rgba(245,248,251,0.95) 0%, rgba(224,232,240,0.88) 70%, rgba(143,156,177,0.9) 100%)',
  },
  bold_statement: {
    id: 'bold_statement',
    name: 'Bold Statement',
    thumbnail: '/images/style-presets/bold-statement.webp',
    description: 'Strong visual hierarchy, expressive typography, and high-impact graphic contrast.',
    styleRecipe: 'High-contrast graphic poster with bold geometric color blocking, sharp silhouettes, matte ink print texture, and commanding visual contrast.',
    promptSuffix: 'High-impact graphic poster composition with bold geometric color blocking, commanding visual contrast, dynamic diagonal or split framing, and strong brand-palette hierarchy.',
    artDirection: {
      medium: 'High-contrast graphic design poster with bold color blocks and crisp graphic shapes',
      composition: 'Commanding dominant focal zone with asymmetric color-blocked geometry and high contrast',
      subjectTreatment: 'Sharp high-contrast graphic anchor or silhouette integrated into bold negative/positive space',
      typography: 'Dominant, high-weight expressive headline treatment with high contrast against solid color planes',
      lightingTexture: 'Crisp flat-ink poster finish with subtle print halftone or matte ink grain',
      avoidCliches: 'Washed-out pastels, timid low-contrast text, and generic stock office backgrounds',
    },
    cardGradient: 'linear-gradient(145deg, rgba(255,255,255,0.95) 0%, rgba(223,230,242,0.9) 66%, rgba(120,132,152,0.95) 100%)',
  },
  cinematic: {
    id: 'cinematic',
    name: 'Cinematic Story',
    thumbnail: '/images/style-presets/cinematic-story.webp',
    description: 'Realistic editorial photography and compelling narrative lighting with natural depth.',
    styleRecipe: 'Authentic editorial photography shot on a 50mm lens with motivated natural directional lighting, shallow cinematic depth of field, rule-of-thirds framing, and natural film grain.',
    promptSuffix: 'Realistic narrative or editorial photography shot on a 50mm lens with motivated natural lighting, authentic real-world textures, and shallow cinematic depth of field.',
    artDirection: {
      medium: 'Authentic editorial or narrative photography (never illustration or CGI)',
      composition: 'Rule-of-thirds framing with natural foreground/background separation and atmospheric breathing room',
      subjectTreatment: 'Candid human moment or real-world subject grounded in an authentic setting from the post',
      typography: 'Restrained editorial overlay over natural shadow falloff without boxy graphic plates',
      lightingTexture: 'Motivated directional golden-hour or window light, warm rim highlights, natural skin/material grain',
      avoidCliches: 'Posed stock-style smiles at camera, plastic skin, synthetic CGI sheen, and floating holograms',
    },
    cardGradient: 'linear-gradient(145deg, rgba(196,206,245,0.72) 0%, rgba(147,165,218,0.62) 48%, rgba(39,52,96,0.9) 100%)',
  },
  conceptual_illustration: {
    id: 'conceptual_illustration',
    name: 'Conceptual Illustration',
    thumbnail: '/images/style-presets/conceptual-illustration.webp',
    description: 'Meaningful editorial illustrations and intelligent visual metaphors tailored to your idea.',
    styleRecipe: 'Editorial conceptual illustration expressing one symbolic metaphor from the hook using stylized silhouettes, layered tonal planes, and fine gouache/risograph print grain.',
    promptSuffix: 'Intelligent editorial illustration expressing one clear post-specific visual metaphor through stylized expressive forms, rich tonal depth, and subtle textured shading.',
    artDirection: {
      medium: 'Editorial conceptual illustration with expressive stylized silhouettes and layered tonal planes',
      composition: 'Artwork-first framing where the visual metaphor commands the canvas with quiet sky/margin reserve',
      subjectTreatment: 'Original symbolic metaphor built strictly from the post topic—never generic targets or arrows',
      typography: 'Refined editorial title treatment tucked cleanly into open canvas margin without obscuring the illustration',
      lightingTexture: 'Fine editorial print grain, warm-cool tonal contrast, and painterly gouache/risograph shading',
      avoidCliches: 'Glowing brains, dartboards, chess pieces, lightbulbs, puzzle pieces, and generic corporate clip art',
    },
    cardGradient: 'linear-gradient(145deg, rgba(254,243,231,0.95) 0%, rgba(246,196,158,0.88) 55%, rgba(30,58,95,0.9) 100%)',
  },
  modern_3d: {
    id: 'modern_3d',
    name: 'Modern 3D',
    thumbnail: '/images/style-presets/modern-3d.webp',
    description: 'Premium dimensional objects and tactile sculptural studio compositions.',
    styleRecipe: 'Tactile studio 3D render of tangible physical objects (matte ceramic, anodized metal, brushed resin) on stepped plinths with soft studio key light, warm rim accents, and clean negative space.',
    promptSuffix: 'Tactile modern 3D studio render of post-relevant physical or sculptural objects on refined stepped surfaces with soft global illumination, rim highlights, and realistic matte/metallic materials.',
    artDirection: {
      medium: 'High-craft studio 3D render with physical materials (matte ceramic, anodized metal, brushed resin)',
      composition: 'Sculptural hero-object framing on stepped plinths with clean upper or side negative space',
      subjectTreatment: 'Tangible 3D objects derived directly from the post topic—never default abstract glass cubes or coins',
      typography: 'Crisp modern display overlay floated in clean studio backdrop space with subtle depth gradient',
      lightingTexture: 'Soft studio key light, warm rim accent, soft contact shadows, and micro-surface roughness',
      avoidCliches: 'Repetitive glowing cubes, floating coin stacks, cheesy neon arrows, and dated glossy reflections',
    },
    cardGradient: 'linear-gradient(145deg, rgba(232,234,255,0.92) 0%, rgba(168,176,245,0.86) 55%, rgba(44,41,107,0.92) 100%)',
  },
  creative_collage: {
    id: 'creative_collage',
    name: 'Creative Collage',
    thumbnail: '/images/style-presets/creative-collage.webp',
    description: 'Dynamic mixed-media compositions blending photography, torn paper, and graphic elements.',
    styleRecipe: 'Mixed-media editorial collage uniting crisp photographic subject cutouts with torn paper fibers, halftone dot textures, and asymmetric brand-color shapes.',
    promptSuffix: 'Dynamic editorial mixed-media collage combining crisp photographic cutouts, torn paper edges, bold color shapes, and halftone print textures in an asymmetric layout.',
    artDirection: {
      medium: 'Mixed-media editorial collage uniting cut photography, textured paper scraps, and bold graphic overlays',
      composition: 'Energetic asymmetric layering with clear focal cutout and clean contrasting paper zone for headline',
      subjectTreatment: 'Real-world subject cutout derived from the post juxtaposed with tactile paper/texture fragments',
      typography: 'Expressive editorial contrast layered over a clean solid paper patch or contrasting ink block',
      lightingTexture: 'Tactile deckled/torn paper fibers, halftone dot screens, ink grain, and crisp cutout edges',
      avoidCliches: 'Random unrelated cybernetic heads, glowing brains, chaotic unreadable overlaps, and messy clutter',
    },
    cardGradient: 'linear-gradient(145deg, rgba(255,244,235,0.95) 0%, rgba(251,146,60,0.78) 55%, rgba(15,39,68,0.92) 100%)',
  },
  visual_explainer: {
    id: 'visual_explainer',
    name: 'Visual Explainer',
    thumbnail: '/images/style-presets/visual-explainer.webp',
    description: 'Structured conceptual explanations and clean schematic visual hierarchy without fake data.',
    styleRecipe: 'Clean structured editorial diagram on a light high-legibility canvas with orderly conceptual stages, iconic non-numerical symbols, crisp hairline dividers, and zero fabricated charts or stats.',
    promptSuffix: 'Clean structured conceptual explainer layout with orderly visual stages, clear spatial grouping, iconic non-numerical symbols, and disciplined editorial whitespace without fabricated stats or charts.',
    artDirection: {
      medium: 'Clean structured editorial diagram / schematic graphic on a light, high-legibility canvas',
      composition: 'Orderly top-to-bottom or stepped visual hierarchy with generous padding and clear visual flow',
      subjectTreatment: 'Conceptual workflow stages or symbolic visual relationships derived from the post (zero fake charts or numbers)',
      typography: 'Crisp structured editorial header and clean hierarchy with high contrast over a quiet light canvas',
      lightingTexture: 'Flat crisp editorial vector finish with subtle card elevation and clean hairline dividers',
      avoidCliches: 'Invented percentages, fake line/bar charts, fabricated metrics, dashboard clutter, and tiny unreadable labels',
    },
    cardGradient: 'linear-gradient(145deg, rgba(244,249,246,0.96) 0%, rgba(209,233,222,0.9) 60%, rgba(18,92,76,0.9) 100%)',
  },
  handcrafted_illustration: {
    id: 'handcrafted_illustration',
    name: 'Handcrafted Illustration',
    thumbnail: '/images/style-presets/handcrafted-illustration.webp',
    description: 'Organic textures, warm artistic linework, and approachable editorial craft.',
    styleRecipe: 'Artisanal hand-drawn ink linework with muted watercolor/gouache washes on warm cream cold-press textured paper with generous organic margins.',
    promptSuffix: 'Warm handcrafted editorial illustration featuring organic ink linework, muted earthy watercolor/gouache fills, subtle tactile paper grain, and approachable human warmth.',
    artDirection: {
      medium: 'Artisanal hand-drawn ink and muted watercolor/gouache editorial illustration on textured paper',
      composition: 'Centered or gently balanced organic vignette with generous warm-paper margins around the artwork',
      subjectTreatment: 'Approachable organic metaphor or human-scale illustration tied directly to the post idea',
      typography: 'Warm editorial serif or refined humanist lettering resting naturally on clean paper margin',
      lightingTexture: 'Warm cream cold-press paper grain, gentle ink strokes, soft pigment washes, and organic edges',
      avoidCliches: 'Corporate vector stiffness, neon tech effects, glossy 3D plastic, and busy comic speech bubbles',
    },
    cardGradient: 'linear-gradient(145deg, rgba(251,246,236,0.96) 0%, rgba(235,214,176,0.9) 62%, rgba(92,115,82,0.88) 100%)',
  },
  // Legacy-only entries preserved for backward compatibility with existing campaigns, jobs, & API callers
  quiz_card: {
    id: 'quiz_card',
    legacyOnly: true,
    name: 'Quiz / Riddle Card',
    description: 'Structured question-led editorial graphic card styled cleanly with the brand palette.',
    styleRecipe: 'Structured question-led editorial graphic card with prominent upper question area, minimal symbolic cue below, and clean brand-palette contrast.',
    promptSuffix: 'Structured question-forward graphic card layout with balanced negative space and high-contrast accents from the brand color palette.',
    artDirection: {
      medium: 'Structured editorial question card graphic',
      composition: 'Prominent upper question area with clean supporting visual below',
      subjectTreatment: 'Minimal symbolic cue aligned with the post question',
      typography: 'High-contrast bold question hierarchy',
      lightingTexture: 'Crisp flat editorial graphic finish',
      avoidCliches: 'Cluttered trivia badges and illegible small options',
    },
  },
  ui_mockup: {
    id: 'ui_mockup',
    legacyOnly: true,
    name: 'UI / App Mockup',
    description: 'Clean product or interface-focused composition built from abstract blocks in the brand palette.',
    styleRecipe: 'Clean abstract modular interface showcase built from floating brand-colored UI cards and layout blocks without fake data or gibberish text.',
    promptSuffix: 'Clean product or interface-focused layout built from abstract modular UI components in the brand color palette without readable data.',
    artDirection: {
      medium: 'Abstract modular interface showcase without readable text or fake charts',
      composition: 'Clean framed device or floating UI planes with generous surrounding whitespace',
      subjectTreatment: 'Abstracted brand-colored cards, blocks, and layout structures representing the product workflow',
      typography: 'Clean minimal showcase headline outside the UI frame',
      lightingTexture: 'Soft studio elevation with crisp rounded planes',
      avoidCliches: 'Fake analytics charts, gibberish dashboard numbers, and messy wireframes',
    },
  },
});

export const DEFAULT_IMAGE_TONE = 'auto';

const legacyAliases = Object.freeze({
  smart_auto: 'auto',
  cinematic_story: 'cinematic',
  quiz_riddle_card: 'quiz_card',
  ui_app_mockup: 'ui_mockup',
});

export function normalizeImageTone(value, fallback = null) {
  const id = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (Object.hasOwn(IMAGE_TONES, id)) return id;
  return Object.hasOwn(legacyAliases, id) ? legacyAliases[id] : fallback;
}

export function getCreativeStyleMeta(value) {
  return IMAGE_TONES[normalizeImageTone(value)] ?? null;
}

/**
 * Template whose design is attached for this post, or null when the style has no design file.
 * Smart Auto picks one available template per post; the choice is stable so a preview stays valid.
 */
export function pickTemplateId(effectiveTone, seed = '') {
  if (IMAGE_TONES[effectiveTone]?.referenceImage) return effectiveTone;
  if (effectiveTone !== DEFAULT_IMAGE_TONE) return null;
  const available = getOrderedImageTones().filter(tone => tone.referenceImage);
  if (!available.length) return null;
  const hash = [...String(seed)].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) >>> 0, 7);
  return available[hash % available.length].id;
}

export function getOrderedImageTones() {
  return Object.values(IMAGE_TONES).filter(tone => !tone.legacyOnly);
}

export function resolveImageStyle({ explicitTone, itemTone, campaignTone, legacyCampaignTone } = {}) {
  const explicit = normalizeImageTone(explicitTone);
  const savedItem = normalizeImageTone(itemTone);
  const effectiveTone = explicit ?? savedItem ?? normalizeImageTone(campaignTone)
    ?? normalizeImageTone(legacyCampaignTone, DEFAULT_IMAGE_TONE);
  const stylePreset = Object.keys(legacyAliases).find(alias => legacyAliases[alias] === effectiveTone) ?? effectiveTone;
  return { effectiveTone, stylePreset, savedToneToPersist: explicit ?? savedItem };
}
