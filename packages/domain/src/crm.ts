/**
 * Vaste lijsten van de module CRM (P2.2). Gelijk aan de CHECK-constraints in de migratie
 * `20261207160000_crm`; een nieuwe waarde vraagt een migratie én een aanvulling hier.
 */
export const CLIENT_STATUSES = ['prospect', 'active', 'paused', 'ended'] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export function isClientStatus(value: unknown): value is ClientStatus {
  return typeof value === 'string' && (CLIENT_STATUSES as readonly string[]).includes(value);
}

export const INTAKE_ANSWER_TYPES = [
  'text',
  'long_text',
  'number',
  'boolean',
  'single_choice',
  'multi_choice',
  'date',
] as const;
export type IntakeAnswerType = (typeof INTAKE_ANSWER_TYPES)[number];

export const CONSENT_TYPES = [
  'health_data_processing',
  'privacy_statement',
  'progress_photos',
] as const;
export type ConsentType = (typeof CONSENT_TYPES)[number];

export const CONSENT_SOURCES = ['invitation_accept', 'trainer_recorded', 'client_app'] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];

export function isConsentType(value: unknown): value is ConsentType {
  return typeof value === 'string' && (CONSENT_TYPES as readonly string[]).includes(value);
}

export interface ConsentDefinition {
  type: ConsentType;
  /** Versie van de tekst; wordt bij elke vastlegging in `client_consents.version` bewaard. */
  version: string;
  /** Vereist voor het aanmaken van een klantaccount bij het accepteren van een uitnodiging. */
  requiredForAccount: boolean;
  title: string;
  /**
   * CONCEPTTEKST. De definitieve toestemmingsteksten worden door de opdrachtgever vastgesteld en van een nieuwe
   * versie voorzien (SECURITY_PRIVACY.md §11); tot die tijd is dit de werkende invulling.
   */
  text: string;
}

/**
 * Toestemmingen en de actuele versie van hun tekst (SECURITY_PRIVACY.md §2: uitdrukkelijke toestemming voor
 * gezondheidsgegevens, per soort, met tekstversie, intrekbaar). `health_data_processing` en
 * `privacy_statement` zijn nodig voor een account; `progress_photos` is optioneel en geldt vanaf de
 * voortgangsmodule.
 */
export const CONSENT_DEFINITIONS: readonly ConsentDefinition[] = [
  {
    type: 'health_data_processing',
    version: '2026-12-concept-1',
    requiredForAccount: true,
    title: 'Verwerking van gezondheidsgegevens',
    text: 'Ik geef uitdrukkelijk toestemming dat mijn coach mijn gezondheidsgegevens (zoals intakeantwoorden, metingen en blessures) verwerkt om mij te begeleiden. Ik kan deze toestemming op elk moment intrekken.',
  },
  {
    type: 'privacy_statement',
    version: '2026-12-concept-1',
    requiredForAccount: true,
    title: 'Privacyverklaring',
    text: 'Ik heb de privacyverklaring gelezen en begrepen hoe mijn persoonsgegevens worden verwerkt.',
  },
  {
    type: 'progress_photos',
    version: '2026-12-concept-1',
    requiredForAccount: false,
    title: 'Voortgangsfoto’s',
    text: 'Ik geef toestemming dat mijn coach voortgangsfoto’s van mij bewaart en bekijkt. Ik kan deze toestemming op elk moment intrekken.',
  },
];

export const REQUIRED_CONSENT_TYPES: readonly ConsentType[] = CONSENT_DEFINITIONS.filter(
  (d) => d.requiredForAccount,
).map((d) => d.type);

export function consentDefinition(type: ConsentType): ConsentDefinition {
  const found = CONSENT_DEFINITIONS.find((d) => d.type === type);
  if (!found) throw new Error(`unknown consent type ${type}`);
  return found;
}

export function currentConsentVersion(type: ConsentType): string {
  return consentDefinition(type).version;
}
