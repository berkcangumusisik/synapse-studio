#!/usr/bin/env node
// Verifies a packaged app contains no local state, sources, tests, secrets or developer paths.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const require = (await import('node:module')).createRequire(import.meta.url);
const asar = require('@electron/asar');

function findAsar(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'app.asar') return p;
    if (statSync(p).isDirectory()) {
      const found = findAsar(p);
      if (found) return found;
    }
  }
  return null;
}

const root = process.argv[2] ?? 'release';
if (!existsSync(root)) {
  console.error(`No ${root} folder. Run npm run package:dir first.`);
  process.exit(2);
}
const archive = findAsar(root);
if (!archive) {
  console.error('app.asar not found.');
  process.exit(2);
}
const files = asar.listPackage(archive, { isPack: false }).map((f) => f.replace(/^\/+/, ''));
const forbidden = [
  [/(^|\/)(src|tests|spikes|test-results|playwright-report)\//, 'source, tests or spikes'],
  [/(^|\/)\.env(\.|$)/, '.env file'],
  [/\.(db|sqlite|sqlite3)(-wal|-shm)?$/, 'database file'],
  [/\.map$/, 'source map'],
  [/(^|\/)(synapse-memory\.json|recordings|exports|documents|prototypes)\//, 'local user data'],
];
const problems = [];
for (const f of files) for (const [re, why] of forbidden) if (re.test(f) && !f.startsWith('node_modules/')) problems.push(`${f}: ${why}`);

// Built code must not carry the developer's home folder or user name.
const home = homedir();
const extract = join(process.env.TMPDIR ?? '/tmp', `synapse-release-check-${process.pid}`);
asar.extractAll(archive, extract);
for (const f of files.filter((f) => f.startsWith('out/') && /\.(js|cjs|html|css|json)$/.test(f))) {
  const text = readFileSync(join(extract, f), 'utf8');
  if (text.includes(home)) problems.push(`${f}: contains ${home}`);
}
execFileSync('rm', ['-rf', extract]);

if (problems.length) {
  console.error(`Release check failed (${problems.length}):\n${problems.slice(0, 50).join('\n')}`);
  process.exit(1);
}
console.log(`Release check passed: ${files.length} entries in ${archive}, no local state, sources, tests, secrets or developer paths.`);
