import {
  BLACK,
  WHITE,
  contrastRatio,
  isHexColor,
  mix,
  parseHex,
  relativeLuminance,
  toHex,
  type Rgb,
} from './color.js';

/**
 * Afleiding van de tenanttokens uit één primaire kleur (DESIGN_SYSTEM.md §3.2 en §6.2, D-119, D-126).
 * Dit is de enige implementatie; de API levert de uitkomst aan web en apps.
 *
 * Regels (alle stappen zijn deterministisch, zonder willekeur):
 * 1. De primaire kleur moet als vlak of rand minimaal 3 : 1 halen tegen het neutrale oppervlak
 *    (`NEUTRAL_SURFACE`). Anders wordt ze geweigerd, met het berekende contrast en de dichtstbijzijnde
 *    toegestane kleur (donkerder, zelfde tint). Er wordt niets automatisch aangepast of opgeslagen.
 * 2. `on-primary` is wit of zwart, wat het hoogste contrast met de primaire kleur geeft. Met wit en zwart
 *    als enige keuzes is het contrast voor élke kleur minimaal 4,58 : 1 (dus altijd boven 4,5 : 1).
 * 3. Hover en pressed mengen de primaire kleur 12 % en 24 % richting de kleur die verder van `on-primary`
 *    afligt (zwart bij witte tekst, wit bij zwarte tekst), zodat het contrast met `on-primary` nooit
 *    afneemt. Is de primaire kleur zo donker dat dit geen zichtbaar verschil geeft, dan gaat het de andere kant op.
 * 4. `brand.text` is de primaire kleur, zo nodig in stappen van 1 % richting zwart gemengd tot ze minimaal
 *    4,5 : 1 haalt tegen zowel het neutrale oppervlak als `brand.subtle`.
 * 5. `brand.subtle` is 8 % primair in wit. `action.focus` is `brand.text` (dus minimaal 4,5 : 1, ruim boven
 *    de 3 : 1 voor de focusindicator).
 * 6. `action.primary.disabled` is 60 % primair in wit; `on-primary.disabled` is wit of zwart, wat het meeste
 *    contrast geeft. Uitgeschakelde onderdelen zijn uitgezonderd van de contrasteisen (WCAG 1.4.3).
 */

/** Versie van de afleidingsregels. Verandert mee met elke regelwijziging, zodat clients hun cache vernieuwen. */
export const DERIVATION_VERSION = 1;

/** Neutraal oppervlak waartegen contrast wordt berekend. Rekenreferentie, geen platformmerk. */
export const NEUTRAL_SURFACE = '#ffffff';

export const MIN_TEXT_CONTRAST = 4.5;
export const MIN_COMPONENT_CONTRAST = 3;

export const TENANT_TOKEN_NAMES = [
  'color.action.primary',
  'color.action.primary.hover',
  'color.action.primary.pressed',
  'color.action.primary.disabled',
  'color.action.focus',
  'color.action.on-primary',
  'color.action.on-primary.disabled',
  'color.brand.text',
  'color.brand.subtle',
] as const;

export type TenantTokenName = (typeof TENANT_TOKEN_NAMES)[number];
export type TenantTokens = Record<TenantTokenName, string>;

export interface ContrastReport {
  /** Primaire kleur tegen het neutrale oppervlak (minimaal 3 : 1). */
  primaryOnSurface: number;
  /** `on-primary` tegen de primaire kleur (minimaal 4,5 : 1). */
  onPrimaryOnPrimary: number;
  onPrimaryOnHover: number;
  onPrimaryOnPressed: number;
  /** `brand.text` tegen het neutrale oppervlak en tegen `brand.subtle` (minimaal 4,5 : 1). */
  brandTextOnSurface: number;
  brandTextOnSubtle: number;
  /** Focusindicator tegen het neutrale oppervlak (minimaal 3 : 1). */
  focusOnSurface: number;
}

export type DeriveFailure =
  | { ok: false; reason: 'invalid_format' }
  | {
      ok: false;
      reason: 'contrast_insufficient';
      /** Berekend contrast van de ingevoerde kleur tegen het neutrale oppervlak. */
      contrast: number;
      required: number;
      /** Dichtstbijzijnde toegestane kleur (`#rrggbb`), zelfde tint maar donkerder. */
      suggestion: string;
    };

export interface DeriveSuccess {
  ok: true;
  /** De ingevoerde kleur, genormaliseerd naar `#rrggbb`. */
  primary: string;
  tokens: TenantTokens;
  report: ContrastReport;
}

export type DeriveResult = DeriveSuccess | DeriveFailure;

const SURFACE = parseHex(NEUTRAL_SURFACE);

/** Rond af op twee decimalen voor weergave en rapportage. */
const round2 = (n: number): number => Math.round(n * 100) / 100;

const onColor = (background: Rgb): Rgb =>
  contrastRatio(WHITE, background) >= contrastRatio(BLACK, background) ? WHITE : BLACK;

/** Donkerder maken in stappen van 1 % richting zwart tot `predicate` waar is. Zwart voldoet altijd. */
function darkenUntil(color: Rgb, predicate: (candidate: Rgb) => boolean): Rgb {
  for (let percent = 0; percent <= 100; percent += 1) {
    const candidate = mix(color, BLACK, percent);
    if (predicate(candidate)) return candidate;
  }
  return BLACK;
}

/** Leidt alle tenanttokens af uit een primaire kleur. Zie de regels bovenaan dit bestand. */
export function deriveTenantTokens(input: string): DeriveResult {
  if (!isHexColor(input)) return { ok: false, reason: 'invalid_format' };
  const primary = parseHex(input);

  const primaryContrast = contrastRatio(primary, SURFACE);
  if (primaryContrast < MIN_COMPONENT_CONTRAST) {
    const suggestion = darkenUntil(
      primary,
      (c) => contrastRatio(c, SURFACE) >= MIN_COMPONENT_CONTRAST,
    );
    return {
      ok: false,
      reason: 'contrast_insufficient',
      contrast: round2(primaryContrast),
      required: MIN_COMPONENT_CONTRAST,
      suggestion: toHex(suggestion),
    };
  }

  const onPrimary = onColor(primary);
  // Richting weg van de tekstkleur: het contrast met `on-primary` neemt daardoor niet af. Is de
  // primaire kleur (bijna) zwart, dan is er in die richting niets te doen: dan de andere kant op.
  let stateTarget = onPrimary === WHITE ? BLACK : WHITE;
  if (relativeLuminance(primary) < 0.01 && stateTarget === BLACK) stateTarget = WHITE;
  const hover = mix(primary, stateTarget, 12);
  const pressed = mix(primary, stateTarget, 24);

  const subtle = mix(WHITE, primary, 8);
  const brandText = darkenUntil(
    primary,
    (c) =>
      contrastRatio(c, SURFACE) >= MIN_TEXT_CONTRAST &&
      contrastRatio(c, subtle) >= MIN_TEXT_CONTRAST,
  );
  const disabled = mix(primary, WHITE, 60);

  const tokens: TenantTokens = {
    'color.action.primary': toHex(primary),
    'color.action.primary.hover': toHex(hover),
    'color.action.primary.pressed': toHex(pressed),
    'color.action.primary.disabled': toHex(disabled),
    'color.action.focus': toHex(brandText),
    'color.action.on-primary': toHex(onPrimary),
    'color.action.on-primary.disabled': toHex(onColor(disabled)),
    'color.brand.text': toHex(brandText),
    'color.brand.subtle': toHex(subtle),
  };
  const report: ContrastReport = {
    primaryOnSurface: round2(primaryContrast),
    onPrimaryOnPrimary: round2(contrastRatio(onPrimary, primary)),
    onPrimaryOnHover: round2(contrastRatio(onPrimary, hover)),
    onPrimaryOnPressed: round2(contrastRatio(onPrimary, pressed)),
    brandTextOnSurface: round2(contrastRatio(brandText, SURFACE)),
    brandTextOnSubtle: round2(contrastRatio(brandText, subtle)),
    focusOnSurface: round2(contrastRatio(brandText, SURFACE)),
  };
  return { ok: true, primary: toHex(primary), tokens, report };
}
