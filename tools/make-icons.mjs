// Draws the PNG app icons from icon.svg (finding F-12). Run it only when icon.svg changes; the PNGs are committed.
//   node tools/make-icons.mjs            (needs the Playwright Chromium used by the e2e tests)
// "any" icons keep the rounded, transparent corners. The maskable and Apple icons are full-bleed and opaque,
// because Android and iOS cut their own shape out of them.
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const root = new URL('../', import.meta.url);
const svg = await readFile(new URL('icon.svg', root), 'utf8');
const square = svg.replace(' rx="96"', '');
if (square === svg) throw new Error('icon.svg: the rounded background (rx="96") was not found');

const OUT = [
  ['icon-192.png', 192, svg, true],
  ['icon-512.png', 512, svg, true],
  ['icon-maskable-512.png', 512, square, false],
  ['apple-touch-icon.png', 180, square, false],
];
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  const page = await browser.newPage();
  for (const [name, size, source, transparent] of OUT) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent('<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>' + source);
    await writeFile(new URL(name, root), await page.screenshot({ omitBackground: transparent }));
  }
} finally {
  await browser.close();
}
