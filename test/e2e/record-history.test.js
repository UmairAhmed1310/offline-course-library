import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

// RT-03b: studying adds events to the profile's log on this device. Nothing is marked to be sent.
const app = (page) => page.locator('#app');
const log = (page) => page.evaluate(async () => (await evStore(indexedDB).read(S.active)).log);
const events = async (page) => ((await log(page))?.tail || []).map((e) => [e.event_type, e.item_id ? 'item' : '-', e.outcome, e.mode || '-']);
async function openSample(page) {
  await page.goto('/');
  await expect(app(page)).toContainText('library is empty');
  await reveal(page, 'imp'); await page.click('[data-a="nav"][data-id="imp"]');
  await page.locator('#file').setInputFiles('examples/sample-course.md');
  await page.click('[data-a="commit"]');
  await page.click('[data-a="open"]');
  await expect(page.locator('#f')).toBeVisible();
}
async function recapModule1(page, right) {
  await page.click('[data-a="sec"]:has-text("Module 1")');
  await page.click('[data-a="recap"]');
  await page.locator(`input[name="q1"][value="${right ? 'B' : 'A'}"]`).check();
  await page.locator('input[name="q2"][value="A"]').check();
  await page.locator('input[name="q2"][value="B"]').check();
  await page.locator('input[name="q3"]').fill(right ? '32' : '1');
  await page.click('[data-a="submit"]');
  await expect(app(page)).toContainText('Score:');
  await page.click('[data-a="tab"][data-id="read"]');
}

test('a recap is recorded, a completed module once, and nothing is marked to send', async ({ page }) => {
  await openSample(page);
  expect(await log(page)).toBeNull();
  await recapModule1(page, false);
  await expect.poll(() => events(page)).toEqual([['assessment_completed', 'item', 'incorrect', 'assessment']]);
  await recapModule1(page, true);
  await recapModule1(page, true);
  await expect.poll(async () => (await events(page)).slice(1)).toEqual([
    ['assessment_completed', 'item', 'correct', 'assessment'], ['lesson_completed', 'item', 'completed', '-'], ['assessment_completed', 'item', 'correct', 'assessment']]);
  const l = await log(page);
  expect(Object.keys(l.send || {})).toEqual([]);
  expect(new Set(l.tail.map((e) => e.device_id)).size).toBe(1);
});

test('a flashcard review is recorded once, at its end', async ({ page }) => {
  await openSample(page);
  await page.click('[data-a="tab"][data-id="rev"]');
  await page.locator('[data-a="fcs"]').first().click();
  while (await page.locator('[data-a="fcshow"]').count()) {
    expect(await log(page)).toBeNull();
    await page.click('[data-a="fcshow"]');
    await page.click('[data-a="fcr"][data-id="got"]');
  }
  await expect.poll(() => events(page)).toEqual([['activity_completed', 'item', 'completed', 'review']]);
});

test('studying still works when history cannot be stored', async ({ page }) => {
  await openSample(page);
  await page.evaluate(() => { window.evStore = () => { throw new Error('no storage'); }; });
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await recapModule1(page, true);
  await page.click('[data-a="sec"]:has-text("Module 2")');
  await expect(page.locator('[data-a="recap"]')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a practice test and a diagnostic are recorded', async ({ page }) => {
  await openSample(page);
  await page.click('[data-a="tab"][data-id="test"]');
  await page.locator('[data-a="start"]').first().click();
  await page.click('[data-a="submit"]');
  if (await page.locator('[data-a="submit"][data-id="force"]').count()) await page.click('[data-a="submit"][data-id="force"]');
  await expect.poll(() => events(page)).toEqual([['assessment_completed', '-', 'completed', 'practice']]);
  await page.click('[data-a="tab"][data-id="diag"]');
  await page.click('[data-a="dstart"]');
  await page.check('input[name="dgD1"][value="B"]');
  await page.click('[data-a="dsub"]');
  await expect.poll(async () => (await events(page))[1]).toEqual(['assessment_completed', 'item', 'completed', 'assessment']);
});
