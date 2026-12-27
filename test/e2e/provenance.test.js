// T1.15: what the library card and the course page say about a course's source and review.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const course = (title, meta) => `# ${title}\n\n## Module 1 · One\n\nText.\n` + (meta ? `\n## Library Data\n\n### Course metadata\n\n| Field | Value |\n| --- | --- |\n${meta}` : '');

test('shows only what the course file states, as its claim, and escapes it', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app')).toContainText('library is empty');
  await page.evaluate(async files => {
    for (const t of files) S.courses.push({ ...parseCourse(t).course, owner: S.active, vis: 'public', imported: 1 });
    save(); render();
  }, [course('Plain one'), course('Checked one', '| ai_generated | yes |\n| review_status | reviewed |\n| reviewed_by | <img src=x onerror=alert(1)> Reviewer |\n| reviewed_on | 2026-11-20 |\n')]);
  const cards = page.locator('.cardw');
  await expect(cards.filter({ hasText: 'Plain one' })).toContainText('Source not stated');
  const checked = cards.filter({ hasText: 'Checked one' });
  await expect(checked).toContainText('AI-generated');
  await expect(checked).not.toContainText(/reviewed/i);
  await checked.locator('button.card').click();
  const line = page.locator('[data-prov]');
  await expect(line).toContainText('According to the course file');
  await expect(line).toContainText('<img src=x onerror=alert(1)> Reviewer on 2026-11-20');
  await expect(line).toContainText('cannot verify');
  await expect(line.locator('img')).toHaveCount(0);
});
