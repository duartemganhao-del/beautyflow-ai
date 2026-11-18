import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword,
  parseCookieHeader,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from './auth.ts';

test('hashPassword and verifyPassword validate matching and reject wrong passwords', () => {
  const hash = hashPassword('AuroraClinica2026!');
  assert.equal(verifyPassword('AuroraClinica2026!', hash), true);
  assert.equal(verifyPassword('SenhaErrada', hash), false);
});

test('signSessionToken and verifySessionToken roundtrip valid session and reject tampered', () => {
  const token = signSessionToken({
    userId: 'user-demo',
    activeClinicId: 'clinic-aurora',
    exp: Date.now() + 60_000,
  });
  const verified = verifySessionToken(token);
  assert.equal(verified?.userId, 'user-demo');
  assert.equal(verified?.activeClinicId, 'clinic-aurora');

  const tampered = `${token.slice(0, -2)}xx`;
  assert.equal(verifySessionToken(tampered), null);

  const expired = signSessionToken({
    userId: 'user-demo',
    activeClinicId: 'clinic-aurora',
    exp: Date.now() - 1000,
  });
  assert.equal(verifySessionToken(expired), null);
});

test('parseCookieHeader extracts cookies cleanly', () => {
  const parsed = parseCookieHeader('foo=bar; beautyflow_session=abc.123');
  assert.equal(parsed.beautyflow_session, 'abc.123');
});
