import { createTransport } from 'nodemailer';
import { describe, expect, it } from 'vitest';
import { SmtpMailAdapter } from './smtp.adapter.js';
import { buildMail } from './templates.js';

const secret = {
  to: 'a@example.com',
  token: 'tok<>"',
  tenantName: 'Gerr & Co',
  expiresAt: '2030-01-01',
};

describe('buildMail', () => {
  it('bouwt de uitnodiging met een link op de basis-URL en escaped html', () => {
    const m = buildMail('invitation', secret, 'https://livcoach.knowtech.nl/');
    expect(m?.to).toBe('a@example.com');
    expect(m?.text).toContain('https://livcoach.knowtech.nl/invitations/tok%3C%3E%22');
    expect(m?.html).toContain('Gerr &amp; Co');
    expect(m?.html).not.toContain('<>"');
  });
  it('bouwt de herstelmail en kent geen onbekende sjablonen', () => {
    expect(buildMail('password_reset', secret, 'http://localhost:3000')?.text).toContain(
      '/reset-password?token=',
    );
    expect(buildMail('onbekend', secret, 'http://localhost:3000')).toBeNull();
  });
});

describe('SmtpMailAdapter', () => {
  it('verstuurt via de transporter met de ingestelde afzender', async () => {
    const adapter = new SmtpMailAdapter(
      'LivCoach <no-reply@x.nl>',
      createTransport({ jsonTransport: true }),
    );
    await expect(
      adapter.send({ to: 'a@example.com', subject: 'S', text: 'T' }),
    ).resolves.toBeUndefined();
  });
  it('geeft een transportfout door (de BullMQ-job herhaalt)', async () => {
    const failing = createTransport({ host: '127.0.0.1', port: 1, connectionTimeout: 500 });
    await expect(
      new SmtpMailAdapter('x@x.nl', failing).send({ to: 'a@example.com', subject: 'S', text: 'T' }),
    ).rejects.toThrow();
  });
});
