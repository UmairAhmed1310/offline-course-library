// CI-BACKEND: the backend tests must keep running in CI, with a read-only token and pinned actions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const yml = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const job = (yml.split('\n  backend-tests:\n')[1] ?? '').split(/\n  [a-z][a-z0-9-]*:\n/)[0];

test('runs on pull requests and pushes to main', () => {
  assert.match(yml, /\non:\n  push:\n    branches: \[main\]\n  pull_request:\n    branches: \[main\]\n/);
});

test('installs and tests inside backend/, and cannot be silently skipped', () => {
  assert.match(job, /working-directory: backend\n/);
  assert.match(job, /- run: npm ci\n      - run: npm test(\n|$)/);
  assert.doesNotMatch(job, /continue-on-error|\n\s+if:/);
});

test('read-only, no secrets, pinned actions, time limit', () => {
  assert.match(job, /permissions:\n      contents: read\n    \S/);
  assert.match(job, /persist-credentials: false/);
  assert.doesNotMatch(job, /secrets\.|: write/);
  assert.match(job, /timeout-minutes: 15\n/);
  const uses = [...job.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
  assert.equal(uses.length, 2);
  for (const u of uses) assert.match(u, /^actions\/[a-z-]+@[0-9a-f]{40}$/);
});
