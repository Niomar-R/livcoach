export const PACKAGE_NAME = '@livcoach/domain';
export { normalizeEmail } from './email.js';
export { openSecret, parseSecretKey, sealSecret } from './sealed-secret.js';
export {
  TOTP_PERIOD_SECONDS,
  base32Decode,
  base32Encode,
  generateTotpSecret,
  totpCode,
  totpStep,
  totpUri,
  verifyTotp,
} from './totp.js';
export { uuidv7 } from './uuid.js';
export {
  ENTITLEMENT_CHANGED_EVENT,
  MODULE_KEYS,
  entitlementCacheKey,
  isModuleKey,
  type ModuleKey,
} from './modules.js';
export {
  FILE_ABSOLUTE_MAX_BYTES,
  FILE_AVAILABLE_EVENT,
  FILE_DELETED_EVENT,
  FILE_PURPOSES,
  FILE_PURPOSE_POLICIES,
  FILE_REJECTED_EVENT,
  FILE_SCAN_REQUESTED_EVENT,
  FILE_SNIFF_BYTES,
  FILE_STATUSES,
  SCAN_RESULTS,
  SIGNED_DOWNLOAD_URL_TTL_SECONDS,
  SIGNED_UPLOAD_URL_TTL_SECONDS,
  buildStorageKey,
  detectMimeType,
  imageDimensions,
  imageSizeAllowed,
  isFilePurpose,
  type FilePurpose,
  type FilePurposePolicy,
  type FileStatus,
  type ImageLimits,
  type ImageSize,
  type ScanResult,
} from './files.js';
export {
  CLIENT_STATUSES,
  CONSENT_DEFINITIONS,
  CONSENT_SOURCES,
  CONSENT_TYPES,
  INTAKE_ANSWER_TYPES,
  REQUIRED_CONSENT_TYPES,
  consentDefinition,
  currentConsentVersion,
  isClientStatus,
  isConsentType,
  type ClientStatus,
  type ConsentDefinition,
  type ConsentSource,
  type ConsentType,
  type IntakeAnswerType,
} from './crm.js';
