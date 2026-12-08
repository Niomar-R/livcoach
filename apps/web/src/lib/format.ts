import type { AppointmentStatus, ClientStatus, InvitationStatus } from '@livcoach/api-client';

export const CLIENT_STATUS_LABELS: Record<ClientStatus, string> = {
  prospect: 'Prospect',
  active: 'Actief',
  paused: 'Gepauzeerd',
  ended: 'Beëindigd',
};

export const CLIENT_STATUSES: ClientStatus[] = ['prospect', 'active', 'paused', 'ended'];

export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = {
  planned: 'Gepland',
  completed: 'Afgerond',
  cancelled: 'Geannuleerd',
};

export const INVITATION_STATUS_LABELS: Record<InvitationStatus, string> = {
  pending: 'Openstaand',
  accepted: 'Geaccepteerd',
  revoked: 'Ingetrokken',
  expired: 'Verlopen',
};

export const FILE_STATUS_LABELS: Record<string, string> = {
  pending_upload: 'Wordt geüpload',
  scanning: 'Wordt gecontroleerd',
  available: 'Beschikbaar',
  rejected: 'Geweigerd',
  deleted: 'Verwijderd',
};

export const GOAL_STATUS_LABELS: Record<string, string> = {
  open: 'Open',
  achieved: 'Behaald',
  abandoned: 'Losgelaten',
};

export const INTAKE_STATUS_LABELS: Record<string, string> = {
  open: 'Open',
  draft: 'Concept',
  submitted: 'Ingediend',
  reviewed: 'Beoordeeld',
  completed: 'Afgerond',
};

export const CONSENT_LABELS: Record<string, string> = {
  health_data_processing: 'Verwerking van gezondheidsgegevens',
  privacy_statement: 'Privacyverklaring',
  progress_photos: 'Voortgangsfoto’s',
};

export const SOURCE_LABELS: Record<string, string> = {
  invitation_accept: 'Bij accepteren uitnodiging',
  trainer_recorded: 'Vastgelegd door de trainer',
  client_app: 'Door de klant in de app',
};

export const ROLE_LABELS: Record<string, string> = {
  owner: 'Eigenaar',
  trainer: 'Trainer',
  client: 'Klant',
};

export const MODULE_LABELS: Record<string, string> = {
  crm: 'Klantenbeheer',
  training: 'Training',
  nutrition: 'Voeding',
  progress: 'Voortgang',
  communication: 'Communicatie',
  scheduling: 'Planning',
  finance: 'Facturatie',
  integrations: 'Integraties',
};

export const PREFERENCE_SUGGESTIONS = [
  'dieet.voorkeur',
  'training.dagen',
  'training.locatie',
  'communicatie.kanaal',
];

export function label(map: Record<string, string>, key: string): string {
  return map[key] ?? key;
}

const dateTime = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'short', timeStyle: 'short' });
const dateLong = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'medium' });
const dayLong = new Intl.DateTimeFormat('nl-NL', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
const timeOnly = new Intl.DateTimeFormat('nl-NL', { timeStyle: 'short' });

export function formatDateTime(iso: string | null): string {
  if (!iso) return '-';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateTime.format(date);
}

/** Een datum (`YYYY-MM-DD`) of tijdstip als lange datum. */
export function formatDate(iso: string | null): string {
  if (!iso) return '-';
  const date = /^\d{4}-\d{2}-\d{2}$/u.test(iso) ? localDate(iso) : new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateLong.format(date);
}

export function formatDay(date: Date): string {
  return dayLong.format(date);
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : timeOnly.format(date);
}

/** `YYYY-MM-DD` als lokale datum (niet als UTC, anders schuift de dag). */
export function localDate(value: string): Date {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1);
}

/**
 * Een bedrag in gehele centen als geld in nl-NL. De API bewaart en levert centen (D-070); er wordt niets
 * herberekend, alleen opgemaakt.
 */
export function formatMoney(cents: number, currency = 'EUR'): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.trunc(abs / 100);
  const fraction = abs % 100;
  const amount = new Intl.NumberFormat('nl-NL', { style: 'currency', currency }).format(
    Number(`${whole.toString()}.${fraction.toString().padStart(2, '0')}`),
  );
  return sign ? `${sign}${amount}` : amount;
}

/**
 * Invoer van een prijs: "12,50" of "12.50" wordt 1250 cent. `null` bij ongeldige invoer. Alleen een
 * omzetting van wat de trainer typt; de API valideert het bedrag.
 */
export function parseEuroToCents(input: string): number | null {
  const text = input.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/u.test(text)) return null;
  const [whole = '0', fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function centsToEuroInput(cents: number): string {
  const whole = Math.trunc(cents / 100);
  const fraction = (cents % 100).toString().padStart(2, '0');
  return `${whole.toString()},${fraction}`;
}

export function formatDuration(days: number | null): string {
  if (days === null) return 'Geen vaste looptijd';
  return days === 1 ? '1 dag' : `${days.toString()} dagen`;
}

export function fullName(client: { firstName: string; lastName: string }): string {
  return `${client.firstName} ${client.lastName}`.trim();
}

// --- weken en dagen (alleen weergave en het samenstellen van een zoekperiode) ----------------------

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** Maandag van de week waarin `date` valt (lokale tijd). */
export function startOfWeek(date: Date): Date {
  const day = (date.getDay() + 6) % 7;
  return addDays(startOfDay(date), -day);
}

/** Waarde voor `<input type="datetime-local">` (lokale tijd, geen tijdzone). */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear().toString()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Een lokale invoerwaarde als ISO-tijdstip met tijdzone, zoals de API eist. `null` bij ongeldige invoer. */
export function fromLocalInput(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function toDateInput(date: Date): string {
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${date.getFullYear().toString()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
