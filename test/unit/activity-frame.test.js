// PKG-05b: the shared activity frame (pure HTML builder in CORE). Same harness as activity-registry.test.js.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = appSource();
const a = html.indexOf('/*CORE*/'), b = html.indexOf('/*ENDCORE*/');
assert.ok(a !== -1 && b !== -1);
const ctx = createContext({});
runInContext(html.slice(a + 8, b) + '\n;globalThis.X={actFrame,actFallback}', ctx);
const X = ctx.X;
const dir = join(root, 'test', 'fixtures', 'package', 'golden', 'activities');
const acts = readdirSync(dir).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(dir, f), 'utf8')));
const by = t => acts.find(x => x.type === t);
const text = h => h.replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
function leaves(v, out = []) {
  if (typeof v === 'string') out.push(v); else if (typeof v === 'number') out.push(String(v));
  else if (v && typeof v === 'object') Object.values(v).forEach(x => leaves(x, out));
  return out;
}

describe('PKG-05b frame on the sample activities', () => {
  for (const act of acts) it(act.id + ' (' + act.type + ')', () => {
    const h = X.actFrame(act);
    assert.match(h, /^<section class="act-frame" role="region" aria-labelledby="([^"]+)"/);
    const id = h.match(/aria-labelledby="([^"]+)"/)[1];
    assert.equal(h.split('id="' + id + '"').length, 2, 'the label id exists once');
    assert.match(h, new RegExp('<h2 id="' + id + '">'));
    assert.ok(h.endsWith('</section>'));
    assert.ok(text(h).includes(act.title));
    assert.ok(text(h).includes(act.instructions));
    assert.ok(!/\son[a-z]+\s*=/i.test(h), 'no inline handler');
    assert.ok(!/<script|javascript:|<iframe|<img|<a\s/i.test(h));
    for (const hint of act.hints) assert.ok(text(h).includes(hint));
    for (const f of Object.values(act.feedback || {})) assert.ok(!text(h).includes(f), 'feedback text must not be in the frame');
    assert.equal((h.match(/<section/g) || []).length, 1);
  });
  it('no solution text, the same rule as the PKG-05a fallback', () => {
    for (const act of acts) {
      const t = text(X.actFrame(act));
      const stems = [act.title, act.instructions, ...(act.data.items || act.data.questions || []).map(x => x.stem)].filter(x => typeof x === 'string');
      const vis = new Set(); (function w(v) { if (typeof v === 'string') vis.add(v); else if (v && typeof v === 'object') Object.values(v).forEach(w); })(act.data);
      for (const s of leaves(act.solution)) {
        if (s.length < 4 || vis.has(s) || stems.some(x => x.includes(s))) continue;
        assert.ok(!t.includes(s), act.id + ' leaks ' + s);
      }
      for (const x of act.data.tests || []) assert.ok(!t.includes(x.assertion));
    }
  });
  it('flowchart: hidden boxes stay blank and the picture description (which names them) is not shown', () => {
    const f = by('flowchart');
    assert.ok(/report it/i.test(f.a11y.text_alternative));
    const t = text(X.actFrame(f));
    assert.ok(t.includes('(blank box n3)'));
    assert.ok(!t.includes(f.a11y.text_alternative));
    assert.ok(!/<p>\d+\. Report it<\/p>/.test(X.actFrame(f)));
  });
  it('an activity with no solution shows its text alternative', () => {
    const m = by('media');
    assert.ok(m.a11y.text_alternative);
    assert.ok(text(X.actFrame(m)).includes(m.a11y.text_alternative));
  });
});

describe('PKG-05b frame parts', () => {
  it('scored and unscored labels', () => {
    assert.match(X.actFrame({ type: 'quiz', title: 'T', scored: true, points: 6, est_minutes: 6 }), /About 6 minutes · Scored: 6 points/);
    assert.match(X.actFrame({ type: 'quiz', title: 'T', scored: true, points: 1, est_minutes: 1 }), /About 1 minute · Scored: 1 point</);
    assert.match(X.actFrame({ type: 'task', title: 'T', scored: false, points: 0 }), /Not scored/);
    assert.match(X.actFrame({ type: 'task', title: 'T' }), /Not scored/);
    assert.match(X.actFrame({ type: 'quiz', title: 'T', scored: true }), /<p class="mut act-meta">Scored<\/p>/);
    assert.ok(!/minute/.test(X.actFrame({ type: 'task', title: 'T', est_minutes: -3 })));
    assert.ok(!/minute/.test(X.actFrame({ type: 'task', title: 'T', est_minutes: 99999 })));
    assert.ok(!/minute/.test(X.actFrame({ type: 'task', title: 'T', est_minutes: '5' })));
  });
  it('the hint list is closed by default and counted', () => {
    const h = X.actFrame({ type: 'quiz', title: 'T', hints: ['a', 'b', '', null, {}] });
    assert.match(h, /<details class="act-hints"><summary>Hints \(2\)<\/summary>/);
    assert.ok(!/<details[^>]* open/.test(h));
    assert.ok(!X.actFrame({ type: 'quiz', title: 'T', hints: [] }).includes('<details'));
  });
  it('a body from a renderer is used instead of the fallback', () => {
    const h = X.actFrame(by('quiz'), { body: '<form class="x">BODY</form>' });
    assert.ok(h.includes('<div class="act-body"><form class="x">BODY</form></div>'));
    assert.ok(!h.includes('act-fallback'));
    assert.ok(!h.includes('cannot be shown here yet'));
  });
  it('without a body: a notice and the text version', () => {
    const h = X.actFrame(by('sort'));
    assert.ok(h.includes('act-fallback'));
    assert.ok(h.includes('cannot be shown here yet'));
    assert.ok(text(h).includes('Do not click anything'));
  });
  it('an empty or non-string body falls back', () => {
    for (const body of ['', 5, null, {}]) assert.ok(X.actFrame(by('sort'), { body }).includes('act-fallback'));
  });
  it('unknown type: its own notice, no data-type attribute', () => {
    const h = X.actFrame({ type: 'hologram', title: 'T', instructions: 'I', data: { secret: 'S' }, solution: 'SOLUTION' });
    assert.ok(h.includes('not known to this version'));
    assert.ok(!h.includes('data-type'));
    assert.ok(!h.includes('SOLUTION') && !h.includes('secret'));
  });
  it('the title is not repeated in the text version', () => {
    const h = X.actFrame(by('sort'));
    assert.equal(h.split(by('sort').title).length, 2);
    assert.equal(h.split(by('sort').instructions).length, 2);
  });
  it('heading level: 2 by default; 3 and 4 allowed; anything else is 2', () => {
    assert.match(X.actFrame({ title: 'T' }), /<h2 /);
    assert.match(X.actFrame({ title: 'T' }, { level: 3 }), /<h3 .*<\/h3>/);
    assert.match(X.actFrame({ title: 'T' }, { level: 4 }), /<h4 /);
    for (const level of [1, 5, 2.5, '3', null, 9]) assert.match(X.actFrame({ title: 'T' }, { level }), /<h2 /);
  });
  it('an empty title gives a generic heading, and the text version keeps its lines', () => {
    const h = X.actFrame({ type: 'sort', instructions: 'Do it', data: { items: [{ id: 'a', text: 'First' }] } });
    assert.match(h, /<h2 [^>]*>Activity<\/h2>/);
    assert.ok(text(h).includes('First'));
  });
});

describe('PKG-05b escaping and odd input', () => {
  const EVIL = '<img src=x onerror=alert(1)>"\'&<script>x</script>';
  it('title, instructions, hints, labels and ids are escaped', () => {
    const h = X.actFrame({ id: EVIL, type: 'sort', title: EVIL, instructions: EVIL, hints: [EVIL], a11y: { text_alternative: EVIL },
      data: { items: [{ id: 'a', text: EVIL }] } });
    assert.ok(!/<img|<script/.test(h));
    assert.ok(!/\son[a-z]+\s*=/.test(h.replace(/&lt;img src=x onerror=alert\(1\)&gt;/g, '')));
    assert.ok(text(h).includes(EVIL));
    assert.match(h, /aria-labelledby="act-[A-Za-z0-9_-]+-t"/); // the id is made of safe characters only
  });
  it('an id without spaces but with markup characters is made safe', () => {
    const h = X.actFrame({ id: '"><b>x', title: 'T' });
    assert.match(h, /aria-labelledby="act-___b_x-t"/);
    assert.ok(!h.includes('<b>'));
  });
  it('unscored activities show no points even if the data gives some', () => {
    assert.ok(!/point/.test(X.actFrame({ title: 'T', scored: false, points: 5 })));
  });
  it('at most 10 hints', () => {
    const h = X.actFrame({ title: 'T', hints: Array.from({ length: 30 }, (_, i) => 'h' + i) });
    assert.match(h, /Hints \(10\)/);
    assert.equal(h.split('<li>').length, 11);
  });
  it('a type that looks like markup never reaches an attribute', () => {
    const h = X.actFrame({ type: '"><script>', title: 'T' });
    assert.ok(!h.includes('<script') && !h.includes('data-type'));
  });
  it('control and bidirectional characters are removed from shown text', () => {
    const h = X.actFrame({ title: 'a\u0000b\u202ec', instructions: 'x\u2028y' });
    assert.ok(!/[\u0000-\u0008\u202e\u2028]/.test(h));
  });
  const bad = [undefined, null, 0, 1, '', 'x', [], [1], {}, { type: 5, title: 5, instructions: {}, hints: 'no', a11y: 'no', data: 3 },
    { type: 'quiz', data: { items: 'no' }, hints: [{}], points: NaN, est_minutes: Infinity },
    JSON.parse('{"type":"quiz","__proto__":{"title":"X"},"data":null}')];
  for (const [i, v] of bad.entries()) for (const o of [undefined, null, 3, {}, { level: {} , body: {} }]) it('never throws: case ' + i + ' opts ' + JSON.stringify(o), () => {
    assert.doesNotThrow(() => X.actFrame(v, o));
    const h = X.actFrame(v, o);
    assert.equal(typeof h, 'string');
    assert.ok(h.startsWith('<section') && h.endsWith('</section>'));
  });
  it('does not change its input', () => {
    for (const act of acts) { const s = JSON.stringify(act); X.actFrame(act, { level: 3 }); assert.equal(JSON.stringify(act), s); }
  });
  it('the output is the same every time', () => {
    for (const act of acts) assert.equal(X.actFrame(act), X.actFrame(act));
  });
});
