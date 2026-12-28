// CFG-04: tenant configuration history.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { active, preview, propose, decide, rollback, main, CONTRACT } from '../../tools/tenant-history.mjs';

const example = JSON.parse(readFileSync(new URL('../../config/tenant/example.json', import.meta.url), 'utf8'));
const D = '2026-12-27';
const cfg = (revision, name = 'Example', x = {}) => ({ ...structuredClone(example), revision, product: { ...example.product, name }, ...x });
const empty = { schema: CONTRACT, tenantId: 'example-centre', entries: [] };
const live = (...revs) => revs.reduce((h, [r, n]) => decide(propose(h, cfg(r, n), 'developer', D), r, 'owner', true, D), empty);
const err = code => ({ message: code });

describe('CFG-04: history', () => {
  it('a proposal is not live until another role approves it', () => {
    const h = propose(empty, cfg(1), 'developer', D);
    assert.equal(active(h), null);
    assert.equal(active(decide(h, 1, 'owner', true, D)).revision, 1);
    assert.equal(active(decide(h, 1, 'owner', false, D)), null);
    assert.equal(empty.entries.length, 0);
    assert.equal(h.entries[0].status, 'proposed');
  });
  it('keeps its own copy of a proposed configuration', () => {
    const c = cfg(1, 'kept'), h = decide(propose(empty, c, 'developer', D), 1, 'owner', true, D);
    c.product.name = 'changed later';
    assert.equal(active(h).product.name, 'kept');
  });
  it('refuses self-approval, a role that cannot decide and a second decision', () => {
    const h = propose(empty, cfg(1), 'owner', D);
    assert.throws(() => decide(h, 1, 'owner', true, D), err('own_proposal'));
    assert.throws(() => decide(h, 1, 'developer', true, D), err('role_cannot_decide'));
    assert.throws(() => decide(h, 2, 'tenant-admin', true, D), err('not_found'));
    assert.throws(() => decide(decide(h, 1, 'tenant-admin', false, D), 1, 'tenant-admin', true, D), err('already_decided'));
    assert.throws(() => propose(empty, cfg(1), 'anyone', D), err('unknown_role'));
  });
  it('refuses invalid and not newer configurations', () => {
    assert.throws(() => propose(empty, cfg(1, ''), 'developer', D), err('invalid_config'));
    assert.throws(() => propose(empty, cfg(1, 'x', { tenantId: 'x' }), 'developer', D), err('invalid_config'));
    assert.throws(() => propose(live([2, 'a']), cfg(2), 'developer', D), err('revision_not_newer'));
  });
  it('keeps the last working one when a stored revision is broken', () => {
    const h = live([1, 'first'], [2, 'second']);
    assert.equal(active(h).product.name, 'second');
    h.entries[1].config.product.name = '';
    assert.equal(active(h).product.name, 'first');
  });
  it('an older proposal cannot be approved over a newer live one', () => {
    let h = propose(propose(empty, cfg(1), 'developer', D), cfg(2), 'developer', D);
    h = decide(h, 2, 'owner', true, D);
    assert.throws(() => decide(h, 1, 'owner', true, D), err('older_than_live'));
    assert.equal(decide(h, 1, 'owner', false, D).entries[0].status, 'rejected');
  });
  it('rollback makes a new revision that still needs approval', () => {
    const h = rollback(live([1, 'first'], [2, 'second']), 1, 'developer', D);
    assert.equal(h.entries.length, 3);
    assert.equal(active(h).product.name, 'second');
    const done = decide(h, 3, 'owner', true, D);
    assert.equal(active(done).product.name, 'first');
    assert.equal(active(done).revision, 3);
    assert.throws(() => rollback(propose(h, cfg(9), 'developer', D), 9, 'developer', D), err('not_found'));
  });
  it('preview lists what changes and stores nothing', () => {
    const h = live([1, 'first']), before = JSON.stringify(h);
    assert.deepEqual(preview(h, cfg(2, 'second')), { ok: true, errors: [], changes: [{ path: 'product.name', from: '"first"', to: '"second"' }] });
    assert.equal(preview(h, cfg(2, '')).ok, false);
    assert.equal(JSON.stringify(h), before);
  });
  it('refuses a damaged history', () => {
    for (const h of [null, {}, { ...empty, schema: 'olib-tenant-history/2' }, { ...empty, entries: [null] }]) assert.throws(() => active(h), err('bad_history'));
    const h = live([1, 'a'], [2, 'b']);
    h.entries.reverse();
    assert.throws(() => active(h), err('bad_history'));
  });
});

describe('CFG-04: command', () => {
  it('runs a change from start to rollback, and a refused step leaves the file alone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'th-')), h = join(dir, 'h.json'), c = join(dir, 'c.json');
    const out = [], run = (...args) => main(args, s => out.push(s));
    writeFileSync(c, JSON.stringify(cfg(1)));
    assert.equal(run('init', h, 'example-centre'), 0);
    assert.equal(run('init', h, 'example-centre'), 1);
    assert.equal(run('active', h), 1);
    assert.equal(run('preview', h, c), 0);
    assert.equal(run('propose', h, c, 'developer'), 0);
    const before = readFileSync(h, 'utf8');
    assert.equal(run('approve', h, '1', 'developer'), 1);
    assert.equal(run('approve', h, '1x', 'owner'), 1);
    assert.equal(readFileSync(h, 'utf8'), before);
    assert.equal(run('approve', h, '1', 'owner'), 0);
    assert.equal(run('rollback', h, '1', 'developer'), 0);
    assert.equal(run('reject', h, '2', 'owner'), 0);
    out.length = 0;
    assert.equal(run('history', h), 0);
    assert.equal(out.length, 2);
    assert.equal(run('nonsense'), 2);
    assert.equal(run('active', join(dir, 'missing.json')), 1);
    assert.equal(out.at(-1), 'error: cannot_read_file');
    assert.equal(existsSync(h + '.tmp'), false);
  });
});
