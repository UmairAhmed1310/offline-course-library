import { appSource } from '../helpers/app-source.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

// PKG-15: the programme status a roadmap states. The screens are tested in test/e2e/provenance-everywhere.test.js.
const html = appSource();
const ctx = createContext({ TextDecoder });
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')) + '\n;globalThis.__P__={progStatus,parseRoads};', ctx);
const { progStatus, parseRoads } = ctx.__P__;

describe('PKG-15 programme status', () => {
  it('reads programme_status from a parsed roadmap, else status', () => {
    const md = '# Roadmap: R\n\n| Field | Value |\n|---|---|\n| programme_status | `Proposed - not approved` |\n\n## L\n\n| Step | Course ID | Required | Covers | Note |\n|---|---|---|---|---|\n| 1 | a | yes | all | |\n';
    assert.equal(progStatus(parseRoads(md).roads[0].meta), 'Proposed - not approved');
    assert.equal(progStatus({ status: 'Draft' }), 'Draft');
    assert.equal(progStatus({ programme_status: 'A', status: 'B' }), 'A');
  });

  it('gives nothing for a missing or odd value, and limits a long one', () => {
    for (const m of [null, {}, { programme_status: '  ' }, { programme_status: 5 }]) assert.equal(progStatus(m), '');
    assert.equal(progStatus({ programme_status: 'x'.repeat(500) }).length, 120);
  });
});
