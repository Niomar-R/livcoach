import { createTransport, type Transporter } from 'nodemailer';
import type { MailMessage, MailPort } from './mail.port.js';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
}

export function loadSmtpConfig(env: NodeJS.ProcessEnv = process.env): SmtpConfig {
  return {
    host: env.SMTP_HOST ?? '127.0.0.1',
    port: Number(env.SMTP_PORT ?? 1026),
    secure: env.SMTP_SECURE === 'true',
    ...(env.SMTP_USER ? { user: env.SMTP_USER } : {}),
    ...(env.SMTP_PASSWORD ? { password: env.SMTP_PASSWORD } : {}),
    from: env.MAIL_FROM ?? 'LivCoach <no-reply@livcoach.knowtech.nl>',
  };
}

/** SMTP-adapter (D-110: Vimexx). Fouten gaan door naar de BullMQ-job, die herhaalt met backoff. */
export class SmtpMailAdapter implements MailPort {
  private readonly transporter: Transporter;

  constructor(
    private readonly from: string,
    transporter: Transporter,
  ) {
    this.transporter = transporter;
  }

  static fromConfig(config: SmtpConfig): SmtpMailAdapter {
    return new SmtpMailAdapter(
      config.from,
      createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        ...(config.user ? { auth: { user: config.user, pass: config.password ?? '' } } : {}),
        connectionTimeout: 10_000,
        socketTimeout: 20_000,
      }),
    );
  }

  async send(message: MailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    });
  }
}
