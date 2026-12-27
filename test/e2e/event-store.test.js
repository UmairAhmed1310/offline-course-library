import { test, expect } from '@playwright/test';

// RT-02a in a real browser: nothing in the app calls the store yet, so the test calls it.
test('two tabs adding events at once lose nothing, and it survives a reload', async ({ context }) => {
  const a = await context.newPage(), b = await context.newPage();
  await a.goto('/'); await b.goto('/');
  const add = (page, from) => page.evaluate(async (start) => {
    const s = evStore(indexedDB);
    const all = await Promise.all(Array.from({ length: 15 }, (_, i) => s.append('p1', { type: 'activity_completed', course: 'c1' },
      { id: crypto.randomUUID(), now: Date.now(), device: 'dev-' + (start + i), account: '' })));
    return all.every((r) => r.ok);
  }, from);
  expect(await Promise.all([add(a, 0), add(b, 100)])).toEqual([true, true]);
  await a.reload();
  const nums = await a.evaluate(async () => (await evStore(indexedDB).read('p1')).log.tail.map((e) => e.device_sequence));
  expect(nums.sort((x, y) => x - y)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
});
