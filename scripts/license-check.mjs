#!/usr/bin/env node
// Lists production dependency licenses and fails on copyleft or unknown licenses.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const tree = JSON.parse(execFileSync('npm', ['ls', '--omit=dev', '--all', '--json'], { encoding: 'utf8' }));
const seen = new Map();
(function walk(deps = {}) {
  for (const [name, info] of Object.entries(deps)) {
    if (seen.has(name)) continue;
    let license = 'UNKNOWN';
    try {
      const pkg = JSON.parse(readFileSync(join('node_modules', name, 'package.json'), 'utf8'));
      license = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? (Array.isArray(pkg.licenses) ? pkg.licenses.map((l) => l.type).join(' OR ') : 'UNKNOWN');
    } catch {
      /* missing */
    }
    seen.set(name, license);
    walk(info.dependencies);
  }
})(tree.dependencies);
const allowed = /^(MIT|ISC|Apache-2\.0|BSD-2-Clause|BSD-3-Clause|0BSD|BlueOak-1\.0\.0|CC0-1\.0|Unlicense|Python-2\.0|CC-BY-4\.0|OFL-1\.1)( OR .*)?$|^\((MIT|Apache-2\.0)/;
// Dual-licensed packages used under their permissive option.
const chosen = { dompurify: '(MPL-2.0 OR Apache-2.0)' };
const bad = [...seen].filter(([n, l]) => !allowed.test(l) && chosen[n] !== l);
for (const [name, license] of [...seen].sort()) console.log(`${license.padEnd(16)} ${name}`);
if (bad.length) {
  console.error(`\nNot allowed or unknown: ${bad.map(([n, l]) => `${n} (${l})`).join(', ')}`);
  process.exit(1);
}
console.log(`\n${seen.size} production packages, all with permissive licenses.`);
