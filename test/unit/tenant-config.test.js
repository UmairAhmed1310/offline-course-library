// CFG-01: tenant configuration schema and validator.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { validate, resolve, migrate, rollback, contrastWithWhite, assertSupported } from '../../config/tenant/tenant-config.mjs';

import { appSource } from '../helpers/app-source.js';
const read = p => p === 'index.html' ? appSource() : readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const schema = JSON.parse(read('config/tenant/tenant-config.schema.json'));
const example = JSON.parse(read('config/tenant/example.json'));
const min = (extra = {}) => ({ schema: 'olib-tenant-config/1', revision: 1, product: { name: 'Demo' }, ...extra });
const codes = c => validate(c, schema).errors.map(e => `${e.path}:${e.code}`);

describe('CFG-01: valid files and defaults', () => {
  it('the example and the smallest file are valid', () => {
    assert.deepEqual(validate(example, schema), { ok: true, errors: [] });
    assert.deepEqual(validate(min(), schema), { ok: true, errors: [] });
  });
  it('resolve fills every default and leaves the input alone', () => {
    const input = min(), before = JSON.stringify(input);
    assert.deepEqual(resolve(input, schema).config, {
      schema: 'olib-tenant-config/1', revision: 1, product: { name: 'Demo', attribution: true },
      locale: { language: 'en', timeZone: 'UTC' }, branding: { primaryColor: '#1f5fbf', logo: '' },
      features: { practiceTests: true, categories: true, roadmaps: true }, policy: { passPercent: 80 }, embed: { allowedOrigins: [] },
    });
    assert.equal(JSON.stringify(input), before);
  });
  it('results do not share default objects', () => {
    resolve(min(), schema).config.embed.allowedOrigins.push('https://a.example.org');
    assert.deepEqual(resolve(min(), schema).config.embed.allowedOrigins, []);
  });
  it('a given value wins over the default', () => {
    assert.equal(resolve(min({ features: { roadmaps: false } }), schema).config.features.roadmaps, false);
  });
  it('the default colour passes the contrast rule', () => {
    assert.ok(contrastWithWhite(schema.properties.branding.properties.primaryColor.default) >= 4.5);
  });
});

describe('CFG-01: unknown fields, secrets and versions', () => {
  it('an unknown field is rejected at any level', () => {
    assert.deepEqual(codes(min({ theme: 1 })), ['$.theme:unknown_field']);
    assert.deepEqual(codes(min({ features: { chat: true } })), ['$.features.chat:unknown_field']);
  });
  it('a secret-looking field gets its own code and the value is never echoed', () => {
    const r = validate(min({ embed: { apiKey: 'VALUE-THAT-MUST-NOT-APPEAR' } }), schema);
    assert.equal(r.errors[0].code, 'secret');
    assert.ok(!JSON.stringify(r).includes('VALUE-THAT-MUST-NOT-APPEAR'));
  });
  it('__proto__ from JSON is an unknown field and pollutes nothing', () => {
    const c = JSON.parse('{"schema":"olib-tenant-config/1","revision":1,"product":{"name":"D"},"__proto__":{"polluted":true}}');
    assert.equal(resolve(c, schema).ok, false);
    assert.equal({}.polluted, undefined);
  });
  it('a newer version is refused with one clear error', () => {
    assert.deepEqual(codes({ ...min(), schema: 'olib-tenant-config/2', extra: 1 }), ['$.schema:unsupported_version']);
  });
  it('hostile inputs never throw', () => {
    for (const bad of [null, undefined, 0, '', [], {}, { schema: 7 }, min({ product: null }), min({ embed: { allowedOrigins: {} } }), min({ branding: { primaryColor: 5 } })]) {
      assert.equal(validate(bad, schema).ok, false);
    }
  });
  it('a schema keyword the code does not know is an error, not ignored', () => {
    assert.throws(() => assertSupported({ type: 'object', oneOf: [] }), /unsupported schema keyword/);
  });
});

describe('CFG-01: field rules', () => {
  it('name, revision, pass mark, logo and time zone', () => {
    for (const name of ['', '   ', '<b>x</b>', 'a'.repeat(81)]) assert.equal(validate(min({ product: { name } }), schema).ok, false, name);
    for (const revision of [0, 1.5, '1']) assert.equal(validate({ ...min(), revision }, schema).ok, false);
    for (const passPercent of [0, 101, 79.5]) assert.equal(validate(min({ policy: { passPercent } }), schema).ok, false);
    for (const logo of ['https://x.example/l.png', '../l.png', 'assets/../l.png', '/assets/l.png', 'assets/l.js']) assert.equal(validate(min({ branding: { logo } }), schema).ok, false, logo);
    assert.equal(validate(min({ branding: { logo: 'assets/brand/logo.svg' } }), schema).ok, true);
    for (const timeZone of ['Asia/Karachi', 'America/Argentina/Buenos_Aires', 'UTC']) assert.equal(validate(min({ locale: { timeZone } }), schema).ok, true);
  });
  it('a colour too light for white text is refused', () => {
    assert.deepEqual(codes(min({ branding: { primaryColor: '#ffcc00' } })), ['$.branding.primaryColor:contrast']);
  });
  it('allowed origins are exact https origins, each once', () => {
    const at = o => validate(min({ embed: { allowedOrigins: o } }), schema).ok;
    for (const o of ['*', 'https://*.example.org', 'http://portal.example.org', 'https://portal.example.org/', 'https://portal.example.org/x', 'https://user@example.org', 'https://EXAMPLE.org', 'null']) assert.equal(at([o]), false, o);
    assert.equal(at(['https://a.example.org', 'https://a.example.org']), false);
    assert.equal(at(['https://a.example.org:8443']), true);
  });
  it('every accepted origin is already canonical for the embed protocol (embedOrigin in CORE)', () => {
    const html = read('index.html'), ctx = createContext({});
    runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')) + '\n;globalThis.f=embedOrigin;', ctx);
    for (const o of ['https://portal.example.org', 'https://a.example.org:8443', 'https://a.example.org:65535']) {
      assert.equal(validate(min({ embed: { allowedOrigins: [o] } }), schema).ok, true, o);
      assert.equal(ctx.f(o), o);
    }
  });
});

describe('CFG-01: migration and rollback', () => {
  it('a current file passes through unchanged', () => {
    const r = migrate(example, schema);
    assert.equal(r.ok, true);
    assert.deepEqual(r.config, example);
    assert.notEqual(r.config, example);
  });
  it('newer, unknown and broken steps fail without a result', () => {
    for (const s of ['olib-tenant-config/2', 'other/1', undefined]) assert.equal(migrate({ ...min(), schema: s }, schema).config, null);
    assert.equal(migrate(min(), schema, {}, 2).errors[0].code, 'no_migration');
    assert.equal(migrate(min(), schema, { 1: () => { throw new Error('x'); } }, 2).errors[0].code, 'migration_failed');
    assert.equal(migrate(min(), schema, { 1: c => c }, 2).errors[0].code, 'migration_failed');
  });
  it('a newer file says to upgrade first', () => {
    assert.match(migrate({ ...min(), schema: 'olib-tenant-config/2' }, schema).errors[0].message, /upgrade first/);
  });
  it('the step chain runs in order and does not change the input', () => {
    const input = min(), before = JSON.stringify(input), ran = [];
    const step = n => c => { ran.push(n); c.product.name += n; return { ...c, schema: `olib-tenant-config/${n + 1}` }; };
    const r = migrate(input, schema, { 1: step(1), 2: step(2) }, 3);
    assert.deepEqual(ran, [1, 2]);
    assert.equal(r.errors[0].code, 'unsupported_version'); // the validator still knows only version 1
    assert.equal(r.config, null);
    assert.equal(JSON.stringify(input), before);
  });
  it('rollback makes a new revision with the old content', () => {
    const h = [min(), min({ revision: 2, product: { name: 'Changed' } })], before = JSON.stringify(h);
    const r = rollback(h, 1, schema);
    assert.deepEqual(r.config, { ...min(), revision: 3 });
    assert.equal(JSON.stringify(h), before);
  });
  it('rollback refuses a missing revision, empty or ambiguous history, and invalid old content', () => {
    assert.equal(rollback([min()], 9, schema).errors[0].code, 'not_found');
    assert.equal(rollback([], 1, schema).errors[0].code, 'no_history');
    assert.equal(rollback([min(), min()], 1, schema).errors[0].code, 'bad_history');
    assert.equal(rollback([min({ nope: 1 })], 1, schema).ok, false);
  });
});

describe('CFG-01: regressions from the merge review', () => {
  const origins = o => validate(min({ embed: { allowedOrigins: [o] } }), schema).ok;
  const deep = () => { let d = {}; for (let i = 0; i < 50000; i++) d = { a: d }; return d; };
  it('origins: no default port, no over-long host, every real port', () => {
    assert.equal(origins('https://a.example.org:443'), false);
    assert.equal(origins('https://' + ('a'.repeat(63) + '.').repeat(4) + 'org'), false);
    for (const p of [1, 4430, 9999, 10443, 65535]) assert.equal(origins(`https://a.example.org:${p}`), true, String(p));
    for (const p of [0, 65536, 99999, '0443']) assert.equal(origins(`https://a.example.org:${p}`), false, String(p));
  });
  it('deep, cyclic or odd values are reported, never thrown', () => {
    const loop = {}; loop.self = loop;
    for (const item of [deep(), loop, 1n]) assert.equal(validate(min({ embed: { allowedOrigins: [item] } }), schema).ok, false);
    assert.equal(migrate(min({ x: deep() }), schema).ok, false);
    assert.equal(migrate(min({ x: deep() }), schema, { 1: c => c }, 2).errors[0].code, 'migration_failed');
    assert.equal(rollback([min({ x: deep() })], 1, schema).ok, false);
  });
  it('a very long history rolls back', () => {
    const h = Array.from({ length: 200000 }, (_, i) => min({ revision: i + 1 }));
    assert.equal(rollback(h, 1, schema).config.revision, 200001);
  });
  it('errors are capped and an odd field name is not echoed', () => {
    assert.equal(validate(min(Object.fromEntries(Array.from({ length: 500 }, (_, i) => ['k' + i, 1]))), schema).errors.length, 50);
    for (const key of ['x'.repeat(41), 'VALUE <script>']) assert.deepEqual(codes(min({ [key]: 1 })), ['$.(name not shown):unknown_field']);
  });
  it('lengths count characters, not UTF-16 units', () => {
    assert.equal(validate(min({ product: { name: '\u{1F600}'.repeat(80) } }), schema).ok, true);
    assert.equal(validate(min({ product: { name: '\u{1F600}'.repeat(81) } }), schema).ok, false);
  });
  it('only plain objects and dense arrays pass', () => {
    for (const features of [new Date(), new Map()]) assert.equal(validate(min({ features }), schema).ok, false);
    assert.equal(validate(min({ embed: { allowedOrigins: new Array(1) } }), schema).ok, false);
  });
  it('a schema rule that would be ignored is an error', () => {
    for (const s of [{ type: 'object', additionalProperties: { type: 'string' } }, { type: 'array' }, { minimum: 5 }, { type: 'string', required: ['a'] }]) {
      assert.throws(() => assertSupported(s), Error);
    }
  });
});
