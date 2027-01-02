import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appSource } from '../helpers/app-source.js';

const made = (files, run) => {
  const dir = mkdtempSync(join(tmpdir(), 'app-source-'));
  try { for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text); return run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

describe('RT-01 appSource', () => {
  it('puts local scripts back inline, in page order, with their markers', () => {
    const page = '<p></p><script src="core.js?v=ab" integrity="sha256-x"></script>\n<script defer src=\'./ui.js\'></script><script>inline()</script>';
    made({ 'index.html': page, 'core.js': "/*CORE*/a='$&'/*ENDCORE*/", 'ui.js': 'b()' }, (dir) =>
      assert.equal(appSource(dir), "<p></p><script>\n/*CORE*/a='$&'/*ENDCORE*/</script>\n<script>\nb()</script><script>inline()</script>"));
  });
  it('leaves a script from another site alone', () => {
    const page = '<script src="https://example.invalid/x.js"></script><script src="//example.invalid/y.js"></script>';
    made({ 'index.html': page }, (dir) => assert.equal(appSource(dir), page));
  });
  it('fails on a missing script instead of testing less code', () => {
    made({ 'index.html': '<script src="gone.js"></script>' }, (dir) => assert.throws(() => appSource(dir), /ENOENT/));
  });
  it('every unit test that names index.html reads it through the helper', () => {
    const dir = new URL('.', import.meta.url);
    const own = ['app-source.test.js', 'security-headers.test.js', 'sw.test.js', 'tenant-brand.test.js']; // these are about the file as served
    const bad = readdirSync(dir).filter((f) => f.endsWith('.js') && !own.includes(f))
      .filter((f) => { const s = readFileSync(new URL(f, dir), 'utf8'); return /index\.html/.test(s) && !s.includes("from '../helpers/app-source.js'"); });
    assert.deepEqual(bad, []);
  });
});
