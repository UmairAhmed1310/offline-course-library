import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { cost, INPUTS } from '../../tools/selfhost-cost.mjs';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
// Synthetic round numbers, not real prices.
const f = { hourlyRate: 10, setupHours: 40, supportHoursPerMonth: 5, upgradesPerYear: 4, hoursPerUpgrade: 3, incidentHoursPerYear: 8, otherSetupCost: 100, otherCostPerYear: 200, marginPercent: 20 };

describe('DEP-04: self-host cost', () => {
  it('adds setup and yearly cost and prices for the margin', () => {
    const r = cost(f);
    assert.deepEqual([r.setupCost, r.yearlyCost, r.firstYearCost, r.setupFee, r.yearlyFee], [500, 1000, 1500, 625, 1250]);
  });
  it('rounds a fee up, never down, and not because of float noise', () => {
    assert.equal(cost({ ...f, otherSetupCost: 101 }).setupFee, 627);
    assert.equal(cost({ ...f, setupHours: 0, otherSetupCost: 7, marginPercent: 30 }).setupFee, 10);
    assert.equal(cost({ ...f, setupHours: 3, hourlyRate: 0.1, otherSetupCost: 0, marginPercent: 70 }).setupFee, 1);
  });
  for (const k of INPUTS) {
    it(`refuses a missing, negative or non-number ${k}`, () => {
      for (const bad of [undefined, -1, '5', NaN, Infinity, null]) assert.deepEqual(cost({ ...f, [k]: bad }).errors, [k]);
    });
  }
  it('refuses a margin of 100 or more, unknown fields and non-objects', () => {
    assert.deepEqual(cost({ ...f, marginPercent: 100 }).errors, ['marginPercent']);
    assert.deepEqual(cost({ ...f, hourlyrate: 1 }).errors, ['unknown_field']);
    for (const bad of [null, [], 'x', 3]) assert.equal(cost(bad).ok, false);
  });
  it('the command line fails without a usable file', () => {
    const r = spawnSync(process.execPath, [join(root, 'tools/selfhost-cost.mjs'), 'no-such-file.json']);
    assert.equal(r.status, 1);
  });
  it('the document names every input', () => {
    const doc = readFileSync(join(root, 'docs/SELF-HOST-DISCOVERY.md'), 'utf8');
    for (const k of INPUTS) assert.ok(doc.includes('`' + k + '`'), k);
  });
});
