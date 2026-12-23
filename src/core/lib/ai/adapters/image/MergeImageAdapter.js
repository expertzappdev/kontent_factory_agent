import OpenAI, { toFile } from 'openai';
import { BaseImageAdapter } from './BaseImageAdapter';
import { getAspectRatioConfig, resolveImageAspectRatio } from '../../image-prompt-builder.js';

const GPT_IMAGE_SIZES = {
  '1:1': '1024x1024',
  '4:5': '1088x1360',
  '9:16': '1152x2048',
  '16:9': '1792x1008',
};

const openAIModel = (model) => model?.toLowerCase().replace(/^openai\//, '');

export function resolveImageModel(model) {
  return process.env.IMAGE_DEFAULT_MODEL?.trim() || model || 'openai/gpt-image-2.5-sunburst';
}

export function supportsImageReference(model) {
  return /^gpt-image-(?:1(?:\.5)?|2(?:\.[56]-(?:sunburst|flare))?)(?:-\d{4}-\d{2}-\d{2})?$/.test(openAIModel(model));
}

export function getProviderImageSize(model, ratio) {
  const id = openAIModel(model);
  if (id === 'dall-e-2') return '1024x1024';
  if (id === 'dall-e-3') return getAspectRatioConfig(ratio).size;
  if (/^gpt-image-2(?:\.|-|$)/.test(id)) return GPT_IMAGE_SIZES[resolveImageAspectRatio(ratio)];
  if (id?.startsWith('gpt-image-')) {
    if (ratio === '1:1') return '1024x1024';
    return ratio === '16:9' ? '1536x1024' : '1024x1536';
  }
  // Let the gateway select its native size for other models.
  return null;
}

export class MergeImageAdapter extends BaseImageAdapter {
  constructor(apiKey) {
    super();
    this.client = new OpenAI({
      apiKey: apiKey || process.env.MERGE_API_KEY || process.env.MERGE_GATEWAY_API_KEY,
      baseURL: 'https://api-gateway.merge.dev/v1',
      timeout: 180000, // 3 minutes budget for worker
      maxRetries: 0,   // disable SDK auto-retries, worker handles recovery
    });
  }

  async generateImage({ model, prompt, negativePrompt, size, platform, quality, style, seed, referenceImage, signal }) {
    if (!model || !String(prompt || '').trim()) {
      throw Object.assign(new Error('Image model and prompt are required'), { status: 400 });
    }
    const providerSize = platform ? getProviderImageSize(model, platform) : size;
    const payload = {
      model,
      prompt: negativePrompt && /ideogram/i.test(model) ? `${prompt} --no ${negativePrompt}` : prompt,
      n: 1,
      ...(providerSize ? { size: providerSize } : {}),
    };
    const numericSeed = seed === null || seed === undefined || seed === '' ? null : Number(seed);
    if (/flux|ideogram/i.test(model) && Number.isSafeInteger(numericSeed) && numericSeed >= 0) {
      payload.seed = numericSeed;
    }
    const id = openAIModel(model);
    if (id === 'dall-e-3') {
      payload.quality = ['standard', 'hd'].includes(quality) ? quality : 'hd';
      payload.style = ['natural', 'vivid'].includes(style) ? style : 'vivid';
    } else if (id.startsWith('gpt-image-')) {
      const supported = ['low', 'medium', 'high', 'auto'];
      if (/^gpt-image-2\.[56]-/.test(id)) supported.push('xhigh', 'max');
      payload.quality = supported.includes(quality) ? quality : 'high';
    }
    if (referenceImage) {
      if (!supportsImageReference(model)) {
        throw Object.assign(new Error('This image model does not support reference images'), { status: 400 });
      }
      const image = await toFile(referenceImage, 'reference.png', { type: 'image/png' });
      return this.client.images.edit({ ...payload, model: `openai/${id}`, image }, { signal });
    }
    return this.client.images.generate(payload, { signal });
  }

  async listModels() {
    return [
      { id: 'openai/gpt-image-2.5-flare', object: 'model' },
      { id: 'openai/gpt-image-2.5-sunburst', object: 'model' },
      { id: 'openai/gpt-image-2', object: 'model' },
      { id: 'google/gemini-3-pro-image', object: 'model' },
      { id: 'google/gemini-2.5-flash-image', object: 'model' },
      { id: 'dall-e-3', object: 'model' },
      { id: 'flux-dev', object: 'model' }
    ];
  }
}
