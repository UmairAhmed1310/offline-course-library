import { appSource } from '../helpers/app-source.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

// PKG-07a: task, template, media and reflection views (CORE block).
const html = appSource();
const ctx = createContext({ TextDecoder, TextEncoder, DecompressionStream, btoa });
runInContext("const esc=s=>String(s).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n"
  + html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')).replace(/^const esc=.*$/m, '')
  + '\n;globalThis.__Q__={qzView,qzFile,qzLink,qzPlay,actFrame};', ctx);
const { qzView, qzFile, qzLink, qzPlay, actFrame } = ctx.__Q__;
const golden = (n) => JSON.parse(readFileSync(`test/fixtures/package/golden/activities/act-${n}.json`, 'utf8'));
const NAMES = { task: 'task-report', template: 'template-checklist', media: 'media-video', reflection: 'reflection-habits' };
const EVIL = '"><img src=x onerror=1>';
const entry = (path, text) => ({ path, data: new TextEncoder().encode(text) });
const media = (url, transcript = 'T') => ({ type: 'media', data: { transcript, source: { url } } });

describe('PKG-07a views', () => {
  it('shows each golden activity, and none of them is marked', () => {
    const want = { task: ['Produce a clear one-page incident report.', 'Describe what you saw (show: Two sentences in the report)', 'A reader can follow it without questions', 'Partly: Mostly clear', 'Not yet: Hard to follow', '<details><summary>Show an example answer</summary>'],
      template: ['Stop and do not click', 'Open it when you meet', 'Ticks are not saved.'],
      media: ['href="https://example.org/phishing-video"', 'rel="noopener noreferrer"', 'Open on example.org', 'Needs internet', 'copies a real company'],
      reflection: ['Which safe habit', 'I can name one habit', 'not yet / partly / yes', 'does not save it'] };
    for (const [t, parts] of Object.entries(want)) {
      const a = golden(NAMES[t]), h = qzView(a);
      assert.equal(qzPlay(a), false, t);
      for (const p of parts) assert.ok(h.includes(p), `${t}: ${p}`);
      const f = actFrame(a, { body: h });
      assert.ok(!f.includes('cannot be shown here yet') && f.includes('Not scored'), t);
    }
  });
  it('escapes every package text in all four views', () => {
    const all = [
      { type: 'task', data: { goal: EVIL, deliverable: EVIL, subtasks: [{ text: EVIL, evidence: EVIL }], rubric: [{ criterion: EVIL, meets: EVIL, partly: EVIL, not_yet: EVIL }], exemplar: EVIL, template: 'assets/' + EVIL } },
      { type: 'template', data: { use: EVIL, checklist: [EVIL], asset: 'assets/' + EVIL } },
      { type: 'media', data: { transcript: EVIL, source: { url: 'https://a.example/' + EVIL } } },
      { type: 'reflection', data: { prompt: EVIL, criteria: [EVIL], scale: [EVIL] } }];
    for (const a of all) {
      const h = qzView(a);
      assert.ok(h.length > 0 && !h.includes('<img') && !h.includes('"><'+'img'), a.type + h);
    }
  });
  it('links only to plain https addresses', () => {
    for (const u of ['javascript:alert(1)', 'data:text/html,x', 'http://a.example/', '//a.example/', 'https://user@a.example/', 'https://a.example:x@evil.example/', 'https://a.exa mple/', 'https://a.example/\u202Egpj.exe', 'https://a.example\\@evil.example', 'https://', 'https://a.example/' + 'x'.repeat(600), 7, null]) {
      assert.equal(qzLink(u), null, String(u));
      assert.ok(!qzView(media(u)).includes('<a '), String(u));
    }
    assert.equal(qzLink('https://a.example?x=1').host, 'a.example');
    assert.equal(qzLink('HTTPS://a.example#b').host, 'a.example');
  });
  it('returns nothing for unusable data and for other types, so the text version is shown', () => {
    for (const t of Object.keys(NAMES)) for (const d of [undefined, null, 'x', [], {}]) assert.equal(qzView({ type: t, data: d }), '', t + JSON.stringify(d));
    for (const a of [null, {}, { type: 'sim', data: { prompt: 'p' } }, { type: '__proto__', data: {} }, { type: 'code', data: { language: 'javascript', starter: 'x' } }]) assert.equal(qzView(a), '');
    assert.equal(qzView({ type: 'reflection', data: Object.create({ prompt: 'inherited' }) }), '');
  });
  it('offers a template file only when it is a safe csv, md or txt file of the package', () => {
    for (const [t, field] of [['template', 'asset'], ['task', 'template']]) {
      const a = (p) => ({ type: t, data: { [field]: p, goal: 'g', use: 'u' } });
      for (const p of ['assets/a.md', 'assets/a.txt', 'assets/a.csv']) assert.ok(qzFile(a(p), [entry(p, 'a,b\n1,2')]).startsWith('data:text/'), t + p);
      assert.equal(qzFile(a('assets/a.csv'), [entry('assets/a.csv', 'a,=1+1')]), '');
      for (const p of ['assets/a.html', 'assets/a.svg', 'assets/a.docx', 'sims/a.md', 'assets/constructor']) assert.equal(qzFile(a(p), [entry(p, 'x')]), '', t + p);
      assert.equal(qzFile(a('assets/a.md'), []), '');
      const x = a('assets/a.md'); x.pkFile = qzFile(x, [entry('assets/a.md', 'hi')]);
      assert.ok(qzView(x).includes('download="a.md"'));
      x.pkFile = 'https://evil.example/a.md';
      assert.ok(!qzView(x).includes('<a ') && qzView(x).includes('cannot be offered'));
    }
    assert.equal(qzFile({ type: 'media', data: { asset: 'assets/a.md' } }, [entry('assets/a.md', 'x')]), '');
  });
});
