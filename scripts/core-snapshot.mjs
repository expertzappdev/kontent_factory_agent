// Saves the AI settings that KontentGro keeps in its database. It only reads:
//   node --env-file=/path/to/KG/.env scripts/core-snapshot.mjs production
// The env file is KontentGro's own. The word at the end says which environment it is.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';

const FILE = 'src/core/core-config.json';
// The same rows KontentGro's code reads.
const QUERIES = {
    system_lookups: `SELECT type, name, value FROM system_lookups WHERE type = 'system_config' AND name IN ('planner_model_master',
        'writer_model_master', 'humanizer_model_master', 'visual_model_master', 'architect_model_master', 'validator_model_master', 'regeneration_limit')`,
    ai_settings: 'SELECT config_payload, active FROM ai_settings WHERE active = 1 LIMIT 1',
    llm_models: 'SELECT id, api_id FROM llm_models WHERE api_id IS NOT NULL',
    model_fallbacks: 'SELECT primary_model_id, fallback_model_id FROM model_fallbacks',
    creative_styles: 'SELECT name, prompt_logic FROM creative_styles',
    ai_detection_flags: 'SELECT pattern, reason, active FROM ai_detection_flags WHERE active = 1',
};
// Our own choices, kept in every snapshot, whatever KontentGro uses: the latest Claude Sonnet that Merge offers writes, and
// a post passes from this score (KontentGro: 85). Good posts often got 83 or 84, and were written again for nothing.
const WRITER = 'anthropic/claude-sonnet-5.5';
const PASS_SCORE = 80;
const ENV = ['LLM_PROVIDER', 'IMAGE_DEFAULT_MODEL', 'IMAGE_DEFAULT_QUALITY', 'IMAGE_DEFAULT_STYLE', 'IMAGE_REVIEW_ENABLED', 'IMAGE_REVIEW_MODEL'];
const SECRET = /EAA[A-Za-z0-9]{30,}|\b(?:sk|ntn|tvly|secret)[-_][A-Za-z0-9_-]{20,}|"[^"]*(?:api_?key|password|secret|access_?token)[^"]*"\s*:/i;

export async function readSettings(connection, env = {}) {
    await connection.query('START TRANSACTION READ ONLY');
    try {
        const tables = {};
        for (const [table, sql] of Object.entries(QUERIES)) [tables[table]] = await connection.query(sql);
        for (const [table, rows] of Object.entries(tables)) {
            // A JSON column can arrive as text, where its quotes are escaped.
            if (SECRET.test(JSON.stringify(rows).replaceAll('\\"', '"'))) throw new Error(`${table} holds something that looks like a secret. Nothing was saved`);
        }
        return { env: Object.fromEntries(ENV.filter((name) => env[name]).map((name) => [name, env[name]])), tables };
    } finally {
        await connection.query('ROLLBACK');
    }
}

/** The settings this app uses: KontentGro's, with our writer and our pass score. */
export function ourSettings({ env, tables }, source) {
    const ours = ['writer_model_master', 'humanizer_model_master'];
    const lookups = tables.system_lookups.filter(({ name }) => !ours.includes(name));
    const [saved] = tables.ai_settings;
    // MariaDB gives a JSON column as text.
    const ai = typeof saved?.config_payload === 'string' ? JSON.parse(saved.config_payload) : saved?.config_payload;
    return {
        // A developer's computer uses a cheap image model that cannot follow a template.
        env: Object.fromEntries(Object.entries(env).filter(([name]) => source !== 'local' || name !== 'IMAGE_DEFAULT_MODEL')),
        tables: {
            ...tables,
            system_lookups: [...lookups, ...ours.map((name) => ({ type: 'system_config', name, value: WRITER }))],
            ai_settings: [{ config_payload: { ...ai, scoring: { ...ai?.scoring, threshold: PASS_SCORE } }, active: 1 }],
        },
    };
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
    const source = process.argv[2];
    const { MYSQL_HOST: host, MYSQL_PORT: port, MYSQL_USER: user, MYSQL_PASSWORD: password, MYSQL_DATABASE: database } = process.env;
    if (!['production', 'staging', 'local'].includes(source) || !host || !user || !database) {
        console.error('Usage: node --env-file=<KontentGro env file> scripts/core-snapshot.mjs production|staging|local');
        process.exit(2);
    }
    const connection = await mysql.createConnection({ host, port: Number(port) || 3306, user, password, database, timezone: 'Z' });
    try {
        const settings = ourSettings(await readSettings(connection, process.env), source);
        const kgCommit = execFileSync('git', ['-C', process.env.KG_REPO || '../KG', 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
        fs.writeFileSync(FILE, `${JSON.stringify({ takenAt: new Date().toISOString(), source, kgCommit, ...settings }, null, 2)}\n`);
        console.info(`Saved ${FILE}: ${Object.entries(settings.tables).map(([table, rows]) => `${table} ${rows.length}`).join(', ')}`);
    } finally {
        await connection.end();
    }
}
