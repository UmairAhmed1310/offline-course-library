import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { appSource } from '../helpers/app-source.js';

// PKG-03b: the ZIP reader in the CORE block (ADR-0002). Archives are built here, byte by byte, so every rule has a crafted case.
const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = appSource();
const core = html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'));
const EXPORT = '\n;globalThis.__Z__={ZP,zipCrc,zipScan,zipExtract,zipInflateNative,pkOpen,pkValidate};';
const ctx = createContext({ TextDecoder, DecompressionStream });
runInContext(core + EXPORT, ctx);
const { ZP, zipCrc, zipScan, zipExtract, zipInflateNative, pkOpen } = ctx.__Z__;
const ctxNo = createContext({ TextDecoder }); // a browser without DecompressionStream
runInContext(core + EXPORT, ctxNo);

const sha = async (u) => createHash('sha256').update(u).digest('hex');
const GOLD = join(root, 'test', 'fixtures', 'package', 'golden');
const walk = (d) => readdirSync(d).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? walk(f) : [f]; });
const goldFiles = () => walk(GOLD).sort().map((f) => ({ name: relative(GOLD, f).split(sep).join('/'), data: new Uint8Array(readFileSync(f)) }));
const codes = (r) => Array.from(r.errors, (e) => e.code);
const enc = (s) => new TextEncoder().encode(s);

// ---- a small ZIP writer with a hook for every field a test wants to break ----
function zip(entries, o = {}) {
  const parts = []; const cd = []; let off = 0;
  const w = (b) => { parts.push(b); off += b.length; };
  for (const e of entries) {
    const data = e.data ?? new Uint8Array(0);
    const method = e.method ?? 8;
    const packed = e.packed ?? (method === 8 ? new Uint8Array(deflateRawSync(data)) : data);
    const crc = e.crc ?? zipCrc(data), sz = e.sz ?? data.length, cs = e.cs ?? packed.length;
    const name = enc(e.name), lname = enc(e.localName ?? e.name);
    const flags = e.flags ?? 0;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(e.localFlags ?? flags, 6); lh.writeUInt16LE(e.localMethod ?? method, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12); lh.writeUInt32LE(e.localCrc ?? crc, 14); lh.writeUInt32LE(e.localCs ?? cs, 18); lh.writeUInt32LE(e.localSz ?? sz, 22);
    lh.writeUInt16LE(lname.length, 26); lh.writeUInt16LE(0, 28);
    const at = e.at ?? off;
    w(lh); w(lname); w(packed);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(e.made ?? 20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(flags, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(cs, 20); ch.writeUInt32LE(sz, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32); ch.writeUInt16LE(e.disk ?? 0, 34); ch.writeUInt16LE(0, 36); ch.writeUInt32LE(e.ext ?? 0, 38); ch.writeUInt32LE(at, 42);
    cd.push(Buffer.from(ch), Buffer.from(name));
  }
  const cdb = Buffer.concat(cd), cdOff = off;
  const eo = Buffer.alloc(22); eo.writeUInt32LE(0x06054b50, 0); eo.writeUInt16LE(o.disk ?? 0, 4); eo.writeUInt16LE(o.cdDisk ?? 0, 6);
  eo.writeUInt16LE(o.count ?? entries.length, 8); eo.writeUInt16LE(o.total ?? o.count ?? entries.length, 10); eo.writeUInt32LE(o.cdSize ?? cdb.length, 12); eo.writeUInt32LE(o.cdOffset ?? cdOff, 16);
  const comment = o.comment ? Buffer.from(o.comment) : Buffer.alloc(0); eo.writeUInt16LE(o.commentLen ?? comment.length, 20);
  return new Uint8Array(Buffer.concat([...parts.map((p) => Buffer.from(p)), cdb, o.beforeEocd ?? Buffer.alloc(0), eo, comment, o.after ?? Buffer.alloc(0)]));
}
const sound = () => zip(goldFiles());
const open = (u, inflate) => pkOpen(u, sha, inflate);
const one = (e, o) => zip([{ name: 'course.md', data: enc('x') }, ...(Array.isArray(e) ? e : [e])], o); // an archive that is wrong in a known way

describe('real archives', () => {
  it('opens the golden .olib.zip made by Python zipfile, with the generator\'s own method', async () => {
    const r = await open(new Uint8Array(readFileSync(join(root, 'test', 'fixtures', 'package', 'golden.olib.zip'))));
    assert.deepEqual(JSON.parse(JSON.stringify(r.errors)), []);
    assert.equal(r.ok, true); assert.equal(r.hashesChecked, true); assert.equal(r.entries.length, 26);
    assert.equal(Array.from(r.activities).length, 18);
  });
  it('opens an archive built here, deflated and stored', async () => {
    assert.equal((await open(sound())).ok, true);
    assert.equal((await open(zip(goldFiles().map((f) => ({ ...f, method: 0 }))))).ok, true);
  });
  it('gives back the exact bytes of every file', async () => {
    const r = await open(sound()); const want = Object.fromEntries(goldFiles().map((f) => [f.name, sha2(f.data)]));
    for (const e of r.entries) assert.equal(sha2(e.data), want[e.path], e.path);
  });
  it('does not change its input', async () => {
    const u = sound(); const before = sha2(u); await open(u); assert.equal(sha2(u), before);
  });
  it('a hash that differs from the manifest rejects the package (pkVerify runs)', async () => {
    const files = goldFiles().map((f) => f.name === 'assets/risk-template.csv' ? { ...f, data: enc('Item,Value\nX,1\n') } : f);
    const r = await open(zip(files)); assert.equal(r.ok, false);
    assert.ok(codes(r).some((c) => c === 'HASH_MISMATCH' || c === 'ASSET_BYTES'));
  });
});
function sha2(u) { return createHash('sha256').update(u).digest('hex'); }

describe('archive structure (zipScan)', () => {
  const bad = (u, code) => assert.ok(codes(zipScan(u)).includes(code), code + ' got ' + codes(zipScan(u)));
  it('rejects too small, not a zip, and an empty zip', () => {
    bad(new Uint8Array(5), 'ZIP_TOO_SMALL'); bad(new Uint8Array(100), 'ZIP_NO_EOCD'); bad(enc('PK'.repeat(40)), 'ZIP_NO_EOCD');
    bad(zip([]), 'ZIP_COUNT');
  });
  it('rejects two end records, data after the end, and a wrong comment length', () => {
    const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0);
    bad(one({ name: 'a.txt', data: enc('a') }, { beforeEocd: e }), 'ZIP_CD_BOUNDS'); // not an end record (its length does not reach the end); the extra bytes break the directory bounds
    const full = Buffer.from(e); full.writeUInt16LE(22, 20);
    bad(one({ name: 'a.txt', data: enc('a') }, { beforeEocd: full }), 'ZIP_EOCD_AMBIGUOUS');
    bad(one({ name: 'a.txt', data: enc('a') }, { after: Buffer.from('junk') }), 'ZIP_TRAILING_DATA');
    bad(one({ name: 'a.txt', data: enc('a') }, { commentLen: 5 }), 'ZIP_TRAILING_DATA');
  });
  it('rejects ZIP64, split archives and a wrong central directory', () => {
    bad(one({ name: 'a.txt', data: enc('a') }, { count: 0xffff, total: 0xffff }), 'ZIP_ZIP64');
    bad(one({ name: 'a.txt', data: enc('a') }, { cdOffset: 0xffffffff }), 'ZIP_ZIP64');
    bad(one({ name: 'a.txt', data: enc('a') }, { disk: 1 }), 'ZIP_MULTIDISK');
    bad(one({ name: 'a.txt', data: enc('a') }, { count: 2, total: 3 }), 'ZIP_MULTIDISK');
    bad(one({ name: 'a.txt', data: enc('a') }, { cdOffset: 3 }), 'ZIP_CD_BOUNDS');
    bad(one({ name: 'a.txt', data: enc('a') }, { count: 5, total: 5 }), 'ZIP_CD_BAD');
    bad(one({ name: 'a.txt', data: enc('a') }, { count: 1, total: 1 }), 'ZIP_CD_BAD'); // fewer records than the directory holds: unused bytes
  });
  it('rejects more entries than the limit', () => {
    bad(zip(Array.from({ length: ZP && 401 }, (_, i) => ({ name: `assets/f${i}.txt`, data: enc('a'), method: 0 }))), 'ZIP_COUNT');
  });
  it('rejects a name that is not UTF-8 or too long', () => {
    const u = one({ name: 'a.txt', data: enc('a') }); const i = Buffer.from(u).lastIndexOf(Buffer.from('a.txt')); u[i] = 0xff;
    assert.ok(codes(zipScan(u)).some((c) => c === 'ZIP_NAME'));
    bad(one({ name: 'a'.repeat(200), data: enc('a') }), 'ZIP_CD_BAD');
  });
  it('rejects methods other than stored and deflate, and a stored entry with two sizes', () => {
    bad(one({ name: 'a.txt', data: enc('a'), method: 99 }), 'ZIP_METHOD');
    bad(one({ name: 'a.txt', data: enc('a'), method: 0, sz: 9 }), 'ZIP_SIZE');
  });
  it('rejects a folder that holds data, and sizes beyond the limits', () => {
    bad(one({ name: 'assets/', data: enc('abc'), method: 0 }), 'ZIP_SIZE');
    bad(one({ name: 'a.txt', data: enc('a'), sz: ZP.maxEntry + 1 }), 'ZIP_SIZE');
    bad(one([1, 2, 3, 4, 5].map((i) => ({ name: `assets/b${i}.mp4`, data: enc('a'), sz: 24e6 }))), 'ZIP_SIZE');
  });
  it('rejects a damaged, mismatching or overlapping local header', () => {
    const u = one({ name: 'a.txt', data: enc('abc') }); const lo = Buffer.from(u).indexOf(Buffer.from('a.txt')) - 30;
    const hit = (fn, c) => { const v = u.slice(); fn(v); bad(v, c); };
    hit((v) => { v[lo] = 0; }, 'ZIP_LOCAL_BAD');
    bad(one({ name: 'a.txt', data: enc('a'), localName: 'b.txt' }), 'ZIP_LOCAL_MISMATCH');
    bad(one({ name: 'a.txt', data: enc('a'), localMethod: 0 }), 'ZIP_LOCAL_MISMATCH');
    bad(one({ name: 'a.txt', data: enc('a'), localCrc: 7 }), 'ZIP_LOCAL_MISMATCH');
    bad(one({ name: 'a.txt', data: enc('a'), localFlags: 1 }), 'ZIP_LOCAL_MISMATCH');
    bad(one({ name: 'a.txt', data: enc('a'), cs: 9999 }), 'ZIP_LOCAL_BAD');
    bad(one({ name: 'a.txt', data: enc('a'), at: 99999 }), 'ZIP_LOCAL_BAD');
    bad(zip([{ name: 'a.txt', data: enc('aaaaaaaaaaaa'), method: 0 }, { name: 'a.txt', data: enc('aaaaaaaaaaaa'), method: 0, at: 0 }]), 'ZIP_OVERLAP');
  });
  it('sets the facts pkValidate needs: encrypted bits and Unix link types', () => {
    const s = zipScan(one([{ name: 'e.txt', data: enc('a'), flags: 1 }, { name: 'f.txt', data: enc('a'), flags: 0x40 }, { name: 'g.txt', data: enc('a'), flags: 0x2000 },
      { name: 'l.txt', data: enc('a'), made: 0x031e, ext: (0o120777 << 16) >>> 0 }, { name: 'r.txt', data: enc('a'), made: 0x031e, ext: (0o100644 << 16) >>> 0 }, { name: 'd.txt', data: enc('a'), made: 0x031e, ext: (0o020644 << 16) >>> 0 }]));
    const by = Object.fromEntries(s.entries.map((e) => [e.path, e]));
    assert.deepEqual(['e.txt', 'f.txt', 'g.txt'].map((n) => by[n].enc), [true, true, true]);
    assert.deepEqual(['l.txt', 'r.txt', 'd.txt'].map((n) => by[n].link), [true, false, true]);
  });
});

describe('what pkValidate then does with the facts', () => {
  it('rejects encrypted and link entries before anything is unpacked', async () => {
    const files = goldFiles(); const seen = [];
    const spy = (c, max) => { seen.push(max); return zipInflateNative(c, max); };
    const enc1 = await open(zip([...files, { name: 'assets/e.txt', data: enc('a'), flags: 1 }]), spy);
    assert.ok(!seen.includes(1) || files.some((f) => f.data.length === 1)); // the 1-byte encrypted entry was never handed to inflate
    assert.ok(codes(enc1).includes('ENTRY_ENCRYPTED'));
    const lnk = await open(zip([...files, { name: 'assets/l.txt', data: enc('a'), made: 0x031e, ext: (0o120777 << 16) >>> 0 }]));
    assert.ok(codes(lnk).includes('ENTRY_LINK'), codes(lnk));
  });
  it('rejects duplicate names that other readers would merge', async () => {
    const r = await open(zip([...goldFiles(), { name: 'course.md', data: enc('second') }]));
    assert.ok(codes(r).includes('ENTRY_DUPLICATE'));
  });
  it('rejects traversal, absolute and backslash names', async () => {
    for (const [n, c] of [['../evil.md', 'PATH_TRAVERSAL'], ['/abs.md', 'PATH_ABSOLUTE'], ['assets\\x.png', 'PATH_BACKSLASH'], ['assets/../x.md', 'PATH_TRAVERSAL']])
      assert.ok(codes(await open(zip([...goldFiles(), { name: n, data: enc('a') }]))).includes(c), n);
  });
  it('rejects a layout the format does not allow', async () => {
    assert.ok(codes(await open(zip([...goldFiles(), { name: 'teacher/guide.md', data: enc('a') }]))).includes('LAYOUT_UNEXPECTED'));
  });
});

describe('unpacking (zipExtract) and the output cap', () => {
  it('rejects a CRC that does not match', async () => {
    const r = await open(one({ name: 'a.txt', data: enc('hello'), crc: 123 })); assert.ok(codes(r).includes('ZIP_CRC'));
  });
  it('a declared size larger than the real data is rejected', async () => {
    const r = await open(one({ name: 'a.txt', data: enc('hello'), sz: 50, localSz: 50 })); assert.ok(codes(r).includes('ZIP_SIZE_MISMATCH'));
  });
  it('a declared size smaller than the real data is rejected, and the cap given to inflate is the declared size', async () => {
    const real = new Uint8Array(3e6); const asked = [];
    const spy = (c, max) => { asked.push(max); return zipInflateNative(c, max); };
    const r = await open(one({ name: 'a.txt', data: real, sz: 100, localSz: 100 }), spy);
    assert.ok(codes(r).includes('ZIP_INFLATE')); assert.deepEqual(asked, [1, 100]);
  });
  it('a bomb that tells the truth is refused before anything is inflated', async () => {
    let called = 0; const bomb = new Uint8Array(100e6); // 100 MB of zeros, about 100 KB packed
    const u = one({ name: 'assets/b.txt', data: bomb });
    const r = await open(u, async () => { called++; return new Uint8Array(0); });
    assert.ok(codes(r).includes('ZIP_SIZE')); assert.equal(called, 0);
  });
  it('damaged deflate data is rejected, not repaired', async () => {
    const good = new Uint8Array(deflateRawSync(enc('hello hello hello hello'))); const packed = good.slice(); packed[2] ^= 0xff;
    const r = await open(one({ name: 'a.txt', data: enc('hello hello hello hello'), packed })); assert.equal(r.ok, false); assert.ok(codes(r).some((c) => ['ZIP_INFLATE', 'ZIP_CRC', 'ZIP_SIZE_MISMATCH'].includes(c)), codes(r));
  });
  it('a truncated deflate stream is rejected', async () => {
    const full = new Uint8Array(deflateRawSync(new Uint8Array(5000).fill(7)));
    const r = await open(one({ name: 'a.txt', data: new Uint8Array(5000).fill(7), packed: full.slice(0, full.length - 3) }));
    assert.ok(codes(r).includes('ZIP_INFLATE') || codes(r).includes('ZIP_SIZE_MISMATCH') || codes(r).includes('ZIP_LOCAL_BAD'));
  });
  it('a browser without DecompressionStream says so for compressed entries, and still opens stored ones', async () => {
    const { pkOpen: open2 } = ctxNo.__Z__;
    const r = await open2(sound(), sha);
    assert.ok(Array.from(r.errors, (e) => e.code).includes('ZIP_INFLATE'));
    assert.match(r.errors[0].msg, /cannot unpack/);
    const stored = await open2(zip(goldFiles().map((f) => ({ ...f, method: 0 }))), sha);
    assert.equal(stored.ok, true);
  });
  it('a browser that has DecompressionStream but not the deflate-raw format says so, not "damaged data"', async () => {
    class OldStream { constructor(f) { if (f !== 'deflate') throw new TypeError('Unsupported compression format'); } }
    const c3 = createContext({ TextDecoder, DecompressionStream: OldStream }); runInContext(core + EXPORT, c3);
    const r = await c3.__Z__.pkOpen(sound(), sha);
    assert.equal(r.ok, false); assert.match(r.errors[0].msg, /cannot unpack/);
  });
  it('an injected inflate is used (the fallback hook)', async () => {
    let n = 0; const r = await open(sound(), (c, max) => { n++; return zipInflateNative(c, max); });
    assert.equal(r.ok, true); assert.ok(n > 0);
  });
});


  it('rejects valid UTF-8 Unicode paths at the package-schema boundary (while the ZIP directory decodes them)', async () => {
    const u = zip([...goldFiles(), { name: 'assets/café.txt', data: enc('synthetic unicode path') }]);
    assert.deepEqual(JSON.parse(JSON.stringify(zipScan(u).errors)), []);
    const r = await open(u);
    assert.equal(r.ok, false);
    assert.ok(codes(r).includes('PATH_NAME'), codes(r));
  });

  it('rejects a case variant of a listed path, because upper-case names are not allowed', async () => {
    const r = await open(zip([...goldFiles(), { name: 'assets/Risk-Template.csv', data: enc('second file') }]));
    assert.equal(r.ok, false);
    assert.ok(codes(r).includes('PATH_NAME'), codes(r));
  });

describe('hostile input never throws and never passes', () => {
  it('every prefix of a small archive is rejected, none throws', async () => {
    const u = zip(goldFiles().slice(0, 3).map((f) => ({ ...f, method: 0 })));
    for (let n = 0; n < u.length; n += 7) { const r = zipScan(u.slice(0, n)); assert.ok(r.errors.length > 0, 'prefix ' + n); }
  });
  it('2000 seeded byte flips and cuts on the golden archive: no throw, no hang, and anything accepted is fully verified', async () => {
    const base = new Uint8Array(readFileSync(join(root, 'test', 'fixtures', 'package', 'golden.olib.zip')));
    let s = 12345; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    let accepted = 0;
    for (let i = 0; i < 2000; i++) {
      const u = base.slice(); const k = 1 + Math.floor(rnd() * 3);
      for (let j = 0; j < k; j++) u[Math.floor(rnd() * u.length)] = Math.floor(rnd() * 256);
      const v = rnd() < 0.1 ? u.slice(0, Math.floor(rnd() * u.length)) : u;
      const r = await open(v);
      if (r.ok) { accepted++; for (const e of r.entries) if (!e.dir) assert.equal(e.data.length, e.size); }
    }
    assert.ok(accepted < 2000);
  });
  it('junk that is not an archive at all', async () => {
    for (const j of [null, undefined, 5, 'zip', {}, [], new Uint8Array(0), new Uint8Array(1e5)]) { const r = await open(j); assert.equal(r.ok, false); }
  });
});

// PKG-03d: the bytes of an end record inside a file (a .docx, .xlsx or .pptx is a ZIP itself) must not reject the package.
describe('PKG-03d: which record ends the archive', () => {
  const rec = (commentLen = 0, tail = '') => { const b = Buffer.alloc(22); b.writeUInt32LE(0x06054b50, 0); b.writeUInt16LE(commentLen, 20); return Buffer.concat([b, Buffer.from(tail)]); };
  const inner = () => zip([{ name: 'word.xml', data: enc('<x/>') }]);
  const scan = (u) => codes(zipScan(u));

  it('accepts a ZIP file stored as it is, at the end of the archive', () => {
    assert.deepEqual(scan(one({ name: 'a.docx', data: inner(), method: 0 })), []);
  });

  it('accepts one held in uncompressed deflate blocks, so its bytes stay readable', () => {
    const data = inner();
    const u = one({ name: 'a.docx', data, packed: new Uint8Array(deflateRawSync(data, { level: 0 })) }); // level 0 = stored blocks, as deflate emits for data it cannot shrink
    const b = Buffer.from(u); let records = 0;
    for (let i = b.indexOf('PK\x05\x06'); i >= 0; i = b.indexOf('PK\x05\x06', i + 1)) records++;
    assert.equal(records, 2, 'the inner end record really is visible in the archive');
    assert.deepEqual(scan(u), []);
  });

  it('opens a whole package with a Word asset, listed and hash-checked', async () => {
    const doc = inner();
    const files = goldFiles().map((f) => {
      if (f.name !== 'manifest.json') return f;
      const m = JSON.parse(Buffer.from(f.data));
      m.assets.push({ path: 'assets/template.docx', sha256: sha2(doc), bytes: doc.length, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', licence: 'original', source: '' });
      return { ...f, data: enc(JSON.stringify(m)) };
    });
    const r = await open(zip([...files, { name: 'assets/template.docx', data: doc, method: 0 }]));
    assert.deepEqual(JSON.parse(JSON.stringify(r.errors)), []);
    assert.equal(sha2(r.entries.find((e) => e.path === 'assets/template.docx').data), sha2(doc));
  });

  it('refuses two records that both reach the end (another tool could pick the other one)', () => {
    assert.deepEqual(scan(one({ name: 'a.txt', data: enc('a') }, { comment: rec() })), ['ZIP_EOCD_AMBIGUOUS']);
  });

  it('refuses it when an earlier record reaches the end and the last one does not', () => {
    for (const comment of [rec(5), rec(0, 'tail')]) assert.deepEqual(scan(one({ name: 'a.txt', data: enc('a') }, { comment })), ['ZIP_EOCD_AMBIGUOUS']);
  });

  it('refuses a second whole archive appended to the first', () => {
    assert.ok(scan(new Uint8Array(Buffer.concat([Buffer.from(sound()), Buffer.from(inner())]))).length > 0);
  });
});
