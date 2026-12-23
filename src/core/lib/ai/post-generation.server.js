import { createLogger } from '@/core/lib/logger';
import { GatewayCircuitBreaker, isHardGatewayFailure, isSoftGatewayFailure } from './engine/gateway-circuit-breaker.js';
import { loggedGenerateText } from './aiLogger.js';

const PROVIDER_NAMES = { merge: 'Merge', openrouter: 'OpenRouter' };

const ADMIN_REASONS = {
  credits: 'AI credits have run out',
  auth: 'the API key is missing, invalid or not allowed',
  model: 'the selected model is not available',
  rate: 'too many requests right now',
  timeout: 'it took too long to reply',
  empty: 'it returned an empty post',
  format: 'its reply could not be read',
  other: 'it returned an unexpected error',
};

export const describeFailure = reason => ADMIN_REASONS[reason] || ADMIN_REASONS.other;

// The AI SDK wraps the provider's own error after it has retried.
const providerError = error => error?.lastError || error;

export function generationFailureReason(error) {
  const cause = providerError(error);
  const message = String(cause?.message || cause || '').toLowerCase();
  const status = Number(cause?.statusCode || cause?.status || cause?.response?.status);
  const says = (...parts) => parts.some(part => message.includes(part));
  if (cause?.code === 'EMPTY_POST') return 'empty';
  if (/^AI_(?:NoObjectGenerated|TypeValidation|JSONParse)/.test(cause?.name || '')) return 'format';
  if (status === 402 || says('credits', 'insufficient_quota', 'current quota', 'can only afford', 'insufficient balance', 'insufficient funds')) return 'credits';
  if (status === 429 || says('rate limit', 'rate_limit', 'too many requests')) return 'rate';
  if (status === 404 || says('model_not_found', 'not a valid model', 'no endpoints found', 'model not found')) return 'model';
  if (status === 401 || status === 403 || says('api key', 'api_key', 'unauthorized')) return 'auth';
  if (cause?.name === 'TimeoutError' || says('timeout', 'timed out')) return 'timeout';
  return 'other';
}

/** Every AI provider failed. `attempts` holds what happened on each one, in order. */
export class PostGenerationError extends Error {
  constructor(attempts) {
    super('The AI providers could not write this post.', { cause: attempts.at(-1)?.error });
    this.name = 'PostGenerationError';
    this.code = 'AI_UNAVAILABLE';
    this.attempts = attempts.map(({ provider, error }) => ({ provider, reason: generationFailureReason(error) }));
  }

  /** Platform admins see which provider failed and why. Customers see only what they can act on. */
  messageFor(isPlatformAdmin) {
    if (isPlatformAdmin) {
      const details = this.attempts.map(({ provider, reason }) => `${PROVIDER_NAMES[provider] || provider}: ${ADMIN_REASONS[reason]}.`);
      return `The post was not written. ${details.join(' ')} See AI Logs for the full error.`;
    }
    const reasons = this.attempts.map(attempt => attempt.reason);
    if (reasons.includes('model')) return 'The selected AI model is not available right now. Choose another model and try again.';
    if (reasons.some(reason => reason === 'rate' || reason === 'timeout')) return 'The AI service is busy. Please wait a minute and try again.';
    return 'The AI service is unavailable right now, so the post was not written. Please try again later.';
  }
}

/**
 * Writes a post on the active provider, then on the other one if that fails.
 * `buildPrompt(provider)` returns the model and prompts for that provider. Each attempt is saved in AI Logs.
 */
export async function writePostWithFallback({ buildPrompt, circuitBreaker = new GatewayCircuitBreaker(), logContext = {}, generate = loggedGenerateText }) {
  const logger = createLogger({ client: 'post-generation', contentItemId: logContext.contentItemId });
  const { primary, secondary } = circuitBreaker;
  // After a recent Merge failure the backup goes first, and Merge is still tried if the backup fails too.
  const providers = circuitBreaker.activeProviderKey === secondary ? [secondary, primary] : [primary, secondary];
  const attempts = [];

  for (const provider of providers) {
    const { model, system, prompt, maxOutputTokens: maxTokens } = await buildPrompt(provider);
    try {
      const { text } = await generate({
        phase: 'regenerate', ...logContext, gateway: provider, isFallback: provider === secondary,
        model, system, prompt, maxTokens,
      });
      if (!text?.trim()) throw Object.assign(new Error('The model returned an empty post.'), { code: 'EMPTY_POST' });
      return text;
    } catch (error) {
      const cause = providerError(error);
      attempts.push({ provider, error });
      logger.warn('[Post generation] Provider failed', { provider, reason: generationFailureReason(error), status: cause?.statusCode });
      if (isHardGatewayFailure(cause)) circuitBreaker.tripOnHardFailure(provider, cause.message, cause);
      else if (isSoftGatewayFailure(cause)) circuitBreaker.recordSoftFailure(provider, cause.message);
    }
  }
  throw new PostGenerationError(attempts);
}
