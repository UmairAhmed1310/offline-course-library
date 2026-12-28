import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// PKG-10: the audience of a course and the pieces read aloud. The screen is tested in test/e2e/audience.test.js.
const html = appSource();
const ctx = createContext({ TextDecoder });
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')) + '\n;globalThis.__P__={courseMeta,isYoung,speechChunks};', ctx);
const { courseMeta, isYoung, speechChunks } = ctx.__P__;
const meta = (a) => `# T\n\n## Part\n\n### Course metadata\n\n| Field | Value |\n|---|---|\n| language | en |\n| audience | ${a} |\n\n## Next\n\n| audience | early-childhood |\n`;

describe('PKG-10 audience', () => {
  it('reads the metadata table, and only that', () => {
    assert.equal(courseMeta(meta('Primary-Lower'), 'audience'), 'primary-lower');
    assert.equal(courseMeta(readFileSync('test/fixtures/package/golden/course.md', 'utf8'), 'audience'), 'tertiary-adult');
    assert.equal(courseMeta('# Title\n\n| audience | early-childhood |', 'audience'), '');
    assert.equal(courseMeta('x\n### Course metadata\n\n| language | en |\n\n## Body\n| audience | early-childhood |\n', 'audience'), '');
    assert.equal(courseMeta('\n### Course metadata\n| audience | early-childhood |\nquoted\n' + meta('tertiary-adult'), 'audience'), 'tertiary-adult');
  });

  it('treats only the two youngest groups as young', () => {
    for (const a of ['early-childhood', 'primary-lower']) assert.equal(isYoung({ src: meta(a) }), true, a);
    for (const a of ['primary-upper', 'tertiary-adult', 'unknown']) assert.equal(isYoung({ src: meta(a) }), false, a);
    for (const c of [null, {}, { src: '' }]) assert.equal(isYoung(c), false);
  });

  it('splits at sentences, never over the limit, and loses no words', () => {
    const text = 'One. Two! Three?\n\nA line without a stop\n' + 'word '.repeat(100) + 'x'.repeat(50);
    const parts = Array.from(speechChunks(text, 40));
    assert.ok(parts.every((p) => p.length > 0 && p.length <= 40));
    assert.equal(parts.join(' ').replace(/\s/g, ''), text.replace(/\s/g, ''));
    assert.equal(parts[0], 'One. Two! Three? A line without a stop');
    assert.deepEqual(Array.from(speechChunks('')), []);
  });
});
