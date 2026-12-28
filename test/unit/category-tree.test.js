import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// PKG-12: the category list as a tree. The library screen is tested in test/e2e/category-tree.test.js.
const html = appSource();
const ctx = createContext({ TextDecoder, DecompressionStream });
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')) + '\n;globalThis.__P__={catTree,catFind};', ctx);
const { catTree, catFind } = ctx.__P__;
const cat = (id, name, parent = '') => ({ id, name, parent, desc: '' });
const tree = (cats, courses = []) => JSON.parse(JSON.stringify(catTree(cats, courses)));
const brief = (t) => t.rows.map((r) => [r.id, r.depth, r.count, r.note]);

describe('PKG-12 category tree', () => {
  const cats = [cat('tech', 'Technology'), cat('web', 'Web', 'tech'), cat('cyber', 'Cybersecurity', 'tech'), cat('arts', 'Arts')];

  it('orders by name, nests children and counts courses with their sub-categories', () => {
    const t = tree(cats, [{ cat: 'cyber' }, { cat: 'CYBERSECURITY' }, { cat: 'Technology' }, { cat: 'Cooking' }, { cat: '' }]);
    assert.deepEqual(brief(t), [['arts', 0, 0, ''], ['tech', 0, 3, ''], ['cyber', 1, 2, ''], ['web', 1, 0, '']]);
    assert.deepEqual(t.rows[1].sub, ['tech', 'cyber', 'web']);
    assert.equal(t.unlisted, 2);
  });

  it('keeps every category visible when a parent is missing or there is a loop', () => {
    assert.deepEqual(brief(tree([cat('a', 'A', 'gone')])), [['a', 0, 0, 'parent not found']]);
    const t = tree([cat('a', 'A', 'b'), cat('b', 'B', 'a'), cat('c', 'C', 'c'), cat('d', 'D', 'b')], [{ cat: 'd' }]);
    assert.deepEqual(t.rows.map((r) => r.id).sort(), ['a', 'b', 'c', 'd']);
    assert.equal(t.rows[0].note, 'parent loop');
    assert.equal(t.rows[0].count, 1);
  });

  it('shows all 43 categories of an 11 domain, 32 field list', () => {
    const all = [];
    for (let d = 0; d < 11; d++) all.push(cat('d' + d, 'Domain ' + d));
    for (let f = 0; f < 32; f++) all.push(cat('f' + f, 'Field ' + f, 'd' + (f % 11)));
    const t = tree(all);
    assert.equal(t.rows.length, 43);
    assert.equal(t.rows.filter((r) => r.depth === 1).length, 32);
  });

  it('matches by ID before name', () => {
    const list = [cat('x', 'web'), cat('web', 'Other')];
    assert.equal(catFind(list, 'web').id, 'web');
    assert.equal(catFind(list, 'other').id, 'web');
    assert.equal(catFind(list, 'none'), null);
  });
});
