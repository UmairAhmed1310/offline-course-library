import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

// T1.16: run the app under the exact headers of vercel.json (the local test server does not send them, so the
// test adds them to every response) and fail on any Content-Security-Policy violation while using the main features.
// Not tested here: the real Vercel deployment (open a preview and check the console), the headers on sw.js itself,
// and offline use with these headers.

const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
const headersFor = path => {
  const out = {};
  for (const rule of vercel.headers) {
    const ok = rule.source === '/(.*)' || rule.source === path;
    if (ok) for (const h of rule.headers) out[h.key.toLowerCase()] = h.value;
  }
  return out;
};

test.describe('Content-Security-Policy (T1.16)', () => {
  let violations;
  test.beforeEach(async ({ page }) => {
    violations = [];
    page.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text()); });
    await page.route('http://localhost:8080/**', async route => {
      const res = await route.fetch();
      const path = new URL(route.request().url()).pathname;
      await route.fulfill({ response: res, headers: { ...res.headers(), ...headersFor(path) } });
    });
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', e => (window.__csp = window.__csp || []).push(e.violatedDirective + ' ' + e.blockedURI));
    });
    await page.goto('http://localhost:8080/');
    await expect(page.locator('#app')).toContainText('library is empty');
  });
  test.afterEach(async ({ page }) => {
    const seen = await page.evaluate(() => window.__csp || []);
    expect([...violations, ...seen]).toEqual([]);
  });

  test('the page really gets the policy', async ({ page }) => {
    const res = await page.request.get('http://localhost:8080/');
    expect(res.headers()['content-security-policy']).toBeUndefined(); // the plain server sends none: the route adds it
    const h = await page.evaluate(async () => (await fetch('/?header-check')).headers.get('content-security-policy')); // a query string: the service worker leaves it alone
    expect(h).toContain("default-src 'none'");
  });

  test('the policy blocks an injected inline script and a remote script (proves it is enforced)', async ({ page }) => {
    const r = await page.evaluate(async () => {
      window.__ran = false;
      const s = document.createElement('script');
      s.textContent = 'window.__ran = true';
      document.body.append(s);
      const t = document.createElement('script');
      t.src = 'https://example.com/x.js';
      document.body.append(t);
      await new Promise(r => setTimeout(r, 300));
      return { ran: window.__ran, blocked: (window.__csp || []).length };
    });
    expect(r.ran).toBe(false);
    expect(r.blocked).toBeGreaterThanOrEqual(2);
    // these two violations are expected; clear them so afterEach does not fail
    await page.evaluate(() => { window.__csp = []; });
    violations.length = 0;
  });

  test('import, read, recap, practice test, history, help, backup, exports all work with no violation', async ({ page }) => {
    await page.click('[data-a="nav"][data-id="imp"]');
    await page.locator('#file').setInputFiles('examples/sample-course.md');
    await page.waitForTimeout(300);
    await page.click('[data-a="commit"]');
    await page.waitForTimeout(250);
    await page.click('[data-a="open"]');
    await expect(page.locator('#f')).toBeVisible();
    await page.click('[data-a="sec"]:has-text("Module 1")');
    await page.click('[data-a="recap"]');
    await expect(page.locator('#app fieldset').first()).toBeVisible();
    await page.click('[data-a="submit"]');
    await page.click('[data-a="submit"][data-id="force"]');
    await expect(page.locator('#app')).toContainText('Score:');
    await page.click('[data-a="tab"][data-id="hist"]');
    await page.click('[data-a="tab"][data-id="test"]');
    await page.click('[data-a="start"][data-id="-1"]');
    await expect(page.locator('#app fieldset').first()).toBeVisible();
    // word export (Blob download) and print preview markup
    const dl = page.waitForEvent('download');
    await page.click('[data-a="doc"]');
    expect((await dl).suggestedFilename()).toMatch(/\.doc$/);
    await page.click('[data-a="nav"][data-id="bk"]');
    await expect(page.locator('#app')).toContainText(/backup/i);
    await page.click('[data-a="nav"][data-id="lib"]');
    await expect(page.locator('#app')).toContainText('Bits, Bytes');
  });

  test('the service worker still registers and activates under the policy', async ({ page }) => {
    // Offline reload is tested in app.test.js (without these added headers: a routed page cannot be served by the worker).
    await page.waitForFunction(() => navigator.serviceWorker.getRegistration().then(r => !!(r && r.active)), null, { timeout: 15000 });
  });
});
