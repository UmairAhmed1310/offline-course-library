// PKG-16 preparation: checks usability session records and drafts the numbers for docs/PILOT-REPORT.md.
// Command: node tools/usability-report.mjs <sessions.json> [out.md]   (contract olib-usability-sessions/1, docs/USABILITY-SESSION-KIT.md)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const CONTRACT = 'olib-usability-sessions/1';
export const NEED_LEARNERS = 5, NEED_COURSES = 3;
export const OUTCOMES = ['unaided', 'helped', 'not-finished'];
const DEVICES = ['phone', 'tablet', 'computer'];
const STEPS = ['import', 'start', 'lesson', 'activity', 'quiz', 'offline', 'other'];
export const SEVERITIES = ['blocked', 'slowed', 'minor'];

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const only = (o, keys) => Object.keys(o).every(k => keys.includes(k));
const isDate = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const isLine = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 300 && !/[\p{Cc}|<>]/u.test(v);

/** Every reason the file cannot be used. Empty means it is well formed. */
export function problemsIn(data) {
  if (!isObj(data) || data.contract !== CONTRACT || !Array.isArray(data.sessions) || !only(data, ['contract', 'sessions']))
    return [`the file must be {"contract":"${CONTRACT}","sessions":[...]}`];
  const out = [], seen = new Set();
  data.sessions.forEach((s, i) => {
    const bad = why => out.push(`session ${i + 1}: ${why}`);
    if (!isObj(s) || !only(s, ['learner', 'date', 'device', 'consent', 'offline_checked', 'courses', 'problems'])) return bad('not a session, or has a field that is not allowed');
    if (!/^P\d{2,3}$/.test(s.learner)) bad('learner must be a code such as P01, never a name');
    if (!isDate(s.date)) bad('date must be YYYY-MM-DD');
    if (!DEVICES.includes(s.device)) bad(`device must be one of ${DEVICES.join(', ')}`);
    if (s.consent !== true) bad('consent is not recorded: remove this session or record consent');
    if (typeof s.offline_checked !== 'boolean') bad('offline_checked must be true or false');
    if (!Array.isArray(s.courses) || !s.courses.length) bad('list at least one course');
    else for (const c of s.courses) {
      if (!isObj(c) || !only(c, ['course_id', 'module1', 'minutes']) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(c.course_id) || !OUTCOMES.includes(c.module1)) { bad('each course needs course_id and module1'); continue; }
      if (c.minutes !== null && !(Number.isFinite(c.minutes) && c.minutes > 0 && c.minutes <= 600)) bad('minutes must be a number from 1 to 600, or null if not timed');
      const key = `${s.learner} ${c.course_id}`;
      if (seen.has(key)) bad(`${s.learner} already has a result for ${c.course_id}`);
      seen.add(key);
    }
    if (!Array.isArray(s.problems)) bad('problems must be a list (it may be empty)');
    else for (const p of s.problems)
      if (!isObj(p) || !only(p, ['step', 'severity', 'what']) || !STEPS.includes(p.step) || !SEVERITIES.includes(p.severity) || !isLine(p.what))
        bad(`each problem needs step (${STEPS.join(', ')}), severity (${SEVERITIES.join(', ')}) and a one-line "what"`);
  });
  return out;
}

const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return !s.length ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** The figures. Call only on a file with no problems. */
export function summarise(data) {
  const learners = new Set(data.sessions.map(s => s.learner));
  const courses = new Map();
  for (const s of data.sessions) for (const c of s.courses) {
    const x = courses.get(c.course_id) || { course_id: c.course_id, tried: 0, unaided: 0, helped: 0, 'not-finished': 0, times: [] };
    x.tried++; x[c.module1]++;
    if (c.module1 === 'unaided' && c.minutes !== null) x.times.push(c.minutes);
    courses.set(c.course_id, x);
  }
  const rows = [...courses.values()].sort((a, b) => a.course_id.localeCompare(b.course_id))
    .map(({ times, ...x }) => ({ ...x, timed: times.length, median_minutes: median(times) }));
  const problems = data.sessions.flatMap(s => s.problems)
    .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  const unaidedCourses = rows.filter(r => r.unaided > 0).length;
  const offline = new Set(data.sessions.filter(s => s.offline_checked && s.device === 'phone').map(s => s.learner)).size;
  return { learners: learners.size, courses: rows, problems, unaidedCourses, offlineOnPhone: offline,
    met: learners.size >= NEED_LEARNERS && unaidedCourses >= NEED_COURSES };
}

export function markdown(s) {
  return [
    '# Pilot report: Stage A usability (draft from session records)', '',
    `Learners: ${s.learners} (the plan asks for at least ${NEED_LEARNERS}).`,
    `Courses where Module 1 was finished without help by at least one learner: ${s.unaidedCourses} (at least ${NEED_COURSES} needed).`,
    `Learners who checked offline use on a phone: ${s.offlineOnPhone}.`,
    `**These two session targets are ${s.met ? 'met' : 'NOT met'}.** This does not close T7.16.`, '',
    '| Course | Tried | Unaided | Helped | Not finished | Median minutes, unaided (n timed) |', '|---|---|---|---|---|---|',
    ...s.courses.map(c => `| ${c.course_id} | ${c.tried} | ${c.unaided} | ${c.helped} | ${c['not-finished']} | ${c.median_minutes === null ? 'not timed' : c.median_minutes} (${c.timed}) |`),
    '', `## Problems seen (${s.problems.length})`, '',
    ...(s.problems.length ? s.problems.map(p => `- ${p.severity}, ${p.step}: ${p.what}`) : ['None recorded.']),
    '', '## To be written by the pilot lead', '',
    '- Time to produce each course, and the share of it that had to be reworked.',
    '- Review state of each course used, and who to ask about it (role only).',
    '- What will be changed before Stage B.', '',
    '## Limits', '',
    'A few volunteers, observed by a facilitator. These figures show problems learners met; they do not show that anyone learned more. Read the problem lines for names before sharing.', '',
  ].join('\n');
}

export function run(argv, log = console.log) {
  if (argv.length < 1 || argv.length > 2) { log('node tools/usability-report.mjs <sessions.json> [out.md]'); return 2; }
  let data;
  try { data = JSON.parse(readFileSync(argv[0], 'utf8')); } catch (e) { log(`cannot read: ${e.message}`); return 1; }
  const bad = problemsIn(data);
  if (bad.length) { bad.forEach(b => log(b)); return 1; }
  const text = markdown(summarise(data));
  if (!argv[1]) log(text);
  else try { writeFileSync(argv[1], text, { flag: 'wx' }); log('report draft written'); }
  catch (e) { log(`not written (it never overwrites): ${e.message}`); return 1; }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = run(process.argv.slice(2));
