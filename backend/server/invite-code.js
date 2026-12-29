// Invitation codes. The code is shown once; only its hash reaches the database.
import { createHash, randomBytes } from 'node:crypto';

// Crockford base 32: no I, L, O or U, so a code can be read aloud or copied by hand.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 20; // 100 random bits

export function newCode() {
  // 256 divides evenly by 32, so every letter is equally likely.
  const chars = [...randomBytes(CODE_LENGTH)].map((b) => ALPHABET[b % 32]).join('');
  return chars.match(/.{5}/g).join('-');
}

// The hash of what a person typed, or null if it cannot be a code.
export function codeHash(typed) {
  if (typeof typed !== 'string' || typed.length > 64) return null;
  const c = typed.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (c.length !== CODE_LENGTH || [...c].some((x) => !ALPHABET.includes(x))) return null;
  return createHash('sha256').update(c).digest('hex');
}
