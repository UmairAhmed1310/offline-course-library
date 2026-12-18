// T7.1 (PKG-01): the diagnostic key is read from the "Answers:" line, and, for items that line does not cover,
// from the "| P | Ans | Domain |" table of section 0.6. The Answers line always wins.
// Same harness as core.test.js: run the /*CORE*/ block of index.html in a vm context.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = join(__dirname, '..', '..');
const indexHtml = readFileSync(join(repoRoot, 'index.html'), 'utf8');
const coreStart = indexHtml.indexOf('/*CORE*/');
const coreEnd = indexHtml.indexOf('/*ENDCORE*/');
assert.ok(coreStart !== -1 && coreEnd !== -1, 'CORE markers not found');
const ctx = createContext({});
runInContext(indexHtml.slice(coreStart + 8, coreEnd).trim() + '\n;globalThis.__CORE__ = {parseCourse,parseDiag,stripDiag};', ctx);
const { parseCourse, parseDiag } = ctx.__CORE__;

const arr = a => Array.from(a);
const ITEMS = [
  '**P1.** First question? A. one · B. two · C. three · D. four',
  '**P2.** Second question? A. one · B. two · C. three',
  '**P3.** Third question? A. one · B. two · C. three · D. four',
].join('\n\n');
const TABLE = (rows, head = '| P | Ans | Domain |') => [head, '| --- | --- | --- |', ...rows].join('\n');
const sec = body => `### 0.6 Diagnostic and review plan\n\n${ITEMS}\n\n${body}\n`;
const run = (body, nl = '\n') => {
  const notes = [];
  const d = parseDiag(sec(body).replace(/\n/g, nl), notes);
  return { d, notes: notes.map(n => ({ lvl: n.lvl, m: n.m })) };
};
const warns = r => r.notes.filter(n => n.lvl === 'warn').map(n => n.m);
const infos = r => r.notes.filter(n => n.lvl === 'info').map(n => n.m);
const keyOf = (d, id) => { const it = d.items.find(x => x.id === id); return it && arr(it.key); };
const domOf = (d, id) => { const it = d.items.find(x => x.id === id); return it && it.dom; };

describe('T7.1: table only (the new format without an Answers line)', () => {
  const r = run(TABLE(['| P1 | A | D1 |', '| P2 | B | D2 |', '| P3 | C | D1 |']));
  it('every item gets its key and domain from the table, none is "bad"', () => {
    assert.equal(r.d.items.length, 3);
    assert.equal(r.d.bad, 0);
    assert.deepEqual([keyOf(r.d, 'P1'), keyOf(r.d, 'P2'), keyOf(r.d, 'P3')], [['A'], ['B'], ['C']]);
    assert.deepEqual([domOf(r.d, 'P1'), domOf(r.d, 'P2'), domOf(r.d, 'P3')], ['D1', 'D2', 'D1']);
  });
  it('advice is empty (the table has none) and the returned shape is unchanged: items, advice, bad', () => {
    assert.equal(r.d.advice, '');
    assert.deepEqual(Object.keys(r.d).sort(), ['advice', 'bad', 'items']);
    assert.deepEqual(Object.keys(r.d.items[0]).sort(), ['dom', 'id', 'key', 'opts', 'stem']);
  });
  it('says in the import report that the table was used, and gives no warning', () => {
    assert.equal(warns(r).length, 0);
    assert.equal(infos(r).length, 1);
    assert.match(infos(r)[0], /3 answers were read from the \| P \| Ans \| Domain \| table/);
  });
  it('reads an answer written as **B**, "b" or "B." and a domain written as (D2)', () => {
    const x = run(TABLE(['| P1 | **A** | D1 |', '| P2 | b | (D2) |', '| P3 | C. | D1 |']));
    assert.equal(x.d.bad, 0);
    assert.deepEqual([keyOf(x.d, 'P1'), keyOf(x.d, 'P2'), keyOf(x.d, 'P3')], [['A'], ['B'], ['C']]);
    assert.equal(domOf(x.d, 'P2'), 'D2');
  });
  it('a table with no Domain column still gives the keys', () => {
    const x = run('| P | Ans |\n| --- | --- |\n| P1 | A |\n| P2 | B |\n| P3 | C |');
    assert.equal(x.d.bad, 0);
    assert.equal(domOf(x.d, 'P1'), undefined);
  });
  it('works with Windows line endings in the text it is given', () => {
    const x = run(TABLE(['| P1 | A | D1 |', '| P2 | B | D2 |', '| P3 | C | D1 |']), '\r\n');
    assert.equal(x.d.items.length, 3);
  });
});

describe('T7.1: Answers line only (the old format): behaviour is unchanged', () => {
  const r = run('**Answers:** P1 A, P3 C (D1); P2 B (D2). Spend extra time on units.');
  it('keys, domains and advice come from the line, with no note at all', () => {
    assert.equal(r.d.bad, 0);
    assert.deepEqual([keyOf(r.d, 'P1'), keyOf(r.d, 'P2'), keyOf(r.d, 'P3')], [['A'], ['B'], ['C']]);
    assert.deepEqual([domOf(r.d, 'P1'), domOf(r.d, 'P2'), domOf(r.d, 'P3')], ['D1', 'D2', 'D1']);
    assert.equal(r.d.advice, 'Spend extra time on units.');
    assert.equal(r.notes.length, 0);
  });
  it('an item the line does not cover is still "bad" when there is no table', () => {
    const x = run('**Answers:** P1 A, P3 C (D1).');
    assert.equal(x.d.items.length, 2);
    assert.equal(x.d.bad, 1);
    assert.equal(x.notes.length, 0);
  });
  it('a line key that is not one of the options is still "bad", as before', () => {
    const x = run('**Answers:** P1 A, P2 D, P3 C (D1).');
    assert.equal(x.d.bad, 1);
    assert.equal(keyOf(x.d, 'P2'), undefined);
  });
});

describe('T7.1: both the line and the table', () => {
  it('they agree: no warning, no "read from the table" note', () => {
    const x = run('**Answers:** P1 A, P3 C (D1); P2 B (D2). Advice.\n\n' + TABLE(['| P1 | A | D1 |', '| P2 | B | D2 |', '| P3 | C | D1 |']));
    assert.equal(x.d.bad, 0);
    assert.equal(x.notes.length, 0);
    assert.equal(x.d.advice, 'Advice.');
  });
  it('they disagree on an answer: the line wins and a warning names the item', () => {
    const x = run('**Answers:** P1 A, P3 C (D1); P2 B (D2). Advice.\n\n' + TABLE(['| P1 | A | D1 |', '| P2 | C | D2 |', '| P3 | C | D1 |']));
    assert.deepEqual(keyOf(x.d, 'P2'), ['B']);
    assert.equal(warns(x).length, 1);
    assert.match(warns(x)[0], /^P2: the Answers line says B but the table says C\. The Answers line is used\./);
  });
  it('they disagree on a domain: the line wins and a warning names the item', () => {
    const x = run('**Answers:** P1 A, P3 C (D1); P2 B (D2). Advice.\n\n' + TABLE(['| P1 | A | D1 |', '| P2 | B | D1 |', '| P3 | C | D1 |']));
    assert.equal(domOf(x.d, 'P2'), 'D2');
    assert.match(warns(x)[0], /^P2: the Answers line puts it in D2 but the table says D1/);
  });
  it('the line covers some items and the table the rest: both are used', () => {
    const x = run('**Answers:** P1 A (D1). Advice.\n\n' + TABLE(['| P2 | B | D2 |', '| P3 | C | D1 |']));
    assert.equal(x.d.bad, 0);
    assert.deepEqual([keyOf(x.d, 'P1'), keyOf(x.d, 'P2'), keyOf(x.d, 'P3')], [['A'], ['B'], ['C']]);
    assert.equal(x.d.advice, 'Advice.');
    assert.match(infos(x)[0], /2 answers were read from the/);
  });
});

describe('T7.1: malformed tables give readable messages and never crash', () => {
  it('an empty or non-letter answer cell: that item is "bad", the others are read', () => {
    const x = run(TABLE(['| P1 | A | D1 |', '| P2 |  | D2 |', '| P3 | 7 | D1 |']));
    assert.equal(x.d.items.length, 1);
    assert.equal(x.d.bad, 2);
    assert.match(warns(x)[0], /^P2: the diagnostic table has no usable answer \(empty\)/);
    assert.match(warns(x)[1], /^P3: .*no usable answer \("7"\)/);
  });
  it('a letter that is not one of the question\'s options (P2 has A to C): that item is "bad"', () => {
    const x = run(TABLE(['| P1 | A | D1 |', '| P2 | D | D2 |', '| P3 | C | D1 |']));
    assert.equal(x.d.bad, 1);
    assert.match(warns(x)[0], /^P2: the diagnostic table says D, but this question has no option D/);
  });
  it('a row with missing cells does not crash', () => {
    const x = run(TABLE(['| P1 |', '| P2 | B', '| P3 | C | D1 |']));
    assert.equal(x.d.items.length, 2);
    assert.equal(x.d.bad, 1);
  });
  it('a table without the P / Ans header is not read, and one warning says why', () => {
    const x = run('| Q | Answer | Domain |\n| --- | --- | --- |\n| P1 | A | D1 |\n| P2 | B | D2 |\n| P3 | C | D1 |');
    assert.equal(x.d.items.length, 0);
    assert.equal(x.d.bad, 3);
    assert.equal(warns(x).length, 1);
    assert.match(warns(x)[0], /does not have the header \| P \| Ans \| Domain \|/);
  });
  it('a row for a question that does not exist, and a duplicated row, each give a warning', () => {
    const x = run(TABLE(['| P1 | A | D1 |', '| P2 | B | D2 |', '| P3 | C | D1 |', '| P9 | A | D1 |', '| P1 | B | D1 |']));
    assert.equal(x.d.bad, 0);
    assert.deepEqual(keyOf(x.d, 'P1'), ['A']);
    const w = warns(x).join('\n');
    assert.match(w, /P1 appears twice in the diagnostic table with different answers/);
    assert.match(w, /row for P9, but there is no readable question P9/);
  });
  it('no 0.6 section, or no items, gives null as before', () => {
    assert.equal(parseDiag('# Title\n\n### Remember\n\nx\n', []), null);
    assert.equal(parseDiag('### 0.6 Diagnostic\n\n' + TABLE(['| P1 | A | D1 |']) + '\n', []), null);
  });
  it('parseDiag still works when no notes array is passed', () => {
    const d = parseDiag(sec(TABLE(['| P1 | A | D1 |', '| P2 | B | D2 |', '| P3 | C | D1 |'])));
    assert.equal(d.items.length, 3);
  });
});

describe('T7.1: through parseCourse (import report and reader text)', () => {
  const course = body => `# Mini\n\n## Part 0\n\n### 0.1 About\n\nSome text.\n\n${sec(body)}\n## Module 1: Basics\n\nModule text.\n`;
  const TBL = TABLE(['| P1 | A | D1 |', '| P2 | B | D2 |', '| P3 | C | D1 |']);
  it('a table-only diagnostic is read, reported in the import report, and the table is kept out of the reader text', () => {
    const r = parseCourse(course(TBL));
    assert.equal(r.course.diag.items.length, 3);
    assert.ok(r.rep.info.some(m => /Diagnostic: 3 items read\./.test(m)));
    assert.ok(r.rep.info.some(m => /3 answers were read from the/.test(m)));
    const all = arr(r.course.secs).map(s => s.md).join('\n');
    assert.ok(!/First question\?/.test(all) && !/\| P1 \| A \| D1 \|/.test(all));
  });
  it('a table the app cannot read leaves the text alone, as for any unusable diagnostic, and says why', () => {
    const r = parseCourse(course('| Q | Answer |\n| --- | --- |\n| P1 | A |'));
    assert.equal(r.course.diag.items.length, 0);
    assert.ok(r.rep.warns.some(m => /does not have the header/.test(m)));
  });
  it('a conflict shows as a warning in the import report', () => {
    const r = parseCourse(course('**Answers:** P1 A, P3 C (D1); P2 B (D2).\n\n' + TABLE(['| P1 | B | D1 |', '| P2 | B | D2 |', '| P3 | C | D1 |'])));
    assert.ok(r.rep.warns.some(m => /^P1: the Answers line says A but the table says B/.test(m)));
  });
});
