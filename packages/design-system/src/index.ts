export const PACKAGE_NAME = '@livcoach/design-system';
export {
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
export {
  DERIVATION_VERSION,
  MIN_COMPONENT_CONTRAST,
  MIN_TEXT_CONTRAST,
  NEUTRAL_SURFACE,
  TENANT_TOKEN_NAMES,
  deriveTenantTokens,
  type ContrastReport,
  type DeriveFailure,
  type DeriveResult,
  type DeriveSuccess,
  type TenantTokenName,
  type TenantTokens,
} from './tenant-tokens.js';
