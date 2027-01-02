// RT-07: telling an open tab that a newer app page has been published.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

const html = appSource().replace(/\r\n?/g, '\n');
const ctx = createContext({});
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')) + '\n;globalThis.appStale=appStale', ctx);
const stale = ctx.appStale;
// The app script is the inline script that holds the core; other local scripts may load before it.
const mine = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('/*CORE*/'));

describe('RT-07 appStale', () => {
  it('the app script is not cut short: no closing script tag inside it', () => {
    assert.equal((html.match(/<\/script/gi) || []).length, (html.match(/^[ \t]*<script>$/gm) || []).length);
    assert.ok(mine.includes('/*ENDCORE*/') && mine.includes('(async()=>{'));
  });
  it('the same page is not stale, also with Windows line ends', () => {
    assert.equal(stale(mine, html), false);
    assert.equal(stale(mine, html.replace(/\n/g, '\r\n')), false);
  });
  it('changed app code is stale', () => {
    assert.equal(stale(mine, html.replace('/*ENDCORE*/', 'const later=1;/*ENDCORE*/')), true);
    assert.equal(stale(mine, html.replace(mine, mine + ';')), true);
  });
  it('says nothing when it cannot tell', () => {
    for (const page of ['', null, undefined, '<html><body>Sign in to Wi-Fi</body></html>', html.slice(0, html.indexOf('/*CORE*/') + 100)]) assert.equal(stale(mine, page), false);
    for (const own of ['', null, 'var x=1']) assert.equal(stale(own, html), false);
  });
});
