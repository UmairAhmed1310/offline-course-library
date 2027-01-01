import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'adr');
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const index = read('README.md');

test('ADR index covers the six STR-04 topics, each with a record', () => {
  for (const topic of ['Backend', 'Tenant model', 'Sync', 'Identity', 'Embed', 'Deployment levels']) {
    assert.match(index, new RegExp('^\\| ' + topic + ' \\| \\[ADR-\\d{4}\\]\\(', 'm'), topic);
  }
});

test('every link in the ADR index points to a file that exists', () => {
  const links = [...index.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);
  assert.ok(links.length >= 8);
  for (const link of links) assert.ok(fs.existsSync(path.join(dir, link)), link);
});

test('ADR-0007 and the security policy agree about framing', () => {
  const policy = fs.readFileSync(path.join(dir, '..', '..', 'vercel.json'), 'utf8');
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(read('ADR-0007-embedding.md'), /sends `frame-ancestors 'none'`: no site can embed the app/);
});
