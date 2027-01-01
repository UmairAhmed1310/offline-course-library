import test from 'node:test';
import assert from 'node:assert/strict';
import { appSource } from '../helpers/app-source.js';

const html = appSource();

test('the skip link is the first body control and targets the main application', () => {
  const body = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? '';
  assert.match(body, /^\s*<a\b[^>]*class=["'][^"']*\bskip\b[^"']*["'][^>]*href=["']#app["']/i);
  assert.match(html, /<main\b[^>]*\bid=["']app["']/i);
  assert.match(html, /\.skip:focus\s*\{[^}]*left:\s*\.5rem[^}]*\}/i);
});

test('keyboard focus indicators are defined for the app form controls', () => {
  const css = html.match(/<style\b[^>]*>([\s\S]*?)<\/style>/i)?.[1] ?? '';
  assert.ok(css, 'index.html must contain its stylesheet');
  assert.match(
    css,
    /button:focus-visible\s*,\s*input:focus-visible\s*,\s*select:focus-visible\s*,\s*textarea:focus-visible\s*\{[^}]*outline:\s*3px\s+solid\s+var\(--ac\)[^}]*\}/i
  );
  assert.match(css, /outline-offset:\s*2px/i);
});

test('screen announcements use a dedicated status region, not the whole app container', () => {
  assert.match(html, /<main\b(?![^>]*\baria-live=)[^>]*\bid=["']app["']/i);
  assert.match(
    html,
    /<div\b[^>]*\bid=["']live["'][^>]*\brole=["']status["'][^>]*\baria-live=["']polite["'][^>]*\baria-atomic=["']true["']/i
  );
});

test('forced-colour mode retains a non-colour current-page cue', () => {
  const css = html.match(/<style\b[^>]*>([\s\S]*?)<\/style>/i)?.[1] ?? '';
  assert.match(css, /@media\s*\(forced-colors:\s*active\)\s*\{[^}]*\[aria-current\][^}]*text-decoration:\s*underline/i);
});
