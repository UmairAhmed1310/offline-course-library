// T1.19: the pure helpers behind focus movement and live-region announcements (CORE block): viewKey, announceText.
//
// What this covers: when two states count as "the same screen", and the sentence announced for each message.
// What it does NOT cover: real focus, the live region in the page, or a screen reader.
// Those are checked by test/e2e/focus-live.test.js (not run where it was written) and docs/QA-SCREEN-READER.md (by hand).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const a = html.indexOf('/*CORE*/'), b = html.indexOf('/*ENDCORE*/');
const ctx = createContext({});
runInContext(html.slice(a + 8, b) + '\n;globalThis.__C__ = {viewKey,announceText,persistText};', ctx);
const { viewKey, announceText } = ctx.__C__;

describe('viewKey', () => {
  const base = { n: 'lib', cid: null, tab: 'read', sid: null, q: '', f: '', res: null, imp: null, run: null, hp: '' };
  it('changes when the screen changes', () => {
    const keys = ['lib', 'imp', 'exp', 'bk', 'hist', 'ach', 'help', 'course'].map(n => viewKey({ ...base, n }));
    assert.equal(new Set(keys).size, keys.length);
  });
  it('changes between two different courses, a quiz, and its results', () => {
    const c1 = viewKey({ ...base, n: 'course', cid: 'a' }), c2 = viewKey({ ...base, n: 'course', cid: 'b' });
    assert.notEqual(c1, c2);
    const run = viewKey({ ...base, n: 'course', cid: 'a', run: { qs: [] } });
    const res = viewKey({ ...base, n: 'course', cid: 'a', res: { got: 1 } });
    assert.equal(new Set([c1, run, res]).size, 3);
  });
  it('does NOT change for redraws inside a screen: typing, tabs, modules, help topics, import kind', () => {
    const k = viewKey({ ...base, n: 'course', cid: 'a' });
    for (const d of [{ q: 'abc' }, { tab: 'test' }, { sid: 's3' }, { f: 'x' }, { fi: 3 }]) assert.equal(viewKey({ ...base, n: 'course', cid: 'a', ...d }), k);
    assert.equal(viewKey({ ...base, n: 'help', hp: 'a' }), viewKey({ ...base, n: 'help', hp: 'b' }));
    assert.equal(viewKey({ ...base, n: 'imp', ik: 'course' }), viewKey({ ...base, n: 'imp', ik: 'backup' }));
  });
  it('a course id does not split other screens', () => {
    assert.equal(viewKey({ ...base, n: 'lib', cid: 'a' }), viewKey({ ...base, n: 'lib', cid: 'b' }));
  });
  it('never throws', () => { assert.equal(typeof viewKey(undefined), 'string'); assert.equal(typeof viewKey(null), 'string'); });
});

describe('announceText', () => {
  it('nothing for no message, or something that is not a message object', () => {
    for (const k of ['bkmsg', 'bkdone', 'imp']) for (const o of [null, undefined, 'x', 5, []]) assert.equal(announceText(k, o), '');
    assert.equal(announceText('bkmsg', {}), '');
    assert.equal(announceText('imp', {}), '');
    assert.equal(announceText('nope', { t: 'x' }), '');
  });
  it('storage answer (T1.10): the same sentence the screen shows, for every state', () => {
    for (const st of ['granted', 'already', 'denied', 'unsupported', 'error']) assert.equal(announceText('permsg', { state: st }), ctx.__C__.persistText(st));
    assert.match(announceText('permsg', { state: 'already' }), /not a backup/);
    assert.equal(announceText('permsg', {}), '');
  });
  it('backup message: its own text', () => {
    assert.equal(announceText('bkmsg', { ok: true, t: 'Backup file x prepared.' }), 'Backup file x prepared.');
    assert.equal(announceText('bkmsg', { ok: false }), '');
  });
  it('restore finished: summary lines, and a warning when it could not be saved', () => {
    assert.equal(announceText('bkdone', { ok: true, lines: ['1 profile added.', '2 courses added.'], saved: true }), 'Restore finished. 1 profile added. 2 courses added.');
    assert.match(announceText('bkdone', { ok: true, lines: [], saved: false }), /could not be saved in this browser/);
  });
  it('restore refused: the reason and that nothing changed', () => {
    const t = announceText('bkdone', { ok: false, err: 'Replace needs a full backup.' });
    assert.match(t, /^Restore did not run\. Replace needs a full backup\./); assert.match(t, /Nothing was changed/);
  });
  it('import check: unreadable file', () => {
    assert.match(announceText('imp', { name: 'a.md', kind: 'course', bad: 'boom' }), /a\.md: this file could not be read\. boom/);
  });
  it('import check: course with problems, with warnings, clean', () => {
    const mk = (errors, warns) => ({ name: 'c.md', kind: 'course', r: { rep: { errors, warns, info: [] } } });
    assert.match(announceText('imp', mk(['x'], [])), /1 problem blocks the import/);
    assert.match(announceText('imp', mk(['x', 'y'], [])), /2 problems block the import/);
    assert.match(announceText('imp', mk([], ['w'])), /ready to import, with 1 warning\./);
    assert.match(announceText('imp', mk([], ['w', 'v'])), /with 2 warnings\./);
    assert.equal(announceText('imp', mk([], [])), 'Check result for c.md: ready to import.');
  });
  it('import check: backup file ok or refused', () => {
    assert.match(announceText('imp', { name: 'b.json', kind: 'backup', r: { ok: true } }), /the backup can be restored/);
    assert.match(announceText('imp', { name: 'b.json', kind: 'backup', r: { ok: false, err: 'Not a backup.' } }), /Not a backup\. Nothing was changed on this device/);
  });
  it('never throws on odd shapes', () => {
    for (const o of [{ kind: 'course', r: { rep: { errors: 'x', warns: null } } }, { kind: 'backup', r: null }, { kind: 'course', r: null }, { name: 5 }]) assert.equal(typeof announceText('imp', o), 'string');
  });
});
