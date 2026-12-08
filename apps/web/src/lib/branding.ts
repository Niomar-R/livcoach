import type { Branding } from '@livcoach/api-client';

/**
 * Vertaalt de afgeleide tokens uit de API (D-126) naar CSS-variabelen. Er wordt niets berekend: de API
 * levert de kant-en-klare waarden (primair, tekst erop, hover, pressed, focus, subtiel, merktekst). Een
 * waarde die geen `#rrggbb` is, wordt genegeerd; zo kan een foutieve of vreemde waarde nooit in de CSS
 * belanden. Zonder branding geldt het neutrale thema uit `globals.css` (DS-09).
 */
const TOKEN_TO_VARIABLE: Record<string, string> = {
  'color.action.primary': '--c-action',
  'color.action.on-primary': '--c-on-action',
  'color.action.primary.hover': '--c-action-hover',
  'color.action.primary.pressed': '--c-action-pressed',
  'color.action.primary.disabled': '--c-action-disabled',
  'color.action.on-primary.disabled': '--c-on-action-disabled',
  'color.brand.subtle': '--c-subtle',
  'color.brand.text': '--c-brand-text',
  'color.action.focus': '--c-focus',
};

const HEX = /^#[0-9a-fA-F]{6}$/u;

export function brandingVariables(branding: Branding | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!branding) return out;
  for (const [token, variable] of Object.entries(TOKEN_TO_VARIABLE)) {
    const value = branding.tokens[token];
    if (typeof value === 'string' && HEX.test(value)) out[variable] = value;
  }
  return out;
}

/** Het logo komt als relatief pad van de API; alleen de publieke leverroute wordt gebruikt. */
export function safeLogoUrl(logoUrl: string | null | undefined): string | null {
  return logoUrl?.startsWith('/api/v1/public/tenants/') ? logoUrl : null;
}
