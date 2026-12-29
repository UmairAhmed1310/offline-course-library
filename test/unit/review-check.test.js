// CFG-10: weekly productisation review log.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkLog, main, OUTCOMES } from '../../tools/review-check.mjs';

const T = '2026-12-28';
const req = x => ({ request: 'r1', received: '2026-12-21', outcome: 'setting', reviewedOn: T, backlog: '', fork: false, ...x });
const log = (...requests) => ({ schema: 'olib-review/1', requests });
const codes = x => checkLog(log(req(x)), T).problems.map(p => p.code);

describe('CFG-10: review log', () => {
  it('passes a reviewed log and an empty one', () => {
    assert.deepEqual(checkLog(log(req()), T), { ok: true, problems: [] });
    assert.equal(checkLog(log(), T).ok, true);
  });
  it('a request has 7 days to be reviewed', () => {
    const open = { outcome: '', reviewedOn: '' };
    assert.deepEqual(codes({ ...open, received: '2026-12-21' }), []);
    assert.deepEqual(codes({ ...open, received: '2026-12-20' }), ['review_overdue']);
  });
  it('flags forks, reusable work outside the backlog and half-filled reviews', () => {
    assert.deepEqual(codes({ fork: true }), ['unauthorised_fork']);
    assert.deepEqual(codes({ outcome: 'reusable' }), ['not_in_backlog']);
    assert.deepEqual(codes({ outcome: 'reusable', backlog: 'ISSUE-1' }), []);
    for (const x of [{ outcome: '' }, { reviewedOn: '' }]) assert.deepEqual(codes(x), ['outcome_and_date_go_together']);
  });
  it('refuses impossible dates, names, unknown fields and duplicates', () => {
    for (const x of [{ received: '2026-12-29', outcome: '', reviewedOn: '' }, { reviewedOn: '2026-12-29' }, { reviewedOn: '2026-12-20' }]) assert.ok(codes(x).includes('bad_date'));
    for (const x of [{ received: '2026-02-30' }, { request: 'A Person' }, { outcome: 'maybe' }, { fork: 'no' }, { note: 'x' }]) assert.deepEqual(codes(x), ['bad_entry']);
    assert.deepEqual(checkLog(log(req(), req()), T).problems, [{ request: 'r1', code: 'duplicate' }]);
    for (const l of [null, {}, { ...log(), schema: 'olib-review/2' }, { ...log(), x: 1 }]) assert.equal(checkLog(l, T).problems[0].code, 'bad_log');
    assert.equal(checkLog(log(), 'today').problems[0].code, 'bad_today');
  });
  it('the command exit code follows the result', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'rv-')), 'l.json'), quiet = () => {};
    writeFileSync(f, JSON.stringify(log(req())));
    assert.equal(main([f], quiet, T), 0);
    writeFileSync(f, JSON.stringify(log(req({ fork: true }))));
    assert.equal(main([f], quiet, T), 1);
    assert.equal(main([f + 'x'], quiet, T), 1);
  });
  it('the document names every outcome', () => {
    const doc = readFileSync(new URL('../../docs/PRODUCTISATION-REVIEW.md', import.meta.url), 'utf8');
    for (const o of OUTCOMES) assert.ok(doc.includes('`' + o + '`'), o);
  });
});
