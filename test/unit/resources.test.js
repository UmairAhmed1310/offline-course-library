import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// PKG-08: the package's resource list.
const html = appSource();
const ctx = createContext({ TextDecoder, TextEncoder, DecompressionStream, btoa });
runInContext("const esc=s=>String(s).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n"
  + html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')).replace(/^const esc=.*$/m, '')
  + '\n;globalThis.__R__={pkResources,qzResources};', ctx);
const { pkResources, qzResources } = ctx.__R__;
const G = 'test/fixtures/package/golden/';
const entry = (path, text) => ({ path, data: new TextEncoder().encode(text) });
const course = entry('course.md', readFileSync(G + 'course.md', 'utf8'));
const golden = [entry('resources.json', readFileSync(G + 'resources.json', 'utf8')), course];
const one = (patch) => pkResources([entry('resources.json', JSON.stringify([{ title: 'T', ...patch }])), course])[0];
const page = (patch) => qzResources([one(patch)]);
const EVIL = '"><img src=x onerror=1>';

describe('PKG-08 reading the list', () => {
  it('reads the golden list with module names', () => {
    const list = pkResources(golden);
    assert.equal(list.length, 3);
    assert.equal(list[0].kind, 'Textbook');
    assert.deepEqual(JSON.parse(JSON.stringify(list[0].modules)), ['Module 1: Foundations of Safety', 'Module 2: Common Attacks']);
    assert.equal(list[0].about, '1st edition, 2026, ISBN 9780000000002');
    assert.equal(list[0].link.host, 'example.org');
  });
  it('gives nothing for a missing or broken list, and leaves out entries without a title', () => {
    for (const t of ['', '{', '{}', 'null', '5']) assert.equal(pkResources([entry('resources.json', t)]).length, 0, t);
    assert.equal(pkResources([]).length, 0);
    assert.equal(pkResources([entry('resources.json', '[null,5,{},{"title":" "},{"title":"ok"}]')]).length, 1);
  });
  it('never claims more than the package says', () => {
    const r = one({});
    assert.deepEqual([r.kind, r.free, r.status, r.offline, r.licence, r.link], ['Resource', 'Cost not stated', 'unverified', false, '', null]);
    assert.equal(one({ status: 'reviewed' }).status, 'unverified');
    assert.equal(one({ free: 'yes' }).free, 'Cost not stated');
    assert.equal(one({ free: false }).free, 'Not free');
    assert.equal(one({ offline: 'true' }).offline, false);
    assert.equal(one({ status: 'verified', checked_on: 'yesterday' }).on, '');
    assert.equal(one({ kind: '__proto__' }).kind, 'Resource');
  });
  it('offers only plain https links', () => {
    for (const url of ['http://a.example/', 'javascript:alert(1)', 'data:text/html,x', 'https://u:p@a.example/', '//a.example', 5]) assert.equal(one({ url }).link, null, String(url));
  });
});

describe('PKG-08 the page', () => {
  it('says whose claims these are and shows status, licence and online use', () => {
    const h = qzResources(pkResources(golden));
    for (const s of ['The app has not checked any of it.', 'The package says this was checked on 2026-11-05.', 'Free. Licence: not stated.', 'Online only.', 'has not saved a copy', 'rel="noopener noreferrer"', 'aria-label="Open on example.org: How phishing works (synthetic fixture)"']) assert.ok(h.includes(s), s);
    assert.ok(page({ status: 'unreachable' }).includes('could not be reached'));
    assert.ok(page({}).includes('has not been checked'));
    assert.ok(page({ licence_note: 'CC BY 4.0' }).includes('Licence: CC BY 4.0.'));
    assert.ok(page({}).includes('No usable web link.'));
  });
  it('writes package text as text', () => {
    const h = page({ title: EVIL, creator: EVIL, why: EVIL, licence_note: EVIL, edition: EVIL, isbn: EVIL, url: 'https://a.example/' + EVIL.replace(/ /g, '') });
    assert.ok(!h.includes('<img') && !h.includes('"><img'), h);
  });
});
