// INT-10: the catalogue must not drift from the repository.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const doc = read('docs/INTEGRATIONS.md');
const rows = doc.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Integration')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));

test('every file the catalogue names exists', () => {
  const paths = [...doc.matchAll(/`((?:docs|backend|tools)\/[^`]+)`/g)].map((m) => m[1]);
  assert.ok(paths.length >= 4);
  for (const p of paths) assert.ok(existsSync(new URL(p, root)), p);
});

test('every row has five cells, a known status and a prerequisite', () => {
  assert.ok(rows.length >= 10);
  for (const r of rows) {
    assert.equal(r.length, 5, r[0]);
    assert.ok(['Library', 'Submitted', 'Not built'].includes(r[2]), `${r[0]}: ${r[2]}`);
    assert.ok(r[4].length > 0, r[0]);
  }
});

test('the "cannot be embedded" statement still matches the live configuration', () => {
  assert.equal(doc.includes("frame-ancestors 'none'"), read('vercel.json').includes("frame-ancestors 'none'"));
});
