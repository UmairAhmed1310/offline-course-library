import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { createHash } from 'node:crypto';
import { appSource } from '../helpers/app-source.js';

// PKG-03e: the course text of a package, and that the existing course parser accepts it. The button is tested in test/e2e/package-course.test.js.
const html = appSource();
const ctx = createContext({ TextDecoder, DecompressionStream });
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')) + '\n;globalThis.__P__={pkCourseText,pkOpen,pkSplit,pkJoin,parseCourse,recallCards,reparseCourse,buildBackup,validateBackup,stSplit,stJoin};', ctx);
const { pkCourseText, pkOpen, pkSplit, pkJoin, parseCourse, recallCards, reparseCourse, buildBackup, validateBackup, stSplit, stJoin } = ctx.__P__;

const sha = async (u) => createHash('sha256').update(u).digest('hex');
const zipBytes = new Uint8Array(readFileSync('test/fixtures/package/golden.olib.zip'));
const md = readFileSync('test/fixtures/package/golden/course.md', 'utf8');
const manifest = JSON.parse(readFileSync('test/fixtures/package/golden/manifest.json', 'utf8'));
const bytes = (s) => new TextEncoder().encode(s);

describe('PKG-03e course text of a package', () => {
  it('is the course.md of the golden package, also after the storage round trip', async () => {
    const opened = await pkOpen(zipBytes, sha);
    assert.equal(opened.ok, true);
    assert.equal(pkCourseText(opened.entries), md);
    const s = await pkSplit(opened, sha, '2026-12-25T00:00:00Z');
    const j = await pkJoin(s.record, s.blobs, sha);
    assert.equal(pkCourseText(j.entries), md);
  });

  it('gives a course the library parser accepts, with its title, modules and questions', () => {
    const r = parseCourse(md);
    assert.equal(r.rep.errors.length, 0);
    assert.equal(r.course.title, manifest.title);
    assert.equal(r.course.src, md);
    assert.ok(r.course.secs.filter((s) => s.kind === 'module').length >= 2);
    assert.ok(r.course.qs.length > 0);
  });

  it('keeps the activity pointer line out of the recall cards', () => {
    const mods = parseCourse(md).course.secs.filter((s) => s.kind === 'module');
    const cards = mods.flatMap((m) => Array.from(recallCards(m.md)));
    assert.ok(cards.length > 0);
    assert.ok(!cards.some((c) => /Activities:|act-/.test(c)));
  });

  it('takes only the top-level course.md file', () => {
    const e = (path, text, extra) => ({ path, data: bytes(text), ...extra });
    assert.equal(pkCourseText([e('a/course.md', '# no'), e('course.md', '# yes')]), '# yes');
    for (const bad of [null, undefined, 'course.md', [], [null], [e('a/course.md', '# x')], [e('course.md', '# x', { dir: true })], [{ path: 'course.md' }]]) assert.equal(pkCourseText(bad), null);
  });

  it('decodes like a picked file: a byte order mark is dropped, line endings are kept', () => {
    assert.equal(pkCourseText([{ path: 'course.md', data: bytes('﻿# T\r\n') }]), '# T\r\n');
  });
});

describe('PKG-11 F7: the from-a-package mark is not lost', () => {
  const course = () => ({ ...parseCourse(md).course, pkg: true, cat: 'x', imported: 1, owner: 'p1', vis: 'public' });
  const state = () => ({ profiles: [{ id: 'p1', name: 'Learner A' }], active: 'p1', courses: [course()], prog: {}, cats: [], roads: [], gone: {}, unl: {}, cfg: {} });

  it('survives re-reading the source', () => {
    const r = reparseCourse(course(), parseCourse);
    assert.equal(r.ok, true);
    assert.equal(r.course.pkg, true);
  });

  it('survives storage and a backup file, and only the value true is taken from a file', () => {
    assert.equal(stJoin([...stSplit(state()).values()]).courses[0].pkg, true);
    const file = buildBackup(state(), { now: 1 });
    assert.equal(file.ok, true);
    const text = JSON.stringify(file.backup);
    assert.equal(validateBackup(text).clean.state.courses[0].pkg, true);
    assert.equal(validateBackup(text.replace('"pkg":true', '"pkg":"yes"')).clean.state.courses[0].pkg, undefined);
  });
});
