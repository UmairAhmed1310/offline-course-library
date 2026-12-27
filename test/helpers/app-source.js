// RT-01 (ADR-0005): the app's source as the unit tests read it. Every local <script src> of index.html is put back inline,
// in page order, so tests that cut code out by marker keep working when code moves into separate files.
// Not for tests about the real file itself (script hashes, markup as served): those read index.html.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SRC = /<script\b([^>]*?)\ssrc=(["'])([^"']+)\2([^>]*)><\/script>/gi;

export function appSource(root = ROOT) {
  return readFileSync(join(root, 'index.html'), 'utf8').replace(SRC, (tag, before, q, src) => {
    if (/^([a-z]+:)?\/\//i.test(src)) return tag; // another site: not our code
    const file = src.split(/[?#]/)[0].replace(/^\.?\//, '');
    return '<script>\n' + readFileSync(join(root, file), 'utf8') + '</script>'; // a missing file throws
  });
}
