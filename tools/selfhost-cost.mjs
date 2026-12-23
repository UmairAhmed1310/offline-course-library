// DEP-04: what one self-hosted customer would cost us, from numbers the owner types in (docs/SELF-HOST-DISCOVERY.md).
// No default rate or price exists on purpose: a missing figure is an error, never a guess.
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const INPUTS = ['hourlyRate', 'setupHours', 'supportHoursPerMonth', 'upgradesPerYear', 'hoursPerUpgrade',
  'incidentHoursPerYear', 'otherSetupCost', 'otherCostPerYear', 'marginPercent'];

export function cost(input) {
  const v = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const errors = INPUTS.filter(k => !(typeof v[k] === 'number' && Number.isFinite(v[k]) && v[k] >= 0));
  if (!errors.includes('marginPercent') && v.marginPercent >= 100) errors.push('marginPercent');
  errors.push(...Object.keys(v).filter(k => !INPUTS.includes(k)).map(() => 'unknown_field'));
  if (errors.length) return { ok: false, errors };
  const setupCost = v.setupHours * v.hourlyRate + v.otherSetupCost;
  const yearlyCost = (v.supportHoursPerMonth * 12 + v.upgradesPerYear * v.hoursPerUpgrade + v.incidentHoursPerYear) * v.hourlyRate + v.otherCostPerYear;
  // Margin is the share of the price that is left after cost, so the price is cost / (1 - margin).
  const price = c => Math.ceil(Number((c * 100 / (100 - v.marginPercent)).toFixed(6)));
  return { ok: true, errors, setupCost, yearlyCost, firstYearCost: setupCost + yearlyCost, setupFee: price(setupCost), yearlyFee: price(yearlyCost) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  let input = null;
  try { input = JSON.parse(readFileSync(process.argv[2], 'utf8')); } catch { console.error('usage: selfhost-cost.mjs <figures.json> (a readable JSON file)'); }
  const r = cost(input);
  console.log(JSON.stringify(r, null, 2));
  process.exitCode = r.ok ? 0 : 1;
}
