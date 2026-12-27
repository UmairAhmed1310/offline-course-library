import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// PKG-06d: label and sheet-check (CORE block).
const html = appSource();
const ctx = createContext({ TextDecoder, TextEncoder, DecompressionStream, btoa });
runInContext("const esc=s=>String(s).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n"
  + html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')).replace(/^const esc=.*$/m, '')
  + '\n;globalThis.__Q__={qzItems,qzGrade,qzBody,qzPlay,qzCsvSafe,pkActivities};', ctx);
const { qzItems, qzGrade, qzBody, qzPlay, qzCsvSafe, pkActivities } = ctx.__Q__;
const G = 'test/fixtures/package/golden/';
const bytes = (p) => new Uint8Array(readFileSync(G + p));
const files = ['activities/act-label-browser.json', 'activities/act-sheet-risk.json', 'assets/browser-bar.svg', 'assets/risk-template.csv'];
const load = (extra = []) => Array.from(pkActivities([...extra, ...files.map((path) => ({ path, data: bytes(path) }))]));
const [label, sheet] = load();
const enc = (o) => new TextEncoder().encode(typeof o === 'string' ? o : JSON.stringify(o));
const one = (activity, assets = {}) => pkActivities([{ path: 'activities/a.json', data: enc(activity) },
  ...Object.entries(assets).map(([path, t]) => ({ path, data: enc(t) }))])[0];
const states = (a, r) => Array.from(qzGrade(a, r).items, (x) => x.state);
const EVIL = '"><img src=x onerror=1>';

describe('PKG-06d label', () => {
  it('shows the golden picture with three numbered parts and alphabetical names', () => {
    assert.equal(qzPlay(label), true);
    assert.deepEqual(Array.from(qzItems(label), (q) => q.stem), ['Part 1', 'Part 2', 'Part 3']);
    assert.deepEqual(Array.from(qzItems(label)[0].options, (o) => o.text), ['Menu', 'Padlock', 'Search box', 'Web address']);
    const h = qzBody(label, {}, null);
    assert.ok(h.includes('<img src="data:image/svg+xml;base64,' + readFileSync(G + 'assets/browser-bar.svg').toString('base64') + '"'));
    for (const part of ['left:12%;top:50%">1<', 'left:45%;top:50%">2<', 'left:88%;top:50%">3<', 'A browser bar with a padlock']) assert.ok(h.includes(part), part);
  });
  it('marks names against the map', () => {
    assert.deepEqual(states(label, { t1: 'x1', t2: 'x2', t3: 'x3' }), ['right', 'right', 'right']);
    assert.deepEqual(states(label, { t1: 'x4' }), ['wrong', 'blank', 'blank']);
  });
  it('takes pictures only from the package assets, and a package cannot set the address itself', () => {
    const base = { type: 'label', data: { image: 'x', targets: [{ id: 't', x: 500, y: EVIL }], labels: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] }, pkFile: 'data:text/html,x' };
    for (const image of ['https://example.test/a.png', 'assets/missing.png', 'activities/a.json', 'assets/page.html', 5, null]) {
      const a = one({ ...base, data: { ...base.data, image } }, { 'assets/page.html': '<p>', 'https://example.test/a.png': 'x' });
      assert.equal(a.pkFile, '', String(image));
      assert.ok(!qzBody(a, {}, null).includes('<img'), String(image));
    }
    const ok = one({ ...base, data: { ...base.data, image: 'assets/p.png' } }, { 'assets/p.png': 'x' });
    assert.ok(ok.pkFile.startsWith('data:image/png;base64,'));
    assert.ok(!qzBody(ok, {}, null).includes('qz-mark'));
    assert.equal(one({ type: 'quiz', pkFile: 'data:x' }).pkFile, '');
  });
});

describe('PKG-06d untrusted values', () => {
  const t = (x, y) => ({ type: 'label', data: { targets: [{ id: 't', x, y }], labels: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] } });
  it('draws a marker only inside the picture', () => {
    const t2 = (x, y) => ({ ...t(x, y), pkFile: 'data:image/png;base64,eA==' }); // markers sit on a picture
    for (const [x, y] of [[500, 50], [50, -1], [101, 50], ['5', 50]]) assert.ok(!qzBody(t2(x, y), {}, null).includes('qz-mark'), `${x},${y}`);
    for (const [x, y] of [[0, 0], [100, 100]]) assert.ok(qzBody(t2(x, y), {}, null).includes('qz-mark'), `${x},${y}`);
  });
  it('uses only a data: address it built, and escapes the alt text and file name', () => {
    assert.ok(!qzBody({ ...t(1, 1), pkFile: 'https://example.test/a.png' }, {}, null).includes('<img'));
    assert.ok(!qzBody({ type: 'sheet-check', data: {}, pkFile: 'javascript:alert(1)' }, {}, null).includes('href='));
    assert.ok(!qzBody({ ...t(1, 1), a11y: { text_alternative: EVIL }, pkFile: 'data:image/png;base64,eA==' }, {}, null).includes('<img src=x'));
    const name = qzBody({ type: 'sheet-check', data: { asset: 'assets/a"b <c>.csv' }, pkFile: 'data:text/csv;base64,eA==' }, {}, null);
    assert.ok(name.includes('download="a_b__c_.csv"'), name);
  });
});

describe('PKG-06d sheet-check', () => {
  it('offers the golden template and marks the typed results', () => {
    assert.equal(qzPlay(sheet), true);
    assert.deepEqual(Array.from(qzItems(sheet), (q) => q.stem), ['Single loss (cell B4)', 'Yearly loss (cell B5)']);
    assert.ok(qzBody(sheet, {}, null).includes('download="risk-template.csv"'));
    assert.deepEqual(states(sheet, { B4: '25000', B5: '50000' }), ['right', 'right']);
    assert.deepEqual(states(sheet, { B4: '2500' }), ['wrong', 'blank']);
    assert.deepEqual(states({ ...sheet, solution: null }, { B4: '1', B5: '1' }), ['nokey', 'nokey']);
  });
  it('offers only a CSV file as the template', () => {
    for (const asset of ['assets/a.html', 'assets/a.png', 'assets/a.svg']) assert.equal(one({ type: 'sheet-check', data: { asset } }, { [asset]: 'x' }).pkFile, '', asset);
  });
  it('refuses a template a spreadsheet could run as a formula', () => {
    for (const t of ['a,=1+1', 'a\n  @SUM(A1)', 'a;"=HYPERLINK(1)"', 'a\t+cmd', 'x,-2+3', '|calc']) assert.equal(qzCsvSafe(t), false, t);
    for (const t of ['Item,Value\nLoss,-5\nRate,+0.5%\n', 'e-mail,a@b', '']) assert.equal(qzCsvSafe(t), true, t);
    const a = one({ type: 'sheet-check', data: { asset: 'assets/t.csv', cells: [{ ref: 'A1', label: EVIL }] } }, { 'assets/t.csv': '=1' });
    assert.equal(a.pkFile, '');
    const h = qzBody(a, {}, null);
    assert.ok(h.includes('cannot be offered') && !h.includes('href=') && !h.includes('<img'));
  });
});
