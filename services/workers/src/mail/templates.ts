import type { MailMessage } from './mail.port.js';

export interface MailSecret {
  to: string;
  token: string;
  tenantName: string;
  expiresAt: string;
}

const escapeHtml = (v: string) =>
  v.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );

/** Bouwt de mail voor een outbox-event. `baseUrl` komt uit PUBLIC_BASE_URL. */
export function buildMail(
  template: string,
  secret: MailSecret,
  baseUrl: string,
): MailMessage | null {
  const base = baseUrl.replace(/\/+$/, '');
  const name = secret.tenantName;
  if (template === 'invitation') {
    const link = `${base}/invitations/${encodeURIComponent(secret.token)}`;
    return {
      to: secret.to,
      subject: `Uitnodiging van ${name}`,
      text: `Je bent uitgenodigd door ${name}.\n\nMaak je account aan via deze link (eenmalig, geldig tot ${secret.expiresAt}):\n${link}\n`,
      html: `<p>Je bent uitgenodigd door ${escapeHtml(name)}.</p><p><a href="${escapeHtml(link)}">Account aanmaken</a> (eenmalig, geldig tot ${escapeHtml(secret.expiresAt)}).</p>`,
    };
  }
  if (template === 'password_reset') {
    const link = `${base}/reset-password?token=${encodeURIComponent(secret.token)}`;
    return {
      to: secret.to,
      subject: `Wachtwoord opnieuw instellen (${name})`,
      text: `Er is een nieuw wachtwoord aangevraagd voor je account bij ${name}.\n\nStel het in via deze link (eenmalig, geldig tot ${secret.expiresAt}):\n${link}\n\nHeb je dit niet aangevraagd, dan kun je deze mail negeren.\n`,
      html: `<p>Er is een nieuw wachtwoord aangevraagd voor je account bij ${escapeHtml(name)}.</p><p><a href="${escapeHtml(link)}">Wachtwoord instellen</a> (eenmalig, geldig tot ${escapeHtml(secret.expiresAt)}).</p><p>Heb je dit niet aangevraagd, dan kun je deze mail negeren.</p>`,
    };
  }
  return null;
}
