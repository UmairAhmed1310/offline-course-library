import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

function isIgnored(path) {
  try {
    execFileSync('git', ['check-ignore', '--quiet', '--no-index', '--', path], {
      stdio: 'ignore'
    });
    return true;
  } catch (error) {
    if (error.status === 1) return false;
    throw error;
  }
}

test('BASE-01: local environment files are ignored', () => {
  for (const path of ['.env', '.env.local', '.env.production']) {
    assert.equal(isIgnored(path), true, `${path} should be ignored`);
  }
});

test('BASE-01: safe environment examples remain trackable', () => {
  for (const path of ['.env.example', '.env.test.example']) {
    assert.equal(isIgnored(path), false, `${path} should not be ignored`);
  }
});

test('BASE-01: private key and certificate containers are ignored', () => {
  for (const path of [
    'local/private.pem',
    'local/signing.key',
    'local/identity.p12',
    'local/identity.pfx',
    'local/truststore.jks',
    'local/private.keystore',
    'local/id_rsa',
    'local/id_ed25519'
  ]) {
    assert.equal(isIgnored(path), true, `${path} should be ignored`);
  }
});

test('BASE-01: npm credential config is ignored but example is trackable', () => {
  assert.equal(isIgnored('.npmrc'), true);
  assert.equal(isIgnored('.npmrc.example'), false);
});
