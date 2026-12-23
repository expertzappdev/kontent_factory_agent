import { generateTextWithFallback } from './engine_v2.js';

// PLATFORM → SIZE mapping (model-compatible resolutions only)
export const ASPECT_RATIO_MAP = {
  // Social Platforms Defaults
  instagram:        { size: '1024x1024',  label: '1:1 Square'    },
  instagram_story:  { size: '1024x1792',  label: '9:16 Story'    },
  linkedin:         { size: '1024x1024',  label: '1:1 Square'    },
  facebook:         { size: '1024x1024',  label: '1:1 Square'    },
  x:                { size: '1792x1024',  label: '16:9 Wide'     },
  wordpress:        { size: '1792x1024',  label: '16:9 Wide'     },
  blog:             { size: '1792x1024',  label: '16:9 Wide'     },
  tiktok:           { size: '1024x1792',  label: '9:16 Vertical' },
  
  // Explicit Ratio Keys (used by UI Panel)
  '1:1':            { size: '1024x1024',  label: '1:1 Square'    },
  '4:5':            { size: '1024x1792',  label: '4:5 Portrait'  },
  '9:16':           { size: '1024x1792',  label: '9:16 Vertical' },
  '16:9':           { size: '1792x1024',   label: '16:9 Wide'     },
  
  default:          { size: '1024x1024',  label: '1:1 Square'    },
};

// Models jisme native negative_prompt param kaam karta hai
export function getAspectRatioConfig(platform) {
  const key = typeof platform === 'string' ? platform.trim().toLowerCase() : '';
  if (!key) return ASPECT_RATIO_MAP.default;
  if (Object.hasOwn(ASPECT_RATIO_MAP, key)) return ASPECT_RATIO_MAP[key];
  if (key.includes('wordpress') || key.includes('blog')) return ASPECT_RATIO_MAP.wordpress;
  if (key.includes('story') || key.includes('tiktok') || key.includes('reel')) return ASPECT_RATIO_MAP['9:16'];
  return ASPECT_RATIO_MAP.default;
}

export const IMAGE_ASPECT_RATIOS = ['1:1', '4:5', '9:16', '16:9'];

export function resolveImageAspectRatio(value) {
  if (IMAGE_ASPECT_RATIOS.includes(value)) return value;
  const { size } = getAspectRatioConfig(value);
  if (size === '1024x1792') return '9:16';
  if (size === '1792x1024') return '16:9';
  return '1:1';
}

export async function mergeInstruction(existingPrompt, instruction) {
  if (!instruction) return existingPrompt;
  return await generateTextWithFallback({
    system: "You are a visual prompt editor. Naturally integrate the user's specific instruction into the existing visual prompt without losing its cinematic quality. Output ONLY the updated prompt.",
    prompt: `Existing Prompt: ${existingPrompt}\n\nInstruction to apply: ${instruction}`
  }, 'Merge Image Instruction', {}, 'planner');
}
