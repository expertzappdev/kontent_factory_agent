// The phase gate: `npm run gate -- 2` checks phase 2 and every phase before it.
// Checks: tidy repo, lint, tests on a throwaway MySQL, production build, then the built app itself.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import { freshDatabase, startMysql } from '../tests/support/throwaway-mysql.mjs';
import { APP_SECRET, PHONE_ID } from '../tests/support/whatsapp.mjs';

const ALLOWED_PACKAGES = ['next', 'react', 'react-dom', 'mysql2', 'ai', '@ai-sdk/openai', 'openai', 'zod', 'sharp', 'cheerio', 'axios', '@vercel/blob', 'eslint', 'eslint-config-next'];
const ALLOWED_AT_ROOT = ['.env.example', '.gitignore', 'AGENTS.md', 'README.md', 'eslint.config.mjs', 'jsconfig.json', 'next.config.mjs', 'package-lock.json', 'package.json', 'scripts', 'sql', 'src', 'tests'];
const SECRET = /EAA[A-Za-z0-9]{30,}|\b(?:sk|ntn|tvly|secret)[-_][A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY/;
const LEFTOVER = /\bconsole\.log\b|\bdebugger\b|\b(?:TODO|FIXME|XXX)\b/;

/** What makes a repo messy: stray files, unapproved or unused packages, code nobody uses, leftovers, secrets. */
function tidyProblems() {
    const problems = [];
    const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter((file) => file && fs.existsSync(file));
    const text = Object.fromEntries(files.filter((file) => /\.(m?js|jsx|css|sql|md|json|example)$/.test(file) && file !== 'package-lock.json').map((file) => [file, fs.readFileSync(file, 'utf8')]));
    const code = Object.keys(text).filter((file) => /\.(m?js|jsx)$/.test(file));

    for (const file of files) {
        if (!ALLOWED_AT_ROOT.includes(file.split('/')[0])) problems.push(`${file}: not an expected file at the project root`);
        if (/\.(bak|orig|old|tmp|log|zip)$| copy|~$/.test(file)) problems.push(`${file}: looks like a leftover copy`);
        if (/(^|\/)\.env(?!\.example$)/.test(file)) problems.push(`${file}: env files must stay out of git`);
    }
    for (const [file, content] of Object.entries(text)) {
        if (SECRET.test(content)) problems.push(`${file}: contains something that looks like a secret`);
        if (file.startsWith('src/') && LEFTOVER.test(content)) problems.push(`${file}: debug code or TODO left in`);
    }

    // Imports: `from 'x'`, `import 'x'` and `import('x')`.
    const imports = new Map(code.map((file) => [file, [...text[file].matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((match) => match[1])]));
    const used = new Set();
    for (const [file, specifiers] of imports) {
        for (const specifier of specifiers) {
            const target = specifier.startsWith('@/') ? path.join('src', specifier.slice(2)) : specifier.startsWith('.') ? path.join(path.dirname(file), specifier) : null;
            if (target && !file.startsWith('tests/')) used.add(target).add(`${target}.js`);
        }
    }
    for (const file of code) {
        if (file.startsWith('src/') && !file.startsWith('src/app/') && !used.has(file)) problems.push(`${file}: no app code uses it`);
    }

    const { dependencies, devDependencies } = JSON.parse(text['package.json']);
    const imported = new Set([...imports.values()].flat().map((specifier) => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')));
    for (const name of Object.keys({ ...dependencies, ...devDependencies })) {
        if (!ALLOWED_PACKAGES.includes(name)) problems.push(`package ${name}: not approved`);
        // Next needs react and react-dom even when no page imports them yet.
        if (!imported.has(name) && !['react', 'react-dom', 'eslint'].includes(name)) problems.push(`package ${name}: installed but not used`);
    }
    return problems;
}

/** Runs a command, keeps its output, and gives it back only when something fails. */
function run(command, args, env = {}) {
    return new Promise((resolve) => {
        const child = spawn(command, args, { env: { ...process.env, ...env } });
        let output = '';
        child.stdout.on('data', (chunk) => { output += chunk; });
        child.stderr.on('data', (chunk) => { output += chunk; });
        child.on('error', (error) => resolve({ ok: false, output: error.message }));
        child.on('close', (exitCode) => resolve({ ok: exitCode === 0, output }));
    });
}

const freePort = () => new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        server.close(() => resolve(port));
    });
});

async function checkBuiltApp(files, mysqlDir) {
    const { url, pool } = await freshDatabase(mysqlDir);
    await pool.end();
    const port = await freePort();
    const sentFile = path.join(mysqlDir, 'sent.jsonl');
    fs.writeFileSync(sentFile, ''); // The tests read it before the first message.
    const noNetwork = `--import=${pathToFileURL(path.resolve('tests/support/block-network.mjs'))}`;
    // Next reads .env.local too. Empty values win over it, so the check never holds a real key.
    const real = fs.existsSync('.env.local') ? Object.keys(parseEnv(fs.readFileSync('.env.local', 'utf8'))) : [];
    const storage = path.join(mysqlDir, 'storage');
    const forLaunch = { STORAGE_DIR: storage, PUBLIC_BASE_URL: `http://127.0.0.1:${port}`, LAUNCH_COOKIE_SECRET: 'a'.repeat(64), TOKEN_ENCRYPTION_KEY: 'b'.repeat(64), LINKEDIN_CLIENT_ID: 'test', LINKEDIN_CLIENT_SECRET: 'test', META_APP_ID: 'test', META_APP_SECRET: 'test' };
    const forTeam = { KONTENTGRO_API_SECRET: 'test-site-secret', KONTENTGRO_URL: 'https://kg.example', NOTION_TOKEN: 'test', NOTION_LEADS_DATA_SOURCE_ID: 'list', CAPI_DATASET_ID: 'dataset', WHATSAPP_BUSINESS_ACCOUNT_ID: 'waba', CLEANUP_ENABLED: 'true' };
    const env = { ...process.env, ...Object.fromEntries(real.map((name) => [name, ''])), ...forLaunch, ...forTeam, DATABASE_URL: url, LAUNCH_AGENT_ENABLED: 'true', WHATSAPP_APP_SECRET: APP_SECRET, WHATSAPP_PHONE_NUMBER_ID: PHONE_ID, WHATSAPP_ACCESS_TOKEN: 'test', WHATSAPP_PUBLIC_NUMBER: '15550001111', CRON_SECRET: 'test-cron-secret', NODE_OPTIONS: noNetwork, SENT_FILE: sentFile };
    const app = spawn('node_modules/.bin/next', ['start', '-H', '127.0.0.1', '-p', String(port)], { env });
    let log = '';
    app.stdout.on('data', (chunk) => { log += chunk; });
    app.stderr.on('data', (chunk) => { log += chunk; });
    try {
        const appUrl = `http://127.0.0.1:${port}`;
        for (let attempt = 0; ; attempt += 1) {
            if (await fetch(appUrl).then(() => true, () => false)) break;
            if (attempt >= 100 || app.exitCode !== null) return { ok: false, output: `The app did not start\n${log}` };
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const result = await run('node', ['--test', ...files], { APP_URL: appUrl, DATABASE_URL: url, SENT_FILE: sentFile, STORAGE_DIR: storage });
        return { ...result, output: `${result.output}\nApp log:\n${log}` };
    } finally {
        const exited = new Promise((resolve) => (app.exitCode === null ? app.once('exit', resolve) : resolve()));
        app.kill('SIGTERM');
        await exited;
    }
}

const phase = Number(process.argv[2]);
if (!Number.isInteger(phase) || phase < 1) {
    console.error('Usage: npm run gate -- <phase number>');
    process.exit(2);
}
const tests = [];
const e2e = [];
for (let number = 1; number <= phase; number += 1) {
    const dir = `tests/phase-${number}`;
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).map((file) => `${dir}/${file}`) : [];
    const found = files.filter((file) => file.endsWith('.test.mjs'));
    if (!found.length) {
        console.error(`Phase ${number} has no tests in ${dir}, so its gate cannot pass.`);
        process.exit(1);
    }
    tests.push(...found);
    e2e.push(...files.filter((file) => file.endsWith('.e2e.mjs')));
}

let failed = false;
function report(name, { ok, output }, started) {
    console.info(`${ok ? 'PASS' : 'FAIL'}  ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
    if (!ok) {
        failed = true;
        console.info(output);
    }
    return ok;
}

const started = Date.now();
const problems = tidyProblems();
report('tidy repo', { ok: !problems.length, output: problems.join('\n') }, started);

let database;
try {
    const [, , built] = await Promise.all([
        run('node_modules/.bin/eslint', ['.', '--max-warnings=0', '--cache', '--cache-strategy', 'content', '--cache-location', 'node_modules/.cache/eslint/']).then((result) => report('lint', result, started)),
        (async () => {
            database = await startMysql();
            const result = await run('node', ['--import', './tests/support/register.mjs', '--test', ...tests], { TEST_MYSQL_DIR: database.dir });
            const count = /^\S+ pass (\d+)/m.exec(result.output)?.[1];
            return report(`tests, phases 1-${phase}: ${count ?? 0} passed`, result, started);
        })(),
        run('node_modules/.bin/next', ['build']).then((result) => report('production build', result, started)),
    ]);
    if (built && e2e.length) report('built app', await checkBuiltApp(e2e, database.dir), started);
} finally {
    await database?.stop();
}

if (!JSON.parse(fs.readFileSync('src/core/core-config.json', 'utf8')).takenAt) console.info('NOTE  KontentGro settings snapshot not taken yet (scripts/core-snapshot.mjs), so default models are in use.');
console.info(failed ? `\nGATE ${phase}: CLOSED. Fix the failures before going on.` : `\nGATE ${phase}: automatic checks passed. The plan lists the manual checks for this phase.`);
process.exitCode = failed ? 1 : 0;
