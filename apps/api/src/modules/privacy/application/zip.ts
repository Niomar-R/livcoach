import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * Minimale ZIP-schrijver en -lezer (PKZIP, zonder ZIP64), zonder extra afhankelijkheid: de export van Privacy
 * (P2.5) is een ZIP van maximaal 100 MiB (de grens van `file_assets`). Namen zijn UTF-8 (vlag 11). De schrijver
 * accepteert alleen veilige, relatieve namen (geen `..`, geen absolute paden, geen stuurtekens).
 */
export interface ZipEntry {
  name: string;
  data: Buffer;
  /** Standaard: gecomprimeerd (deflate); `store` voor al gecomprimeerde inhoud zoals PDF of afbeeldingen. */
  method?: 'deflate' | 'store';
}

export const ZIP_MAX_BYTES = 100 * 1024 * 1024;

export class ZipTooLargeError extends Error {
  constructor() {
    super('zip_too_large');
    this.name = 'ZipTooLargeError';
  }
}

// eslint-disable-next-line no-control-regex
const SAFE_NAME = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\u0000-\u001f\u007f\\]+$/u;

function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(date.getUTCFullYear(), 1980);
  return {
    time: (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate(),
  };
}

export function createZip(entries: ZipEntry[], modified: Date = new Date()): Buffer {
  const dos = dosDateTime(modified);
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  const seen = new Set<string>();
  let offset = 0;
  for (const entry of entries) {
    if (!SAFE_NAME.test(entry.name) || seen.has(entry.name)) {
      throw new Error('zip: ongeldige of dubbele bestandsnaam');
    }
    seen.add(entry.name);
    const name = Buffer.from(entry.name, 'utf8');
    const method = entry.method === 'store' ? 0 : 8;
    const body = method === 0 ? entry.data : deflateRawSync(entry.data);
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dos.time, 10);
    local.writeUInt16LE(dos.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dos.time, 12);
    central.writeUInt16LE(dos.date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
    if (offset > ZIP_MAX_BYTES) throw new ZipTooLargeError();
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  const out = Buffer.concat([...locals, cd, end]);
  if (out.length > ZIP_MAX_BYTES) throw new ZipTooLargeError();
  return out;
}

/** Leest alle bestanden uit een ZIP die `createZip` maakte (voor tests en controle); controleert de CRC. */
export function readZip(zip: Buffer): Map<string, Buffer> {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('zip: einde niet gevonden');
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i += 1) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('zip: centrale map beschadigd');
    const method = zip.readUInt16LE(p + 10);
    const crc = zip.readUInt32LE(p + 16);
    const csize = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const localOffset = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const lnLen = zip.readUInt16LE(localOffset + 26);
    const leLen = zip.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lnLen + leLen;
    const raw = zip.subarray(start, start + csize);
    const data = method === 0 ? Buffer.from(raw) : inflateRawSync(raw);
    if (crc32(data) !== crc) throw new Error(`zip: CRC klopt niet voor ${name}`);
    out.set(name, data);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
