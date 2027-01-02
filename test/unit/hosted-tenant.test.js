import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { validateRegistry, checkHistory, tenantForHost, manifestFor, checkTenant } from '../../tools/hosted-tenant.mjs';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const json = p => JSON.parse(readFileSync(join(root, p), 'utf8'));
const schema = json('config/tenant/tenant-config.schema.json');
const entry = (id, host, status = 'active') => ({ id, host, status, config: `tenants/${id}.json` });
const reg = (tenants = [entry('a', 'a.example.org'), entry('b', 'b.example.org')], revision = 1) =>
  ({ schema: 'olib-hosted-tenants/1', revision, platformHosts: ['app.example.com'], tenants });
const cfg = (over = {}) => ({ schema: 'olib-tenant-config/1', revision: 1, product: { name: 'Example Centre' }, ...over });
const codes = r => r.errors.map(e => e.code);

describe('DEP-02: registry', () => {
  it('accepts a good registry and the shipped example', () => {
    assert.ok(validateRegistry(reg()).ok);
    assert.ok(validateRegistry(json('config/hosting/tenants.example.json')).ok);
  });
  for (const host of ['localhost', '10.0.0.1', 'A.example.org', 'a.example.org.', 'a.example.org:443', 'https://a.example.org', '*.example.org', 'a_b.example.org', '-a.example.org', 'a..org', 'é.example.org', '', 7]) {
    it(`refuses the host ${JSON.stringify(host)}`, () => assert.deepEqual(codes(validateRegistry(reg([entry('a', host)]))), ['format']));
  }
  it('refuses a shared host, a shared id and a tenant on the platform host', () => {
    assert.deepEqual(codes(validateRegistry(reg([entry('a', 'x.example.org'), entry('b', 'x.example.org')]))), ['duplicate']);
    assert.deepEqual(codes(validateRegistry(reg([entry('a', 'x.example.org'), entry('a', 'y.example.org')]))), ['duplicate']);
    assert.deepEqual(codes(validateRegistry(reg([entry('a', 'app.example.com')]))), ['duplicate']);
  });
  it('refuses a config path that is not the tenant’s own', () => {
    for (const config of ['tenants/b.json', '../secrets.json', '/etc/passwd', undefined]) {
      assert.deepEqual(codes(validateRegistry(reg([{ ...entry('a', 'a.example.org'), config }]))), ['format']);
    }
  });
  it('refuses unknown fields, versions, statuses, ids and revisions, without echoing values', () => {
    for (const bad of [{ ...reg(), note: 'x' }, { ...reg(), schema: 'olib-hosted-tenants/2' }, { ...reg(), revision: 0 }, { ...reg(), platformHosts: [] },
      reg([{ ...entry('a', 'a.example.org'), owner: 'x' }]), reg([entry('a', 'a.example.org', 'live')]), reg([entry('A!', 'a.example.org')]), null, []]) {
      assert.equal(validateRegistry(bad).ok, false);
    }
    assert.doesNotMatch(JSON.stringify(validateRegistry(reg([entry('a', 'SECRET-VALUE')]))), /SECRET-VALUE/);
  });
});

describe('DEP-02: host lookup', () => {
  it('matches exactly, ignoring case and one trailing dot', () => {
    for (const h of ['a.example.org', 'A.Example.ORG', 'a.example.org.']) assert.equal(tenantForHost(reg(), h).tenant.id, 'a');
    assert.equal(tenantForHost(reg(), 'app.example.com').kind, 'platform');
  });
  it('fails closed on anything else', () => {
    for (const h of ['x.a.example.org', 'a.example.org.evil.test', 'example.org', 'a.example.org..', 'a.example.org:443', '', undefined]) {
      assert.equal(tenantForHost(reg(), h).kind, 'none', String(h));
    }
    assert.equal(tenantForHost({ ...reg(), revision: 0 }, 'a.example.org').kind, 'none');
    assert.equal(tenantForHost(reg([entry('k', 'k.example.org')]), '\u212A.example.org').kind, 'none'); // Kelvin sign lower-cases to k
  });
  it('does not serve a pending or retired tenant', () => {
    for (const s of ['pending', 'retired']) assert.equal(tenantForHost(reg([entry('a', 'a.example.org', s)]), 'a.example.org').kind, 'none');
  });
});

describe('DEP-02: a host never changes hands', () => {
  const next = tenants => checkHistory(reg(), reg(tenants, 2));
  const a = entry('a', 'a.example.org'), b = entry('b', 'b.example.org');
  it('allows adding and retiring', () => {
    assert.ok(next([a, { ...b, status: 'retired' }, entry('c', 'c.example.org')]).ok);
  });
  it('refuses removal, reassignment, revival and an old revision', () => {
    assert.deepEqual(codes(next([a])), ['host_removed']);
    assert.deepEqual(codes(next([a, entry('c', 'b.example.org')])), ['host_reassigned']);
    assert.deepEqual(codes(checkHistory(reg([entry('a', 'a.example.org', 'retired')]), reg([a], 2))), ['revived']);
    assert.deepEqual(codes(checkHistory(reg(), reg())), ['not_increased']);
    assert.deepEqual(codes(checkHistory(reg(), { ...reg([a, b, entry('c', 'app.example.com')], 2), platformHosts: ['new.example.com'] })), ['platform_host_reused']);
    assert.deepEqual(codes(checkHistory(null, reg())), ['invalid_registry']);
  });
});

describe('DEP-02: manifest', () => {
  const base = json('manifest.webmanifest');
  const config = checkTenant(reg(), 'a', cfg({ branding: { primaryColor: '#14532d' } }), schema).config;
  const m = manifestFor(base, config);
  it('takes name, short name, language and colour from the tenant', () => {
    assert.equal(m.name, 'Example Centre');
    assert.equal(m.short_name, 'Example Cent');
    assert.equal(m.lang, 'en');
    assert.equal(m.theme_color, '#14532d');
  });
  it('keeps the app identity and icons, and does not change the base', () => {
    for (const k of ['id', 'start_url', 'scope', 'display', 'icons']) assert.deepEqual(m[k], base[k]);
    assert.equal(base.name, 'Offline Course Library');
  });
  it('cuts the short name by characters, not by halves of one', () => {
    assert.equal(manifestFor(base, { ...config, product: { name: '𝔸'.repeat(20) } }).short_name, '𝔸'.repeat(12));
  });
});

describe('DEP-02: tenant check', () => {
  it('passes a plain tenant with no warnings', () => {
    const r = checkTenant(reg(), 'a', cfg(), schema);
    assert.ok(r.staticOk);
    assert.deepEqual(r.warnings, []);
  });
  it('fails on an invalid or missing config and an unknown tenant', () => {
    assert.equal(checkTenant(reg(), 'a', null, schema).staticOk, false);
    assert.equal(checkTenant(reg(), 'a', cfg({ apiKey: 'x' }), schema).staticOk, false);
    assert.deepEqual(codes(checkTenant(reg(), 'z', cfg(), schema)), ['unknown_tenant']);
  });
  it('refuses another tenant’s site as an embedder, with or without a port', () => {
    for (const o of ['https://b.example.org', 'https://b.example.org:8443']) {
      assert.deepEqual(codes(checkTenant(reg(), 'a', cfg({ embed: { allowedOrigins: [o] } }), schema)), ['embeds_another_tenant']);
    }
  });
  it('warns for every setting the app does not act on', () => {
    const w = over => checkTenant(reg(), 'a', cfg(over), schema).warnings;
    assert.deepEqual(w({ branding: { logo: 'assets/logo.png' } }), ['logo_not_applied']);
    assert.deepEqual(w({ embed: { allowedOrigins: ['https://portal.example.net'] } }), ['embedding_still_blocked']);
    assert.deepEqual(w({ locale: { language: 'ur' } }), ['app_text_is_english']);
    for (const over of [{ product: { name: 'X', attribution: false } }, { features: { roadmaps: false } }, { policy: { passPercent: 70 } }]) {
      assert.deepEqual(w(over), ['settings_not_applied']);
    }
  });
});

describe('DEP-02: command line', () => {
  const run = (...a) => spawnSync(process.execPath, [join(root, 'tools/hosted-tenant.mjs'), ...a], { cwd: root, encoding: 'utf8' });
  const file = 'config/hosting/tenants.example.json';
  it('checks the example and prints a manifest', () => {
    assert.equal(run('check', file).status, 0);
    assert.equal(JSON.parse(run('manifest', file, 'example-centre').stdout).name, 'Example Learning Centre');
  });
  it('writes only the active tenant manifest to an explicit public output directory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dep02-manifest-'));
    try {
      const r = run('manifest', file, 'example-centre', '--out', dir);
      assert.equal(r.status, 0, r.stderr);
      const output = JSON.parse(readFileSync(join(dir, 'learn.example.org.webmanifest'), 'utf8'));
      assert.equal(output.name, 'Example Learning Centre');
      assert.equal(output.theme_color, '#14532d');
      assert.equal(readFileSync(join(dir, 'learn.example.org.webmanifest'), 'utf8').includes('tenants'), false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('exits non-zero on failure or misuse', () => {
    assert.equal(run('check', file, file).status, 1); // same revision twice
    assert.equal(run('manifest', file, 'nobody').status, 1);
    assert.equal(run('nothing', file).status, 2);
  });
  it('prints no manifest for a retired tenant or an invalid config', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dep02-'));
    try {
      mkdirSync(join(dir, 'tenants'));
      writeFileSync(join(dir, 'r.json'), JSON.stringify(reg([entry('a', 'a.example.org', 'retired'), entry('b', 'b.example.org')])));
      writeFileSync(join(dir, 'tenants/a.json'), JSON.stringify(cfg()));
      writeFileSync(join(dir, 'tenants/b.json'), JSON.stringify(cfg({ password: 'x' })));
      writeFileSync(join(dir, 'r.json'), JSON.stringify(reg([entry('a', 'a.example.org', 'retired'), entry('b', 'b.example.org'), entry('c', 'c.example.org', 'pending')])));
      writeFileSync(join(dir, 'tenants/c.json'), JSON.stringify(cfg()));
      for (const id of ['a', 'b', 'c']) {
        const r = run('manifest', join(dir, 'r.json'), id);
        assert.equal(r.status, 1, id);
        assert.doesNotMatch(r.stdout, /start_url/);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
