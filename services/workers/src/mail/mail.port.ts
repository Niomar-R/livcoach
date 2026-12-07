/** Poort voor het versturen van e-mail (SAAS_ARCHITECTURE.md §2.2 regel 5). De adapter staat apart. */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface MailPort {
  send(message: MailMessage): Promise<void>;
}
