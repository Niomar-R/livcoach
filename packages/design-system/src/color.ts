/**
 * Kleurhulpfuncties voor de afleiding van tenanttokens. Alles in sRGB met 8 bits per kanaal;
 * tussenresultaten worden telkens op hele kanaalwaarden afgerond, zodat de uitvoer deterministisch
 * is en elke implementatie (web, backend, later Swift/Kotlin) hetzelfde resultaat kan reproduceren.
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const HEX_6 = /^#[0-9A-Fa-f]{6}$/u;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_6.test(value);
}

/** `#RRGGBB` naar kanalen. Gooit bij een ander formaat (de aanroeper valideert eerst met `isHexColor`). */
export function parseHex(hex: string): Rgb {
  if (!isHexColor(hex)) throw new TypeError(`Ongeldige kleur: ${String(hex)}`);
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  };
}

const channelHex = (n: number): string => n.toString(16).padStart(2, '0');

/** Kanalen naar `#rrggbb` (kleine letters). */
export function toHex({ r, g, b }: Rgb): string {
  return `#${channelHex(r)}${channelHex(g)}${channelHex(b)}`;
}

const linear = (channel: number): number => {
  const c = channel / 255;
  return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** Relatieve luminantie volgens WCAG 2.x (0 = zwart, 1 = wit). */
export function relativeLuminance(color: Rgb): number {
  return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
}

/** Contrastverhouding volgens WCAG 2.x, van 1 tot 21. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Mengt `from` met `to`; `percent` (0 tot 100) is het aandeel van `to`. Afgerond op hele kanalen. */
export function mix(from: Rgb, to: Rgb, percent: number): Rgb {
  const t = Math.min(100, Math.max(0, percent));
  const blend = (x: number, y: number): number => Math.round((x * (100 - t) + y * t) / 100);
  return { r: blend(from.r, to.r), g: blend(from.g, to.g), b: blend(from.b, to.b) };
}

export const WHITE: Rgb = { r: 255, g: 255, b: 255 };
export const BLACK: Rgb = { r: 0, g: 0, b: 0 };
