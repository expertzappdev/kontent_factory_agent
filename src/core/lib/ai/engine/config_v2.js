import { getProviderClient, PRIMARY_PROVIDER_KEY, SECONDARY_PROVIDER_KEY, translateModelForProvider } from './providers.js';
import { db } from '@/core/lib/db';
import { logger } from '@/core/lib/logger';

if (process.env.NODE_ENV === 'development') {
    // Handled in providers.js
}

const isDev = process.env.NODE_ENV === 'development' || process.env.NEXT_PUBLIC_DEV_MODE === 'true';

export const DEFAULT_CONFIG = {
    writerModel: 'openai/gpt-4o',
    plannerModel: 'openai/gpt-4o',
    humanizerModel: 'openai/gpt-4o-mini',
    visualModel: 'openai/dall-e-3',
    architectModel: 'openai/gpt-4o-mini',
    validatorModel: 'openai/gpt-4o-mini',
    temperature: {
        writer: 0.7,
        planner: 0.4,
        visual: 0.6,
        humanizer: 0.85
    },
    topP: 0.9,
    frequencyPenalty: 0.2,
    presencePenalty: 0.1,
    retry: {
        maxAttempts: 3,
        baseDelayMs: 1000
    },
    scoring: {
        threshold: 85,
        maxAutoRetries: 2
    },
    controls: {
        isDev,
        skipCinematicInDev: true
    },
    maxTokens: {
        blog: 6000,
        'linkedin-article': 4000,
        linkedin: 1000,
        default: 1200
    }
};

export async function getAIConfig() {
    let overrides = {};
    let lookupOverrides = {};

    try {
        const databaseClient = db;

        // 1. Try to get from ai_settings (might not exist)
        try {
            const { data } = await databaseClient.from('ai_settings').select('config_payload').eq('active', true).single();
            if (data?.config_payload) overrides = data.config_payload;
        } catch (e) {
            // Table might not exist or no active config
        }

        // 2. Try to get from system_lookups
        try {
            const { data: lookupRows } = await databaseClient
                .from('system_lookups')
                .select('name, value')
                .eq('type', 'system_config')
                .in('name', [
                    'planner_model_master',
                    'writer_model_master',
                    'humanizer_model_master',
                    'visual_model_master',
                    'architect_model_master',
                    'validator_model_master',
                    'regeneration_limit',
                ]);

            if (lookupRows) {
                const lookupMap = new Map(lookupRows.map((row) => [row.name, row.value]));
                const lookupOverridesRaw = {
                    plannerModel: lookupMap.get('planner_model_master'),
                    writerModel: lookupMap.get('writer_model_master'),
                    humanizerModel: lookupMap.get('humanizer_model_master'),
                    visualModel: lookupMap.get('visual_model_master'),
                    architectModel: lookupMap.get('architect_model_master'),
                    validatorModel: lookupMap.get('validator_model_master'),
                    retry: lookupMap.get('regeneration_limit') ? {
                        ...DEFAULT_CONFIG.retry,
                        maxAttempts: Number.parseInt(lookupMap.get('regeneration_limit'), 10),
                    } : undefined,
                };

                lookupOverrides = Object.fromEntries(
                    Object.entries(lookupOverridesRaw).filter(([_, v]) => v !== undefined)
                );
            }
        } catch (e) {
            // Table might not exist
        }

        return {
            ...DEFAULT_CONFIG,
            ...overrides,
            ...lookupOverrides,
        };
    } catch (err) {
        return DEFAULT_CONFIG;
    }
}

/**
 * Normalizes common model names to their official OpenRouter IDs
 */
export function normalizeModelId(id) {
    if (!id) return id;
    const lowerId = id.toLowerCase().trim();

    const mapping = {
        // Anthropic
        'claude-3.5-sonnet': 'anthropic/claude-3.5-sonnet',
        'claude-3-5-sonnet': 'anthropic/claude-3.5-sonnet',
        'anthropic/claude-3-5-sonnet': 'anthropic/claude-3.5-sonnet',
        'sonnet-3.5': 'anthropic/claude-3.5-sonnet',

        // OpenAI
        'gpt-4o': 'openai/gpt-4o',
        'gpt-4o-mini': 'openai/gpt-4o-mini',
        'openai/gpt-4o': 'openai/gpt-4o',
        'openai/gpt-4o-mini': 'openai/gpt-4o-mini',
        
        // Image models via Merge Gateway
        'flux-pro':         'black-forest-labs/flux-pro',
        'flux-dev':         'black-forest-labs/flux-dev',
        'ideogram-v2':      'ideogram/ideogram-v2',
        'ideogram-v2-turbo':'ideogram/ideogram-v2-turbo',
        'dall-e-3':         'dall-e-3',

        // Google
        'gemini-2.0-flash': 'google/gemini-2.0-flash-001',
        'gemini-2.0-flash-001': 'google/gemini-2.0-flash-001',
        'google/gemini-2.0-flash-001': 'google/gemini-2.0-flash-001',
        'gemini-1.5-pro': 'google/gemini-1.5-pro-latest',
        'google/gemini-1.5-pro-latest': 'google/gemini-1.5-pro-latest',
    };
    return mapping[lowerId] || id;
}

export function getModel(role = 'planner', configOverride = null, customModelId = null, circuitBreaker = null, forceProviderKey = null) {
    const modelId = getModelId(role, configOverride, customModelId);
    
    // Determine which provider to use
    let providerKey = PRIMARY_PROVIDER_KEY;
    if (forceProviderKey) {
        providerKey = forceProviderKey;
    } else if (circuitBreaker) {
        providerKey = circuitBreaker.activeProviderKey;
    }

    // Translate the internal model ID to the format this provider expects
    const translatedModelId = translateModelForProvider(modelId, providerKey);

    if (translatedModelId !== modelId && process.env.NODE_ENV === 'development') {
        logger.info(`[AI Config] Model ID translated for ${providerKey}: ${modelId} → ${translatedModelId}`);
    }

    try {
        return getProviderClient(providerKey)(translatedModelId);
    } catch (err) {
        logger.error(`[AI Config] Failed to initialize model ${translatedModelId} on ${providerKey}, falling back to gpt-4o`, err);
        return getProviderClient(providerKey)(translateModelForProvider('openai/gpt-4o', providerKey));
    }
}

/**
 * Returns the raw string model ID for a given role
 */
export function getModelId(role = 'planner', configOverride = null, customModelId = null) {
    const config = configOverride || DEFAULT_CONFIG;

    // UI selections or explicit overrides take priority
    let modelId = customModelId ? normalizeModelId(customModelId) : null;

    if (!modelId) {
        if (role === 'writer') modelId = normalizeModelId(config.writerModel);
        else if (role === 'humanizer') modelId = normalizeModelId(config.humanizerModel);
        else if (role === 'visual') modelId = normalizeModelId(config.visualModel);
        else if (role === 'architect') modelId = normalizeModelId(config.architectModel);
        else if (role === 'validator') modelId = normalizeModelId(config.validatorModel);
        else modelId = normalizeModelId(config.plannerModel);
    }

    return modelId || DEFAULT_CONFIG.plannerModel;
}

export function getTemperature(role = 'writer', configOverride = null) {
    const config = configOverride || DEFAULT_CONFIG;
    return config.temperature?.[role] ?? 0.7;
}

export function getTopP(configOverride = null) {
    const config = configOverride || DEFAULT_CONFIG;
    return config.topP ?? 0.9;
}

export function getFrequencyPenalty(configOverride = null) {
    const config = configOverride || DEFAULT_CONFIG;
    return config.frequencyPenalty ?? 0.2;
}

export function getPresencePenalty(configOverride = null) {
    const config = configOverride || DEFAULT_CONFIG;
    return config.presencePenalty ?? 0.1;
}

/** Rough token estimate for prompt cost tracking */
export function estimateTokens(text) {
    return Math.ceil((text || '').length / 4);
}

export const PLATFORMS = {
    LINKEDIN: 'linkedin',
    LINKEDIN_ARTICLE: 'linkedin-article',
    BLOG: 'blog',
    X: 'x',
    FACEBOOK: 'facebook',
    INSTAGRAM: 'instagram',
    TIKTOK: 'tiktok',
    YOUTUBE: 'youtube',
    GENERIC: 'generic'
};

export function normalizePlatform(type = '') {
    const t = typeof type === 'string' ? type.toLowerCase() : String(type || '').toLowerCase();
    if (t.includes('linkedin-article')) return PLATFORMS.LINKEDIN_ARTICLE;
    if (t.includes('linkedin')) return PLATFORMS.LINKEDIN;
    if (t.includes('wordpress') || t.includes('blog')) return PLATFORMS.BLOG;
    if (t.includes('x') || t.includes('twitter')) return PLATFORMS.X;
    if (t.includes('facebook')) return PLATFORMS.FACEBOOK;
    if (t.includes('instagram')) return PLATFORMS.INSTAGRAM;
    if (t.includes('tiktok')) return PLATFORMS.TIKTOK;
    return PLATFORMS.GENERIC;
}


export async function getFallbackModelId(primaryModelApiId) {
    if (!primaryModelApiId) return null;
    try {
        const databaseClient = db;

        // 1. Get the UUID of the primary model from its api_id
        const { data: primaryModel } = await databaseClient
            .from('llm_models')
            .select('id')
            .eq('api_id', primaryModelApiId)
            .single();

        if (!primaryModel) return null;

        // 2. Find the fallback mapping
        const { data: fallbackMapping } = await databaseClient
            .from('model_fallbacks')
            .select('fallback_model_id')
            .eq('primary_model_id', primaryModel.id)
            .single();

        if (!fallbackMapping) return null;

        // 3. Get the api_id of the fallback model
        const { data: fallbackModel } = await databaseClient
            .from('llm_models')
            .select('api_id')
            .eq('id', fallbackMapping.fallback_model_id)
            .single();

        return fallbackModel?.api_id || null;
    } catch (err) {
        logger.error('[AI Config] Fallback lookup failed:', err.message);
        return null;
    }
}
