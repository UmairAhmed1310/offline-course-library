import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const log = read('docs/DECISIONS.md');
const rules = read('docs/GOVERNANCE.md');

test('every accepted decision record is in the decision log', () => {
  const accepted = fs.readdirSync(path.join(root, 'docs/adr'))
    .filter((f) => /^ADR-\d{4}.*\.md$/.test(f))
    .filter((f) => /(\*\*Status\*\* \| \*\*Accepted|^Status: \*\*Accepted)/m.test(read('docs/adr/' + f)));
  assert.ok(accepted.length >= 4, 'found ' + accepted.length);
  for (const f of accepted) assert.ok(log.includes('](adr/' + f + ')'), f);
});

test('every link in the decision log points to a file that exists', () => {
  for (const [, link] of log.matchAll(/\]\(([^)]+)\)/g)) {
    assert.ok(fs.existsSync(path.join(root, 'docs', link)), link);
  }
});

test('the governance note names every CI job', () => {
  const jobs = read('.github/workflows/ci.yml').split(/^jobs:$/m)[1].match(/^  [\w-]+:$/gm)
    .map((j) => j.trim().slice(0, -1));
  assert.ok(jobs.length >= 5);
  for (const job of jobs) assert.ok(rules.toLowerCase().includes('`' + job + '`'), job);
});
