import 'server-only';
import mysql from 'mysql2/promise';
import { createLogger } from '@/lib/logger';

// Kept on globalThis so hot reload in development does not open a new pool each time.
const POOL_KEY = Symbol.for('kg-ad-agent.db-pool');

function getPool() {
    if (!globalThis[POOL_KEY]) {
        const uri = process.env.DATABASE_URL;
        if (!uri) throw new Error('DATABASE_URL is not set');
        const pool = mysql.createPool({ uri, timezone: 'Z', charset: 'utf8mb4', connectionLimit: 10 });
        // The times that MySQL fills in itself (created_at, updated_at) follow the server's time zone unless told otherwise.
        pool.on('connection', (connection) => connection.query("SET time_zone = '+00:00'", (error) => {
            if (!error) return;
            createLogger({ area: 'db' }).error('Time zone not set, connection closed', { error: error.message });
            connection.destroy();
        }));
        globalThis[POOL_KEY] = pool;
    }
    return globalThis[POOL_KEY];
}

export const db = {
    query: (sql, params) => getPool().query(sql, params),
};
