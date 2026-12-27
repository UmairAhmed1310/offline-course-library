import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { createHash } from 'node:crypto';
import { appSource } from '../helpers/app-source.js';

// PKG-11: adversarial tests of the package checks in the CORE block. Findings are listed in docs/THREAT-MODEL-packages.md.
// A test marked `todo` is an open finding: it fails today and does not fail the run. Remove the mark with the fix.
const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = appSource();
const core = html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'));
const ctx = createContext({ TextDecoder, TextEncoder, DecompressionStream, atob, btoa });
runInContext(core + '\n;globalThis.P={pkPath,pkLayout,pkValidate,pkOpen,pkSplit,pkCopyText,pkCopyRead};', ctx);
const { pkPath, pkLayout, pkValidate, pkOpen, pkSplit, pkCopyText, pkCopyRead } = ctx.P;

const sha = async (u) => createHash('sha256').update(u).digest('hex');
const enc = (s) => new TextEncoder().encode(s);
const dec = (u) => new TextDecoder().decode(u);
const GOLD = join(root, 'test', 'fixtures', 'package', 'golden');
const walk = (d) => readdirSync(d).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? walk(f) : [f]; });
const golden = () => walk(GOLD).sort().map((f) => { const data = new Uint8Array(readFileSync(f)); return { path: relative(GOLD, f).split(sep).join('/'), size: data.length, data }; });
const entry = (path, data) => ({ path, size: data.length, data });
const put = (es, path, data) => [...es.filter((e) => e.path !== path), entry(path, data)];
const json = (es, path) => JSON.parse(dec(es.find((e) => e.path === path).data));
const editJson = (es, path, fn) => { const j = json(es, path); fn(j); return put(es, path, enc(JSON.stringify(j))); };
const codes = (r) => Array.from(r.errors, (e) => e.code);
const zipBytes = () => new Uint8Array(readFileSync(join(root, 'test', 'fixtures', 'package', 'golden.olib.zip')));

// Fixed seed, so a failure can be repeated.
const random = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// Adds one more asset to the golden package and lists it correctly in the manifest.
const withAsset = async (path, data) => {
  const h = await sha(data);
  const es = editJson(golden(), 'manifest.json', (m) => { m.budget_mb = 100; m.assets.push({ path, sha256: h, bytes: data.length, mime: 'text/plain', licence: 'original', source: '', alt: 'a test picture' }); });
  return [...es, entry(path, data)];
};

describe('paths that must be refused', () => {
  // The exact code matters: several rules overlap, and each must keep working on its own.
  const bad = { '../x.md': 'PATH_TRAVERSAL', 'assets/../../x.md': 'PATH_TRAVERSAL', 'assets/./x.md': 'PATH_TRAVERSAL', '/etc/passwd': 'PATH_ABSOLUTE',
    'c:/x.md': 'PATH_ABSOLUTE', 'assets\\x.md': 'PATH_BACKSLASH', 'assets//x.md': 'PATH_EMPTY_SEGMENT', 'assets/x.md\u0000.png': 'PATH_CONTROL',
    'assets/.hidden': 'PATH_NAME', 'assets/X.md': 'PATH_NAME', 'assets/a%2f..md ': 'PATH_NAME', 'assets/\uff0e\uff0e/x.md': 'PATH_NAME', 'assets/__proto__': 'PATH_NAME' };
  for (const [p, code] of Object.entries(bad)) it(JSON.stringify(p), () => assert.equal(pkPath(p), code));
  it('"__proto__" at the top level', () => assert.notEqual(pkPath('__proto__') || pkLayout('__proto__'), ''));
});

describe('mutated archives', () => {
  it('2000 archives with changed bytes: never throws, never accepts different content', async () => {
    const base = zipBytes();
    const good = await pkOpen(base, sha);
    assert.equal(good.ok, true);
    const print = async (r) => (await Promise.all(Array.from(r.entries).filter((e) => !e.dir).map(async (e) => e.path + ':' + await sha(e.data)))).sort().join();
    const want = await print(good);
    const rnd = random(11);
    for (let i = 0; i < 2000; i++) {
      const u = base.slice();
      for (let k = 1 + Math.floor(rnd() * 3); k > 0; k--) u[Math.floor(rnd() * u.length)] ^= 1 + Math.floor(rnd() * 255);
      const r = await pkOpen(u, sha);
      if (r.ok) assert.equal(await print(r), want, 'run ' + i);
      else assert.equal(r.entries, null, 'run ' + i);
    }
  });
  it('cut and random files are refused', async () => {
    const base = zipBytes(); const rnd = random(12);
    for (let i = 0; i < 300; i++) {
      const u = i % 2 ? base.slice(0, Math.floor(rnd() * base.length)) : Uint8Array.from({ length: Math.floor(rnd() * 500) }, () => Math.floor(rnd() * 256));
      assert.equal((await pkOpen(u, sha)).ok, false, 'run ' + i);
    }
  });
});

// Every value in every JSON file of the golden package is replaced, one at a time.
const replaceEach = (hostile) => {
  const es = golden(); const failures = [];
  for (const f of es.filter((e) => e.path.endsWith('.json'))) {
    const spots = [];
    const find = (v, at) => { if (at.length) spots.push(at); if (v && typeof v === 'object') for (const k of Object.keys(v)) find(v[k], [...at, k]); };
    find(JSON.parse(dec(f.data)), []);
    for (const at of spots) for (const h of hostile) {
      const changed = editJson(es, f.path, (j) => { let o = j; for (const k of at.slice(0, -1)) o = o[k]; o[at[at.length - 1]] = h; });
      try { pkValidate(changed); } catch (x) { failures.push(f.path + ' ' + at.join('.') + ' ' + JSON.stringify(h).slice(0, 30)); }
    }
  }
  return failures;
};

describe('hostile JSON values', () => {
  it('wrong types and extreme values never make the validator throw', () => {
    assert.deepEqual(replaceEach([null, true, -1, 1e308, '', 'constructor', '__proto__', 'x'.repeat(5000), [], {}, [[[]]]]), []);
  });
  it('F2: an object with its own toString does not make the validator throw', () => {
    assert.deepEqual(replaceEach([{ toString: 1, valueOf: 1 }]), []);
  });
  it('F2: a value that is not text is refused where text is required, even if it would print as valid', () => {
    const changed = (path, edit) => {
      const es = golden();
      const v = JSON.parse(dec(es.find((e) => e.path === path).data));
      edit(v);
      return codes(pkValidate(put(es, path, enc(JSON.stringify(v)))));
    };
    const activity = golden().find((e) => e.path.startsWith('activities/')).path;
    assert.ok(changed(activity, (a) => { a.bloom = [a.bloom]; }).includes('ACT_BLOOM'));
    assert.ok(changed('resources.json', (r) => { r[0].id = [r[0].id]; }).includes('RESOURCES_ID'));
    assert.ok(changed('resources.json', (r) => { r[0].url = ['https://example.test/a']; }).includes('RESOURCES_URL'));
  });
});

describe('saved copy files', () => {
  it('1000 damaged copies: never throws, never accepts different content', async () => {
    const r = await pkOpen(zipBytes(), sha);
    const s = await pkSplit(r, sha, '2026-01-01T00:00:00.000Z');
    const entries = Array.from(r.entries).filter((e) => !e.dir);
    const text = pkCopyText(s.record, entries);
    const good = await pkCopyRead(text, sha);
    assert.equal(good.ok, true);
    const rnd = random(13);
    const chars = '"{}[],:0aZ=+/\\';
    for (let i = 0; i < 1000; i++) {
      const at = Math.floor(rnd() * text.length);
      const t = text.slice(0, at) + chars[Math.floor(rnd() * chars.length)] + text.slice(at + 1);
      const x = await pkCopyRead(t, sha);
      if (x.ok) {
        assert.equal(x.entries.length, entries.length, 'run ' + i);
        for (const e of x.entries) assert.equal(await sha(e.data), await sha(entries.find((o) => o.path === e.path).data), 'run ' + i);
      }
    }
  });
});

describe('controls for the findings below', () => {
  it('a plain added SVG and simulation are accepted', async () => {
    for (const [path, text] of [['assets/plain.svg', '<svg ><rect/></svg>'], ['sims/plain.html', "<script>parent.postMessage({type:'olib-sim'},'*')</script>"]]) {
      assert.deepEqual(codes(pkValidate(await withAsset(path, enc(text)))), [], path);
    }
  });
});

describe('open findings', () => {
  it('F1: a file type outside the allow-list is refused', async () => {
    const r = pkValidate(await withAsset('assets/a.constructor', new Uint8Array(30e6)));
    assert.equal(r.ok, false, 'accepted: ' + codes(r).join());
  });
  const svg = {
    'attribute after a slash': '<svg ><rect/onload="x()"/></svg>',
    'namespaced script': '<svg xmlns:s="http://www.w3.org/2000/svg"><s:script>x()</s:script></svg>',
    'encoded javascript: link': '<svg ><a href="java&#115;cript:x()">a</a></svg>',
    'style import from another site': '<svg ><style>@import url(//example.test/a.css);</style></svg>',
    'image from another site': '<svg ><image href="//example.test/a.png"/></svg>',
  };
  for (const [name, text] of Object.entries(svg)) {
    it('F3: SVG with ' + name + ' is refused', { todo: 'PKG-11 F3' }, async () => {
      assert.ok(codes(pkValidate(await withAsset('assets/evil.svg', enc(text)))).includes('SVG_UNSAFE'));
    });
  }
  const sim = {
    'indirect fetch': "self['fet'+'ch']('x')",
    'protocol-relative image': "new Image().src='//example.test/a'",
    'navigation away': "location='//example.test/?d=1'",
  };
  for (const [name, code] of Object.entries(sim)) {
    it('F4: simulation with ' + name + ' is refused', { todo: 'PKG-11 F4' }, async () => {
      const text = `<script>parent.postMessage({type:'olib-sim'},'*');${code}</script>`;
      assert.ok(codes(pkValidate(await withAsset('sims/evil.html', enc(text)))).includes('SIM_UNSAFE'));
    });
  }
  it('F6: a course heading that differs from the manifest title is refused', () => {
    const es = golden();
    const text = dec(es.find((e) => e.path === 'course.md').data).replace(/^# .*$/m, '# Another Course');
    assert.ok(codes(pkValidate(put(es, 'course.md', enc(text)))).includes('TITLE_MISMATCH'));
  });
  it('F6: an earlier heading or a missing one is refused; Windows line endings are accepted', () => {
    const es = golden();
    const md = dec(es.find((e) => e.path === 'course.md').data);
    const check = (text) => codes(pkValidate(put(golden(), 'course.md', enc(text))));
    assert.ok(check('# Another Course\n' + md).includes('TITLE_MISMATCH'));
    assert.ok(check(md.replace(/^# .*$/m, '')).includes('TITLE_MISMATCH'));
    assert.deepEqual(check(md.replace(/\n/g, '\r\n')).filter((c) => c === 'TITLE_MISMATCH'), []);
  });
  it('F5: a pointer line naming "constructor" is refused', () => {
    const es = golden();
    const text = dec(es.find((e) => e.path === 'course.md').data) + '\n*Activities: constructor*\n';
    assert.ok(codes(pkValidate(put(es, 'course.md', enc(text)))).includes('POINTER_UNKNOWN'));
  });
});

// The practice renderers (PKG-06a to 06d) turn package text into HTML.
runInContext(core + '\n;globalThis.R={pkActivities,qzPlay,qzBody,actFrame};', (ctx.r = createContext({ TextDecoder, TextEncoder, atob, btoa })));
const { pkActivities, qzPlay, qzBody, actFrame } = ctx.r.R;
const render = (a) => actFrame(a, { level: 3, body: qzPlay(a) ? qzBody(a, {}, null) : '' });

// Calls fn for every golden activity with one value at a time replaced.
const eachChanged = (hostile, fn) => {
  for (const f of golden().filter((e) => e.path.startsWith('activities/'))) {
    const spots = [];
    const find = (v, at) => { if (at.length) spots.push(at); if (v && typeof v === 'object') for (const k of Object.keys(v)) find(v[k], [...at, k]); };
    find(JSON.parse(dec(f.data)), []);
    for (const at of spots) {
      const es = editJson(golden(), f.path, (j) => { let o = j; for (const k of at.slice(0, -1)) o = o[k]; o[at[at.length - 1]] = hostile; });
      fn(pkActivities(es).at(-1), f.path + ' ' + at.join('.')); // editJson puts the changed file last
    }
  }
};

describe('renderers with hostile activity values', () => {
  it('the changed activity is the one that is rendered', () => {
    const titles = [];
    eachChanged('changed-marker', (a) => titles.push(a.title));
    assert.equal(titles.filter((t) => t === 'changed-marker').length, 18);
  });
  it('markup in any value never reaches the page as markup', () => {
    let seen = 0;
    eachChanged('"\'><x-evil onload=1>', (a, where) => { const h = render(a); seen++; assert.ok(!h.includes('<x-evil'), where); });
    assert.ok(seen > 300, String(seen));
  });
  it('wrong types never make a renderer throw', () => {
    for (const h of [null, true, -1, 1e308, '', 'constructor', '__proto__', [], {}, [[[]]]]) eachChanged(h, (a, where) => assert.doesNotThrow(() => render(a), where));
  });
  it('a picture or template is taken only from inside the package assets', () => {
    for (const path of ['manifest.json', 'course.md', 'sims/lockout-sim.html', '../x.svg', 'https://example.test/a.svg', 'assets/incident-checklist.md']) {
      const es = editJson(golden(), 'activities/act-label-browser.json', (j) => { j.data.image = path; });
      assert.equal(pkActivities(es).find((a) => a.type === 'label').pkFile, '', path);
    }
  });
  it('an image that exists outside assets/ is not used', () => {
    const es = editJson(put(golden(), 'sims/x.svg', enc('<svg ></svg>')), 'activities/act-label-browser.json', (j) => { j.data.image = 'sims/x.svg'; });
    assert.equal(pkActivities(es).at(-1).pkFile, '');
  });
  it('a template with a formula is not offered', () => {
    for (const cell of ['=1+1', ' =1', '"=1"', '@x', '+a', '-1+2', '|x', '\ufeff=1', 'a\t=1', 'a;=1']) {
      const es = put(golden(), 'assets/risk-template.csv', enc('a,b\n' + cell + ',2\n'));
      assert.equal(pkActivities(es).find((a) => a.type === 'sheet-check').pkFile, '', JSON.stringify(cell));
    }
  });
});
