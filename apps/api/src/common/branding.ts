import { createHash } from 'node:crypto';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DERIVATION_VERSION,
  deriveTenantTokens,
  type ContrastReport,
  type TenantTokens,
} from '@livcoach/design-system';
import { HttpStatus } from '@nestjs/common';
import { ApiException, UnprocessableApiException } from './api-exception.js';

/**
 * Afgeleide tenantbranding zoals de API die levert (D-126, DESIGN_SYSTEM.md §3.2). `@livcoach/design-system`
 * is de enige implementatie van de afleiding; dit bestand voegt alleen de versie toe en vertaalt een
 * weigering naar een API-fout. De apps cachen de tokens per onderneming op `version`.
 */
export class BrandingDto {
  @ApiProperty({ description: 'De primaire kleur van de onderneming, `#rrggbb`.' })
  primaryColor!: string;

  @ApiProperty({
    description:
      'Hash van de afgeleide tokens en de afleidingsregels. Verandert bij een andere kleur of bij nieuwe regels; gebruik als cachesleutel.',
  })
  version!: string;

  @ApiProperty({ description: 'Versie van de afleidingsregels.' })
  derivationVersion!: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Tokennaam naar `#rrggbb`, bijvoorbeeld `color.action.primary`.',
  })
  tokens!: Record<string, string>;
}

export class ColorProblemDto {
  @ApiProperty() contrast!: number;
  @ApiProperty() required!: number;
  @ApiProperty({ description: 'Dichtstbijzijnde toegestane kleur (zelfde tint, donkerder).' })
  suggestion!: string;
}

export class BrandingPreviewDto {
  @ApiProperty() valid!: boolean;
  @ApiProperty() primaryColor!: string;
  @ApiPropertyOptional({ type: BrandingDto }) branding?: BrandingDto;
  @ApiPropertyOptional({ description: 'Berekende contrastverhoudingen van de afgeleide tokens.' })
  report?: ContrastReport;
  @ApiPropertyOptional({ type: ColorProblemDto }) problem?: ColorProblemDto;
}

export function brandingVersion(tokens: TenantTokens): string {
  const canonical = Object.entries(tokens)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`)
    .join(';');
  return createHash('sha256')
    .update(`${DERIVATION_VERSION}|${canonical}`)
    .digest('hex')
    .slice(0, 16);
}

export type BrandingOutcome =
  | { ok: true; branding: BrandingDto; report: ContrastReport }
  | { ok: false; reason: 'invalid_format' }
  | { ok: false; reason: 'contrast_insufficient'; problem: ColorProblemDto };

export function deriveBranding(primaryColor: string): BrandingOutcome {
  const result = deriveTenantTokens(primaryColor);
  if (!result.ok) {
    return result.reason === 'invalid_format'
      ? { ok: false, reason: 'invalid_format' }
      : {
          ok: false,
          reason: 'contrast_insufficient',
          problem: {
            contrast: result.contrast,
            required: result.required,
            suggestion: result.suggestion,
          },
        };
  }
  return {
    ok: true,
    report: result.report,
    branding: {
      primaryColor: result.primary,
      version: brandingVersion(result.tokens),
      derivationVersion: DERIVATION_VERSION,
      tokens: result.tokens,
    },
  };
}

/**
 * Branding voor weergave vóór en na het inloggen. Een opgeslagen kleur die de huidige regels niet
 * haalt (bijvoorbeeld van vóór de validatie) wordt nooit aan een client geleverd: dan geldt het
 * platformthema (`null`, DESIGN_SYSTEM.md DS-09). Zo kan een onleesbare combinatie niet in de UI komen.
 */
export function brandingForDisplay(primaryColor: string | null | undefined): BrandingDto | null {
  if (!primaryColor) return null;
  const outcome = deriveBranding(primaryColor);
  return outcome.ok ? outcome.branding : null;
}

/** Voor opslaan: geeft de afgeleide branding of gooit 422 `invalid_color` / `color_contrast_insufficient`. */
export function requireValidBranding(primaryColor: string): BrandingDto {
  const outcome = deriveBranding(primaryColor);
  if (outcome.ok) return outcome.branding;
  if (outcome.reason === 'invalid_format') {
    throw new UnprocessableApiException('invalid_color', 'De kleur moet de vorm #RRGGBB hebben.');
  }
  const { contrast, required, suggestion } = outcome.problem;
  throw new ColorContrastException(contrast, required, suggestion);
}

/** 422 met het berekende contrast en de dichtstbijzijnde toegestane kleur in `details` (DESIGN_SYSTEM.md §6.2). */
export class ColorContrastException extends ApiException {
  constructor(contrast: number, required: number, suggestion: string) {
    super(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'color_contrast_insufficient',
      `Deze kleur heeft te weinig contrast met de achtergrond (${contrast.toString()} : 1, minimaal ${required.toString()} : 1). Een geschikte kleur in dezelfde tint is ${suggestion}.`,
      { contrast, required, suggestion },
    );
  }
}

/**
 * Relatief pad van de publieke logolevering (D-129: de client voegt zijn eigen API-oorsprong toe). Het
 * bestand-id zit in het pad: een vervangen logo geeft een nieuwe URL, dus een cache blijft correct.
 */
export function logoPath(tenantId: string, fileId: string | null | undefined): string | null {
  return fileId ? `/api/v1/public/tenants/${tenantId}/logo/${fileId}` : null;
}
