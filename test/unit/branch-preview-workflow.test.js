import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const guide = readFileSync(new URL('../../docs/BRANCH-PREVIEW-WORKFLOW.md', import.meta.url), 'utf8');

function notifyJob(source) {
  const match = source.match(/\n  notify:\n([\s\S]*?)(?=\n  [a-z0-9-]+:\n|$)/);
  assert.ok(match, 'Notify job must exist');
  return match[1];
}

test('CI runs for pull requests and pushes targeting main', () => {
  assert.match(workflow, /push:\n\s+branches: \[main\]/);
  assert.match(workflow, /pull_request:\n\s+branches: \[main\]/);
});

test('Notify waits for every CI job', () => {
  const notify = notifyJob(workflow);
  assert.match(notify, /needs: \[unit-tests, e2e-tests, backend-tests, lint\]/);
  for (const job of ['unit-tests', 'e2e-tests', 'backend-tests', 'lint']) {
    assert.ok(
      notify.includes(`needs.${job}.result`),
      `Notify must fail when ${job} is not successful`
    );
  }
});

test('guide documents the agreed branch and deployment sequence', () => {
  assert.match(guide, /feat\/<TASK-ID>-<short-name>/);
  assert.match(guide, /pull request targeting `main`/);
  assert.match(guide, /Vercel preview deployment/);
  assert.match(guide, /production deployment/);
});

test('guide requires the aggregate check and distinguishes external settings', () => {
  assert.match(guide, /required status check: `Notify`/);
  assert.match(guide, /does not claim that protection has been enabled/);
  assert.match(guide, /Vercel project linked to this repository/);
});
