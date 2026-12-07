import net from 'node:net';
import {
  ScannerUnavailableError,
  type ScanVerdict,
  type VirusScannerPort,
} from './scanner.port.js';

export interface ClamAvConfig {
  host: string;
  port: number;
  /** Maximale wachttijd op de verbinding en op elk antwoord (ms). */
  timeoutMs: number;
}

export function loadClamAvConfig(env: NodeJS.ProcessEnv = process.env): ClamAvConfig {
  return {
    host: env.CLAMAV_HOST ?? '127.0.0.1',
    port: Number(env.CLAMAV_PORT ?? 3310),
    timeoutMs: Number(env.CLAMAV_TIMEOUT_MS ?? 60_000),
  };
}

/** Maximale grootte van één INSTREAM-blok. */
const MAX_CHUNK = 64 * 1024;

/**
 * clamd-adapter via TCP (`INSTREAM`): geen bestand op schijf, geen gedeelde mount. De stream is
 * `zINSTREAM\0`, daarna blokken van `<lengte (4 bytes, big endian)><data>` en een afsluitend blok van
 * lengte 0. Antwoord: `stream: OK`, `stream: <naam> FOUND` of `... ERROR`. Alles wat geen duidelijk OK
 * of FOUND is, wordt `ScannerUnavailableError` (dicht falen).
 */
export class ClamAvScanner implements VirusScannerPort {
  constructor(private readonly config: ClamAvConfig) {}

  async ping(): Promise<boolean> {
    try {
      const reply = await this.command('zPING\0');
      return reply === 'PONG';
    } catch {
      return false;
    }
  }

  async scan(chunks: AsyncIterable<Uint8Array>): Promise<ScanVerdict> {
    const socket = await this.connect();
    try {
      const reply = this.readReply(socket);
      // Een fout die ná het verzenden pas blijkt (clamd sluit vroeg), komt via `reply` naar boven.
      reply.catch(() => undefined);
      await this.write(socket, Buffer.from('zINSTREAM\0'));
      // Een fout in de bron (bijvoorbeeld de opslag) breekt de scan af: geen oordeel, dus de job herhaalt.
      for await (const chunk of chunks) {
        for (let offset = 0; offset < chunk.length; offset += MAX_CHUNK) {
          const part = chunk.subarray(offset, offset + MAX_CHUNK);
          const header = Buffer.alloc(4);
          header.writeUInt32BE(part.length);
          await this.write(socket, Buffer.concat([header, part]));
        }
      }
      await this.write(socket, Buffer.alloc(4));
      return parseReply(await reply);
    } finally {
      socket.destroy();
    }
  }

  private async command(text: string): Promise<string> {
    const socket = await this.connect();
    try {
      const reply = this.readReply(socket);
      reply.catch(() => undefined);
      await this.write(socket, Buffer.from(text));
      return (await reply).replace(/\0$/u, '').trim();
    } finally {
      socket.destroy();
    }
  }

  private connect(): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: this.config.host, port: this.config.port });
      socket.setTimeout(this.config.timeoutMs);
      const fail = (error: Error) => {
        socket.destroy();
        reject(new ScannerUnavailableError(`clamd niet bereikbaar: ${error.message}`));
      };
      socket.once('error', fail);
      socket.once('timeout', () => fail(new Error('time-out bij verbinden')));
      socket.once('connect', () => {
        socket.removeListener('error', fail);
        resolve(socket);
      });
    });
  }

  private write(socket: net.Socket, data: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      socket.write(data, (error) => {
        if (error) reject(new ScannerUnavailableError(`clamd schrijven mislukt: ${error.message}`));
        else resolve();
      });
    });
  }

  /** Leest het antwoord tot de afsluitende NUL (of het sluiten van de verbinding). */
  private readReply(socket: net.Socket): Promise<string> {
    return new Promise((resolve, reject) => {
      const parts: Buffer[] = [];
      const done = () => {
        socket.removeAllListeners('data');
        resolve(Buffer.concat(parts).toString('utf8'));
      };
      socket.on('data', (data: Buffer) => {
        parts.push(data);
        if (data.includes(0)) done();
      });
      socket.once('end', done);
      socket.on('error', (error) =>
        reject(new ScannerUnavailableError(`clamd-verbinding verbroken: ${error.message}`)),
      );
      socket.on('timeout', () =>
        reject(new ScannerUnavailableError('clamd gaf geen antwoord (time-out)')),
      );
    });
  }
}

/** Zet een clamd-antwoord om in een oordeel; al het andere is een storing. */
export function parseReply(raw: string): ScanVerdict {
  const reply = raw.replace(/\0/gu, '').trim();
  if (/^stream: OK$/u.test(reply)) return { clean: true };
  const found = /^stream: (.{1,200}) FOUND$/u.exec(reply);
  if (found?.[1]) return { clean: false, signature: found[1] };
  throw new ScannerUnavailableError(
    `onverwacht antwoord van clamd: ${reply.slice(0, 120) || '(leeg)'}`,
  );
}
