// Shows whether src/core still matches KontentGro: npm run core-sync
// Fails when a copied file was edited here. Lists files that KontentGro has changed since the copy.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const { commit, files } = JSON.parse(fs.readFileSync('src/core/core-source.json', 'utf8'));
const KG = process.env.KG_REPO || '../KG';
const git = (...args) => execFileSync('git', ['-C', KG, ...args], { encoding: 'utf8' });
const toCore = (text) => text.replace(/(['"])@\//g, '$1@/core/');

const problems = fs.readdirSync('src/core', { recursive: true })
    .filter((file) => file.endsWith('.js') && !files[file.split(path.sep).join('/')])
    .map((file) => `${file}: not listed in core-source.json`);
const outdated = [];
for (const [file, { how, from = file }] of Object.entries(files)) {
    if (!fs.existsSync(`src/core/${file}`)) problems.push(`${file}: listed, but missing`);
    else if (how === 'same' && fs.readFileSync(`src/core/${file}`, 'utf8') !== toCore(git('show', `${commit}:src/${from}`))) problems.push(`${file}: edited here. Change it in KontentGro and copy it again`);
    if (how !== 'replaced' && git('diff', '--name-only', commit, '--', `src/${from}`).trim()) outdated.push(`${file} (KontentGro: src/${from})`);
}
if (outdated.length) console.info(`Changed in KontentGro since ${commit}:\n  ${outdated.join('\n  ')}`);
if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
}
console.info(`src/core matches KontentGro ${commit}`);
