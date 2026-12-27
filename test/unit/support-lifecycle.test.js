import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
import { appSource } from '../helpers/app-source.js';
const read = p => p === 'index.html' ? appSource() : readFileSync(join(root, p), 'utf8');
const files = dir => readdirSync(join(root, dir), { withFileTypes: true }).flatMap(e =>
  e.name === 'node_modules' || e.name === 'test' ? [] : e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]);
const code = ['index.html', 'sw.js', ...['tools', 'config', 'backend'].flatMap(files).filter(f => /\.(m?js|json|sql)$/.test(f))];
const contracts = [...new Set(code.flatMap(f => read(f).match(/\bolib-[a-z]+(?:-[a-z]+)*\/\d+\b/g) || []))].sort();

describe('DEP-07: support lifecycle document', () => {
  const doc = read('docs/SUPPORT-LIFECYCLE.md');
  it('lists every versioned contract named in the code', () => {
    assert.ok(contracts.includes('olib-package/2') && contracts.includes('olib-tenant-config/1'), 'the scan found too little');
    assert.deepEqual(contracts.filter(c => !doc.includes('`' + c + '`')), []);
  });
  it('gives the stored-data and migration versions the code has', () => {
    const db = read('index.html').match(/indexedDB\.open\('olib',(\d+)\)/);
    assert.ok(db && doc.includes(`IndexedDB \`olib\`, version ${db[1]}`));
    const last = readdirSync(join(root, 'backend/db/migrations')).filter(f => f.endsWith('.up.sql')).sort().at(-1).slice(0, 4);
    assert.ok(doc.includes(`0001 to ${last}`));
  });
});
