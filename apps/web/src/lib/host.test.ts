import { describe, expect, it } from 'vitest';
import { hostname, safeNext, slugFromHost } from './host';

describe('slugFromHost', () => {
  it('leest de slug uit <slug>.<basisdomein>, met en zonder poort', () => {
    expect(slugFromHost('gerr.localhost:3000', 'localhost')).toBe('gerr');
    expect(slugFromHost('Gerr.LivCoach.KnowTech.nl', 'livcoach.knowtech.nl')).toBe('gerr');
    expect(slugFromHost('gerr.livcoach.knowtech.nl:443', 'livcoach.knowtech.nl')).toBe('gerr');
  });

  it('geeft null voor het basisdomein zelf en voor vreemde hosts', () => {
    expect(slugFromHost('localhost:3000', 'localhost')).toBeNull();
    expect(slugFromHost('livcoach.knowtech.nl', 'livcoach.knowtech.nl')).toBeNull();
    expect(slugFromHost('gerr.example.com', 'livcoach.knowtech.nl')).toBeNull();
    expect(slugFromHost('127.0.0.1:3000', 'localhost')).toBeNull();
    expect(slugFromHost(null, 'localhost')).toBeNull();
    expect(slugFromHost('evilgerr.localhost.evil.com', 'localhost')).toBeNull();
  });

  it('weigert meerdere labels en ongeldige slugs', () => {
    expect(slugFromHost('a.b.localhost', 'localhost')).toBeNull();
    expect(slugFromHost('-a.localhost', 'localhost')).toBeNull();
    expect(slugFromHost('a_b.localhost', 'localhost')).toBeNull();
  });
});

describe('hostname', () => {
  it('haalt poort en eerste waarde van een doorgestuurde lijst weg', () => {
    expect(hostname('a.localhost:3000')).toBe('a.localhost');
    expect(hostname('a.nl, b.nl')).toBe('a.nl');
    expect(hostname(undefined)).toBe('');
  });
});

describe('safeNext', () => {
  it('laat alleen paden op dezelfde oorsprong toe', () => {
    expect(safeNext('/klanten/123')).toBe('/klanten/123');
    expect(safeNext('//evil.com')).toBe('/');
    expect(safeNext('https://evil.com')).toBe('/');
    expect(safeNext('/\\evil.com')).toBe('/');
    expect(safeNext('/login?x=1')).toBe('/');
    expect(safeNext(null)).toBe('/');
  });
});
