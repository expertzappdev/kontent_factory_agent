import 'server-only';
import { loggedGenerateObject } from '@/core/lib/ai/aiLogger';
import { getAIConfig, getModel } from '@/core/lib/ai/engine/config_v2';
import { SECONDARY_PROVIDER_KEY } from '@/core/lib/ai/engine/providers';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ area: 'ai' });
const TIMEOUT_MS = 25000;

/**
 * One structured AI answer, with KontentGro's scrape fallback: the planner model, then the architect model on the
 * other provider. `check` returns the cleaned answer, or throws to reject it, which also moves on to the fallback.
 */
export async function askForObject({ phase, schema, system, prompt, check = (answer) => answer }) {
    const config = await getAIConfig();
    const attempt = async (model, isFallback) => {
        const { object } = await loggedGenerateObject({ phase, isFallback, model, schema, system, prompt, abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
        return check(object);
    };
    try {
        return await attempt(getModel('planner', config), false);
    } catch (error) {
        logger.warn('First model failed, trying the other provider', { phase, error: error.message });
        return attempt(getModel('architect', config, null, null, SECONDARY_PROVIDER_KEY), true);
    }
}
