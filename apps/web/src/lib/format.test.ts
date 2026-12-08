import { describe, expect, it } from 'vitest';
import {
  centsToEuroInput,
  formatDate,
  formatDuration,
  formatMoney,
  fromLocalInput,
  parseEuroToCents,
  startOfWeek,
  toDateInput,
  toLocalInput,
} from './format';

const nbsp = ' ';

describe('formatMoney', () => {
  it('toont centen correct in nl-NL', () => {
    expect(formatMoney(12900)).toBe(`€${nbsp}129,00`);
    expect(formatMoney(5)).toBe(`€${nbsp}0,05`);
    expect(formatMoney(1999)).toBe(`€${nbsp}19,99`);
    expect(formatMoney(100_000_001)).toBe(`€${nbsp}1.000.000,01`);
  });

  it('toont negatieve bedragen met een minteken', () => {
    expect(formatMoney(-250)).toBe(`-€${nbsp}2,50`);
  });
});

describe('parseEuroToCents', () => {
  it('zet invoer om zonder afrondingsfouten', () => {
    expect(parseEuroToCents('12,50')).toBe(1250);
    expect(parseEuroToCents('12.5')).toBe(1250);
    expect(parseEuroToCents('0,07')).toBe(7);
    expect(parseEuroToCents('19,99')).toBe(1999);
    expect(parseEuroToCents('129')).toBe(12900);
  });

  it('weigert ongeldige invoer', () => {
    for (const bad of ['', 'abc', '1,234', '-5', '1,2,3', '€ 5']) {
      expect(parseEuroToCents(bad)).toBeNull();
    }
  });

  it('is omkeerbaar met centsToEuroInput', () => {
    for (const cents of [0, 5, 99, 100, 1250, 1999, 12900]) {
      expect(parseEuroToCents(centsToEuroInput(cents))).toBe(cents);
    }
  });
});

describe('datums', () => {
  it('toont een datum zonder tijdzoneverschuiving', () => {
    expect(formatDate('2026-12-14')).toContain('14');
    expect(formatDate(null)).toBe('-');
  });

  it('weken beginnen op maandag', () => {
    expect(toDateInput(startOfWeek(new Date(2026, 11, 13)))).toBe('2026-12-07'); // zondag
    expect(toDateInput(startOfWeek(new Date(2026, 11, 14)))).toBe('2026-12-14'); // maandag
    expect(toDateInput(startOfWeek(new Date(2026, 11, 16)))).toBe('2026-12-14');
  });

  it('zet lokale invoer om naar een ISO-tijdstip met zone en terug', () => {
    const iso = fromLocalInput('2026-12-14T09:30') as string;
    expect(iso).toMatch(/Z$/u);
    expect(toLocalInput(iso)).toBe('2026-12-14T09:30');
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('morgen')).toBeNull();
  });

  it('looptijd', () => {
    expect(formatDuration(null)).toBe('Geen vaste looptijd');
    expect(formatDuration(1)).toBe('1 dag');
    expect(formatDuration(90)).toBe('90 dagen');
  });
});
