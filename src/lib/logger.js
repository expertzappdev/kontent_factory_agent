/** One JSON line per event. Callers must not pass tokens or full phone numbers. */
const line = (level, context, message, details) => JSON.stringify({ time: new Date().toISOString(), level, ...context, message, ...fields(details) });

function fields(details) {
    if (details instanceof Error) return { error: details.message };
    if (details && typeof details === 'object') return details;
    return details === undefined ? {} : { detail: details };
}

export function createLogger(context = {}) {
    return {
        debug: () => {},
        info: (message, details) => console.info(line('info', context, message, details)),
        warn: (message, details) => console.warn(line('warn', context, message, details)),
        error: (message, details) => console.error(line('error', context, message, details)),
    };
}
