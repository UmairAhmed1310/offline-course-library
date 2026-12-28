// CFG-08: the deployment playbook names only files and commands that exist, and stays honest about gaps.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = p => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const doc = read('docs/DEPLOYMENT-PLAYBOOK.md');

describe('CFG-08: deployment playbook', () => {
  it('has steps 1 to 12 in order, each with a state', () => {
    const rows = [...doc.matchAll(/^\| (\d+)\. [^|]+\|[^|]*\| ([^|]+)\|[^|]+\|$/gm)];
    assert.deepEqual(rows.map(r => +r[1]), Array.from({ length: 12 }, (_, i) => i + 1));
    for (const r of rows) assert.match(r[2], /Ready|Part|Manual|Not built/, r[1]);
  });
  it('refers only to files that exist', () => {
    const paths = [...new Set([...doc.matchAll(/(?:docs|config|tools)\/[A-Za-z0-9/_-]+\.(?:md|json|mjs)/g)].map(m => m[0]))];
    assert.ok(paths.length >= 4);
    // docs/FDE-FIT-GAP.md arrives with CFG-07, which may merge later.
    for (const p of paths.filter(p => p !== 'docs/FDE-FIT-GAP.md')) assert.ok(existsSync(new URL('../../' + p, import.meta.url)), p);
  });
  it('uses commands the tool accepts', () => {
    const tool = read('tools/hosted-tenant.mjs');
    const cmds = [...doc.matchAll(/^node tools\/hosted-tenant\.mjs (\w+)/gm)].map(m => m[1]);
    assert.deepEqual(cmds, ['check', 'brand']);
    for (const c of cmds) assert.ok(tool.includes(`'${c}'`), c);
  });
  it('says what is not available', () => {
    for (const s of ['never run with a customer', 'no server is deployed', '**Not built**']) assert.ok(doc.includes(s), s);
  });
});
