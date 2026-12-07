import { describe, expect, it } from 'vitest';
import { expireCookie, parseCookieHeader, serializeCookie } from './cookies.js';

describe('cookies', () => {
  it('serialiseert met vaste SameSite=Strict en zonder Domain', () => {
    const line = serializeCookie('__Host-a', 'abc.def', {
      maxAgeSeconds: 60,
      path: '/',
      httpOnly: true,
      secure: true,
    });
    expect(line).toBe('__Host-a=abc.def; Max-Age=60; Path=/; SameSite=Strict; HttpOnly; Secure');
    expect(line).not.toMatch(/Domain/u);
  });

  it('weigert waarden en namen die een header kunnen injecteren', () => {
    const o = { maxAgeSeconds: 1, path: '/', httpOnly: true, secure: true };
    expect(() => serializeCookie('a', 'x; Domain=evil', o)).toThrow();
    expect(() => serializeCookie('a', 'x\r\nSet-Cookie: b=1', o)).toThrow();
    expect(() => serializeCookie('a b', 'x', o)).toThrow();
  });

  it('wist een cookie met Max-Age=0', () => {
    expect(expireCookie('a', { path: '/x', httpOnly: true, secure: false })).toMatch(
      /^a=; Max-Age=0; Path=\/x;/u,
    );
  });

  it('leest de Cookie-header; de eerste van een dubbele naam wint; vreemde waarden worden genegeerd', () => {
    expect(parseCookieHeader('a=1; b=2; a=3; c=x y; =z; d')).toEqual({ a: '1', b: '2' });
    expect(parseCookieHeader(undefined)).toEqual({});
    expect(parseCookieHeader(['a=1', 'b=2'])).toEqual({ a: '1', b: '2' });
  });
});
