// PKG-20e (T7.20): the generator skill's category and roadmap packs, read by the app's importer.
// The files in test/fixtures/catalog/ are the output of the skill's own converter (workbook_to_packs.py) run on the made-up
// workbook of its tests (region "testland"), and were accepted by its validate_catalog.py. Nothing in them is real programme data.
// Their SHA-256 is pinned: after regenerating them, check the differences and update the pins.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

const app = appSource();
const ctx = createContext({});
runInContext(app.slice(app.indexOf('/*CORE*/') + 8, app.indexOf('/*ENDCORE*/')) + '\n;globalThis.__P__={parseCats,parseRoads,roadStat,roadsMd,supportCheck,bkState,stepType};', ctx);
const P = ctx.__P__;
const plain = (v) => JSON.parse(JSON.stringify(v));

const SHA = {
  'categories.md': '14d64bbfdb1c9e9c',
  'pilot.md': '3114a877cffd91cc',
  'careers.md': '0e5c3774458176dc',
  'programmes-computing-school.md': '28a2374d3abc13fc',
  'programmes-business-school.md': '66638d45f76512a8',
};
const read = (name) => readFileSync('test/fixtures/catalog/' + name, 'utf8');
const ROADS = Object.keys(SHA).filter((f) => f !== 'categories.md');
const rows = (text) => text.split('\n').filter((l) => /^\| \d+ \|/.test(l)).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
const ids = (csv, column) => { const [head, ...rest] = read(csv).trim().split('\n'); const i = head.split(',').indexOf(column); return rest.map((l) => l.split(',')[i]); };

describe('PKG-20e catalogue fixtures', () => {
  it('are the pinned files', () => {
    for (const [name, pin] of Object.entries(SHA)) assert.equal(createHash('sha256').update(readFileSync('test/fixtures/catalog/' + name)).digest('hex').slice(0, 16), pin, name);
  });

  it('category pack: every row is imported, without warnings, with every parent present and no loop', () => {
    const text = read('categories.md');
    const { cats, warns } = P.parseCats(text);
    assert.deepEqual(plain(warns), []);
    const listed = text.split('\n').filter((l) => /^\| [a-z][a-z0-9-]* \|/.test(l) && !/^\| (pack_type|schema_version|generated_on|source) \|/.test(l));
    assert.equal(cats.length, listed.length);
    assert.equal(cats.length, 11);
    const byId = new Map(cats.map((c) => [c.id, c]));
    for (const c of cats) {
      const seen = new Set();
      for (let x = c; x.parent; x = byId.get(x.parent)) {
        assert.ok(byId.has(x.parent), 'missing parent ' + x.parent);
        assert.ok(!seen.has(x.id), 'loop at ' + x.id);
        seen.add(x.id);
      }
    }
    assert.ok(cats.some((c) => c.parent));
  });

  it('category pack states a schema version the app knows', () => {
    const version = read('categories.md').match(/^\| schema_version \| (\S+) \|/m)[1];
    assert.equal(P.supportCheck('C8', version).status, 'supported');
  });

  for (const file of ROADS) {
    it(`${file}: every roadmap and step is imported without warnings`, () => {
      const text = read(file);
      const { roads, warns } = P.parseRoads(text);
      assert.deepEqual(plain(warns), []);
      assert.equal(roads.length, text.split('\n').filter((l) => l.startsWith('# Roadmap:')).length);
      const steps = roads.flatMap((r) => r.levels.flatMap((l) => l.steps));
      assert.deepEqual(plain(steps.map((s) => [s.course, s.req, s.covers, s.note])), rows(text).map((c) => [c[1], c[2] === 'yes', c[3], c[4]]));
      assert.ok(steps.every((s) => !s.type));
      for (const r of roads) assert.ok(r.meta.programme_status, r.title);
    });

    it(`${file}: every step names a course or certificate of the catalogue`, () => {
      const known = new Set([...ids('course-catalogue.csv', 'course_id'), ...ids('certificates.csv', 'course_id')]);
      for (const r of P.parseRoads(read(file)).roads) for (const s of r.levels.flatMap((l) => l.steps)) assert.ok(known.has(s.course), s.course);
    });

    it(`${file}: survives export and backup unchanged`, () => {
      const { roads } = P.parseRoads(read(file));
      const again = P.parseRoads(P.roadsMd(roads)).roads;
      assert.deepEqual(plain(again.map((r) => [r.id, r.levels])), plain(roads.map((r) => [r.id, r.levels])));
      const kept = P.bkState({ warns: [] }, { profiles: [{ id: 'p', name: 'P' }], courses: [], roads: plain(roads) }).roads;
      assert.deepEqual(plain(kept.map((r) => [r.id, r.meta, r.levels])), plain(roads.map((r) => [r.id, r.meta, r.levels])));
    });
  }

  // KNOWN LIMIT: the pilot roadmap and the school roadmap share an ID; the skill's validator warns, and the app treats them as one.
  it('the pilot roadmap has the same ID as one in its school file', () => {
    const [pilot] = P.parseRoads(read('pilot.md')).roads;
    assert.ok(P.parseRoads(read('programmes-computing-school.md')).roads.some((r) => r.id === pilot.id));
  });
});
