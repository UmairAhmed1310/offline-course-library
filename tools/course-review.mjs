// PKG-19: course review records, contract olib-course-review/1 (docs/REVIEW-WORKFLOW.md section 10).
// It records what a person decided and ties it to the exact course files. It cannot check that the person is an expert.
// Command: node tools/course-review.mjs <new|set|move|check|stamp|status> ...   (no arguments prints the help)
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, lstatSync, copyFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CONTRACT = 'olib-course-review/1';
export const STATES = Object.freeze(['not-reviewed', 'in-review', 'reviewed', 'rejected']);
export const AREAS = Object.freeze(['accuracy', 'sources', 'item-quality', 'accessibility', 'safety']);
const NEVER_NA = ['accuracy', 'safety'];
const RESULTS = ['pass', 'fail', 'na'];
// from -> to -> roles that may make the move
const MOVES = Object.freeze({
  'not-reviewed': { 'in-review': ['reviewer', 'coordinator'] },
  'in-review': { reviewed: ['reviewer'], rejected: ['reviewer'], 'not-reviewed': ['reviewer', 'coordinator'] },
  rejected: { 'not-reviewed': ['coordinator'] },
  reviewed: { 'in-review': ['reviewer', 'coordinator'] },
});
const STAMPED = ['review_status', 'reviewed_by', 'reviewed_on'];
const BLANKED = [...STAMPED, 'signature', 'content_hash'];

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isDate = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const isText = (v, max) => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= max && !/[\p{Cc}|]/u.test(v);
// Same rule as the app (provClean): a name needs a letter and is not a placeholder.
const isName = v => isText(v, 120) && /\p{L}/u.test(v) && !/^(none|n\/a|tbd|unknown)$/i.test(v) && !/`|\s\s/.test(v);
const sha = b => createHash('sha256').update(b).digest('hex');

/** Calls edit(field, line) on each row of the course metadata table, and returns the text with its answers. */
function mapMetadata(text, edit) {
  const lines = text.split('\n');
  const start = lines.findIndex(l => /^## Library Data/.test(l));
  if (start < 0) throw new Error('course.md has no "## Library Data" section');
  for (let i = start + 1; i < lines.length; i++) {
    if (!lines[i].trim().startsWith('|')) continue;
    const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    if (cells[0] === 'ID' && cells[1] === 'Kind') break; // the metadata table is over
    lines[i] = edit(cells[0], lines[i], cells[1] || '');
  }
  return lines.join('\n');
}
const clean = text => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

export function readMetadata(text) {
  const md = {};
  mapMetadata(clean(text), (k, line, v) => { if (!has(md, k)) md[k] = v.replace(/^`(.*)`$/, '$1'); return line; });
  return md;
}
/** course.md as hashed: line endings normalised and the review fields emptied, so stamping does not count as a change. */
export function hashableCourse(text) {
  return mapMetadata(clean(text), (k, line) => BLANKED.includes(k) ? `| ${k} |  |` : line);
}

function walk(dir, rel, out) {
  for (const name of readdirSync(join(dir, rel)).sort()) {
    const path = rel ? `${rel}/${name}` : name;
    const st = lstatSync(join(dir, path));
    if (st.isSymbolicLink()) throw new Error(`links are not allowed in a course: ${path}`);
    if (st.isDirectory()) walk(dir, path, out); else out.push(path);
  }
  return out;
}
/** A course is one course.md file, or a package folder (then every file in it counts). */
export function readCourse(path) {
  const dir = lstatSync(path).isDirectory();
  const text = readFileSync(dir ? join(path, 'course.md') : path, 'utf8');
  const md = readMetadata(text);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(md.course_id || '')) throw new Error('course_id is missing or malformed');
  if (!/^\d+\.\d+$/.test(md.course_version || '')) throw new Error('course_version must look like 1.0');
  let hash;
  if (!dir) hash = sha(hashableCourse(text));
  else hash = sha(walk(path, '', []).map(f =>
    `${sha(f === 'course.md' ? hashableCourse(text) : readFileSync(join(path, f)))}  ${f}\n`).join(''));
  return { text, id: md.course_id, version: md.course_version, hash };
}

export function newRecord(course) {
  return { contract: CONTRACT, course_id: course.id, course_version: course.version, content_sha256: course.hash,
    state: 'not-reviewed', checklist: {}, history: [] };
}

/** Why this record cannot be trusted as written. Empty means it is well formed. */
export function recordProblems(r) {
  if (!isObj(r)) return ['not_a_record'];
  const out = [];
  const known = ['contract', 'course_id', 'course_version', 'content_sha256', 'state', 'checklist', 'history', 'reviewer', 'reviewed_on', 'rejection_reason'];
  if (Object.keys(r).some(k => !known.includes(k))) out.push('unknown_field');
  if (r.contract !== CONTRACT) out.push('bad_contract');
  if (typeof r.course_id !== 'string' || !r.course_id) out.push('bad_course_id');
  if (typeof r.course_version !== 'string' || !/^\d+\.\d+$/.test(r.course_version)) out.push('bad_course_version');
  if (typeof r.content_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(r.content_sha256)) out.push('bad_content_sha256');
  if (!STATES.includes(r.state)) out.push('bad_state');
  if (!isObj(r.checklist) || Object.entries(r.checklist).some(([k, v]) => !AREAS.includes(k) || itemProblem(k, v))) out.push('bad_checklist');
  // The history must lead, by allowed moves only, to the stated state.
  let state = 'not-reviewed';
  if (!Array.isArray(r.history)) out.push('bad_history');
  else for (const h of r.history) {
    if (!isObj(h) || h.from !== state || !isDate(h.date) || !has(MOVES[state], h.to) || !MOVES[state][h.to].includes(h.role)) { out.push('bad_history'); break; }
    state = h.to;
  }
  if (!out.includes('bad_history') && state !== r.state) out.push('state_without_history');
  if (out.length) return out;
  if (r.state === 'reviewed') {
    if (!isName(r.reviewer)) out.push('needs_reviewer');
    if (!isDate(r.reviewed_on)) out.push('needs_reviewed_on');
    out.push(...passProblems(r.checklist));
  }
  if (r.state === 'rejected') {
    if (!isText(r.rejection_reason, 500)) out.push('needs_rejection_reason');
    if (!Object.values(r.checklist).some(v => v.result === 'fail')) out.push('needs_failed_item');
  }
  return out;
}
function itemProblem(area, v) {
  if (!isObj(v) || !RESULTS.includes(v.result)) return 'result must be pass, fail or na';
  if (Object.keys(v).some(k => k !== 'result' && k !== 'note')) return 'unknown field';
  if (v.note !== undefined && !isText(v.note, 500)) return 'note must be one line, at most 500 characters';
  if (v.result === 'fail' && v.note === undefined) return 'a fail needs a note';
  if (v.result === 'na' && NEVER_NA.includes(area)) return `${area} always applies`;
  return '';
}
function passProblems(checklist) {
  return AREAS.filter(a => !checklist[a] || checklist[a].result === 'fail').map(a => `not_passed_${a}`);
}

const fail = why => { throw new Error(why); };
const must = r => { const p = recordProblems(r); if (p.length) fail(`record is not valid: ${p.join(', ')}`); };

export function setItem(record, course, area, result, note) {
  must(record);
  if (record.state !== 'in-review') fail('the checklist can only be filled while the course is in-review');
  if (course.id !== record.course_id || course.version !== record.course_version || course.hash !== record.content_sha256)
    fail('the course files changed since the review started: move it to not-reviewed and start again');
  if (!AREAS.includes(area)) fail(`unknown area: ${area}. Areas: ${AREAS.join(', ')}`);
  const item = note === undefined ? { result } : { result, note };
  const why = itemProblem(area, item);
  if (why) fail(why);
  return { ...record, checklist: { ...record.checklist, [area]: item } };
}

export function move(record, course, to, { role, date, reviewer, reason } = {}) {
  must(record);
  const from = record.state;
  if (!has(MOVES[from], to)) fail(`not allowed: ${from} to ${to}`);
  if (!MOVES[from][to].includes(role)) fail(`only ${MOVES[from][to].join(' or ')} may move ${from} to ${to}`);
  if (!isDate(date)) fail('date must be YYYY-MM-DD');
  const last = record.history.at(-1);
  if (last && date < last.date) fail(`date is before the last move (${last.date})`);
  if (course.id !== record.course_id) fail('this record is for another course');
  const changed = course.hash !== record.content_sha256 || course.version !== record.course_version;
  const next = { ...record, state: to, history: [...record.history, { from, to, date, role }] };
  delete next.reviewer; delete next.reviewed_on; delete next.rejection_reason;
  if (to === 'reviewed' || to === 'rejected') {
    if (changed) fail('the course files changed during the review: move it to not-reviewed and start again');
  }
  if (to === 'reviewed') {
    const open = passProblems(record.checklist);
    if (open.length) fail(`checklist is not complete: ${open.join(', ')}`);
    if (!isName(reviewer)) fail('a reviewed course needs the reviewer’s name (--reviewer)');
    Object.assign(next, { reviewer, reviewed_on: date });
  }
  if (to === 'rejected') {
    if (!isText(reason, 500)) fail('a rejection needs a one-line reason (--reason)');
    if (!Object.values(record.checklist).some(v => v.result === 'fail')) fail('record the failed checklist item first');
    next.rejection_reason = reason;
  }
  if (from === 'rejected' && course.version === record.course_version) fail('a rejected course needs a new course_version first');
  if (to === 'in-review' || to === 'not-reviewed') {
    // A new round: it starts empty and is tied to the files as they are now.
    Object.assign(next, { checklist: {}, content_sha256: course.hash, course_version: course.version });
    if (from === 'reviewed' && changed && course.version === record.course_version) fail('the course changed: give it a new course_version first');
  }
  return next;
}

/** Problems that stop this record from applying to these files. */
export function courseProblems(record, course) {
  const out = recordProblems(record);
  if (out.length) return out;
  if (course.id !== record.course_id) out.push('other_course');
  if (course.version !== record.course_version) out.push('other_version');
  if (course.hash !== record.content_sha256) out.push('content_changed');
  return out;
}

/** course.md with the review fields written from the record. Refused if the record does not apply to the files. */
export function stamp(record, course) {
  const problems = courseProblems(record, course);
  if (problems.length) fail(`not stamped: ${problems.join(', ')}`);
  const values = { review_status: record.state, reviewed_by: record.reviewer || '', reviewed_on: record.reviewed_on || '' };
  const seen = [];
  const bom = course.text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const out = mapMetadata(course.text.replace(/^\uFEFF/, ''), (k, line) => {
    if (!STAMPED.includes(k)) return line;
    seen.push(k);
    return `| ${k} | ${values[k]} |${line.endsWith('\r') ? '\r' : ''}`;
  });
  if (seen.sort().join() !== [...STAMPED].sort().join()) fail('course.md must have each of review_status, reviewed_by, reviewed_on once');
  return bom + out;
}

/** Counts and rejection reasons over many records. Invalid records are listed, never counted as reviewed. */
export function summary(records) {
  const counts = Object.fromEntries(STATES.map(s => [s, 0]));
  const rejected = [], invalid = [];
  for (const { name, record } of records) {
    if (recordProblems(record).length) { invalid.push(name); continue; }
    counts[record.state]++;
    if (record.state === 'rejected') rejected.push({ course_id: record.course_id, course_version: record.course_version, reason: record.rejection_reason });
  }
  return { counts, rejected, invalid };
}

const HELP = `node tools/course-review.mjs
  new    <course> <record.json>                         start a record (never overwrites)
  set    <record.json> <course> <area> <pass|fail|na> [note]
  move   <record.json> <course> <state> --role <reviewer|coordinator> [--date YYYY-MM-DD] [--reviewer "Name"] [--reason "Why"]
  check  <record.json> <course>                         exit 0 only if the record applies to these files
  stamp  <record.json> <course> <out-course.md>         write review fields to a NEW file
  status <record.json>...                               counts and rejection reasons
<course> is a course.md file or a package folder. Areas: ${AREAS.join(', ')}`;

export function run(argv, log = console.log) {
  const flags = {}, a = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      if (!['role', 'date', 'reviewer', 'reason'].includes(k) || argv[i + 1] === undefined) { log(HELP); return 2; }
      flags[k] = argv[++i];
    } else a.push(argv[i]);
  }
  const [cmd, ...rest] = a;
  const load = p => JSON.parse(readFileSync(p, 'utf8'));
  // Keep the old record as .bak, then replace the file in one step.
  const save = (p, r) => { copyFileSync(p, `${p}.bak`); writeFileSync(`${p}.tmp`, JSON.stringify(r, null, 2) + '\n'); renameSync(`${p}.tmp`, p); };
  try {
    if (cmd === 'new' && rest.length === 2) {
      writeFileSync(rest[1], JSON.stringify(newRecord(readCourse(rest[0])), null, 2) + '\n', { flag: 'wx' });
      log('record created: not-reviewed');
    } else if (cmd === 'set' && (rest.length === 4 || rest.length === 5)) {
      const [rec, course, area, result, note] = rest;
      save(rec, setItem(load(rec), readCourse(course), area, result, note));
      log(`${area}: ${result}`);
    } else if (cmd === 'move' && rest.length === 3) {
      const [rec, course, to] = rest;
      save(rec, move(load(rec), readCourse(course), to, { date: new Date().toISOString().slice(0, 10), ...flags }));
      log(`state: ${to}`);
    } else if (cmd === 'check' && rest.length === 2) {
      const r = load(rest[0]);
      const p = courseProblems(r, readCourse(rest[1]));
      if (p.length) { log(`does not apply: ${p.join(', ')}`); return 1; }
      log(`applies: ${r.state}`);
    } else if (cmd === 'stamp' && rest.length === 3) {
      writeFileSync(rest[2], stamp(load(rest[0]), readCourse(rest[1])), { flag: 'wx' });
      log('stamped copy written');
    } else if (cmd === 'status' && rest.length) {
      const s = summary(rest.map(name => { try { return { name, record: load(name) }; } catch { return { name, record: null }; } }));
      log(JSON.stringify(s, null, 2));
      return s.invalid.length ? 1 : 0;
    } else { log(HELP); return 2; }
    return 0;
  } catch (e) { log(`refused: ${e.message}`); return 1; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = run(process.argv.slice(2));
