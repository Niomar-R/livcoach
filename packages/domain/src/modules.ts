/**
 * Modulesleutels voor entitlements (IDENTITY_ACCESS.md §7.4). Gelijk aan de CHECK-constraints op
 * `module_entitlements.module_key` en `subscription_plans.included_modules`; een nieuwe module vraagt
 * een migratie én een aanvulling hier.
 */
export const MODULE_KEYS = [
  'crm',
  'training',
  'nutrition',
  'progress',
  'communication',
  'scheduling',
  'finance',
  'integrations',
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];

export function isModuleKey(value: unknown): value is ModuleKey {
  return typeof value === 'string' && (MODULE_KEYS as readonly string[]).includes(value);
}

/**
 * Redis-sleutel van de entitlement-cache van een onderneming. De API vult hem; de API (na een
 * wijziging) en de outbox-relay (bij `subscriptions.entitlement.changed`) maken hem ongeldig.
 */
export function entitlementCacheKey(tenantId: string): string {
  return `ent:${tenantId}`;
}

/** Outbox-event dat een entitlementwijziging meldt (SAAS_ARCHITECTURE.md §4.8). */
export const ENTITLEMENT_CHANGED_EVENT = 'subscriptions.entitlement.changed';
