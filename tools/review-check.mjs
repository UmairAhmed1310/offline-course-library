// CFG-10: checks the private weekly review log (docs/PRODUCTISATION-REVIEW.md), contract olib-review/1.
// Usage: node tools/review-check.mjs <log.json>   (exit 0 only if nothing needs attention)
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const CONTRACT = 'olib-review/1';
export const OUTCOMES = Object.freeze(['setting', 'reusable', 'customer-owned', 'declined', 'deferred']);
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const REF = v => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._\/#:-]{0,119}$/.test(v);
const DATE = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const KEYS = { request: REF, received: DATE, outcome: v => v === '' || OUTCOMES.includes(v), reviewedOn: v => v === '' || DATE(v),
  backlog: v => v === '' || REF(v), fork: v => typeof v === 'boolean' };

/** Returns { ok, problems: [{ request, code }] }. today is YYYY-MM-DD. */
export function checkLog(log, today) {
  const bad = code => ({ ok: false, problems: [{ request: '', code }] });
  if (!DATE(today)) return bad('bad_today');
  if (!isObj(log) || log.schema !== CONTRACT || Object.keys(log).sort().join() !== 'requests,schema' || !Array.isArray(log.requests)) return bad('bad_log');
  const problems = [], seen = new Set();
  log.requests.forEach((r, i) => {
    const valid = isObj(r) && Object.keys(r).sort().join() === Object.keys(KEYS).sort().join() && Object.entries(KEYS).every(([k, ok]) => ok(r[k]));
    if (!valid) return problems.push({ request: `#${i + 1}`, code: 'bad_entry' });
    const add = code => problems.push({ request: r.request, code });
    if (seen.has(r.request)) add('duplicate');
    seen.add(r.request);
    if (r.fork) add('unauthorised_fork'); // there is no authorised kind
    if (r.received > today || r.reviewedOn > today || (r.reviewedOn && r.reviewedOn < r.received)) add('bad_date');
    if (!r.outcome !== !r.reviewedOn) add('outcome_and_date_go_together');
    else if (!r.outcome && Date.parse(today) - Date.parse(r.received) > 7 * 86400000) add('review_overdue');
    if (r.outcome === 'reusable' && !r.backlog) add('not_in_backlog');
  });
  return { ok: problems.length === 0, problems };
}

export function main([file], out = console.log, today = new Date().toISOString().slice(0, 10)) {
  let result;
  try { result = checkLog(JSON.parse(readFileSync(file, 'utf8')), today); } catch { result = { ok: false, problems: [{ request: '', code: 'cannot_read_file' }] }; }
  out(JSON.stringify(result, null, 2));
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
