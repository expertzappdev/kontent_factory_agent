import config from '../core-config.json' with { type: 'json' };
import { logger } from './logger.js';

// KontentGro's AI code reads its settings from the database. Here the same calls read the saved snapshot
// (npm run core-snapshot), so that code stays unchanged and this app never needs KontentGro's database.
if (!config.takenAt) logger.warn('KontentGro settings snapshot is missing: default models and settings are used');

/** MySQL compares text without case, and stores true as 1. */
const same = (stored, wanted) => (typeof wanted === 'boolean' ? Boolean(stored) === wanted : String(stored).toLowerCase() === String(wanted).toLowerCase());

function query(rows, one = false) {
    return {
        select: () => query(rows, one),
        eq: (column, value) => query(rows.filter((row) => same(row[column], value)), one),
        in: (column, values) => query(rows.filter((row) => values.some((value) => same(row[column], value))), one),
        single: () => query(rows, true),
        maybeSingle: () => query(rows, true),
        then: (resolve, reject) => Promise.resolve({ data: one ? rows[0] ?? null : rows, error: null }).then(resolve, reject),
    };
}

export const db = {
    from(table) {
        if (!config.tables[table]) throw new Error(`Table ${table} is not in the settings snapshot`);
        return query(config.tables[table]);
    },
};
