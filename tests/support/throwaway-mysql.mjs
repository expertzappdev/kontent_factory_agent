// A private MySQL server in a temp folder: no network port, so it can never be mistaken for a real database.
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import mysql from 'mysql2/promise';

const MYSQLD = process.env.MYSQLD_BIN || path.join(os.homedir(), '.local/mysql/bin/mysqld');
const SCHEMA = new URL('../../sql/001_init.sql', import.meta.url);

export async function startMysql() {
    const dir = await fs.mkdtemp('/tmp/kgaa-');
    const base = ['--no-defaults', `--datadir=${dir}/data`];
    let server;
    const stop = async () => {
        if (server && server.exitCode === null) {
            const exited = new Promise((resolve) => server.once('exit', resolve));
            server.kill('SIGTERM');
            await exited;
        }
        await fs.rm(dir, { recursive: true, force: true });
    };
    try {
        await promisify(execFile)(MYSQLD, [...base, '--initialize-insecure']);
        server = spawn(MYSQLD, [...base, '--skip-networking', '--mysqlx=OFF', '--default-time-zone=+05:30', '--skip-log-bin', `--socket=${dir}/s`, `--pid-file=${dir}/pid`], { stdio: 'ignore' });
        for (let attempt = 0; ; attempt += 1) {
            try {
                await (await mysql.createConnection({ user: 'root', socketPath: `${dir}/s` })).end();
                return { dir, stop };
            } catch (error) {
                if (attempt >= 150 || server.exitCode !== null) throw error;
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
        }
    } catch (error) {
        await stop();
        throw error;
    }
}

/** A new database with the schema on the throwaway server, so test files can run side by side. */
export async function freshDatabase(dir = process.env.TEST_MYSQL_DIR) {
    if (!dir) throw new Error('Run tests with: npm run gate');
    const socketPath = `${dir}/s`;
    const name = `t_${crypto.randomBytes(6).toString('hex')}`;
    const admin = await mysql.createConnection({ user: 'root', socketPath, multipleStatements: true });
    try {
        const [[{ datadir }]] = await admin.query('SELECT @@datadir AS datadir');
        if (!(await fs.realpath(datadir)).startsWith(await fs.realpath(dir))) throw new Error('Refusing to run: not the throwaway MySQL');
        const schema = await fs.readFile(SCHEMA, 'utf8');
        await admin.query(`CREATE DATABASE ${name}; USE ${name}; ${schema}`);
        await admin.query(schema); // The script must be safe to run twice.
    } finally {
        await admin.end();
    }
    const url = `mysql://root@localhost/${name}?socketPath=${encodeURIComponent(socketPath)}`;
    const pool = mysql.createPool({ uri: url, timezone: 'Z', connectionLimit: 10 });
    pool.on('connection', (connection) => connection.query("SET time_zone = '+00:00'"));
    return { url, pool };
}
