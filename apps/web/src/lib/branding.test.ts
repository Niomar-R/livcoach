import type { Branding } from '@livcoach/api-client';
import { describe, expect, it } from 'vitest';
import { brandingVariables, safeLogoUrl } from './branding';

const branding: Branding = {
  primaryColor: '#336699',
  version: 'v',
  derivationVersion: 1,
  tokens: {
    'color.action.primary': '#336699',
    'color.action.on-primary': '#ffffff',
    'color.action.primary.hover': '#2d5a87',
    'color.brand.text': 'red; background: url(x)',
    'color.action.focus': '#2b5580',
  },
};

describe('brandingVariables', () => {
  it('neemt de tokens van de API over zonder iets te berekenen', () => {
    const vars = brandingVariables(branding);
    expect(vars['--c-action']).toBe('#336699');
    expect(vars['--c-on-action']).toBe('#ffffff');
    expect(vars['--c-focus']).toBe('#2b5580');
  });

  it('negeert waarden die geen hexkleur zijn en ontbrekende tokens', () => {
    const vars = brandingVariables(branding);
    expect(vars['--c-brand-text']).toBeUndefined();
    expect(vars['--c-subtle']).toBeUndefined();
  });

  it('geeft niets zonder branding (platformthema)', () => {
    expect(brandingVariables(null)).toEqual({});
  });
});

describe('safeLogoUrl', () => {
  it('laat alleen de publieke leverroute toe', () => {
    expect(safeLogoUrl('/api/v1/public/tenants/t/logo/f')).toBe('/api/v1/public/tenants/t/logo/f');
    expect(safeLogoUrl('https://evil.example/logo.png')).toBeNull();
    expect(safeLogoUrl(null)).toBeNull();
  });
});
