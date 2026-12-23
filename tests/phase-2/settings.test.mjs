import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'node:test';
import config from '../../src/core/core-config.json' with { type: 'json' };
import { freshDatabase } from '../support/throwaway-mysql.mjs';

const { getAIConfig, getFallbackModelId, getModelId } = await import('@/core/lib/ai/engine/config_v2');
const { db } = await import('@/core/lib/db');
const { ourSettings, readSettings } = await import('../../scripts/core-snapshot.mjs');

const SCHEMA = `
    CREATE TABLE system_lookups (type TEXT, name TEXT, value TEXT);
    CREATE TABLE ai_settings (config_payload JSON, active TINYINT(1));
    CREATE TABLE llm_models (id CHAR(36), api_id TEXT);
    CREATE TABLE model_fallbacks (primary_model_id CHAR(36), fallback_model_id CHAR(36));
    CREATE TABLE creative_styles (name TEXT, prompt_logic TEXT);
    CREATE TABLE ai_detection_flags (pattern TEXT, reason TEXT, active TINYINT(1));`;

test('settings go from the KontentGro database into the snapshot, and its own code reads them back', async () => {
    const { pool } = await freshDatabase();
    const connection = await pool.getConnection();
    try {
        for (const sql of SCHEMA.split(';').filter((part) => part.trim())) await connection.query(sql);
        await connection.query("INSERT INTO system_lookups VALUES ('system_config','writer_model_master','anthropic/claude-sonnet-4.5'), ('system_config','regeneration_limit','2'), ('system_config','smtp_password','hunter2')");
        await connection.query(`INSERT INTO ai_settings VALUES ('{"scoring":{"threshold":70},"maxTokens":{"default":900}}', 1), ('{"old":true}', 0)`);
        await connection.query("INSERT INTO llm_models VALUES ('m1','openai/gpt-4o'), ('m2','google/gemini-2.5-pro')");
        await connection.query("INSERT INTO model_fallbacks VALUES ('m1','m2')");
        await connection.query("INSERT INTO creative_styles VALUES ('Bold','Our secret: short lines')");
        await connection.query("INSERT INTO ai_detection_flags VALUES ('delve','overused',1), ('old','',0)");

        const settings = await readSettings(connection, { LLM_PROVIDER: 'merge', MYSQL_PASSWORD: 'hunter2' });
        assert.doesNotMatch(JSON.stringify(settings), /hunter2/);
        assert.deepEqual(settings.env, { LLM_PROVIDER: 'merge' });

        const ours = ourSettings({ ...settings, env: { LLM_PROVIDER: 'merge', IMAGE_DEFAULT_MODEL: 'flux' } }, 'local');
        assert.deepEqual(ours.env, { LLM_PROVIDER: 'merge' });
        assert.equal(ourSettings({ ...settings, env: { IMAGE_DEFAULT_MODEL: 'gpt' } }, 'production').env.IMAGE_DEFAULT_MODEL, 'gpt');
        assert.deepEqual(ours.tables.system_lookups.map(({ name, value }) => [name, value]), [['regeneration_limit', '2'], ['writer_model_master', 'anthropic/claude-sonnet-5.5'], ['humanizer_model_master', 'anthropic/claude-sonnet-5.5']]);

        const kept = { config_payload: { scoring: { threshold: 80 }, maxTokens: { default: 900 } }, active: 1 };
        assert.deepEqual(ours.tables.ai_settings, [kept]);
        const asText = { ...settings.tables, ai_settings: [{ config_payload: '{"scoring":{"threshold":70},"maxTokens":{"default":900}}', active: 1 }] };
        assert.deepEqual(ourSettings({ ...settings, tables: asText }, 'local').tables.ai_settings, [kept]);
        assert.equal(ourSettings({ ...settings, tables: { ...settings.tables, ai_settings: [] } }, 'local').tables.ai_settings[0].config_payload.scoring.threshold, 80);

        const before = config.tables;
        config.tables = settings.tables;
        try {
            const ai = await getAIConfig();
            assert.equal(getModelId('writer', ai), 'anthropic/claude-sonnet-4.5');
            assert.equal(getModelId('planner', ai), 'openai/gpt-4o');
            assert.deepEqual([ai.scoring, ai.retry.maxAttempts], [{ threshold: 70 }, 2]);
            assert.equal(await getFallbackModelId('openai/gpt-4o'), 'google/gemini-2.5-pro');
            assert.deepEqual((await db.from('ai_detection_flags').select('pattern, reason').eq('active', true)).data.map((flag) => flag.pattern), ['delve']);
            assert.throws(() => db.from('users'), /not in the settings snapshot/);
        } finally {
            config.tables = before;
        }

        // A key inside the settings stops the snapshot, whether the JSON column arrives as an object or as text.
        await connection.query(`UPDATE ai_settings SET config_payload = '{"apiKey":"abc"}' WHERE active = 1`);
        await assert.rejects(readSettings(connection), /looks like a secret/);
        await connection.query('ALTER TABLE ai_settings MODIFY config_payload LONGTEXT');
        await assert.rejects(readSettings(connection), /looks like a secret/);
    } finally {
        connection.release();
        await pool.end();
    }
});

test('src/core is an untouched copy of KontentGro', { skip: !fs.existsSync(process.env.KG_REPO || '../KG') && 'KontentGro repo not on this machine' }, () => {
    execFileSync('node', ['scripts/core-sync.mjs'], { stdio: 'pipe' });
});
