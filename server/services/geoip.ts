/**
 * Géolocalisation IP hors ligne (pays, région, ville) avec la base gratuite « IP to City Lite » de DB-IP
 * (CC BY 4.0, paquet @ip-location-db/dbip-city-mmdb). Attribution affichée dans l’Admin et la politique de confidentialité.
 *
 * Lecteur MMDB minimal qui lit le fichier par petits blocs (cache borné ~8 Mo) au lieu de charger 60-70 Mo en mémoire :
 * le service Render gratuit n’a que 512 Mo. Aucune adresse IP n’est conservée ici.
 */
import { closeSync, existsSync, openSync, readSync, fstatSync } from "node:fs";
import { isIP } from "node:net";
import path from "node:path";

export type GeoResult = { country: string | null; region: string | null; city: string | null };

const PAGE_SIZE = 4096;
const MAX_PAGES = 2048;
const METADATA_MARKER = Buffer.from([0xab, 0xcd, 0xef, ...Buffer.from("MaxMind.com")]);

type Metadata = { nodeCount: number; recordSize: number; ipVersion: number; searchTreeSize: number };

export class MmdbFileReader {
  private readonly fd: number;
  private readonly size: number;
  private readonly pages = new Map<number, Buffer>();
  readonly metadata: Metadata;
  private readonly dataStart: number;

  constructor(file: string) {
    this.fd = openSync(file, "r");
    this.size = fstatSync(this.fd).size;
    const tailLength = Math.min(this.size, 128 * 1024);
    const tail = this.read(this.size - tailLength, tailLength);
    const markerAt = tail.lastIndexOf(METADATA_MARKER);
    if (markerAt < 0) throw new Error("fichier MMDB invalide (métadonnées absentes)");
    const metaStart = this.size - tailLength + markerAt + METADATA_MARKER.length;
    const raw = this.decode(metaStart, metaStart).value as Record<string, unknown>;
    const nodeCount = Number(raw.node_count);
    const recordSize = Number(raw.record_size);
    if (!Number.isSafeInteger(nodeCount) || ![24, 28, 32].includes(recordSize)) throw new Error("fichier MMDB non pris en charge");
    this.metadata = { nodeCount, recordSize, ipVersion: Number(raw.ip_version), searchTreeSize: (nodeCount * recordSize * 2) / 8 };
    this.dataStart = this.metadata.searchTreeSize + 16;
  }

  close(): void {
    try { closeSync(this.fd); } catch { /* déjà fermé */ }
    this.pages.clear();
  }

  private page(index: number): Buffer {
    let page = this.pages.get(index);
    if (page) {
      this.pages.delete(index);
      this.pages.set(index, page);
      return page;
    }
    const start = index * PAGE_SIZE;
    const length = Math.min(PAGE_SIZE, this.size - start);
    page = Buffer.alloc(Math.max(0, length));
    if (length > 0) readSync(this.fd, page, 0, length, start);
    if (this.pages.size >= MAX_PAGES) {
      const oldest = this.pages.keys().next().value;
      if (oldest !== undefined) this.pages.delete(oldest);
    }
    this.pages.set(index, page);
    return page;
  }

  read(offset: number, length: number): Buffer {
    if (offset < 0 || length < 0 || offset + length > this.size) throw new Error("lecture MMDB hors limites");
    const first = Math.floor(offset / PAGE_SIZE);
    const last = Math.floor((offset + Math.max(0, length - 1)) / PAGE_SIZE);
    if (first === last) {
      const start = offset - first * PAGE_SIZE;
      return this.page(first).subarray(start, start + length);
    }
    const out = Buffer.alloc(length);
    let written = 0;
    for (let index = first; index <= last; index += 1) {
      const page = this.page(index);
      const start = index === first ? offset - first * PAGE_SIZE : 0;
      const end = Math.min(page.length, start + (length - written));
      page.copy(out, written, start, end);
      written += end - start;
    }
    return out;
  }

  private uint(offset: number, size: number): number {
    if (size === 0) return 0;
    const bytes = this.read(offset, size);
    let value = 0;
    for (const byte of bytes) value = value * 256 + byte;
    return value;
  }

  /** Décode une valeur ; `base` = début de la section de données (les pointeurs y sont relatifs). */
  private decode(offset: number, base: number, depth = 0): { value: unknown; next: number } {
    if (depth > 32) throw new Error("MMDB trop profond");
    const ctrl = this.read(offset, 1)[0]!;
    let cursor = offset + 1;
    let type = ctrl >> 5;
    if (type === 1) {
      const ss = (ctrl >> 3) & 3;
      const vvv = ctrl & 7;
      let pointer: number;
      if (ss === 0) pointer = vvv * 256 + this.uint(cursor, 1);
      else if (ss === 1) pointer = vvv * 65536 + this.uint(cursor, 2) + 2048;
      else if (ss === 2) pointer = vvv * 16777216 + this.uint(cursor, 3) + 526336;
      else pointer = this.uint(cursor, 4);
      cursor += ss + 1;
      return { value: this.decode(base + pointer, base, depth + 1).value, next: cursor };
    }
    if (type === 0) {
      type = 7 + this.read(cursor, 1)[0]!;
      cursor += 1;
    }
    let size = ctrl & 0x1f;
    if (size === 29) { size = 29 + this.uint(cursor, 1); cursor += 1; }
    else if (size === 30) { size = 285 + this.uint(cursor, 2); cursor += 2; }
    else if (size === 31) { size = 65821 + this.uint(cursor, 3); cursor += 3; }
    switch (type) {
      case 2: return { value: this.read(cursor, size).toString("utf8"), next: cursor + size };
      case 3: return { value: this.read(cursor, 8).readDoubleBE(0), next: cursor + 8 };
      case 4: return { value: Buffer.from(this.read(cursor, size)), next: cursor + size };
      case 5: case 6: case 9: case 10: return { value: this.uint(cursor, Math.min(size, 6)), next: cursor + size };
      case 8: {
        const raw = this.uint(cursor, size);
        return { value: size === 4 && raw >= 2 ** 31 ? raw - 2 ** 32 : raw, next: cursor + size };
      }
      case 7: {
        const map: Record<string, unknown> = {};
        for (let index = 0; index < size; index += 1) {
          const key = this.decode(cursor, base, depth + 1);
          const value = this.decode(key.next, base, depth + 1);
          map[String(key.value)] = value.value;
          cursor = value.next;
        }
        return { value: map, next: cursor };
      }
      case 11: {
        const list: unknown[] = [];
        for (let index = 0; index < size; index += 1) {
          const item = this.decode(cursor, base, depth + 1);
          list.push(item.value);
          cursor = item.next;
        }
        return { value: list, next: cursor };
      }
      case 14: return { value: size !== 0, next: cursor };
      case 15: return { value: this.read(cursor, 4).readFloatBE(0), next: cursor + 4 };
      default: throw new Error(`type MMDB inconnu ${type}`);
    }
  }

  private record(node: number, bit: 0 | 1): number {
    const { recordSize } = this.metadata;
    const nodeBytes = (recordSize * 2) / 8;
    const b = this.read(node * nodeBytes, nodeBytes);
    if (recordSize === 24) return bit === 0 ? b[0]! * 65536 + b[1]! * 256 + b[2]! : b[3]! * 65536 + b[4]! * 256 + b[5]!;
    if (recordSize === 28) {
      return bit === 0
        ? (b[3]! >> 4) * 16777216 + b[0]! * 65536 + b[1]! * 256 + b[2]!
        : (b[3]! & 0x0f) * 16777216 + b[4]! * 65536 + b[5]! * 256 + b[6]!;
    }
    return bit === 0 ? b.readUInt32BE(0) : b.readUInt32BE(4);
  }

  /** Cherche une adresse (octets réseau, 4 ou 16). */
  lookup(bytes: Uint8Array): Record<string, unknown> | null {
    const { nodeCount } = this.metadata;
    let node = 0;
    const bits = bytes.length * 8;
    for (let index = 0; index < bits && node < nodeCount; index += 1) {
      const bit = ((bytes[index >> 3]! >> (7 - (index & 7))) & 1) as 0 | 1;
      node = this.record(node, bit);
    }
    if (node <= nodeCount) return null;
    const offset = node - nodeCount + this.metadata.searchTreeSize;
    if (offset >= this.size) return null;
    const value = this.decode(offset, this.dataStart).value;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  }
}

/** Adresse IP -> octets ; null si invalide. Les IPv4 encapsulées (::ffff:a.b.c.d) redeviennent IPv4. */
export function ipToBytes(ip: string): Uint8Array | null {
  let value = ip.trim();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(value);
  if (mapped) value = mapped[1]!;
  const version = isIP(value);
  if (version === 4) return Uint8Array.from(value.split(".").map(Number));
  if (version !== 6) return null;
  const zone = value.indexOf("%");
  if (zone >= 0) value = value.slice(0, zone);
  let tail: number[] = [];
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (dotted) {
    const parts = dotted[1]!.split(".").map(Number);
    tail = [parts[0]! * 256 + parts[1]!, parts[2]! * 256 + parts[3]!];
    value = value.slice(0, -dotted[1]!.length) + "0:0";
  }
  const [head, rest] = value.split("::");
  const left = head ? head.split(":").filter(Boolean) : [];
  const right = rest !== undefined ? rest.split(":").filter(Boolean) : [];
  const fill = rest !== undefined ? 8 - left.length - right.length : 0;
  const groups = [...left, ...Array.from({ length: fill }, () => "0"), ...right].map((group) => parseInt(group, 16));
  if (tail.length) groups.splice(6, 2, ...tail);
  if (groups.length !== 8 || groups.some((group) => !Number.isInteger(group) || group < 0 || group > 0xffff)) return null;
  const out = new Uint8Array(16);
  groups.forEach((group, index) => { out[index * 2] = group >> 8; out[index * 2 + 1] = group & 0xff; });
  return out;
}

/** Adresses privées, locales ou réservées : pas de recherche. */
export function isPublicIp(bytes: Uint8Array): boolean {
  if (bytes.length === 4) {
    const [a, b] = [bytes[0]!, bytes[1]!];
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    return true;
  }
  const first = bytes[0]!;
  if (bytes.every((byte, index) => index === 15 ? byte <= 1 : byte === 0)) return false; // :: et ::1
  if (first === 0xfc || first === 0xfd || first === 0xff) return false;
  if (first === 0xfe && (bytes[1]! & 0xc0) === 0x80) return false;
  return true;
}

let readers: { v4?: MmdbFileReader | null; v6?: MmdbFileReader | null } = {};

function geoDirectory(): string {
  return process.env.KAM_FOCUS_GEOIP_DIR?.trim() || path.resolve(process.cwd(), "node_modules/@ip-location-db/dbip-city-mmdb");
}

function readerFor(version: 4 | 6): MmdbFileReader | null {
  const key = version === 4 ? "v4" : "v6";
  if (readers[key] !== undefined) return readers[key] ?? null;
  const file = path.join(geoDirectory(), `dbip-city-ipv${version}.mmdb`);
  try {
    readers[key] = existsSync(file) ? new MmdbFileReader(file) : null;
    if (!readers[key]) console.warn(`[geoip] base absente (${path.basename(file)}) : pays et ville non renseignés.`);
  } catch (error) {
    console.warn(`[geoip] base illisible : ${error instanceof Error ? error.message.slice(0, 160) : "erreur"}`);
    readers[key] = null;
  }
  return readers[key] ?? null;
}

function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

/** Pays (ISO 3166-1 alpha-2), région et ville d’une adresse IP publique ; null si inconnue. Ne lève jamais d’erreur. */
export function lookupIpLocation(ip: string): GeoResult | null {
  if (process.env.KAM_FOCUS_GEOIP === "off") return null;
  try {
    const bytes = ipToBytes(ip);
    if (!bytes || !isPublicIp(bytes)) return null;
    const reader = readerFor(bytes.length === 4 ? 4 : 6);
    const found = reader?.lookup(bytes);
    if (!found) return null;
    const country = text(found.country_code, 2)?.toUpperCase() ?? null;
    return { country: country && /^[A-Z]{2}$/.test(country) ? country : null, region: text(found.state1, 80), city: text(found.city, 80) };
  } catch (error) {
    console.warn(`[geoip] recherche impossible : ${error instanceof Error ? error.message.slice(0, 160) : "erreur"}`);
    return null;
  }
}

/** Tests : oublie les lecteurs ouverts. */
export function resetGeoReaders(): void {
  readers.v4?.close();
  readers.v6?.close();
  readers = {};
}
