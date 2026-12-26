import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// PKG-03f: all inline scripts of the page share one global scope, so a second top-level `function name` silently replaces the first.
// This once replaced the package validator's pkAct with a click handler. Unit tests run the CORE block alone and could not see it.
const html = readFileSync('index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const names = scripts.flatMap((s) => [...s.matchAll(/^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]));

describe('PKG-03f top-level function names', () => {
  it('finds the functions', () => {
    assert.ok(scripts.length >= 1);
    assert.ok(names.length > 100);
    assert.ok(names.includes('pkAct'));
  });

  it('no name is declared twice', () => {
    assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), []);
  });
});
