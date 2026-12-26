// T1.8b: a typed number is read whole. Before this, grade() took the leading number and ignored the rest.
// Same harness as core.test.js.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = join(__dirname, '..', '..');
const indexHtml = readFileSync(join(repoRoot, 'index.html'), 'utf8');

const coreStart = indexHtml.indexOf('/*CORE*/');
const coreEnd = indexHtml.indexOf('/*ENDCORE*/');
assert.ok(coreStart !== -1, '/*CORE*/ marker not found');
assert.ok(coreEnd !== -1, '/*ENDCORE*/ marker not found');
const ctx = createContext({});
runInContext(indexHtml.slice(coreStart + 8, coreEnd).trim() + '\n;globalThis.__CORE__ = {grade};', ctx);
const { grade } = ctx.__CORE__;

const q = (val, unit = '', tol = 0) => ({ type: 'numeric', val, tol, unit });

describe('T1.8b: numeric answers', () => {
  it('accepts a plain number in the usual forms', () => {
    for (const a of ['32', ' 32 ', '+32', '32.', '32.0', '3.2e1']) assert.equal(grade(q(32), a), true, a);
    assert.equal(grade(q(0.5), '.5'), true);
    assert.equal(grade(q(-4), '-4'), true);
    assert.equal(grade(q(1000), '1,000'), true);
  });
  it('still marks a wrong number wrong', () => {
    assert.equal(grade(q(32), '31'), false);
    assert.equal(grade(q(32, '', 1), '33'), true);
    assert.equal(grade(q(32, '', 1), '34'), false);
  });
  it('cannot read a number with anything else around it', () => {
    for (const a of ['32abc', '32 bits', '32%', '32<b>', '32 33', '3 2', 'x32', '1.2.3', '32e', '', '   ', '.', '-', 'Infinity', '0x20'])
      assert.equal(grade(q(32), a), null, JSON.stringify(a));
  });
  it('allows the unit of the key, with or without a space, in any letter case', () => {
    for (const a of ['32bits', '32 bits', '32  BITS']) assert.equal(grade(q(32, 'bits'), a), true, a);
    for (const a of ['32 bytes', '32 bit', '32 bits more', 'bits 32', 'bits']) assert.equal(grade(q(32, 'bits'), a), null, a);
    assert.equal(grade(q(50, '%'), '50%'), true);
  });
});
