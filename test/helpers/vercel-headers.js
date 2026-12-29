import { readFileSync } from 'node:fs';

// The headers vercel.json would give one path. Each "source" is read as a regular expression over the whole path,
// which covers the forms this file uses. It is a model of Vercel's matching, not Vercel itself.
const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
export const appRule = vercel.headers.find(r => r.source === '/((?!sandbox-).*)');
export const headersFor = path => Object.fromEntries(vercel.headers
  .filter(r => new RegExp('^' + r.source + '$').test(path))
  .flatMap(r => r.headers.map(h => [h.key.toLowerCase(), h.value])));
