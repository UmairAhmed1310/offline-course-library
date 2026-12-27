// RT-10: the runtime's version report and compatibility check.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { CURRENT } from '../../config/tenant/tenant-config.mjs';

import { appSource } from '../helpers/app-source.js';
const read = p => p === 'index.html' ? appSource() : readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const html = read('index.html');
const ctx = createContext({});
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'))
  + '\n;globalThis.X={SUPPORT,BK,RT_OTHER,runtimeReport,runtimeCheck,embedMake}', ctx);
const X = ctx.X;
const J = v => JSON.parse(JSON.stringify(v));
const why = needs => J(X.runtimeCheck(needs).refused.map(r => r.why));

describe('RT-10 report', () => {
  it('lists the support matrix and the four other formats', () => {
    assert.deepEqual(J(X.runtimeReport().map(r => r.id)), [...Object.keys(X.SUPPORT), 'backup', 'config', 'event', 'embed']);
  });

  it('versions match their sources and the table in CONTRACTS section 18', () => {
    const v = id => J(X.runtimeReport().find(r => r.id === id).versions);
    assert.deepEqual(v('backup'), ['1', String(X.BK.schema)]);
    assert.deepEqual(v('config'), [CURRENT]);
    assert.match(read('backend/db/migrations/0003_events.up.sql'), new RegExp(`check \\(schema_version = ${v('event')[0]}\\)`));
    assert.match(read('docs/EMBED-PROTOCOL.md'), new RegExp(`olib-embed/${v('embed')[0]}\``));
    const sec = read('docs/CONTRACTS.md').split('## 18.')[1];
    for (const r of X.runtimeReport().slice(-4)) assert.ok(sec.includes(`| ${r.id} | ${r.versions.map(x => '`' + x + '`').join(', ')} | ${r.use} |`), r.id);
  });

  it('a caller cannot change what is supported through the report', () => {
    X.runtimeReport().find(r => r.id === 'backup').versions.push('9');
    assert.deepEqual(why([{ contract: 'backup', version: '9' }]), ['unsupported_version']);
  });
});

describe('RT-10 check', () => {
  it('accepts a known version of something the app reads, as text or whole number', () => {
    assert.equal(X.runtimeCheck([{ contract: 'backup', version: 1 }, { contract: 'C1', version: '1' }]).ok, true);
    assert.equal(X.runtimeCheck([]).ok, true);
  });

  it('refuses unknown, newer and unusable formats', () => {
    assert.deepEqual(why([{ contract: 'C9', version: '1' }, { contract: 'C1', version: '2' }, { contract: 'event', version: 1 },
      { contract: 'C3', version: 'olib-package/2' }, { contract: '__proto__', version: '1' }]),
    ['unknown_contract', 'unsupported_version', 'not_usable', 'not_usable', 'unknown_contract']);
    assert.equal(X.runtimeCheck([{ contract: 'C1', version: '2' }]).ok, false);
  });

  it('optional needs are ignored only when optional is exactly true', () => {
    const r = X.runtimeCheck([{ contract: 'embed', version: 2, optional: true }]);
    assert.deepEqual([r.ok, r.ignored.length], [true, 1]);
    assert.equal(X.runtimeCheck([{ contract: 'embed', version: 2, optional: 'yes' }]).ok, false);
  });

  it('fails closed on anything it cannot read, without throwing', () => {
    for (const needs of [undefined, null, 'x', {}, Array(51).fill({ contract: 'C1', version: '1' })]) {
      assert.equal(X.runtimeCheck(needs).ok, false);
      assert.deepEqual(why(needs), ['bad_input']);
    }
    for (const n of [null, 5, {}, { contract: 'C1' }, { contract: 'C1', version: 1.5 }, { contract: 'C1', version: {} }, { optional: true }]) {
      assert.deepEqual(why([n]), ['bad_input'], JSON.stringify(n));
    }
  });
});
