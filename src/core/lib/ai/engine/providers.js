import { createOpenAI } from '@ai-sdk/openai';
import { getBrandName } from '@/core/lib/brand';
import { logger } from '@/core/lib/logger';

// ─── PROVIDER REGISTRY ───────────────────────────────────────────────────────
// Add future providers (Azure, Bedrock, Vertex) as new keys here.
const PROVIDER_FACTORIES = {
  openrouter: () => createOpenAI({
    baseURL: 'https://openrouter.ai/api/v1',
    apiKey: process.env.OPENROUTER_API_KEY,
    headers: {
      'HTTP-Referer': process.env.OPENROUTER_HTTP_REFERER || 'https://averybit.com',
      'X-Title': getBrandName(),
    },
  }),
  merge: () => createOpenAI({
    baseURL: process.env.MERGE_BASE_URL || 'https://api-gateway.merge.dev/v1/openai',
    apiKey: process.env.MERGE_API_KEY,
  }),
  // Future: azure: () => createAzure({...}),
};

// ─── MODEL ID TRANSLATION TABLE ──────────────────────────────────────────────
// Maps our canonical internal IDs (OpenRouter format) → provider-specific IDs.
// Add a new sub-map here when you add a new provider.
const MODEL_ID_MAP = {
  openrouter: {
    // OpenRouter IDs are our canonical format — no translation needed.
    // Add overrides here only if OpenRouter's ID differs from the stored api_id.
    'google/gemini-2.0-flash-001': 'google/gemini-2.5-flash',
  },
  merge: {
    // Merge uses different IDs from OpenRouter for the same models.
    // OpenAI models: Merge uses bare IDs (no "openai/" prefix).
    'openai/gpt-4o':        'gpt-4o',
    'openai/gpt-4o-mini':   'gpt-4o-mini',
    'openai/gpt-4-turbo':   'gpt-4-turbo',
    'openai/o1':             'o1',
    'openai/o1-mini':       'o1-mini',
    // Anthropic models: Merge uses hyphens + date suffix.
    'anthropic/claude-sonnet-5.5':          'anthropic/claude-sonnet-5-5',
    'anthropic/claude-sonnet-4.5':          'anthropic/claude-sonnet-4-5-20250929',
    'anthropic/claude-3.5-sonnet':          'anthropic/claude-sonnet-4-5-20250929',
    'anthropic/claude-3.7-sonnet':          'anthropic/claude-sonnet-4-5-20250929',
    'anthropic/claude-haiku-4.5':           'anthropic/claude-haiku-4-5-20251001',
    'anthropic/claude-3-haiku':             'anthropic/claude-haiku-4-5-20251001',
    'anthropic/claude-opus-4.5':            'anthropic/claude-opus-4-5-20251101',
    // Google models: Merge has newer/different version strings.
    'google/gemini-2.0-flash-001':          'google/gemini-2.5-flash',
    'google/gemini-1.5-pro-latest':         'google/gemini-2.5-pro',
    'google/gemini-2.5-flash':              'google/gemini-2.5-flash',
    'google/gemini-2.5-pro':                'google/gemini-2.5-pro',
    // Add more mappings as you expand your llm_models table.
  },
};

/**
 * Translates an internal model ID (stored in our DB, OpenRouter format) to
 * the format expected by the target provider.
 *
 * @param {string} modelId - Internal model ID (e.g. "anthropic/claude-sonnet-4.5")
 * @param {string} providerKey - Target provider key (e.g. "merge")
 * @returns {string} - Provider-specific model ID
 */
export function translateModelForProvider(modelId, providerKey) {
  if (!modelId || !providerKey) return modelId;
  const providerMap = MODEL_ID_MAP[providerKey];
  if (!providerMap) return modelId; // Unknown provider — pass through as-is.
  return providerMap[modelId] ?? modelId; // Return mapped ID or original as fallback.
}

export function hasExplicitModelMapping(canonicalModelId, providerKey) {
  const providerMap = MODEL_ID_MAP[providerKey];
  if (providerMap === undefined) return false; // unknown provider — don't guess, treat as unmapped
  if (providerKey === 'openrouter') return true; // our IDs are OpenRouter IDs; the map only holds exceptions
  return Object.prototype.hasOwnProperty.call(providerMap, canonicalModelId);
}

// Resolve primary from env; the other built-in becomes automatic secondary when it has a key. Without one, the primary is tried again.
const PRIMARY_PROVIDER_KEY = (process.env.LLM_PROVIDER || 'merge').toLowerCase();
const BUILTIN_API_KEYS = { merge: process.env.MERGE_API_KEY, openrouter: process.env.OPENROUTER_API_KEY };
const SECONDARY_PROVIDER_KEY = Object.keys(BUILTIN_API_KEYS).find(k => k !== PRIMARY_PROVIDER_KEY && BUILTIN_API_KEYS[k]) || PRIMARY_PROVIDER_KEY;

if (process.env.NODE_ENV === 'development') {
  logger.info(`[Providers] Primary: ${PRIMARY_PROVIDER_KEY} | Secondary (fallback): ${SECONDARY_PROVIDER_KEY}`);
}

/**
 * Creates and returns a provider client by key.
 * Falls back to primary if the key is unknown.
 */
export function getProviderClient(providerKey) {
  const factory = PROVIDER_FACTORIES[providerKey] ?? PROVIDER_FACTORIES[PRIMARY_PROVIDER_KEY];
  return factory();
}

export { PRIMARY_PROVIDER_KEY, SECONDARY_PROVIDER_KEY };

