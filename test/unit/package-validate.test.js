import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { createHash } from 'node:crypto';
import { appSource } from '../helpers/app-source.js';

// PKG-03a: the pure package validator in the CORE block. No ZIP reading, no storage, no UI.
const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = appSource();
const core = html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'));
const ctx = createContext({ TextDecoder });
runInContext(core + '\n;globalThis.__P__={PK,pkPath,pkExt,pkLayout,pkValidate,pkHashes,pkVerify};', ctx);
const { PK, pkPath, pkValidate, pkHashes, pkVerify } = ctx.__P__;

const GOLD = join(root, 'test', 'fixtures', 'package', 'golden');
const walk = (d) => readdirSync(d).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? walk(f) : [f]; });
const golden = () => walk(GOLD).sort().map((f) => { const data = new Uint8Array(readFileSync(f)); return { path: relative(GOLD, f).split(sep).join('/'), size: data.length, data }; });
const enc = (s) => new TextEncoder().encode(s);
const put = (es, path, bytes) => { const data = typeof bytes === 'string' ? enc(bytes) : bytes; return [...es.filter((e) => e.path !== path), { path, size: data.length, data }]; };
const drop = (es, path) => es.filter((e) => e.path !== path);
const text = (es, path) => new TextDecoder().decode(es.find((e) => e.path === path).data);
const edit = (es, path, fn) => { const j = JSON.parse(text(es, path)); const r = fn(j); return put(es, path, JSON.stringify(r === undefined ? j : r)); };
const plain = (x) => JSON.parse(JSON.stringify(x)); // results come from another vm realm; compare plain copies
const codes = (r) => Array.from(r.errors, (e) => e.code);
const sha = (u8) => createHash('sha256').update(u8).digest('hex');
const ACT = 'activities/act-quiz-layers.json';

describe('golden package (built by the skill\'s own fixture builder)', () => {
  it('passes with no errors, all 16 activity types and 4 assets', () => {
    const r = pkValidate(golden());
    assert.deepEqual(plain(r.errors), []);
    assert.equal(r.ok, true);
    assert.equal(r.activities.length, 18);
    assert.equal(r.assets.length, 4);
    const types = new Set(Array.from(r.activities, (id) => JSON.parse(text(golden(), `activities/${id}.json`)).type));
    assert.equal(types.size, 16);
  });
  it('always warns that the signature was not checked', () => {
    const r = pkValidate(golden());
    assert.equal(r.signature, 'not-checked');
    assert.ok(r.warnings.some((w) => w.code === 'PKG_UNSIGNED'));
  });
  it('does not change its input', () => {
    const es = golden(); const before = JSON.stringify(es.map((e) => [e.path, e.size, sha(e.data)]));
    pkValidate(es);
    assert.equal(JSON.stringify(es.map((e) => [e.path, e.size, sha(e.data)])), before);
  });
  it('hashes match, and a changed byte is caught', async () => {
    assert.deepEqual(plain(await pkHashes(golden(), async (u) => sha(u))), []);
    const t = golden(); const e = t.find((x) => x.path === 'assets/risk-template.csv'); e.data = e.data.slice(); e.data[0] ^= 1;
    const bad = await pkHashes(t, async (u) => sha(u));
    assert.deepEqual(Array.from(bad, (x) => [x.code, x.path]), [['HASH_MISMATCH', 'assets/risk-template.csv']]);
  });
  it('a wrong mime in the manifest is only a warning, and the importer never uses it', () => {
    const r = pkValidate(edit(golden(), 'manifest.json', (m) => { m.assets[0].mime = 'text/plain'; }));
    assert.equal(r.ok, true); assert.ok(r.warnings.some((w) => w.code === 'ASSET_MIME'));
  });
  it('pkVerify is ok only when the layout, the manifest and every hash pass', async () => {
    const good = await pkVerify(golden(), async (u) => sha(u));
    assert.equal(good.ok, true); assert.equal(good.hashesChecked, true);
    const bad = await pkVerify(edit(golden(), 'manifest.json', (m) => { m.assets[0].sha256 = '0'.repeat(64); }), async (u) => sha(u));
    assert.equal(bad.ok, false); assert.ok(codes(bad).includes('HASH_MISMATCH'));
    const early = await pkVerify(drop(golden(), 'course.md'), async (u) => sha(u));
    assert.equal(early.ok, false); assert.equal(early.hashesChecked, false);
  });
  it('a failing hash function is reported, not thrown', async () => {
    const bad = await pkHashes(golden(), async () => { throw new Error('x'); });
    assert.ok(bad.length === 4 && bad.every((x) => x.code === 'HASH_FAILED'));
  });
});

describe('paths (Zip Slip and friends)', () => {
  const cases = [
    ['../evil.md', 'PATH_TRAVERSAL'], ['assets/../x.md', 'PATH_TRAVERSAL'], ['./course.md', 'PATH_TRAVERSAL'], ['/etc/passwd', 'PATH_ABSOLUTE'],
    ['C:evil.md', 'PATH_ABSOLUTE'], ['assets\\x.png', 'PATH_BACKSLASH'], ['assets//x.png', 'PATH_EMPTY_SEGMENT'], ['assets/', 'PATH_EMPTY_SEGMENT'],
    ['assets/x\u0000.png', 'PATH_CONTROL'], ['assets/Photo.png', 'PATH_NAME'], ['assets/a b.png', 'PATH_NAME'], ['assets/%2e%2e', 'PATH_NAME'],
    ['assets/\u202egnp.exe', 'PATH_NAME'], ['', 'PATH_EMPTY'], [null, 'PATH_EMPTY'], ['a/'.repeat(70) + 'x', 'PATH_TOO_LONG'],
  ];
  for (const [p, code] of cases) it(`rejects ${JSON.stringify(p)} as ${code}`, () => assert.equal(pkPath(p), code));
  it('accepts normal names', () => { for (const p of ['course.md', 'assets/browser-bar.svg', 'activities/act-a.json']) assert.equal(pkPath(p), ''); });
  it('a package with a traversal entry is rejected and its contents are not read', () => {
    const r = pkValidate([...golden(), { path: '../evil.md', size: 1, data: enc('x') }]);
    assert.equal(r.ok, false); assert.ok(codes(r).includes('PATH_TRAVERSAL'));
    assert.equal(r.manifest, null);
  });
  it('rejects duplicate paths, also when only the case differs', () => {
    const es = golden(); const e = es.find((x) => x.path === 'course.md');
    assert.ok(codes(pkValidate([...es, { ...e }])).includes('ENTRY_DUPLICATE'));
    assert.ok(codes(pkValidate([...es, { ...e, path: 'COURSE.md' }])).includes('PATH_NAME'));
  });
  it('rejects links and encrypted entries', () => {
    assert.ok(codes(pkValidate([...golden(), { path: 'assets/l.png', size: 0, link: true }])).includes('ENTRY_LINK'));
    assert.ok(codes(pkValidate([...golden(), { path: 'assets/e.png', size: 5, enc: true }])).includes('ENTRY_ENCRYPTED'));
  });
  it('rejects files in places the layout does not allow', () => {
    for (const [p, c] of [['notes.txt', 'LAYOUT_UNEXPECTED'], ['teacher/guide.md', 'LAYOUT_UNEXPECTED'], ['assets/sub/x.png', 'LAYOUT_UNEXPECTED'], ['activities/x.txt', 'LAYOUT_UNEXPECTED'], ['sims/x.js', 'LAYOUT_UNEXPECTED'], ['assets/x.html', 'LAYOUT_EXT'], ['assets/x.exe', 'LAYOUT_EXT'], ['assets/x.gif', 'LAYOUT_EXT']])
      assert.ok(codes(pkValidate([...golden(), { path: p, size: 3, data: enc('abc') }])).includes(c), p);
  });
  it('folder entries are ignored, never trusted', () => {
    const r = pkValidate([...golden(), { path: 'assets/', size: 0, dir: true }]);
    assert.equal(r.ok, true);
  });
});

describe('limits', () => {
  it('rejects an empty or non-array input and does not throw on junk', () => {
    assert.ok(codes(pkValidate([])).includes('ENTRIES_EMPTY'));
    assert.ok(codes(pkValidate(null)).includes('ENTRIES_EMPTY'));
    assert.doesNotThrow(() => pkValidate([null, 5, 'x', {}, { path: 5 }, { path: 'course.md' }, { path: 'course.md', size: -1 }]));
  });
  it('rejects more entries than the limit', () => {
    const es = Array.from({ length: PK.maxEntries + 1 }, (_, i) => ({ path: `assets/f${i}.txt`, size: 1, data: enc('a') }));
    assert.deepEqual(codes(pkValidate(es)), ['ENTRIES_TOO_MANY']);
  });
  it('rejects a declared size that differs from the bytes', () => {
    const es = golden().map((e) => e.path === 'course.md' ? { ...e, size: e.size + 1 } : e);
    assert.ok(codes(pkValidate(es)).includes('SIZE_MISMATCH'));
  });
  it('rejects a missing or fractional size', () => {
    assert.ok(codes(pkValidate([{ path: 'course.md' }])).includes('SIZE_BAD'));
    assert.ok(codes(pkValidate([{ path: 'course.md', size: 1.5 }])).includes('SIZE_BAD'));
  });
  it('rejects a file over its type limit (declared size, no bytes needed)', () => {
    const big = (p, n) => pkValidate([...golden(), { path: p, size: n }]);
    assert.ok(codes(big('assets/big.png', 2e6 + 1)).includes('FILE_TOO_BIG'));
    assert.ok(codes(big('assets/big.svg', 2e5 + 1)).includes('FILE_TOO_BIG'));
    assert.ok(codes(big('assets/big.mp4', 25e6 + 1)).includes('FILE_TOO_BIG'));
    assert.ok(codes(big('sims/big.html', 2e5 + 1)).includes('FILE_TOO_BIG'));
    assert.ok(!codes(big('assets/ok.mp4', 25e6)).includes('FILE_TOO_BIG'));
  });
  it('rejects a package that expands past the hard limit, whatever its manifest says', () => {
    const r = pkValidate([...golden(), ...Array.from({ length: 5 }, (_, i) => ({ path: `assets/v${i}.mp4`, size: 25e6 }))]);
    assert.ok(codes(r).includes('TOTAL_TOO_BIG'));
  });
  it('rejects a very high compression ratio on a large file', () => {
    assert.ok(codes(pkValidate([...golden(), { path: 'assets/z.txt', size: 5e6, csize: 1000 }])).includes('RATIO_TOO_HIGH'));
    assert.ok(!codes(pkValidate([...golden(), { path: 'assets/z.txt', size: 5e4, csize: 10 }])).includes('RATIO_TOO_HIGH'));
  });
  it('rejects a package bigger than its own budget', () => {
    const es = edit(golden(), 'manifest.json', (m) => { m.budget_mb = 0.0001; });
    assert.ok(codes(pkValidate(es)).includes('BUDGET_EXCEEDED'));
  });
});

describe('manifest', () => {
  it('requires the three core files, and diagnostic.json for standard and full', () => {
    for (const f of ['course.md', 'manifest.json', 'resources.json']) assert.ok(codes(pkValidate(drop(golden(), f))).includes('FILE_MISSING'), f);
    assert.ok(codes(pkValidate(drop(golden(), 'diagnostic.json'))).includes('FILE_MISSING'));
  });
  it('rejects missing and unknown fields, a wrong schema, and bad values', () => {
    const t = (fn, code) => assert.ok(codes(pkValidate(edit(golden(), 'manifest.json', fn))).includes(code), code);
    t((m) => { delete m.generator; }, 'MANIFEST_FIELD');
    t((m) => { m.extra = 1; }, 'MANIFEST_FIELD');
    t((m) => { m.package_schema = 'olib-package/3'; }, 'MANIFEST_SCHEMA');
    t((m) => { m.course_id = 'Bad ID'; }, 'MANIFEST_FIELD');
    t((m) => { m.course_version = '1'; }, 'MANIFEST_FIELD');
    t((m) => { m.mode = 'huge'; }, 'MANIFEST_FIELD');
    t((m) => { m.audience = 'martians'; }, 'MANIFEST_FIELD');
    t((m) => { m.budget_mb = 500; }, 'MANIFEST_FIELD');
    t((m) => { m.course_file = '../course.md'; }, 'MANIFEST_FIELD');
    t((m) => { m.assets = 'no'; }, 'MANIFEST_FIELD');
  });
  it('rejects a manifest that is not JSON or not an object', () => {
    assert.ok(codes(pkValidate(put(golden(), 'manifest.json', '{nope'))).includes('MANIFEST_JSON'));
    assert.ok(codes(pkValidate(put(golden(), 'manifest.json', '[]'))).includes('MANIFEST_SHAPE'));
    assert.ok(codes(pkValidate(put(golden(), 'manifest.json', new Uint8Array([0xff, 0xfe, 0x00])))).includes('MANIFEST_JSON'));
  });
  it('validates language, text direction and explicit accessibility review state', () => {
    const setCourse = (from, to) => pkValidate(put(golden(), 'course.md', text(golden(), 'course.md').replace(from, to)));
    const warned = (r) => r.warnings.map((w) => w.code);
    assert.ok(warned(setCourse('| language | en |', '| language | english |')).includes('A11Y_LANGUAGE'));
    assert.ok(codes(setCourse('| direction | ltr |', '| direction | sideways |')).includes('A11Y_DIRECTION'));
    assert.ok(codes(setCourse('| accessibility_review_status | not-reviewed |', '| accessibility_review_status | pending |')).includes('A11Y_REVIEW_STATUS'));
    assert.ok(codes(setCourse('| accessibility_review_status | not-reviewed |', '| accessibility_review_status | in-review |')).includes('A11Y_REVIEWER_REQUIRED'));
    assert.ok(codes(setCourse('| accessibility_review_status | not-reviewed |', '| accessibility_review_status | reviewed |')).includes('A11Y_REVIEW_EVIDENCE'));
    const reviewed = text(golden(), 'course.md')
      .replace('| accessibility_review_status | not-reviewed |', '| accessibility_review_status | reviewed |')
      .replace('| accessibility_reviewed_by |  |', '| accessibility_reviewed_by | Accessibility Reviewer |')
      .replace('| accessibility_reviewed_on |  |', '| accessibility_reviewed_on | 2026-11-20 |');
    assert.equal(pkValidate(put(golden(), 'course.md', reviewed)).ok, true);
  });
  it('requires transcripts or VTT captions for audio/video media activities', () => {
    const mediaPath = 'activities/act-media-video.json';
    const media = JSON.parse(text(golden(), mediaPath));
    media.data.transcript = '';
    media.data.captions = '';
    assert.ok(codes(pkValidate(put(golden(), mediaPath, JSON.stringify(media)))).includes('ACT_MEDIA_TEXT'));
    media.data.transcript = 'A transcript with enough detail to provide the complete spoken content.';
    assert.equal(pkValidate(put(golden(), mediaPath, JSON.stringify(media))).ok, true);
  });
  it('requires meaningful alt text unless an image is explicitly decorative', () => {
    const p = 'manifest.json';
    const noAlt = edit(golden(), p, (m) => { m.assets[0].alt = 'image'; });
    assert.ok(pkValidate(noAlt).warnings.some((w) => w.code === 'ASSET_ALT'));
    assert.ok(codes(pkValidate(edit(golden(), p, (m) => { m.assets[0].alt = 'x'; }))).includes('ASSET_ALT'));
    const decorative = edit(golden(), p, (m) => { m.assets[0].decorative = true; m.assets[0].alt = ''; });
    assert.deepEqual(codes(pkValidate(decorative)), []);
    const badDecorative = edit(golden(), p, (m) => { m.assets[0].decorative = true; m.assets[0].alt = 'not empty'; });
    assert.ok(codes(pkValidate(badDecorative)).includes('ASSET_ALT'));
  });
  it('rejects course.md metadata that differs from the manifest', () => {
    const es = edit(golden(), 'manifest.json', (m) => { m.title = 'Another title'; });
    assert.ok(codes(pkValidate(es)).includes('META_MISMATCH'));
  });
});

describe('activities', () => {
  const act = (fn) => pkValidate(edit(golden(), ACT, fn));
  it('rejects unknown and missing fields, a wrong schema, id, type and module', () => {
    assert.ok(codes(act((a) => { a.extra = 1; })).includes('ACT_FIELD'));
    assert.ok(codes(act((a) => { delete a.hints; })).includes('ACT_FIELD'));
    assert.ok(codes(act((a) => { a.schema = 'olib-activity/2'; })).includes('ACT_SCHEMA'));
    assert.ok(codes(act((a) => { a.id = 'act-other'; })).includes('ACT_ID'));
    assert.ok(codes(act((a) => { a.type = 'spreadsheet'; })).includes('ACT_TYPE'));
    assert.ok(codes(act((a) => { a.type = 'match'; })).includes('ACT_TYPE'));
    assert.ok(codes(act((a) => { a.module = 'mod-nope'; })).includes('ACT_MODULE'));
    assert.ok(codes(act((a) => { a.bloom = 'M2-CUC'; })).includes('ACT_BLOOM'));
  });
  it('rejects bad scoring, hints, feedback, a11y, fallback and solution', () => {
    assert.ok(codes(act((a) => { a.points = 0; })).includes('ACT_POINTS'));
    assert.ok(codes(act((a) => { a.scored = false; })).includes('ACT_POINTS'));
    assert.ok(codes(act((a) => { a.hints = ['1', '2', '3', '4']; })).includes('ACT_HINTS'));
    assert.ok(codes(act((a) => { a.feedback.correct = ''; })).includes('ACT_FEEDBACK'));
    assert.ok(codes(act((a) => { a.a11y.keyboard_ok = false; })).includes('ACT_A11Y'));
    assert.ok(codes(act((a) => { a.fallback_text = 'too short'; })).includes('ACT_FALLBACK'));
    assert.ok(codes(act((a) => { a.solution = null; })).includes('ACT_SOLUTION'));
    assert.ok(codes(act((a) => { a.est_minutes = 61; })).includes('ACT_MINUTES'));
    assert.ok(codes(act((a) => { a.instructions = 'x'.repeat(401); })).includes('ACT_TEXT'));
  });
  it('a type with no solution must have null, and only auto-graded types may be scored', () => {
    const f = 'activities/act-reflection-habits.json';
    assert.ok(codes(pkValidate(edit(golden(), f, (a) => { a.solution = {}; }))).includes('ACT_SOLUTION'));
    assert.ok(codes(pkValidate(edit(golden(), f, (a) => { a.scored = true; a.points = 1; }))).includes('ACT_SCORED'));
  });
  it('rejects a file that is not JSON, and files not in the manifest or not in the package', () => {
    assert.ok(codes(pkValidate(put(golden(), ACT, '{bad'))).includes('ACT_JSON'));
    assert.ok(codes(pkValidate(put(golden(), 'activities/act-extra.json', '{}'))).includes('ACT_UNLISTED'));
    assert.ok(codes(pkValidate(drop(golden(), ACT))).includes('ACT_FILE_MISSING'));
    assert.ok(codes(pkValidate(edit(golden(), 'manifest.json', (m) => { m.activities[0].file = 'activities/other.json'; }))).includes('ACT_FILE'));
    assert.ok(codes(pkValidate(edit(golden(), 'manifest.json', (m) => { m.activities.push({ ...m.activities[0] }); }))).includes('ACT_DUPLICATE'));
  });
  it('checks the pointer lines in course.md', () => {
    const c = text(golden(), 'course.md');
    assert.ok(codes(pkValidate(put(golden(), 'course.md', c.replace('act-quiz-layers, ', '')))).includes('POINTER_MISSING'));
    assert.ok(codes(pkValidate(put(golden(), 'course.md', c.replace('act-quiz-layers', 'act-ghost')))).includes('POINTER_UNKNOWN'));
    assert.ok(codes(pkValidate(put(golden(), 'course.md', c.replace('act-quiz-layers, ', 'act-quiz-layers, act-quiz-layers, ')))).includes('POINTER_REPEAT'));
  });
});

describe('assets and simulations', () => {
  const has = (es, c) => assert.ok(codes(pkValidate(es)).includes(c), c);
  const SVG = 'assets/browser-bar.svg', SIM = 'sims/lockout-sim.html';
  it('rejects unlisted and missing assets', () => {
    has(put(golden(), 'assets/extra.txt', 'hello'), 'ASSET_UNLISTED');
    has(drop(golden(), SVG), 'ASSET_MISSING');
  });
  it('rejects wrong bytes, mime, licence, source, hash format and alt text in the manifest', () => {
    const m = (fn, c) => has(edit(golden(), 'manifest.json', (x) => fn(x.assets.find((a) => a.path === SVG))), c);
    m((a) => { a.bytes = 1; }, 'ASSET_BYTES');
    m((a) => { a.extra = 1; }, 'ASSET_FIELD');
    m((a) => { a.licence = 'all-rights-reserved'; }, 'ASSET_LICENCE');
    for (const value of ['', 'unknown', 'TBD', 'n/a', '—']) m((a) => { a.licence = 'cc-by'; a.source = value; }, 'ASSET_SOURCE');
    m((a) => { a.sha256 = 'ABC'; }, 'ASSET_HASH');
    m((a) => { a.alt = ''; }, 'ASSET_ALT');
  });
  it('still accepts a package without the newer fields, with warnings', () => {
    const c = text(golden(), 'course.md').replace(/^\| (direction|review_status|accessibility_review\w*|accessibility_reviewed\w*) \|.*\n/gm, '');
    const es = edit(put(golden(), 'course.md', c), 'manifest.json', (m) => { delete m.direction; for (const a of m.assets) a.source = ''; });
    const r = pkValidate(es);
    assert.deepEqual(codes(r), []);
    for (const code of ['REVIEW_STATUS', 'A11Y_REVIEW_STATUS', 'ASSET_SOURCE']) assert.ok(r.warnings.some((w) => w.code === code), code);
  });
  it('requires an explicit course review state and reviewer evidence for completed decisions', () => {
    const c = text(golden(), 'course.md');
    const putCourse = (from, to) => put(golden(), 'course.md', c.replace(from, to));
    has(putCourse('| review_status | not-reviewed |', '| review_status | pending |'), 'REVIEW_STATUS');
    has(putCourse('| review_status | not-reviewed |', '| review_status | in-review |'), 'REVIEWER_REQUIRED');
    has(putCourse('| review_status | not-reviewed |', '| review_status | reviewed |'), 'REVIEW_EVIDENCE');
    const reviewed = c.replace('| review_status | not-reviewed |', '| review_status | reviewed |')
      .replace('| reviewed_by |  |', '| reviewed_by | Subject Reviewer |')
      .replace('| reviewed_on |  |', '| reviewed_on | 2026-11-20 |');
    assert.equal(pkValidate(put(golden(), 'course.md', reviewed)).ok, true);
  });
  it('rejects a file that does not start like its extension', () => {
    const es = put(golden(), 'assets/pic.png', 'not a png at all');
    has(edit(es, 'manifest.json', (m) => { m.assets.push({ path: 'assets/pic.png', sha256: sha(enc('not a png at all')), bytes: 16, mime: 'image/png', licence: 'original', source: '', alt: 'A picture of nothing' }); }), 'ASSET_SIGNATURE');
  });
  it('rejects unsafe SVG', () => {
    const t = (s) => { const es = put(golden(), SVG, s); return edit(es, 'manifest.json', (m) => { const a = m.assets.find((x) => x.path === SVG); a.bytes = enc(s).length; a.sha256 = sha(enc(s)); }); };
    for (const s of ['<svg><script>x</script></svg>', '<svg onload="x()"></svg>', '<svg><foreignObject/></svg>', '<svg><a href="javascript:x"/></svg>', '<svg><image href="https://x.test/a.png"/></svg>'])
      has(t(s), 'SVG_UNSAFE');
    has(t('hello'), 'ASSET_SIGNATURE');
  });
  it('rejects unsafe simulations and ones without the message protocol', () => {
    const t = (s) => { const es = put(golden(), SIM, s); return edit(es, 'manifest.json', (m) => { const a = m.assets.find((x) => x.path === SIM); a.bytes = enc(s).length; a.sha256 = sha(enc(s)); }); };
    const ok = text(golden(), SIM);
    for (const bad of ['fetch("x")', 'new XMLHttpRequest()', 'localStorage.x', 'eval("1")', 'new Function("1")', 'window.top.x', '<iframe></iframe>', 'see https://x.test', 'document.cookie'])
      has(t(ok + '\n<!-- ' + bad + ' -->'), 'SIM_UNSAFE');
    has(t('<html><body>no protocol</body></html>'), 'SIM_PROTOCOL');
  });
});

describe('resources and diagnostic (shape only)', () => {
  const has = (es, c) => assert.ok(codes(pkValidate(es)).includes(c), c);
  it('checks the shape of resources.json', () => {
    has(put(golden(), 'resources.json', '{'), 'RESOURCES_JSON');
    has(put(golden(), 'resources.json', '{}'), 'RESOURCES_SHAPE');
    has(edit(golden(), 'resources.json', (r) => { r[1].id = r[0].id; }), 'RESOURCES_ID');
    has(edit(golden(), 'resources.json', (r) => { r[0].url = 'http://x.test'; }), 'RESOURCES_URL');
    has(edit(golden(), 'resources.json', (r) => { r[0].status = 'great'; }), 'RESOURCES_STATUS');
    assert.equal(pkValidate(put(golden(), 'resources.json', '[]')).ok, true);
  });
  it('checks the shape of diagnostic.json', () => {
    has(put(golden(), 'diagnostic.json', '{'), 'DIAG_JSON');
    has(edit(golden(), 'diagnostic.json', (d) => { d.schema = 'x'; }), 'DIAG_SCHEMA');
    has(edit(golden(), 'diagnostic.json', (d) => { d.course_id = 'other'; }), 'DIAG_COURSE');
    has(edit(golden(), 'diagnostic.json', (d) => { d.items = 1; }), 'DIAG_SHAPE');
  });
});
