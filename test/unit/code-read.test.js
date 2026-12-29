import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// PKG-07e: a Python exercise is shown to read, never run.
const html = appSource();
const ctx = createContext({ TextDecoder, TextEncoder, DecompressionStream, btoa });
runInContext("const esc=s=>String(s).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n"
  + html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')).replace(/^const esc=.*$/m, '')
  + '\n;globalThis.__C__={qzView,qzSource,qzPlay};', ctx);
const { qzView, qzSource, qzPlay } = ctx.__C__;
const golden = () => JSON.parse(readFileSync('test/fixtures/package/golden/activities/act-code-ale.json', 'utf8'));
const withData = (patch) => { const a = golden(); Object.assign(a.data, patch); return a; };

describe('PKG-07e Python exercise', () => {
  it('shows the starting code with its indentation and the cases, and is not marked', () => {
    const h = qzView(golden());
    assert.ok(h.includes('<code>def ale(sle, aro):\n    pass\n</code>'), h);
    for (const s of ['does not run Python', '25000 and 2', 'zero rate']) assert.ok(h.includes(s), s);
    assert.equal(qzPlay(golden()), false);
  });
  it('gives away neither the reference solution nor the check lines', () => {
    const h = qzView(golden());
    for (const s of ['sle * aro', 'assert ', '50000']) assert.ok(!h.includes(s), s);
  });
  it('writes package text as text', () => {
    const h = qzView(withData({ starter: '</code></pre><img src=x>', tests: [{ description: '<b>' }] }));
    assert.ok(!h.includes('<img') && !h.includes('<b></li>'), h);
    assert.ok(h.includes('&lt;img') && h.includes('&lt;b&gt;'));
  });
  it('removes control and direction characters, keeps tabs, and caps the length', () => {
    assert.equal(qzSource('a\r\n\tb\rc\u0000\u202e\u200b\u2066d'), 'a\n\tb\ncd');
    assert.equal(qzSource(5), '');
    assert.equal(qzSource('x'.repeat(20000)).length, 20000);
    assert.ok(qzSource('x'.repeat(20001)).endsWith('(cut short here)'));
    assert.ok(qzSource('x'.repeat(30000)).length < 20050);
  });
  it('leaves other languages and empty exercises to the text version', () => {
    assert.equal(qzView(withData({ language: 'javascript' })), '');
    assert.equal(qzView(withData({ starter: '  \n', tests: [] })), '');
    assert.equal(qzView({ type: 'code' }), '');
    assert.ok(qzView(withData({ starter: undefined })).includes('zero rate'));
    assert.ok(!qzView(withData({ starter: undefined })).includes('<pre'));
  });
});
