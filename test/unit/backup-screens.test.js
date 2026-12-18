// T1.9b: the pure helpers behind the backup screens (CORE block): bkFileName, backupNoticeText, restoreSummary.
//
// What this covers: the file names, the reminder sentences and the restore report lines.
// What it does NOT cover: the screens, the download, the file input, the safety copy download and storage writes.
// Those are covered by test/e2e/backup-screens.test.js (Playwright; not run in the sandbox where it was written).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const repoRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = readFileSync(join(repoRoot, 'index.html'), 'utf8');
const a = html.indexOf('/*CORE*/'), b = html.indexOf('/*ENDCORE*/');
assert.ok(a !== -1 && b !== -1, 'CORE markers not found');
const ctx = createContext({});
runInContext(html.slice(a + 8, b) + '\n;globalThis.__C__ = {bkFileName,backupNoticeText,restoreSummary,backupNotice};', ctx);
const { bkFileName, backupNoticeText, restoreSummary, backupNotice } = ctx.__C__;
const DAY = 864e5;

describe('bkFileName', () => {
  it('stamps the file with the UTC date and time', () => {
    const t = Date.UTC(2026, 11, 18, 9, 5);
    assert.equal(bkFileName('backup', t), 'olib-backup-2026-12-18-0905.json');
    assert.equal(bkFileName('safety', t), 'olib-safety-copy-2026-12-18-0905.json');
  });
  it('two backups a minute apart get different names', () => {
    const t = Date.UTC(2026, 0, 2, 3, 4);
    assert.notEqual(bkFileName('backup', t), bkFileName('backup', t + 60000));
  });
  it('never throws on a bad time', () => {
    assert.match(bkFileName('backup', undefined), /^olib-backup-1970-01-01-0000\.json$/);
    assert.match(bkFileName('backup', NaN), /^olib-backup-1970/);
  });
});

describe('backupNoticeText', () => {
  const prog = n => ({ p1: { c1: { done: Object.fromEntries(Array.from({ length: n }, (_, i) => ['m' + i, 1])), att: [] } } });
  it('says nothing when no notice is due', () => {
    assert.equal(backupNoticeText({ show: false, reason: '' }, null), '');
    assert.equal(backupNoticeText(null, null), '');
    assert.equal(backupNoticeText(undefined, undefined), '');
  });
  it('never backed up', () => {
    const nt = backupNotice(null, prog(3), 1e12, undefined);
    assert.match(backupNoticeText(nt, null), /not made a backup yet/);
  });
  it('an old backup, with singular and plural days', () => {
    const last = { t: 1e12, n: 3 };
    assert.match(backupNoticeText(backupNotice(last, prog(3), 1e12 + 14 * DAY, undefined), last), /last backup is 14 days old/);
    assert.match(backupNoticeText({ show: true, reason: 'age', days: 1, n: 3 }, last), /is 1 day old/);
  });
  it('new progress since the last backup', () => {
    const last = { t: 1e12, n: 3 };
    const nt = backupNotice(last, prog(13), 1e12 + DAY, undefined);
    assert.equal(nt.reason, 'progress');
    assert.match(backupNoticeText(nt, last), /10 new progress items since your last backup/);
    assert.match(backupNoticeText({ show: true, reason: 'progress', n: 4 }, last), /1 new progress item since/);
  });
  it('a negative difference never shows a negative number', () => {
    assert.match(backupNoticeText({ show: true, reason: 'progress', n: 2 }, { t: 1, n: 50 }), /0 new progress items/);
  });
  it('the 7-day rule applies when storage is known not to be persistent', () => {
    const last = { t: 1e12, n: 3 };
    assert.equal(backupNotice(last, prog(3), 1e12 + 8 * DAY, false).show, true);
    assert.equal(backupNotice(last, prog(3), 1e12 + 8 * DAY, undefined).show, false);
  });
});

describe('restoreSummary', () => {
  const rep = (o = {}) => ({ mode: 'merge', addedProfiles: 0, addedCourses: 0, keptCourses: 0, progressAdded: 0, progressReplaced: 0, progressKept: 0, addedCats: 0, addedRoads: 0, marked: 0, ...o });
  it('merge: states what was added, kept and replaced', () => {
    const L = restoreSummary(rep({ addedProfiles: 1, addedCourses: 2, keptCourses: 3, progressAdded: 4, progressReplaced: 1, progressKept: 5 }));
    assert.equal(L[0], '1 profile added.');
    assert.equal(L[1], '2 courses added; 3 already in your library and kept as they are.');
    assert.equal(L[2], 'Progress records: 4 added, 1 replaced by a record with more completed work, 5 kept as they were.');
    assert.equal(L.length, 3);
  });
  it('merge: categories and roadmaps only when something was added; marks only when there are some', () => {
    const L = restoreSummary(rep({ addedCats: 1, addedRoads: 2, marked: 1 }));
    assert.ok(L.includes('1 category and 2 roadmaps added.'));
    assert.ok(L.includes('1 module without questions marked as done, because a later module was already done.'));
  });
  it('replace: one line about everything being replaced', () => {
    const L = restoreSummary(rep({ mode: 'replace', addedProfiles: 2, addedCourses: 1 }));
    assert.equal(L[0], 'Everything on this device was replaced by the backup: 2 profiles and 1 course.');
    assert.equal(L.length, 1);
  });
  it('never throws on a missing or odd report', () => {
    assert.ok(Array.isArray(restoreSummary(undefined)));
    assert.ok(Array.isArray(restoreSummary(null)));
    assert.ok(Array.isArray(restoreSummary({ mode: 'merge', addedProfiles: 'x' })));
  });
});
