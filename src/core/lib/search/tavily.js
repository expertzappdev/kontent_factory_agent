import { createLogger } from "@/core/lib/logger";
import axios from 'axios';
import crypto from 'crypto';
import { saveLog } from '@/core/lib/ai/aiLogger';

/**
 * Performs a search using the Tavily API.
 * @param {string} query - The search query.
 * @param {object} options - Additional Tavily options (search_depth, max_results, etc).
 * @returns {Promise<Array>} - A list of search results.
 */
export async function searchTavily(query, options = {}) {
    const logger = createLogger({ client: "tavily", operation: "search", query });
    const apiKey = process.env.TAVILY_API_KEY;

    if (!apiKey) {
        logger.error("TAVILY_API_KEY is missing in environment variables.");
        return [];
    }

    try {
        const startTime = Date.now();
        logger.info("--- TAVILY SEARCH REQUEST ---", { query, options });

        const response = await axios.post('https://api.tavily.com/search', {
            api_key: apiKey,
            query,
            search_depth: options.search_depth || "basic",
            max_results: options.max_results || 5,
            ...options
        }, { timeout: 15000 }); // 15s timeout

        const results = response.data.results || [];
        const durationMs = Date.now() - startTime;

        logger.info("--- TAVILY SEARCH RESPONSE ---", { resultsCount: results.length });

        // Calculate Cost & Log (Fire and Forget)
        // Tavily bills credits: 1 per basic search, 2 per advanced. Set TAVILY_COST_PER_CREDIT to your plan's rate
        // (pay as you go is $0.008; 0 while you are inside the free monthly credits).
        const credits = options.search_depth === 'advanced' ? 2 : 1;
        const perCredit = Number(process.env.TAVILY_COST_PER_CREDIT ?? 0.008);
        Promise.resolve(credits * (Number.isFinite(perCredit) ? perCredit : 0.008)).then(cost => {
            saveLog({
                id: crypto.randomUUID(),
                user_id: options.userId || null,
                company_id: options.companyId || null,
                campaign_id: options.campaignId || null,
                content_item_id: options.contentItemId || null,
                phase: options.phase || 'tavily_search',
                activity_type: 'search',
                model: 'tavily-search-api',
                system_message: 'Tavily Search Depth: ' + (options.search_depth || 'basic'),
                user_prompt: query,
                ai_response: `Returned ${results.length} results.`,
                tokens_used: credits,
                prompt_tokens: credits,
                completion_tokens: 0,
                cost_estimate: cost,
                cost_source: 'tavily_credits',
                duration_ms: durationMs,
                status: 'success',
                error_message: null
            });
        }).catch(err => logger.error("Failed to log Tavily search:", err));

        return results;
    } catch (error) {
        logger.error("Tavily Search Error:", error.response?.data || error.message);
        
        // Log Error (Fire and Forget)
        saveLog({
            id: crypto.randomUUID(),
            user_id: options.userId || null,
            campaign_id: options.campaignId || null,
            content_item_id: options.contentItemId || null,
            phase: options.phase || 'tavily_search',
            activity_type: 'search',
            model: 'tavily-search-api',
            system_message: 'Tavily Search Error',
            user_prompt: query,
            ai_response: null,
            tokens_used: 0,
            prompt_tokens: 0,
            completion_tokens: 0,
            cost_estimate: 0,
            duration_ms: 0,
            status: 'error',
            error_message: error.message || 'Tavily Error'
        }).catch(err => logger.error("Failed to log Tavily search error:", err));
        
        return [];
    }
}

/**
 * Formats Tavily search results into a concise string for AI prompts.
 */
export function formatSearchResults(results) {
    if (!results || results.length === 0) return "No relevant real-time data found.";

    return results.map((res, index) => {
        return `[${index + 1}] Source: ${res.url}\nTitle: ${res.title}\nContent: ${res.content}\n`;
    }).join('\n');
}
