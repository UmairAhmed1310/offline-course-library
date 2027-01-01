// PKG-18 (review sampling only): which courses of a wave an expert must review, and whether that has happened.
// Contract olib-review-sample/1, docs/REVIEW-WORKFLOW.md section 11. Uses the records of tools/course-review.mjs.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AREAS, readCourse, courseProblems } from './course-review.mjs';

export const CONTRACT = 'olib-review-sample/1';
export const MIN_PERCENT = 10;
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const isText = v => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= 80 && !/[\p{Cc}]/u.test(v);
const rank = (seed, wave, id) => createHash('sha256').update(`${seed}\n${wave}\n${id}`).digest('hex');

/** The same wave, seed and courses always give the same sample, in any input order. */
export function makePlan(ids, { wave, seed, percent = MIN_PERCENT } = {}) {
  if (!isText(wave) || !isText(seed)) throw new Error('give a wave name and a seed (one line each)');
  if (!Number.isInteger(percent) || percent < MIN_PERCENT || percent > 100) throw new Error(`percent must be a whole number from ${MIN_PERCENT} to 100`);
  if (!Array.isArray(ids) || !ids.length || !ids.every(i => typeof i === 'string' && ID.test(i))) throw new Error('every course id must look like my-course-id');
  if (new Set(ids).size !== ids.length) throw new Error('a course id is listed twice');
  const courses = [...ids].sort();
  const size = Math.ceil(courses.length * percent / 100);
  const sample = [...courses].sort((a, b) => rank(seed, wave, a) < rank(seed, wave, b) ? -1 : 1).slice(0, size).sort();
  return { contract: CONTRACT, wave, seed, percent, courses, sample };
}

/** A plan edited by hand (for example a hard course swapped out of the sample) is refused. */
export function planIsSound(plan) {
  try {
    return JSON.stringify(makePlan(plan.courses, plan)) === JSON.stringify(plan);
  } catch { return false; }
}

/** find(id) gives {record, course}, or null when there is no record. */
export function sampleStatus(plan, find) {
  if (!planIsSound(plan)) throw new Error('the plan file does not match its own seed and course list');
  const by = { reviewed: [], rejected: [], open: [], unusable: [] };
  const failed = Object.fromEntries(AREAS.map(a => [a, 0]));
  for (const id of plan.sample) {
    let found;
    try { found = find(id); } catch { by.unusable.push(id); continue; }
    if (!found) { by.open.push(id); continue; }
    const { record, course } = found;
    // A record for another course, an older version or changed files does not count.
    if (courseProblems(record, course).length || record.course_id !== id) { by.unusable.push(id); continue; }
    for (const a of AREAS) if (record.checklist[a]?.result === 'fail') failed[a]++;
    by[record.state === 'reviewed' || record.state === 'rejected' ? record.state : 'open'].push(id);
  }
  const complete = !by.open.length && !by.unusable.length;
  return { wave: plan.wave, courses: plan.courses.length, sampled: plan.sample.length, ...by, failed, complete,
    clean: complete && !by.rejected.length };
}

const HELP = `node tools/review-sample.mjs
  pick  <plan.json> <ids.txt> --wave <name> --seed <text> [--percent 10]    one course id per line; never overwrites
  check <plan.json> <records-folder> <courses-folder>
        records are <id>.json; courses are a folder <id>/ or a file <id>.md
        exit 0 only when every sampled course is reviewed and none is rejected`;

export function run(argv, log = console.log) {
  const flags = {}, a = [];
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { a.push(argv[i]); continue; }
    const k = argv[i].slice(2);
    if (!['wave', 'seed', 'percent'].includes(k) || argv[i + 1] === undefined) { log(HELP); return 2; }
    flags[k] = argv[++i];
  }
  const [cmd, ...rest] = a;
  try {
    if (cmd === 'pick' && rest.length === 2) {
      const ids = readFileSync(rest[1], 'utf8').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const plan = makePlan(ids, { ...flags, percent: flags.percent === undefined ? MIN_PERCENT : Number(flags.percent) });
      writeFileSync(rest[0], JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' });
      log(`${plan.sample.length} of ${plan.courses.length} courses to review:\n${plan.sample.join('\n')}`);
      return 0;
    }
    if (cmd === 'check' && rest.length === 3) {
      const [planFile, records, courses] = rest;
      const s = sampleStatus(JSON.parse(readFileSync(planFile, 'utf8')), id => {
        const rec = join(records, `${id}.json`);
        if (!existsSync(rec)) return null;
        const dir = join(courses, id);
        return { record: JSON.parse(readFileSync(rec, 'utf8')), course: readCourse(existsSync(dir) ? dir : `${dir}.md`) };
      });
      log(JSON.stringify(s, null, 2));
      return s.clean ? 0 : 1;
    }
    log(HELP); return 2;
  } catch (e) { log(`refused: ${e.message}`); return 1; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = run(process.argv.slice(2));
