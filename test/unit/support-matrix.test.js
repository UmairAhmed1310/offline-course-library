// T7.20d: the schema support matrix (SUPPORT, SUPPORT_TYPES, supportCheck in the CORE block), its table in
// docs/CONTRACTS.md section 14, the constants the validator uses, and the golden fixtures must all agree.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = appSource();
const core = html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')).trim();
const ctx = createContext({});
runInContext(core + '\n;globalThis.__C__ = {SUPPORT, SUPPORT_TYPES, supportCheck, PK, catsMd};', ctx);
const { SUPPORT, SUPPORT_TYPES, supportCheck, PK, catsMd } = ctx.__C__;
const J = x => JSON.parse(JSON.stringify(x));
const doc = readFileSync(join(root, 'docs', 'CONTRACTS.md'), 'utf8');
const sec = doc.slice(doc.indexOf('## 14. Support matrix'));

function walk(d) { return readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; }); }

describe('T7.20d: the matrix agrees with the code', () => {
  it('knows the versions the validator and importer already use', () => {
    assert.deepEqual(J(SUPPORT.C3.v), [PK.schema]);
    assert.deepEqual(J(SUPPORT.C4.v), [PK.act]);
    assert.deepEqual(J(SUPPORT.C6.v), [PK.diag]);
    assert.deepEqual(J(SUPPORT_TYPES), J(PK.types));
    assert.equal(SUPPORT_TYPES.length, 16);
  });
  it('the category template the app writes declares a supported schema_version', () => {
    const t = catsMd([]);
    const m = /\| schema_version \| (\S+) \|/.exec(t);
    assert.ok(m, 'template has schema_version');
    assert.equal(supportCheck('C8', m[1]).status, 'supported');
  });
});

describe('T7.20d: the matrix agrees with docs/CONTRACTS.md section 14', () => {
  it('has a section 14', () => assert.ok(doc.includes('## 14. Support matrix'), 'section 14 missing'));
  for (const id of ['C1', 'C3', 'C4', 'C6', 'C8']) {
    it(id + ' row: field, versions and use match', () => {
      const row = sec.split('\n').find(l => l.startsWith('| ' + id + ' '));
      assert.ok(row, 'no row for ' + id);
      const cells = row.split('|').map(s => s.trim());
      assert.equal(cells[2], '`' + SUPPORT[id].field + '`');
      assert.deepEqual(cells[3].split(',').map(s => s.trim()), J(SUPPORT[id].v).map(v => '`' + v + '`'));
      const use = SUPPORT[id].use === 'reads' ? 'reads' : 'validates only';
      assert.ok(cells[4].startsWith(use), id + ' use should start with "' + use + '", doc says "' + cells[4] + '"');
    });
  }
  it('no extra contract rows in the table', () => {
    const rows = sec.split('\n').filter(l => /^\| C\d+ /.test(l)).map(l => l.split(' ')[1]);
    assert.deepEqual(rows.sort(), J(Object.keys(SUPPORT)).sort());
  });
  it('lists the 16 activity types', () => {
    for (const t of SUPPORT_TYPES) assert.ok(sec.includes(t), 'type missing in doc: ' + t);
  });
});

describe('T7.20d: supportCheck', () => {
  it('supported, unsupported and unknown', () => {
    assert.equal(supportCheck('C1', '1').status, 'supported');
    assert.equal(supportCheck('C1', 1).status, 'supported');
    assert.equal(supportCheck('C3', 'olib-package/2').use, 'validates');
    assert.equal(supportCheck('C1', '2').status, 'unsupported');
    assert.equal(supportCheck('C3', 'olib-package/3').status, 'unsupported');
    assert.equal(supportCheck('C99', '1').status, 'unknown');
  });
  it('never throws and always gives a sentence, whatever the input', () => {
    for (const a of [[], [null], [undefined, undefined], [{}, []], ['__proto__', '1'], ['constructor', 1], ['C1', null], ['C1', {}], ['C1', 'x'.repeat(5000)], ['C8', ''], [Symbol.iterator && 'C1', NaN]]) {
      const r = supportCheck(...a);
      assert.ok(['supported', 'unsupported', 'unknown'].includes(r.status));
      assert.equal(typeof r.msg, 'string');
      assert.ok(r.msg.length > 0 && r.msg.length < 400, 'sentence length ' + r.msg.length);
    }
  });
  it('a refusal says which versions are known and does not echo a long value', () => {
    const r = supportCheck('C1', 'y'.repeat(5000));
    assert.equal(r.status, 'unsupported');
    assert.match(r.msg, /knows 1/);
    assert.ok(!r.msg.includes('y'.repeat(50)));
  });
  it('does not accept a version of another contract', () => {
    assert.equal(supportCheck('C1', 'olib-package/2').status, 'unsupported');
    assert.equal(supportCheck('C3', '1').status, 'unsupported');
  });
});

describe('T7.20d: every golden fixture declares only versions the matrix supports', () => {
  const fx = join(root, 'test', 'fixtures');
  const files = walk(fx);
  it('course Markdown fixtures that state schema_version state a supported one', () => {
    let n = 0;
    for (const f of files.filter(f => f.endsWith('.md') && f.includes('golden'))) {
      const t = readFileSync(f, 'utf8');
      const m = /\|\s*schema_version\s*\|\s*([^|\s]+)\s*\|/.exec(t);
      if (m) { n++; assert.equal(supportCheck('C1', m[1]).status, 'supported', f); }
    }
    assert.ok(n >= 2, 'expected at least 2 fixtures with schema_version, found ' + n);
  });
  it('the golden package: manifest, every activity file and the diagnostic map', () => {
    const base = join(fx, 'package', 'golden');
    const mf = JSON.parse(readFileSync(join(base, 'manifest.json'), 'utf8'));
    assert.equal(supportCheck('C3', mf.package_schema).status, 'supported');
    const dg = JSON.parse(readFileSync(join(base, 'diagnostic.json'), 'utf8'));
    assert.equal(supportCheck('C6', dg.schema).status, 'supported');
    const acts = files.filter(f => f.includes(join('package', 'golden', 'activities')) && f.endsWith('.json'));
    assert.ok(acts.length >= 10, 'activities found: ' + acts.length);
    for (const f of acts) {
      const a = JSON.parse(readFileSync(f, 'utf8'));
      assert.equal(supportCheck('C4', a.schema).status, 'supported', f);
      assert.ok(SUPPORT_TYPES.includes(a.type), 'unknown activity type ' + a.type + ' in ' + f);
    }
  });
});
