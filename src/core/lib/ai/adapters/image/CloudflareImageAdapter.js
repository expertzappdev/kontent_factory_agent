import 'server-only';
import { BaseImageAdapter } from './BaseImageAdapter';

export const FLUX_SCHNELL = '@cf/black-forest-labs/flux-1-schnell';
export const FLUX_PROMPT_LIMIT = 2048;

export function resolveCloudflareSteps(quality) {
  const configured = Number.parseInt(process.env.CLOUDFLARE_IMAGE_STEPS || '', 10);
  if (Number.isFinite(configured) && configured >= 1) {
    return Math.min(8, configured);
  }
  return quality === 'low' ? 4 : 6;
}

export function imageGateway(model) {
  return model?.startsWith('@cf/') ? 'cloudflare' : 'merge';
}

export function checkCloudflareConfig(model) {
  if (model !== FLUX_SCHNELL) throw Object.assign(new Error('Unsupported Workers AI image model.'), { status: 422 });
  if (!/^[a-f0-9]{32}$/i.test(process.env.CLOUDFLARE_ACCOUNT_ID || '') || !process.env.CLOUDFLARE_API_TOKEN?.trim()) {
    throw Object.assign(new Error('Cloudflare account ID and API token are required.'), { status: 503 });
  }
}

export class CloudflareImageAdapter extends BaseImageAdapter {
  async generateImage({ model, prompt, quality, signal, referenceImage }) {
    checkCloudflareConfig(model);
    if (referenceImage || !prompt?.trim() || prompt.length > FLUX_PROMPT_LIMIT) {
      throw Object.assign(new Error(`FLUX Schnell requires a text prompt of up to ${FLUX_PROMPT_LIMIT} characters.`), { status: 400 });
    }
    const account = process.env.CLOUDFLARE_ACCOUNT_ID;
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN.trim()}`, 'Content-Type': 'application/json' },
      redirect: 'error',
      body: JSON.stringify({ prompt, steps: resolveCloudflareSteps(quality) }),
      signal,
    });
    if (!response.ok) {
      throw Object.assign(new Error('Workers AI generation failed'), { status: response.status, headers: response.headers });
    }
    const payload = await response.json();
    if (!payload.success || !payload.result?.image) {
      throw Object.assign(new Error('Workers AI returned no image'), { status: 422 });
    }
    return { data: [{ b64_json: payload.result.image }] };
  }

  async listModels() {
    return [{ id: FLUX_SCHNELL, object: 'model' }];
  }
}
