import { deflateSync } from 'node:zlib';
import { API_URL, SINK_HTTP_PORT, originOf } from './env';

/** Bearer-modus van de API (geen cookies): voor het klaarzetten van testgegevens buiten de browser. */
export async function apiJson<T>(
  method: string,
  path: string,
  options: { body?: unknown; token?: string; headers?: Record<string, string> } = {},
): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} gaf ${res.status.toString()}: ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

interface SinkMessage {
  to: string[];
  raw: string;
}

/** Wacht (met poll op de inhoud, niet op tijd) tot de mail met een bepaalde link bij de ontvanger is. */
export async function waitForMail(
  to: string,
  linkPattern: RegExp,
  options: { after?: number } = {},
): Promise<{ link: string; token: string; count: number }> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const res = await fetch(
      `http://127.0.0.1:${SINK_HTTP_PORT.toString()}/messages?to=${encodeURIComponent(to)}`,
    );
    const messages = (await res.json()) as SinkMessage[];
    const matches = messages
      .map((m) => (m.raw.match(/https?:\/\/[^\s"<>]+/gu) ?? []).find((l) => linkPattern.test(l)))
      .filter((l): l is string => Boolean(l));
    if (matches.length > (options.after ?? 0)) {
      const link = matches[matches.length - 1] as string;
      const token = decodeURIComponent(link.split(/invitations\/|token=/u)[1] ?? '');
      return { link, token, count: matches.length };
    }
    if (Date.now() > deadline) throw new Error(`Geen mail voor ${to} ontvangen`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

/** Accepteert een personeelsuitnodiging rechtstreeks bij de API (het wachtwoord kiezen). */
export async function acceptInvitationLink(link: string, password: string): Promise<void> {
  const token = decodeURIComponent(link.split('invitations/')[1] ?? '');
  await apiJson('POST', '/auth/invitations/accept', { body: { token, password } });
}

/** De link uit de mail verwijst naar PUBLIC_BASE_URL; in de test openen we hem op het subdomein van de onderneming. */
export function onTenantHost(link: string, slug: string): string {
  const url = new URL(link);
  return `${originOf(slug)}${url.pathname}${url.search}`;
}

/** Minimale geldige PNG-structuur met de gevraagde afmetingen (effen vlak). */
export function testPng(width: number, height: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (const byte of buf) c = (crcTable[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.alloc((1 + width * 3) * height))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
