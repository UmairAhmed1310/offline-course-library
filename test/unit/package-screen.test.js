import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

// PKG-03c: the pure helpers of the course packages screen. The screen itself is tested in test/e2e/package-screen.test.js.
const html = readFileSync('index.html', 'utf8');
const ctx = createContext({ TextDecoder, DecompressionStream });
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')) + '\n;globalThis.__P__={pkInfo,pkWhy,PKW};', ctx);
const { pkInfo, pkWhy, PKW } = ctx.__P__;

describe('PKG-03c helpers', () => {
  it('describes nothing for a rejected package', () => {
    assert.equal(pkInfo(null), null);
    assert.equal(pkInfo({ ok: false, manifest: { title: 'x' } }), null);
  });
  it('takes text fields only, so a wrong type never reaches the screen', () => {
    const i = pkInfo({ ok: true, manifest: { title: { a: 1 }, course_id: 'c', course_version: '1.0' }, files: 2, bytes: 3, signature: 'not-checked' });
    assert.equal(i.title, ''); assert.equal(i.cid, 'c'); assert.equal(i.ver, '1.0'); assert.equal(i.activities, 0);
  });
  it('has words for every code the storage adapter and the copy reader can return', () => {
    const src = html.slice(html.indexOf('const PKC='), html.indexOf('/*ENDCORE*/')) + html.slice(html.indexOf('function pkStore('), html.indexOf('let S={profiles'));
    const found = [...src.matchAll(/(?:fail|bad)\('([A-Z_]+)'/g)].map((m) => m[1]);
    assert.ok(found.length > 5);
    for (const c of [...found, 'QUOTA', 'NOT_VERIFIED']) assert.ok(Object.hasOwn(PKW, c), c);
  });
  it('an unknown code gets the plain failure sentence, not undefined', () => {
    assert.equal(pkWhy('SOMETHING_NEW'), PKW.FAILED); assert.equal(pkWhy('constructor'), PKW.FAILED);
  });
});
