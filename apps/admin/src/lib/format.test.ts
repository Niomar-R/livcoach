import { describe, expect, it } from 'vitest';
import { formatRatio, isHexColor, localDayToIso, parseEuroToCents } from './format';

describe('format', () => {
  it('parseert eurobedragen naar centen', () => {
    expect(parseEuroToCents('12,50')).toBe(1250);
    expect(parseEuroToCents('12.5')).toBe(1250);
    expect(parseEuroToCents('0')).toBe(0);
    expect(parseEuroToCents('-1')).toBeNull();
    expect(parseEuroToCents('abc')).toBeNull();
    expect(parseEuroToCents('1,234')).toBeNull();
  });

  it('formatteert ratio met komma', () => {
    expect(formatRatio(7.12)).toBe('7,1');
  });

  it('herkent hexkleuren', () => {
    expect(isHexColor('#a1B2c3')).toBe(true);
    expect(isHexColor('a1b2c3')).toBe(false);
  });

  it('geeft dagbegin en volgende dag', () => {
    const start = localDayToIso('2026-03-01');
    const end = localDayToIso('2026-03-01', 1);
    expect(start).toBeDefined();
    expect(new Date(end ?? '').getTime() - new Date(start ?? '').getTime()).toBeGreaterThan(0);
    expect(localDayToIso('nonsense')).toBeUndefined();
  });
});
