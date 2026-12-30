// PKG-11 F3: the SVG check. A warning layer only: pictures must still be shown through <img>.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

const app = appSource();
const core = app.slice(app.indexOf('/* ---- PKG-03a:'), app.indexOf('/* INT-03:'));
const ctx = createContext({ TextDecoder });
runInContext(core + '\n;globalThis.check=pkSvgBad;', ctx);
const check = t => [...ctx.check(t)];
const svg = inner => `<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;

const SAFE = {
  'a plain drawing': svg('<title>A &amp; B</title><rect x="1" y="1" width="2" height="2" fill="#eef"/>'),
  'an XML header, a byte order mark and comments': '\uFEFF<?xml version="1.0" encoding="UTF-8"?>\n<!-- made by hand -->\n' + svg('<g><!-- x --></g>') + '\n',
  'local references': '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><defs><linearGradient id="g"><stop offset="0"/></linearGradient><path id="p" d="M0 0h9"/></defs><rect fill="url(#g)" style="stroke: url(\'#g\')"/><use href="#p"/><use xlink:href="#p"/></svg>',
  'a style block in CDATA': svg('<style><![CDATA[ .a{fill:#333;font-family:sans-serif} ]]></style><text class="a">javascript: an introduction</text>'),
  'a > inside an attribute': svg('<text aria-label="a > b">x</text>'),
  'an effect': svg('<filter id="f"><feGaussianBlur stdDeviation="2"/></filter><circle r="4" filter="url(#f)"/>'),
};
const UNSAFE = {
  script: svg('<script>x()</script>'),
  'namespaced script': svg('<s:script xmlns:s="http://www.w3.org/2000/svg">x()</s:script>'),
  'handler after a slash': svg('<rect/onload="x()"/>'),
  'handler with a space': svg('<rect onload="x()"/>'),
  'handler with no space': svg('<rect x="1"onload="x()"/>'),
  'unquoted value': svg('<rect onload=x()/>'),
  'prefixed handler': svg('<rect ev:onload="x()"/>'),
  foreignObject: svg('<foreignObject><p/></foreignObject>'),
  'an animation that rewrites a link': svg('<a href="#"><set attributeName="href" to="x"/></a>'),
  'an image element': svg('<image href="//example.test/a.png"/>'),
  iframe: svg('<iframe/>'),
  'encoded javascript:': svg('<a href="java&#115;cript:x()">a</a>'),
  'hex-encoded javascript:': svg('<a href="&#x6A;avascript:x()">a</a>'),
  'javascript: split by a tab': svg('<rect fill="java&#9;script:x()"/>'),
  'a link to another site': svg('<a href="https://example.test/">a</a>'),
  'a protocol-relative link': svg('<use href="//example.test/a.svg#x"/>'),
  'a relative link': svg('<use xlink:href="other.svg#x"/>'),
  'a data: link': svg('<a href="data:text/html,x">a</a>'),
  'an outside url() fill': svg('<rect fill="url(//example.test/a)"/>'),
  'an outside url() style': svg('<rect style="background:URL( \'http://example.test/a\' )"/>'),
  'an escaped url()': svg('<rect fill="u\\72l(//example.test/a)"/>'),
  'a CSS import': svg('<style>@import url(//example.test/a.css);</style>'),
  'a CSS import split by a comment': svg('<style>@imp<!-- -->ort "//example.test/a.css";</style>'),
  'a CSS import split by CDATA': svg('<style>@imp<![CDATA[ort "//example.test/a.css";]]></style>'),
  'an encoded CSS import': svg('<style>&#64;import "//example.test/a.css";</style>'),
  'image-set': svg('<style>a{background:image-set("//example.test/a.png" 1x)}</style>'),
  'an element inside style': svg('<style><g/></style>'),
  'a stylesheet instruction': '<?xml-stylesheet href="//example.test/a.css"?>' + svg(''),
  'a DOCTYPE with an entity': '<!DOCTYPE svg [<!ENTITY a "x">]>' + svg(''),
  'another namespace': svg('<style xmlns="http://www.w3.org/1999/xhtml"></style>'),
  'xml:base': svg('<g xml:base="//example.test/"><use href="#a"/></g>'),
  'an unknown entity': svg('<rect fill="&nbsp;"/>'),
  'an entity past the last code point': svg('<rect fill="&#x110000;"/>'),
  'another encoding': '<?xml version="1.0" encoding="UTF-7"?>' + svg(''),
  'a root that is not svg': '<g><svg/></g>',
  'two roots': '<svg></svg><svg></svg>',
  'text outside the root': svg('') + 'x',
  'an unclosed element': '<svg><g></svg>',
  'an unclosed root': '<svg>',
  'a mismatched closing tag': svg('<g></rect>'),
  'an unclosed comment': '<svg></svg><!--',
  'no element at all': '<!-- <svg> -->',
  'an upper-case element': '<SVG></SVG>',
};

describe('SVG check', () => {
  for (const [name, t] of Object.entries(SAFE)) it('accepts ' + name, () => assert.deepEqual(check(t), []));
  for (const [name, t] of Object.entries(UNSAFE)) it('refuses ' + name, () => assert.notDeepEqual(check(t), []));
  it('never throws and finishes quickly on broken or large input', () => {
    const seed = Object.values(SAFE)[2];
    for (let i = 0; i < seed.length; i++) for (const c of ['', '<', '>', '&', '"', '/', '!']) check(seed.slice(0, i) + c + seed.slice(i + 1));
    const start = Date.now();
    for (const t of ['<svg' + ' '.repeat(2e5), '<svg a="' + 'x'.repeat(2e5), svg('<g>'.repeat(3e4)), svg('&'.repeat(2e5)), svg('<!'.repeat(1e5)), '<?xml ' + ' '.repeat(2e5)]) check(t);
    assert.ok(Date.now() - start < 5000, 'took ' + (Date.now() - start) + ' ms');
  });
});
