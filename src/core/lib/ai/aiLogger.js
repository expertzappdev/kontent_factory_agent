import { generateObject, generateText } from 'ai';
import { logger } from '../logger.js';

/** KontentGro saves each AI call in its database. Here it is one log line, without the prompt or the reply. */
export async function saveLog(entry) {
    const { phase, model, status, gateway, is_fallback, tokens_used, prompt_tokens, completion_tokens, cost_estimate, duration_ms, error_message } = entry;
    logger.info('AI call', { phase, model, status, gateway, is_fallback, tokens_used, prompt_tokens, completion_tokens, cost_estimate, duration_ms, error_message });
}

export function isFatalAIError(error) {
    const msg = (error.message || '').toLowerCase();
    const fatalKeywords = ['credits', 'quota', 'balance', 'api_key', 'unauthorized', '401', '403', 'invalid_model', 'not_found', '404'];
    return fatalKeywords.some(key => msg.includes(key));
}

const MIN_REPLY_TOKENS = 6000;
const MIN_THINKING_REPLY_TOKENS = 16000;

/** Callers pass `maxTokens`, the length they expect; the AI SDK reads `maxOutputTokens`. The limit leaves room above it. */
function withReplyLimit({ maxTokens, ...aiParams }) {
    if (aiParams.maxOutputTokens || !Number(maxTokens)) return aiParams;
    const modelId = String(aiParams.model?.modelId || '');
    // Older models reject a limit above what they can write.
    const modelMax = /gpt-4-turbo|gpt-3\.5|claude-3-(?:haiku|sonnet|opus)/.test(modelId) ? 4096
        : /claude-3[.-]5/.test(modelId) ? 8192 : Infinity;
    return { ...aiParams, maxOutputTokens: Math.min(modelMax, Math.max(MIN_REPLY_TOKENS, Number(maxTokens) * 2)) };
}

/** Claude 5 refuses a changed temperature or top-p, and thinks before it writes, which counts towards the reply limit. */
function fitClaude5(aiParams) {
    if (!/claude-[a-z]+-5\b/.test(aiParams.model?.modelId)) return aiParams;
    const { temperature, topP, topK, ...rest } = aiParams;
    return { ...rest, maxOutputTokens: Math.max(MIN_THINKING_REPLY_TOKENS, Number(rest.maxOutputTokens) || 0) };
}

async function logged(generate, { phase, gateway, isFallback, campaignId, contentItemId, userId, suppressErrorDbLog, ...aiParams }) {
    const started = Date.now();
    const entry = { phase, model: aiParams.model?.modelId, gateway, is_fallback: Boolean(isFallback) };
    try {
        const abortSignal = aiParams.abortSignal || AbortSignal.timeout(phase?.startsWith('writing') ? 180000 : 300000);
        const result = await generate({ ...fitClaude5(withReplyLimit(aiParams)), abortSignal });
        const { inputTokens = 0, outputTokens = 0 } = result.totalUsage || result.usage || {};
        if (result.finishReason === 'length') logger.warn('AI reply reached the length limit and may be cut off', { phase });
        saveLog({ ...entry, status: 'success', tokens_used: inputTokens + outputTokens, prompt_tokens: inputTokens, completion_tokens: outputTokens, duration_ms: Date.now() - started });
        return result;
    } catch (error) {
        saveLog({ ...entry, status: 'error', duration_ms: Date.now() - started, error_message: error?.message });
        throw error;
    }
}

export const loggedGenerateObject = (params) => logged(generateObject, params);
export const loggedGenerateText = (params) => logged(generateText, params);
