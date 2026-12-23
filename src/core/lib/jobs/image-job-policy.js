import crypto from 'node:crypto';

export const TERMINAL_JOB_STATES = new Set(['completed', 'failed', 'failed_unresolved', 'cancelled']);
export function parseJSON(value, fallback = {}) {
  if (value == null) return fallback;
  return typeof value === 'string' ? JSON.parse(value) : value;
}
export function positiveSetting(name, fallback, maximum = 300) {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 && value <= maximum ? value : fallback;
}
export function contentHash(content) {
  return crypto.createHash('sha256').update(String(content ?? '')).digest('hex');
}
export function classifyProviderError(error) {
  const status = Number(error?.status ?? error?.statusCode ?? error?.response?.status);
  if (status === 429) return 'rate_limited';
  if ([400, 401, 402, 403, 404, 422].includes(status)) return 'failed';
  // Network errors, aborts and gateway/server errors do not prove non-execution.
  return 'unknown';
}
export function providerErrorMessage(error) {
  const status = Number(error?.status ?? error?.statusCode ?? error?.response?.status);
  if ([400, 422].includes(status)) return `Image provider rejected the request (${status}). Check the model and image settings.`;
  if ([401, 402, 403].includes(status)) return `Image provider configuration or credits need attention (${status}).`;
  return 'Image provider could not confirm the generation result.';
}
export function retryDelaySeconds(error, attempt) {
  const header = error?.headers?.get?.('retry-after');
  const seconds = Number(header);
  const delay = header && Number.isFinite(seconds) ? seconds : (Date.parse(header) - Date.now()) / 1000;
  return Math.min(86400, Math.max(1, Math.ceil(Number.isFinite(delay) ? delay : 30 * (2 ** Math.max(0, attempt - 1)))));
}
export function leaseLost() {
  return Object.assign(new Error('Image job ownership expired'), { code: 'LEASE_LOST' });
}

export function canonicalJSON(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJSON(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
