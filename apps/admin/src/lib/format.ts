import type { ModuleKey, Plan, SubscriptionStatus, TenantStatus } from '@livcoach/api-client';

export const MODULE_KEYS: ModuleKey[] = [
  'crm',
  'training',
  'nutrition',
  'progress',
  'communication',
  'scheduling',
  'finance',
  'integrations',
];

export const MODULE_LABELS: Record<ModuleKey, string> = {
  crm: 'Klantenbeheer',
  training: 'Training',
  nutrition: 'Voeding',
  progress: 'Voortgang',
  communication: 'Communicatie',
  scheduling: 'Planning',
  finance: 'Facturatie',
  integrations: 'Integraties',
};

export const TENANT_STATUS_LABELS: Record<TenantStatus, string> = {
  active: 'Actief',
  pending: 'In aanmaak',
  suspended: 'Geblokkeerd',
  closed: 'Gesloten',
};

export const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  trialing: 'Proefperiode',
  active: 'Actief',
  canceled: 'Opgezegd',
};

export const PERIOD_LABELS = { monthly: 'Maandelijks', yearly: 'Jaarlijks' } as const;

export function yesNo(value: boolean): string {
  return value ? 'Ja' : 'Nee';
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('nl-NL', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('nl-NL', { dateStyle: 'medium' }).format(date);
}

/** Contrastwaarde met komma als decimaalteken, op 1 decimaal. */
export function formatRatio(value: number): string {
  return value.toLocaleString('nl-NL', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function formatPrice(plan: Pick<Plan, 'priceCents' | 'billingPeriod'>): string {
  if (plan.priceCents === null) return 'Nog niet vastgesteld';
  const amount = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format(
    plan.priceCents / 100,
  );
  if (plan.billingPeriod === 'monthly') return `${amount} per maand`;
  if (plan.billingPeriod === 'yearly') return `${amount} per jaar`;
  return amount;
}

/**
 * Invoerformaat voor een prijs: "12,50" of "12.50" wordt 1250 cent. Geeft `null` bij ongeldige invoer.
 * Alleen een omzetting van wat de beheerder typt; de API valideert het bedrag.
 */
export function parseEuroToCents(input: string): number | null {
  const text = input.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/u.test(text)) return null;
  return Math.round(Number(text) * 100);
}

export function centsToEuroInput(cents: number | null): string {
  if (cents === null) return '';
  return (cents / 100).toFixed(2).replace('.', ',');
}

export function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/u.test(value);
}

/** Begin van een lokale dag als ISO-tekst; `addDays` 1 geeft het (exclusieve) einde. */
export function localDayToIso(date: string, addDays = 0): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);
  if (!match) return undefined;
  const result = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + addDays);
  return Number.isNaN(result.getTime()) ? undefined : result.toISOString();
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}
