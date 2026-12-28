// CFG-04: change history of one tenant's configuration (docs/TENANT-CONFIG-HISTORY.md).
// Preview, propose, approve or reject, roll back. Only an approved, valid revision is ever live.
// The history file is private: it is never committed or published.
import { readFileSync, writeFileSync, renameSync, existsSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { validate } from '../config/tenant/tenant-config.mjs';

export const CONTRACT = 'olib-tenant-history/1';
export const ROLES = Object.freeze(['owner', 'tenant-admin', 'developer']);
const APPROVERS = ['owner', 'tenant-admin'];
const MAX_ENTRIES = 1000;
const SCHEMA = JSON.parse(readFileSync(new URL('../config/tenant/tenant-config.schema.json', import.meta.url), 'utf8'));

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const fail = code => { throw new Error(code); };

function checked(history) {
  if (!isObj(history) || history.schema !== CONTRACT || typeof history.tenantId !== 'string' || !Array.isArray(history.entries)) fail('bad_history');
  let last = 0;
  for (const e of history.entries) {
    if (!isObj(e) || !isObj(e.config) || !Number.isInteger(e.config.revision) || e.config.revision <= last
      || !['proposed', 'approved', 'rejected'].includes(e.status)) fail('bad_history');
    last = e.config.revision;
  }
  return history;
}
// The configuration itself carries no tenant id: one file per tenant is what keeps them apart.
const usable = c => validate(c, SCHEMA).ok;

/** The live configuration: the newest approved revision that is still valid. null if there is none. */
export function active(history) {
  const h = checked(history);
  const e = h.entries.findLast(x => x.status === 'approved' && usable(x.config));
  return e ? e.config : null;
}

function flatten(v, path, out) {
  if (isObj(v)) for (const k of Object.keys(v)) flatten(v[k], path ? `${path}.${k}` : k, out);
  else out.set(path, JSON.stringify(v));
  return out;
}

/** What would change against the live configuration. Nothing is stored. */
export function preview(history, config) {
  const h = checked(history);
  const errors = [...validate(config, SCHEMA).errors];
  if (errors.length) return { ok: false, errors, changes: [] };
  const before = flatten(active(h) || {}, '', new Map()), after = flatten(config, '', new Map());
  const changes = [...new Set([...before.keys(), ...after.keys()])].sort()
    .filter(k => k !== 'revision' && before.get(k) !== after.get(k))
    .map(path => ({ path, from: before.get(path) ?? '(not set)', to: after.get(path) ?? '(not set)' }));
  return { ok: true, errors, changes };
}

const newest = h => h.entries.length ? h.entries[h.entries.length - 1].config.revision : 0;

/** Returns a NEW history with the change waiting for approval. It is not live. */
export function propose(history, config, role, date) {
  const h = checked(history);
  if (!ROLES.includes(role)) fail('unknown_role');
  if (!preview(h, config).ok) fail('invalid_config');
  if (config.revision <= newest(h)) fail('revision_not_newer');
  if (h.entries.length >= MAX_ENTRIES) fail('history_full');
  return { ...h, entries: [...h.entries, { config: structuredClone(config), status: 'proposed', proposedBy: role, proposedOn: date }] };
}

/** Approve or reject a waiting revision. Never by the role that proposed it. */
export function decide(history, revision, role, approve, date) {
  const h = checked(history);
  if (!APPROVERS.includes(role)) fail('role_cannot_decide');
  const i = h.entries.findIndex(e => e.config.revision === revision);
  const e = h.entries[i];
  if (!e) fail('not_found');
  if (e.status !== 'proposed') fail('already_decided');
  if (approve) {
    if (e.proposedBy === role) fail('own_proposal');
    if (!usable(e.config)) fail('invalid_config');
    const live = active(h);
    if (live && live.revision > revision) fail('older_than_live'); // it would be hidden by the newer one
  }
  const entries = [...h.entries];
  entries[i] = { ...e, status: approve ? 'approved' : 'rejected', decidedBy: role, decidedOn: date };
  return { ...h, entries };
}

/** Proposes the content of an earlier APPROVED revision as a new one. It still needs approval. */
export function rollback(history, toRevision, role, date) {
  const h = checked(history);
  const e = h.entries.find(x => x.config.revision === toRevision && x.status === 'approved');
  if (!e) fail('not_found');
  return propose(h, { ...e.config, revision: newest(h) + 1 }, role, date);
}

const json = p => JSON.parse(readFileSync(p, 'utf8'));
// Written beside the file and renamed, so a crash does not leave half a history.
const save = (p, h) => { writeFileSync(p + '.tmp', JSON.stringify(h, null, 2) + '\n', { mode: 0o600 }); renameSync(p + '.tmp', p); };
const num = s => /^[1-9]\d{0,6}$/.test(s || '') ? +s : fail('bad_revision');

export function main([cmd, file, a, b], out = console.log) {
  try {
    const today = new Date().toISOString().slice(0, 10);
    if (cmd === 'init' && file && /^[a-z][a-z0-9-]{1,39}$/.test(a || '')) {
      if (existsSync(file)) fail('file_exists');
      save(file, { schema: CONTRACT, tenantId: a, entries: [] });
    } else if (cmd === 'preview') {
      const r = preview(json(file), json(a));
      out(JSON.stringify(r, null, 2));
      return r.ok ? 0 : 1;
    } else if (cmd === 'active') {
      const c = active(json(file));
      if (!c) fail('nothing_live');
      out(JSON.stringify(c, null, 2));
    } else if (cmd === 'history') {
      for (const e of checked(json(file)).entries) out(`${e.config.revision} ${e.status} proposed:${e.proposedBy} ${e.proposedOn}${e.decidedBy ? ` decided:${e.decidedBy} ${e.decidedOn}` : ''}`);
    } else if (cmd === 'propose') save(file, propose(json(file), json(a), b, today));
    else if (cmd === 'approve' || cmd === 'reject') save(file, decide(json(file), num(a), b, cmd === 'approve', today));
    else if (cmd === 'rollback') save(file, rollback(json(file), num(a), b, today));
    else {
      out('usage: tenant-history.mjs init <history> <tenant-id> | preview <history> <config> | propose <history> <config> <role> | approve|reject|rollback <history> <revision> <role> | active|history <history>');
      return 2;
    }
    return 0;
  } catch (e) {
    out(`error: ${/^[a-z_]+$/.test(e.message) ? e.message : 'cannot_read_file'}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
