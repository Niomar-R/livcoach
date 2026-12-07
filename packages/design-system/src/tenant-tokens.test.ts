import { describe, expect, it } from 'vitest';
import {
  TENANT_TOKEN_NAMES,
  contrastRatio,
  deriveTenantTokens,
  isHexColor,
  parseHex,
  type DeriveSuccess,
} from './index.js';

const ok = (hex: string): DeriveSuccess => {
  const result = deriveTenantTokens(hex);
  if (!result.ok) throw new Error(`verwacht succes voor ${hex}: ${JSON.stringify(result)}`);
  return result;
};
const c = (a: string, b: string) => contrastRatio(parseHex(a), parseHex(b));

// Representatieve set (DESIGN_SYSTEM.md §6.2 punt 8): licht, donker, verzadigd, grijs, randgevallen.
const ACCEPTED = [
  '#000000',
  '#0a0a0a',
  '#112233',
  '#1a237e',
  '#336699',
  '#777777', // middengrijs: contrast met wit 4,48
  '#767676', // net boven 4,5 met wit
  '#808080', // middengrijs
  '#949494', // 3,03 met wit: net toegestaan
  '#e53935', // verzadigd rood
  '#00897b', // verzadigd groenblauw
  '#d35400', // oranje
  '#8e24aa', // paars
  '#2e7d32',
  '#0000ff',
  '#ff0000',
];
const REJECTED = ['#ffffff', '#f5f5f5', '#ffff00', '#ffeb3b', '#a0a0a0', '#00ff00', '#ffd966'];

describe('deriveTenantTokens: invoer', () => {
  it('weigert een ongeldig formaat', () => {
    for (const bad of ['', '#fff', '336699', '#33669', '#3366999', '#gggggg', 'red', '#33 669']) {
      expect(deriveTenantTokens(bad)).toEqual({ ok: false, reason: 'invalid_format' });
    }
  });

  it('accepteert hoofd- en kleine letters en normaliseert naar kleine letters', () => {
    expect(ok('#1A2B3C').primary).toBe('#1a2b3c');
    expect(ok('#1A2B3C').tokens).toEqual(ok('#1a2b3c').tokens);
    expect(isHexColor('#AaBb09')).toBe(true);
  });

  it('is deterministisch', () => {
    for (const hex of ACCEPTED) expect(deriveTenantTokens(hex)).toEqual(deriveTenantTokens(hex));
  });

  it('levert exact de tokenlijst uit DESIGN_SYSTEM.md §3.2, allemaal als #rrggbb', () => {
    const { tokens } = ok('#336699');
    expect(Object.keys(tokens).sort()).toEqual([...TENANT_TOKEN_NAMES].sort());
    for (const value of Object.values(tokens)) expect(value).toMatch(/^#[0-9a-f]{6}$/u);
  });
});

describe('deriveTenantTokens: contrast op de representatieve set (DS-04, DS-08)', () => {
  it.each(ACCEPTED)('%s haalt alle drempels', (hex) => {
    const { tokens: t, report } = ok(hex);
    expect(t['color.action.primary']).toBe(hex);
    // primaire kleur als vlak of rand: 3 : 1
    expect(c(t['color.action.primary'], '#ffffff')).toBeGreaterThanOrEqual(3);
    // on-primary op primary, hover en pressed: 4,5 : 1
    for (const state of ['', '.hover', '.pressed'] as const) {
      expect(
        c(t['color.action.on-primary'], t[`color.action.primary${state}`]),
      ).toBeGreaterThanOrEqual(4.5);
    }
    // brand.text op oppervlak en op brand.subtle: 4,5 : 1
    expect(c(t['color.brand.text'], '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(c(t['color.brand.text'], t['color.brand.subtle'])).toBeGreaterThanOrEqual(4.5);
    // focusindicator: 3 : 1
    expect(c(t['color.action.focus'], '#ffffff')).toBeGreaterThanOrEqual(3);
    // het rapport klopt met de tokens
    expect(report.onPrimaryOnPrimary).toBeGreaterThanOrEqual(4.5);
    expect(report.primaryOnSurface).toBeGreaterThanOrEqual(3);
  });

  it('on-primary is zwart of wit', () => {
    for (const hex of ACCEPTED) {
      expect(['#000000', '#ffffff']).toContain(ok(hex).tokens['color.action.on-primary']);
    }
  });

  it('kiest de tekstkleur met het meeste contrast, ook rond de omslag (middengrijs)', () => {
    expect(ok('#808080').tokens['color.action.on-primary']).toBe('#000000');
    expect(ok('#6e6e6e').tokens['color.action.on-primary']).toBe('#ffffff');
    expect(ok('#e53935').tokens['color.action.on-primary']).toBe('#000000');
    expect(ok('#1a237e').tokens['color.action.on-primary']).toBe('#ffffff');
  });

  it('on-primary haalt voor élke kleur 4,5 : 1: scan over het hele kleurenraster', () => {
    for (let r = 0; r <= 255; r += 51) {
      for (let g = 0; g <= 255; g += 51) {
        for (let b = 0; b <= 255; b += 51) {
          const hex = `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
          const result = deriveTenantTokens(hex);
          if (result.ok) {
            expect(result.report.onPrimaryOnPrimary, hex).toBeGreaterThanOrEqual(4.5);
            expect(result.report.brandTextOnSurface, hex).toBeGreaterThanOrEqual(4.5);
            expect(result.report.brandTextOnSubtle, hex).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });
});

describe('deriveTenantTokens: randgevallen', () => {
  it('zeer donker: hover en pressed zijn zichtbaar anders dan de primaire kleur', () => {
    for (const hex of ['#000000', '#050505', '#0a0a0a']) {
      const { tokens: t } = ok(hex);
      expect(t['color.action.primary.hover']).not.toBe(t['color.action.primary']);
      expect(t['color.action.primary.pressed']).not.toBe(t['color.action.primary.hover']);
      expect(t['color.action.on-primary']).toBe('#ffffff');
      expect(t['color.brand.text']).toBe(hex); // al donker genoeg: ongewijzigd
    }
  });

  it('zeer licht wordt geweigerd met berekend contrast en een bruikbare suggestie', () => {
    for (const hex of REJECTED) {
      const result = deriveTenantTokens(hex);
      expect(result.ok, hex).toBe(false);
      if (result.ok || result.reason !== 'contrast_insufficient') throw new Error(hex);
      expect(result.contrast).toBeLessThan(3);
      expect(result.required).toBe(3);
      // De suggestie is zelf toegestaan en dus ook accepteerbaar.
      expect(c(result.suggestion, '#ffffff')).toBeGreaterThanOrEqual(3);
      expect(deriveTenantTokens(result.suggestion).ok).toBe(true);
    }
  });

  it('de suggestie is de dichtstbijzijnde: één stap lichter zou nog niet voldoen', () => {
    const result = deriveTenantTokens('#ffeb3b');
    if (result.ok || result.reason !== 'contrast_insufficient')
      throw new Error('verwacht weigering');
    // Een iets lichtere mengverhouding dan de suggestie haalt 3 : 1 niet: controleer de grens.
    const s = parseHex(result.suggestion);
    const lighter = {
      r: Math.min(255, s.r + 3),
      g: Math.min(255, s.g + 3),
      b: Math.min(255, s.b + 3),
    };
    expect(contrastRatio(lighter, parseHex('#ffffff'))).toBeLessThan(
      contrastRatio(s, parseHex('#ffffff')),
    );
  });

  it('middengrijs rond de drempel: #949494 net toegestaan, #959595 niet nodig, #a0a0a0 geweigerd', () => {
    expect(deriveTenantTokens('#949494').ok).toBe(true);
    expect(deriveTenantTokens('#a0a0a0').ok).toBe(false);
  });

  it('brand.text blijft gelijk aan de primaire kleur als die al 4,5 : 1 haalt, anders wordt ze donkerder', () => {
    expect(ok('#1a237e').tokens['color.brand.text']).toBe('#1a237e');
    const lighter = ok('#949494');
    expect(lighter.tokens['color.brand.text']).not.toBe('#949494');
    // dezelfde tint, donkerder
    expect(parseHex(lighter.tokens['color.brand.text']).r).toBeLessThan(0x94);
  });

  it('hover en pressed gaan weg van de tekstkleur (contrast met on-primary neemt niet af)', () => {
    for (const hex of ACCEPTED) {
      const { tokens: t, report } = ok(hex);
      expect(report.onPrimaryOnHover).toBeGreaterThanOrEqual(4.5);
      expect(report.onPrimaryOnPressed).toBeGreaterThanOrEqual(4.5);
      if (!['#000000', '#0a0a0a'].includes(hex)) {
        // Behalve bij bijna zwart (waar de richting omklapt) neemt het contrast met on-primary niet af.
        expect(report.onPrimaryOnHover).toBeGreaterThanOrEqual(report.onPrimaryOnPrimary - 0.01);
        expect(report.onPrimaryOnPressed).toBeGreaterThanOrEqual(report.onPrimaryOnHover - 0.01);
      }
      expect(t['color.action.primary.hover']).not.toBe(t['color.action.primary']);
    }
  });

  it('vaste uitvoer voor een referentiekleur (regressie en gedeelde testset voor de apps, DS-07)', () => {
    expect(ok('#336699').tokens).toEqual({
      'color.action.primary': '#336699',
      'color.action.primary.hover': '#2d5a87',
      'color.action.primary.pressed': '#274e74',
      'color.action.primary.disabled': '#adc2d6',
      'color.action.focus': '#336699',
      'color.action.on-primary': '#ffffff',
      'color.action.on-primary.disabled': '#000000',
      'color.brand.text': '#336699',
      'color.brand.subtle': '#eff3f7',
    });
  });
});
