// CFG-07: the fit-gap workflow document stays complete and points at files that exist.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const doc = readFileSync(new URL('../../docs/FDE-FIT-GAP.md', import.meta.url), 'utf8');

describe('CFG-07: fit-gap workflow', () => {
  it('has each part of the workflow', () => {
    for (const h of ['Discovery', 'One row per request', 'Solution blueprint', 'Statement of work checklist', 'Review']) assert.match(doc, new RegExp(`^## \\d\\. ${h}`, 'm'), h);
  });
  it('defines each level once, with an approver', () => {
    for (const l of ['L0', 'L1', 'L2', 'L3', 'L4']) assert.equal(doc.match(new RegExp(`^\\| ${l} \\| [^|]+ \\| [^|]+ \\|$`, 'gm'))?.length, 1, l);
  });
  it('names all four ownership classes', () => {
    for (const c of ['background', 'reusable', 'customer-owned', 'third-party']) assert.ok(doc.includes('`' + c + '`'), c);
  });
  it('refers only to files that exist', () => {
    const paths = [...doc.matchAll(/`((?:docs|config|tools)\/[^`]+)`/g)].map(m => m[1]);
    assert.ok(paths.length >= 2);
    for (const p of paths) assert.ok(existsSync(new URL('../../' + p, import.meta.url)), p);
  });
});
