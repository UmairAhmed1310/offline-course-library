import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// PKG-05c: the activity-id line of a module. The buttons are tested in test/e2e/lesson-activities.test.js.
const html = appSource();
const ctx = createContext({ TextDecoder, DecompressionStream });
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')) + '\n;globalThis.__P__={lessonActs,parseCourse};', ctx);
const { lessonActs, parseCourse } = ctx.__P__;
const read = (t) => { const r = lessonActs(t); return [r.md, Array.from(r.ids)]; };

describe('PKG-05c activity line', () => {
  it('is taken out of the text and gives the ids in order', () => {
    assert.deepEqual(read('a\n\n*Activities: act-b, act-a-2*\nz'), ['a\n\n\nz', ['act-b', 'act-a-2']]);
    assert.deepEqual(read('*Activities: act-a*\r\nz')[1], ['act-a']);
  });

  it('leaves anything else as it is', () => {
    for (const t of ['', 'text *Activities: act-a* more', '*Activities: none yet*', '*Activities: act-A*', '*Activities: act-a, <img>*', '> *Activities: act-a*', 'Activities: act-a']) assert.deepEqual(read(t), [t, []]);
  });

  it('finds 8 and 10 ids in the two modules of the golden course', () => {
    const c = parseCourse(readFileSync('test/fixtures/package/golden/course.md', 'utf8')).course;
    const n = c.secs.filter((s) => s.kind === 'module').map((s) => lessonActs(s.md).ids.length);
    assert.deepEqual(Array.from(n).slice(0, 2), [8, 10]);
  });
});
