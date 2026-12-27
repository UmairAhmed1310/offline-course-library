import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appSource } from '../helpers/app-source.js';

// PKG-04a: the pure half of package storage. The IndexedDB adapter is tested in a real browser (test/e2e/package-store.test.js).
const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = appSource();
const core = html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'));
const ctx = createContext({ TextDecoder, DecompressionStream, btoa, atob });
runInContext(core + '\n;globalThis.__P__={PK,PKC,pkCopyText,pkCopyRead,pkOpen,pkSplit,pkJoin,pkRecordOk,pkSameFiles,pkUnused};', ctx);
const { PK, PKC, pkCopyText, pkCopyRead, pkOpen, pkSplit, pkJoin, pkRecordOk, pkSameFiles, pkUnused } = ctx.__P__;

const sha = async (u) => createHash('sha256').update(u).digest('hex');
const zipBytes = new Uint8Array(readFileSync(join(root, 'test', 'fixtures', 'package', 'golden.olib.zip')));
const opened = () => pkOpen(zipBytes, sha);
const split = async () => pkSplit(await opened(), sha, '2026-12-23T00:00:00.000Z');
const clone = (r) => JSON.parse(JSON.stringify(r));

describe('PKG-04a: split a verified package', () => {
  it('lists every file once, sorted, with a matching hash and size', async () => {
    const res = await opened();
    const { record, blobs, error } = await split();
    assert.equal(error, undefined);
    assert.equal(record.cid, res.manifest.course_id);
    assert.equal(record.ver, res.manifest.course_version);
    assert.equal(record.at, '2026-12-23T00:00:00.000Z');
    assert.equal(record.signature, 'not-checked'); // never claim a signature check
    const paths = Array.from(record.files, (f) => f.path);
    assert.deepEqual(paths, Array.from(res.entries).filter((e) => !e.dir).map((e) => e.path).sort());
    for (const f of record.files) {
      assert.equal(await sha(blobs.get(f.sha256)), f.sha256);
      assert.equal(blobs.get(f.sha256).length, f.bytes);
    }
    assert.ok(pkRecordOk(record));
  });

  it('copies each file, so stored bytes do not drag the archive buffer along', async () => {
    const res = await opened();
    for (const e of res.entries) { // make every file a view into a bigger buffer, as a stored (uncompressed) ZIP entry can be
      const big = new Uint8Array(e.data.length + 64); big.set(e.data, 32); e.data = big.subarray(32, 32 + e.data.length);
    }
    const { blobs } = await pkSplit(res, sha, '');
    for (const d of blobs.values()) assert.equal(d.buffer.byteLength, d.byteLength);
  });

  it('keeps equal bytes once', async () => {
    const res = await opened();
    const a = res.entries.find((e) => e.path === 'course.md');
    res.entries.push({ path: 'assets/copy.md', size: a.data.length, data: a.data.slice() });
    const { record, blobs } = await pkSplit(res, sha, '');
    assert.equal(record.files.length - blobs.size, 1);
  });

  it('refuses anything that pkOpen did not pass', async () => {
    const good = await opened();
    for (const bad of [null, {}, { ...good, ok: false }, { ...good, hashesChecked: false }, { ...good, entries: null }, { ...good, manifest: null },
      { ...good, manifest: { ...good.manifest, course_id: '../x' } }, { ...good, manifest: { ...good.manifest, course_version: '1' } }]) {
      assert.equal((await pkSplit(bad, sha, '')).error, 'NOT_VERIFIED');
    }
  });
});

describe('PKG-04a: stored records are not trusted', () => {
  it('rejects every damaged shape', async () => {
    const { record } = await split();
    const breaks = [
      (r) => { r.v = 2; }, (r) => { r.cid = 'A B'; }, (r) => { r.cid = 5; }, (r) => { r.ver = 'x'; }, (r) => { r.files = []; }, (r) => { r.files = 'x'; },
      (r) => { r.files[0] = null; }, (r) => { r.files[0].path = '../course.md'; }, (r) => { r.files[0].path = 'other/x.json'; }, (r) => { r.files[0].path = 'assets/Bad Name.md'; },
      (r) => { r.files[1] = r.files[0]; }, (r) => { r.files[0].sha256 = 'zz'; }, (r) => { r.files[0].bytes = -1; }, (r) => { r.files[0].bytes = 1.5; },
      (r) => { r.files[0].bytes = PK.maxMB * 1e6 + 1; },
      (r) => { r.files = Array.from({ length: PK.maxEntries + 1 }, (_, i) => ({ path: `assets/a${i}.md`, sha256: 'a'.repeat(64), bytes: 1 })); },
    ];
    breaks.forEach((b, i) => { const r = clone(record); b(r); assert.equal(pkRecordOk(r), false, `case ${i}`); });
    for (const r of [null, undefined, 'x', 1]) assert.equal(pkRecordOk(r), false);
  });

  it('rebuilds exactly the same files', async () => {
    const res = await opened();
    const { record, blobs } = await split();
    const j = await pkJoin(record, blobs, sha);
    assert.equal(j.error, undefined);
    for (const e of res.entries.filter((x) => !x.dir)) {
      const back = j.entries.find((x) => x.path === e.path);
      assert.equal(back.size, e.data.length);
      assert.deepEqual(Buffer.from(back.data), Buffer.from(e.data));
    }
  });

  it('a missing, changed or short file gives CORRUPT and no files', async () => {
    const { record, blobs } = await split();
    const h = record.files[0].sha256;
    const flipped = blobs.get(h).slice(); flipped[0] ^= 1;
    for (const value of [undefined, flipped, blobs.get(h).slice(1)]) {
      const m = new Map(blobs); if (value) m.set(h, value); else m.delete(h);
      const j = await pkJoin(record, m, sha);
      assert.equal(j.error, 'CORRUPT'); assert.equal(j.path, record.files[0].path); assert.equal(j.entries, undefined);
    }
    const wrongSize = clone(record); wrongSize.files[0].bytes += 1;
    assert.equal((await pkJoin(wrongSize, blobs, sha)).error, 'CORRUPT');
    assert.equal((await pkJoin({ v: 9 }, blobs, sha)).error, 'CORRUPT');
  });
});

describe('PKG-04a: same release, and what may be deleted', () => {
  it('any change of path, hash, size or count is a different release', async () => {
    const { record } = await split();
    assert.ok(pkSameFiles(record, clone(record)));
    for (const b of [(r) => { r.files[0].path = 'x'; }, (r) => { r.files[0].sha256 = 'b'.repeat(64); }, (r) => { r.files[0].bytes += 1; },
      (r) => { r.files.pop(); }, (r) => { r.files.push({ ...r.files[0] }); }]) {
      const r = clone(record); b(r); assert.equal(pkSameFiles(record, r), false);
    }
  });

  it('only files that no other record names are unused, each once', () => {
    const rec = (...h) => ({ files: h.map((x) => ({ sha256: x })) });
    assert.deepEqual(Array.from(pkUnused(rec('a', 'b', 'b', 'c'), [rec('c', 'd')])), ['a', 'b']);
    assert.deepEqual(Array.from(pkUnused(rec('a'), [])), ['a']);
    assert.deepEqual(Array.from(pkUnused(rec('a'), [rec('a')])), []);
  });
});

describe('PKG-04b: backup copy of a package', () => {
  const make = async () => {
    const { record, blobs } = await split();
    const j = await pkJoin(record, blobs, sha);
    return { record, entries: j.entries, text: pkCopyText(j.record, j.entries) };
  };
  const edit = async (fn) => { const d = JSON.parse((await make()).text); await fn(d); return pkCopyRead(JSON.stringify(d), sha); };

  it('reads back the same files, validated and hash-checked', async () => {
    const { record, entries, text } = await make();
    const r = await pkCopyRead(text, sha);
    assert.equal(r.ok, true);
    assert.equal(r.hashesChecked, true);
    assert.equal(r.signature, 'not-checked');
    assert.equal(r.at, record.at);
    assert.equal(r.manifest.course_id, record.cid);
    assert.equal(r.entries.length, entries.length);
    for (const e of entries) assert.deepEqual(Buffer.from(r.entries.find((x) => x.path === e.path).data), Buffer.from(e.data));
    assert.ok(pkSameFiles(record, (await pkSplit(r, sha, '')).record));
  });

  it('keeps a binary file larger than one base64 chunk exactly', async () => {
    const data = new Uint8Array(70001).map((_, i) => (i * 31) % 256);
    const h = await sha(data);
    const d = JSON.parse(pkCopyText({ files: [{ path: 'assets/a.md', sha256: h }] }, [{ path: 'assets/a.md', data }]));
    assert.equal(await sha(Buffer.from(d.blobs[h], 'base64')), h);
    assert.equal(d.blobs[h], Buffer.from(data).toString('base64'));
  });

  it('refuses what is not a copy', async () => {
    for (const t of [null, 5, '', 'x', 'null', '{}', '{"format":"olib-backup","schema":1}']) assert.equal((await pkCopyRead(t, sha)).code, 'NOT_A_COPY', String(t));
    assert.equal((await edit((d) => { d.schema = 2; })).code, 'NEWER');
    assert.equal((await edit((d) => { d.schema = 0; })).code, 'NOT_A_COPY');
    const huge = { length: PKC.chars + 1 };
    assert.equal((await pkCopyRead(huge, sha)).code, 'NOT_A_COPY'); // only real strings are read
    assert.equal((await pkCopyRead(' '.repeat(PKC.chars + 1), sha)).code, 'TOO_BIG');
  });

  it('a damaged copy is CORRUPT', async () => {
    const h = (d) => d.record.files[0].sha256;
    for (const fn of [(d) => { delete d.record; }, (d) => { delete d.blobs; }, (d) => { delete d.blobs[h(d)]; }, (d) => { d.blobs[h(d)] = 5; },
      (d) => { d.blobs[h(d)] = '!!!'; }, (d) => { d.blobs[h(d)] = Buffer.from('other').toString('base64'); }]) {
      assert.equal((await edit(fn)).code, 'CORRUPT', String(fn));
    }
  });

  it('matching hashes do not get a bad package past the validator', async () => {
    const r = await edit(async (d) => {
      const f = d.record.files.find((x) => x.path === 'manifest.json');
      const data = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(d.blobs[f.sha256], 'base64')), package_schema: 'olib-package/9' }));
      f.sha256 = await sha(data); f.bytes = data.length; d.blobs[f.sha256] = data.toString('base64');
    });
    assert.equal(r.code, 'INVALID');
    assert.ok(r.errors.some((e) => e.code === 'MANIFEST_SCHEMA'));
  });
});
