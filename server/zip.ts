// Minimal ZIP reader for theme uploads (stored and deflate entries, no ZIP64,
// no encryption). Only reads what the central directory lists, with hard
// limits on entry count and sizes, so a crafted archive cannot exhaust memory.

import { inflateRawSync } from 'node:zlib';

export class ZipError extends Error {}

export interface ZipLimits {
  maxEntries: number;
  /** Per file, uncompressed. */
  maxFileSize: number;
}

export interface ZipEntry {
  /** Path inside the archive, "/" separated. */
  name: string;
  data: Buffer;
}

const EOCD = 0x06054b50;
const CEN = 0x02014b50;
const LOC = 0x04034b50;

export function readZip(buf: Buffer, limits: ZipLimits): ZipEntry[] {
  // End of central directory: last 22 bytes plus up to 64 KB comment.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('Keine gültige ZIP-Datei');
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count > limits.maxEntries) throw new ZipError(`Zu viele Dateien im Archiv (höchstens ${limits.maxEntries})`);
  if (cdOffset >= buf.length) throw new ZipError('Beschädigte ZIP-Datei');

  const out: ZipEntry[] = [];
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN) throw new ZipError('Beschädigte ZIP-Datei');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue; // directory
    if (flags & 0x1) throw new ZipError('Verschlüsselte ZIP-Dateien werden nicht unterstützt');
    if (usize > limits.maxFileSize) throw new ZipError(`${name}: größer als ${Math.round(limits.maxFileSize / 1024)} KB`);
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== LOC) throw new ZipError('Beschädigte ZIP-Datei');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    if (raw.length !== csize) throw new ZipError('Beschädigte ZIP-Datei');
    let data: Buffer;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) {
      try {
        data = inflateRawSync(raw, { maxOutputLength: limits.maxFileSize });
      } catch {
        throw new ZipError(`${name}: nicht entpackbar oder zu groß`);
      }
    } else throw new ZipError(`${name}: Kompressionsverfahren ${method} wird nicht unterstützt`);
    if (data.length !== usize) throw new ZipError(`${name}: Größe stimmt nicht`);
    out.push({ name, data });
  }
  return out;
}
