import { describe, expect, it } from 'vitest';
import { originAllowed, parseOrigins } from './app-config.js';

describe('parseOrigins en originAllowed', () => {
  it('vergelijkt exact op schema, host en poort', () => {
    const rules = parseOrigins('http://localhost:3000, https://admin.example.nl');
    expect(originAllowed('http://localhost:3000', rules)).toBe(true);
    expect(originAllowed('https://admin.example.nl', rules)).toBe(true);
    expect(originAllowed('HTTPS://ADMIN.EXAMPLE.NL', rules)).toBe(true);
    for (const bad of [
      'http://localhost:3001',
      'http://localhost',
      'https://localhost:3000',
      'http://admin.example.nl',
      'https://admin.example.nl:444',
      'https://admin.example.nl.evil.com',
      'https://evil.com/https://admin.example.nl',
      'null',
      '',
      undefined,
    ]) {
      expect(originAllowed(bad, rules), String(bad)).toBe(false);
    }
  });

  it('een wildcard dekt precies één label', () => {
    const rules = parseOrigins('https://*.example.nl');
    expect(originAllowed('https://gerr.example.nl', rules)).toBe(true);
    expect(originAllowed('https://a-b.example.nl', rules)).toBe(true);
    expect(originAllowed('https://example.nl', rules)).toBe(false);
    expect(originAllowed('https://x.y.example.nl', rules)).toBe(false);
    expect(originAllowed('https://evilexample.nl', rules)).toBe(false);
    expect(originAllowed('http://gerr.example.nl', rules)).toBe(false);
    // Een wildcard in de aangeboden origin zelf is nooit geldig.
    expect(originAllowed('https://*.example.nl', rules)).toBe(false);
  });

  it('weigert te brede of ongeldige configuratie', () => {
    for (const bad of [
      '*',
      'https://*',
      'https://*.nl',
      'localhost:3000',
      'http://a.nl/pad',
      'ftp://a.nl',
    ]) {
      expect(() => parseOrigins(bad), bad).toThrow();
    }
  });

  it('een lege lijst staat niets toe', () => {
    expect(parseOrigins(undefined)).toEqual([]);
    expect(parseOrigins('  ')).toEqual([]);
    expect(originAllowed('http://localhost:3000', [])).toBe(false);
  });
});
