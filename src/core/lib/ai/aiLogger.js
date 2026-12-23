import { generateObject } from 'ai';
import { logger } from '../logger.js';

/** KontentGro saves each AI call in its database. Here it is one log line, without the prompt or the reply. */
export async function saveLog(entry) {
    const { phase, model, status, gateway, is_fallback, tokens_used, prompt_tokens, completion_tokens, cost_estimate, duration_ms, error_message } = entry;
    logger.info('AI call', { phase, model, status, gateway, is_fallback, tokens_used, prompt_tokens, completion_tokens, cost_estimate, duration_ms, error_message });
}

export async function loggedGenerateObject({ phase, gateway, isFallback, ...aiParams }) {
    const started = Date.now();
    const entry = { phase, model: aiParams.model?.modelId, gateway, is_fallback: Boolean(isFallback) };
    try {
        const result = await generateObject({ ...aiParams, abortSignal: aiParams.abortSignal || AbortSignal.timeout(300000) });
        const { inputTokens = 0, outputTokens = 0 } = result.usage || {};
        saveLog({ ...entry, status: 'success', tokens_used: inputTokens + outputTokens, prompt_tokens: inputTokens, completion_tokens: outputTokens, duration_ms: Date.now() - started });
        return result;
    } catch (error) {
        saveLog({ ...entry, status: 'error', duration_ms: Date.now() - started, error_message: error?.message });
        throw error;
    }
}
