/** One JSON line per event. Callers must not pass tokens or full phone numbers. */
const line = (level, context, message, details) => JSON.stringify({ time: new Date().toISOString(), level, ...context, message, ...details });

export function createLogger(context = {}) {
    return {
        info: (message, details) => console.info(line('info', context, message, details)),
        warn: (message, details) => console.warn(line('warn', context, message, details)),
        error: (message, details) => console.error(line('error', context, message, details)),
    };
}
