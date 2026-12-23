import 'server-only';
import mysql from 'mysql2/promise';

// Kept on globalThis so hot reload in development does not open a new pool each time.
const POOL_KEY = Symbol.for('kg-ad-agent.db-pool');

function getPool() {
    if (!globalThis[POOL_KEY]) {
        const uri = process.env.DATABASE_URL;
        if (!uri) throw new Error('DATABASE_URL is not set');
        globalThis[POOL_KEY] = mysql.createPool({ uri, timezone: 'Z', charset: 'utf8mb4', connectionLimit: 10 });
    }
    return globalThis[POOL_KEY];
}

export const db = {
    query: (sql, params) => getPool().query(sql, params),
};
