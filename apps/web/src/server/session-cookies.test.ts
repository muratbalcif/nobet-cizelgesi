import assert from 'node:assert/strict';
import test from 'node:test';
import { getCookieValue, sessionCookieOptions } from './session-cookies';

function setNodeEnv(value: string | undefined): void {
  if (value === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV');
  else Reflect.set(process.env, 'NODE_ENV', value);
}

test('session cookies are HttpOnly, same-site and secure in production', () => {
  const previousMode = process.env.NODE_ENV;
  setNodeEnv('production');
  try {
    assert.deepEqual(sessionCookieOptions('nobet_access', new Date('2026-10-29T12:00:00.000Z')), {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      expires: new Date('2026-10-29T12:00:00.000Z'),
    });
  } finally {
    setNodeEnv(previousMode);
  }
});

test('session cookies remain HttpOnly but allow local HTTP development', () => {
  const previousMode = process.env.NODE_ENV;
  setNodeEnv('development');
  try {
    assert.equal(sessionCookieOptions('nobet_refresh', new Date()).secure, false);
    assert.equal(sessionCookieOptions('nobet_refresh', new Date()).httpOnly, true);
  } finally {
    setNodeEnv(previousMode);
  }
});

test('cookie parser reads a named value without returning other cookie values', () => {
  assert.equal(getCookieValue('theme=light; nobet_access=secret-token; locale=tr', 'nobet_access'), 'secret-token');
  assert.equal(getCookieValue('theme=light; nobet_access=secret-token', 'missing'), undefined);
});
