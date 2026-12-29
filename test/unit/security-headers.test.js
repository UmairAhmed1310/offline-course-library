// T1.16: the Content-Security-Policy in vercel.json must match the page. The two inline <script> blocks of
// index.html are allowed by hash; when one is edited its hash changes and this test fails and prints the new value.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const vercel = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));
const html = readFileSync(join(root, 'index.html'), 'utf8');

const allRoutes = vercel.headers.find(h => h.source === '/((?!sandbox-).*)');
const header = k => (allRoutes.headers.find(h => h.key.toLowerCase() === k.toLowerCase()) || {}).value;
const csp = header('Content-Security-Policy') || '';
const dir = Object.fromEntries(csp.split(';').map(s => s.trim()).filter(Boolean).map(s => { const [n, ...v] = s.split(/\s+/); return [n, v]; }));
const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const hashOf = t => "'sha256-" + createHash('sha256').update(t, 'utf8').digest('base64') + "'";

describe('T1.16: Content-Security-Policy in vercel.json', () => {
  it('is set for every route, once', () => {
    assert.ok(allRoutes, 'the app header rule exists');
    assert.equal(allRoutes.headers.filter(h => h.key.toLowerCase() === 'content-security-policy').length, 1);
    assert.ok(csp.length > 0);
  });

  it('allows exactly the inline scripts of index.html, by hash (no more, no fewer)', () => {
    assert.equal(inlineScripts.length, 2, 'index.html has 2 inline <script> blocks; update this test and the CSP if that changed');
    const want = inlineScripts.map(hashOf).sort();
    const have = (dir['script-src'] || []).filter(v => v.startsWith("'sha256-")).sort();
    assert.deepEqual(have, want, 'script hashes in vercel.json are out of date. Put these in script-src: ' + want.join(' '));
  });

  it('scripts: no unsafe-inline, no unsafe-eval, no wildcard, no remote host', () => {
    for (const v of dir['script-src'] || []) assert.ok(v === "'self'" || v.startsWith("'sha256-"), 'unexpected script-src value ' + v);
    assert.ok(!csp.includes("'unsafe-eval'"));
    assert.ok(!csp.includes('*'));
    assert.doesNotMatch(csp, /https?:/);
  });

  it('locks everything else down', () => {
    assert.deepEqual(dir['default-src'], ["'none'"]);
    assert.deepEqual(dir['object-src'], ["'none'"]);
    assert.deepEqual(dir['base-uri'], ["'none'"]);
    assert.deepEqual(dir['form-action'], ["'none'"]);
    assert.deepEqual(dir['frame-ancestors'], ["'none'"]);
    assert.deepEqual(dir['connect-src'], ["'self'"]);
    assert.deepEqual(dir['worker-src'], ["'self'"]);
    assert.deepEqual(dir['frame-src'], ["'self'"], 'only our own sandbox page may be framed (ADR-0006)');
  });

  it('every directive the page needs is present (the page loads a manifest, an icon, a worker, inline style)', () => {
    assert.deepEqual(dir['manifest-src'], ["'self'"]);
    assert.ok(dir['img-src'].includes("'self'"));
    assert.ok(dir['style-src'].includes("'unsafe-inline'"), 'inline <style> and style attributes need it');
  });

  it('other headers: frame denial, nosniff, no-referrer, opener isolation', () => {
    assert.equal(header('X-Frame-Options'), 'DENY');
    assert.equal(header('X-Content-Type-Options'), 'nosniff');
    assert.equal(header('Referrer-Policy'), 'no-referrer');
    assert.equal(header('Cross-Origin-Opener-Policy'), 'same-origin');
  });

  it('the service worker and manifest rules keep their own headers', () => {
    const sw = vercel.headers.find(h => h.source === '/sw.js');
    assert.ok(sw.headers.some(h => h.key === 'Cache-Control' && /max-age=0/.test(h.value)));
    assert.ok(sw.headers.some(h => h.key === 'Service-Worker-Allowed' && h.value === '/'));
    assert.ok(vercel.headers.find(h => h.source === '/manifest.webmanifest'));
  });
});
