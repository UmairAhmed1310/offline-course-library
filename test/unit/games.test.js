import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// PKG-07b: the three game templates (CORE block).
const html = appSource();
const ctx = createContext({ TextDecoder, TextEncoder, DecompressionStream, btoa });
runInContext("const esc=s=>String(s).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n"
  + html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')).replace(/^const esc=.*$/m, '')
  + '\n;globalThis.__Q__={qzItems,qzGrade,qzBody,qzPlay};', ctx);
const { qzItems, qzGrade, qzBody, qzPlay } = ctx.__Q__;
const golden = (n) => JSON.parse(readFileSync(`test/fixtures/package/golden/activities/act-game-${n}.json`, 'utf8'));
const plain = (x) => JSON.parse(JSON.stringify(x));
const states = (a, r) => plain(qzGrade(a, r).items.map((x) => x.state));
const stems = (a) => plain(qzItems(a).map((q) => q.stem));
const pick = (a, i, text) => qzItems(a)[i].options.find((o) => o.text === text).id;
const EVIL = '"><img src=x onerror=1>';

describe('PKG-07b games', () => {
  it('basket: each item gets a basket, marked from the map', () => {
    const a = golden('basket');
    assert.equal(qzPlay(a), true);
    assert.deepEqual(states(a, { p1: 'b1', p2: 'b2', p3: 'b1' }), ['right', 'right', 'wrong', 'blank']);
    const h = qzBody(a, {}, null);
    for (const s of ['Choose a basket for each item.', 'aria-label="Basket for 123456"', '>Strong</option>']) assert.ok(h.includes(s), s);
  });
  it('tap: one choice per round, marked from the correct list; a round with no single answer is not marked', () => {
    const a = golden('tap-safe');
    assert.equal(qzPlay(a), true);
    assert.equal(stems(a).length, 3);
    assert.deepEqual(states(a, { round1: 'x1', round2: 'y1' }), ['right', 'wrong', 'blank']);
    const h = qzBody(a, {}, null);
    assert.ok(h.includes('A stranger asks for your password.') && h.includes('type="radio"') && !h.includes('checked'));
    a.solution = { correct: ['x1', 'x2', 'y2'] };
    assert.deepEqual(states(a, { round1: 'x1', round2: 'y2', round3: 'z1' }), ['nokey', 'right', 'nokey']);
  });
  it('memory: each first card is matched to its partner, listed alphabetically under its own ids', () => {
    const a = golden('memory');
    assert.equal(qzPlay(a), true);
    assert.deepEqual(stems(a), ['Phishing', 'Weak password', 'Old software']);
    assert.deepEqual(plain(qzItems(a)[0].options.map((o) => o.text)), ['Check the sender', 'Update it', 'Use a manager']);
    const good = { pair1: pick(a, 0, 'Check the sender'), pair2: pick(a, 1, 'Use a manager'), pair3: pick(a, 2, 'Update it') };
    assert.deepEqual(states(a, good), ['right', 'right', 'right']);
    assert.deepEqual(states(a, { ...good, pair1: good.pair2 }), ['wrong', 'right', 'right']);
    const h = qzBody(a, {}, null);
    assert.ok(h.includes('aria-label="Partner for Phishing"') && !h.includes('value="pair') && !h.includes('value="d1"'));
  });
  it('memory: two cards with the same partner text are both accepted, listed once', () => {
    const a = golden('memory');
    a.data.pairs[1][1].text = 'check the sender';
    assert.equal(qzItems(a)[0].options.length, 2);
    const id = pick(a, 0, 'Check the sender');
    assert.deepEqual(states(a, { pair1: id, pair2: id }).slice(0, 2), ['right', 'right']);
  });
  it('escapes all package text', () => {
    for (const a of [
      { type: 'game', data: { template: 'drag-to-basket', items: [{ id: 'i', text: EVIL }], buckets: [{ id: 'a', label: EVIL }, { id: 'b', label: 'B' }] }, solution: { map: { i: 'a' } } },
      { type: 'game', data: { template: 'memory-match', pairs: [[{ text: EVIL }, { text: EVIL }], [{ text: 'a' }, { text: 'b' }]] }, solution: null },
      { type: 'game', data: { template: 'tap-correct', rounds: [{ prompt: EVIL, choices: [{ id: 'x', text: EVIL }, { id: 'y', text: 'n' }] }] }, solution: { correct: ['x'] } }]) {
      const h = qzBody(a, {}, null);
      assert.ok(h.length && !h.includes('<img'), a.data.template);
    }
  });
  it('unknown templates and unusable data are not playable and never throw', () => {
    for (const data of [undefined, null, 'x', {}, { template: '__proto__' }, { template: 'constructor' }, { template: 'whack', items: [{ id: 'a', text: 't' }] },
      { template: 'memory-match', pairs: [null, 'x', [], [{ text: 'a' }], [{ text: 'a' }, {}]] }, { template: 'tap-correct', rounds: [null, {}] }, { template: 'drag-to-basket' }])
      assert.equal(qzPlay({ type: 'game', data }), false, JSON.stringify(data));
  });
});
