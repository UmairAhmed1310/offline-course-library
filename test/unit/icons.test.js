// F-12: the app has PNG icons of the sizes phones ask for, and they are linked.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { appSource } from '../helpers/app-source.js';

const root = new URL('../../', import.meta.url);
const file = n => readFileSync(new URL(n.replace(/^\//, ''), root));
const manifest = JSON.parse(file('manifest.webmanifest'));
const page = appSource();
const BLUE = [0x1f, 0x5f, 0xbf];

// Small PNG reader for 8-bit RGB and RGBA, not interlaced (what the generator writes).
function png(name) {
  const b = file(name);
  assert.equal(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', name + ' is not a PNG');
  const width = b.readUInt32BE(16), height = b.readUInt32BE(20), depth = b[24], type = b[25];
  assert.equal(depth, 8, name);
  assert.ok(type === 2 || type === 6, name + ': colour type ' + type);
  assert.equal(b[28], 0, name + ' is interlaced');
  const data = [];
  for (let p = 8; p < b.length; p += b.readUInt32BE(p) + 12) {
    if (b.toString('ascii', p + 4, p + 8) === 'IDAT') data.push(b.subarray(p + 8, p + 8 + b.readUInt32BE(p)));
  }
  const raw = inflateSync(Buffer.concat(data)), n = type === 6 ? 4 : 3, row = width * n;
  const px = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const i = y * row + x;
      const a = x >= n ? px[i - n] : 0, up = y ? px[i - row] : 0, c = y && x >= n ? px[i - row - n] : 0;
      const q = a + up - c, pa = Math.abs(q - a), pb = Math.abs(q - up), pc = Math.abs(q - c);
      const add = [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][f];
      px[i] = (raw[y * (row + 1) + 1 + x] + add) & 255;
    }
  }
  return { width, height, at: (x, y) => { const i = y * row + x * n; return [px[i], px[i + 1], px[i + 2], n === 4 ? px[i + 3] : 255]; } };
}
const corners = im => [[0, 0], [im.width - 1, 0], [0, im.height - 1], [im.width - 1, im.height - 1]].map(([x, y]) => im.at(x, y));
const isBlue = p => BLUE.every((v, i) => Math.abs(p[i] - v) <= 3) && p[3] === 255;
const isWhite = p => p[0] > 240 && p[1] > 240 && p[2] > 240 && p[3] === 255;
// Pixels that are not the plain background: the drawing.
function drawing(im, test) {
  let count = 0, far = 0;
  for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) {
    if (!test(im.at(x, y))) continue;
    count++;
    far = Math.max(far, Math.hypot(x + 0.5 - im.width / 2, y + 0.5 - im.height / 2) / im.width);
  }
  return { share: count / (im.width * im.height), far };
}

describe('F-12: manifest icons', () => {
  const find = (sizes, purpose) => manifest.icons.filter(i => i.sizes === sizes && i.purpose === purpose && i.type === 'image/png');
  for (const [sizes, purpose] of [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]) {
    it(`has one PNG ${sizes} for "${purpose}"`, () => assert.equal(find(sizes, purpose).length, 1));
  }
  it('never combines "any" and "maskable" in one entry', () => {
    for (const i of manifest.icons) assert.ok(['any', 'maskable'].includes(i.purpose), i.src + ': ' + i.purpose);
  });
  it('every PNG entry points to a file of the stated size', () => {
    for (const i of manifest.icons.filter(i => i.type === 'image/png')) {
      assert.match(i.src, /^\//);
      const im = png(i.src);
      assert.equal(`${im.width}x${im.height}`, i.sizes, i.src);
    }
  });
});

describe('F-12: what is drawn', () => {
  for (const name of ['icon-192.png', 'icon-512.png']) {
    it(`${name}: transparent rounded corners, blue field, white book`, () => {
      const im = png(name);
      for (const p of corners(im)) assert.equal(p[3], 0);
      assert.ok(isBlue(im.at(im.width >> 1, im.height >> 4)));
      assert.ok(drawing(im, isWhite).share > 0.05, 'the drawing is missing');
    });
  }
  for (const name of ['icon-maskable-512.png', 'apple-touch-icon.png']) {
    it(`${name}: full-bleed and opaque, with the drawing inside the safe circle`, () => {
      const im = png(name);
      for (const p of corners(im)) assert.ok(isBlue(p), 'corner ' + p);
      assert.equal(drawing(im, p => p[3] !== 255).share, 0, 'has see-through pixels');
      const d = drawing(im, p => !isBlue(p));
      assert.ok(d.share > 0.05, 'the drawing is missing');
      assert.ok(d.far <= 0.4, 'drawing reaches ' + d.far.toFixed(3) + ' of the width from the centre');
    });
  }
});

describe('F-12: page links', () => {
  it('the Apple touch icon is the 180 px PNG', () => {
    const links = [...page.matchAll(/<link rel="apple-touch-icon" href="([^"]+)">/g)].map(m => m[1]);
    assert.deepEqual(links, ['/apple-touch-icon.png']);
    const im = png(links[0]);
    assert.deepEqual([im.width, im.height], [180, 180]);
  });
  it('the SVG tab icon is still linked', () => assert.match(page, /<link rel="icon" href="\/icon\.svg" type="image\/svg\+xml">/));
});
