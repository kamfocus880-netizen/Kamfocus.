import { randomUUID } from "node:crypto";

export function createFingerprint(): string {
  return randomUUID().replace(/-/g, "");
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function embedPng(data: Buffer, fingerprint: string): Buffer | null {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (data.length < 33 || !data.subarray(0, 8).equals(signature)) return null;
  const ihdrLength = data.readUInt32BE(8);
  if (data.toString("ascii", 12, 16) !== "IHDR" || ihdrLength !== 13) return null;
  const text = Buffer.from(`KamFocusFingerprint\0${fingerprint}`, "utf8");
  const type = Buffer.from("tEXt", "ascii");
  const chunk = Buffer.alloc(4 + 4 + text.length + 4);
  chunk.writeUInt32BE(text.length, 0);
  type.copy(chunk, 4);
  text.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(Buffer.concat([type, text])), 8 + text.length);
  return Buffer.concat([data.subarray(0, 33), chunk, data.subarray(33)]);
}

function embedJpeg(data: Buffer, fingerprint: string): Buffer | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  const text = Buffer.from(`KamFocusFingerprint:${fingerprint}`, "utf8");
  if (text.length > 65_533) return null;
  const marker = Buffer.alloc(4 + text.length);
  marker[0] = 0xff;
  marker[1] = 0xfe;
  marker.writeUInt16BE(text.length + 2, 2);
  text.copy(marker, 4);
  return Buffer.concat([data.subarray(0, 2), marker, data.subarray(2)]);
}

function embedWebp(data: Buffer, fingerprint: string): Buffer | null {
  if (data.length < 30 || data.toString("ascii", 0, 4) !== "RIFF" || data.toString("ascii", 8, 12) !== "WEBP") return null;
  if (data.readUInt32LE(4) + 8 !== data.length || data.toString("ascii", 12, 16) !== "VP8X" || data.readUInt32LE(16) < 10) return null;
  let offset = 12;
  while (offset + 8 <= data.length) {
    const size = data.readUInt32LE(offset + 4);
    const end = offset + 8 + size + (size % 2);
    if (end > data.length) return null;
    if (data.toString("ascii", offset, offset + 4) === "XMP ") return null;
    offset = end;
  }
  if (offset !== data.length) return null;
  const xml = Buffer.from(
    `<?xpacket begin="\uFEFF"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:kam="https://kamfocus.app/ns/1.0/" kam:Fingerprint="${fingerprint}"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`,
    "utf8",
  );
  const chunk = Buffer.alloc(8 + xml.length + (xml.length % 2));
  chunk.write("XMP ", 0, "ascii");
  chunk.writeUInt32LE(xml.length, 4);
  xml.copy(chunk, 8);
  const output = Buffer.concat([data, chunk]);
  output[20] |= 0x04; // VP8X XMP feature flag.
  output.writeUInt32LE(output.length - 8, 4);
  return output;
}

function writeSyncSafe(target: Buffer, offset: number, size: number): boolean {
  if (!Number.isSafeInteger(size) || size < 0 || size > 0x0fffffff) return false;
  target[offset] = (size >> 21) & 0x7f;
  target[offset + 1] = (size >> 14) & 0x7f;
  target[offset + 2] = (size >> 7) & 0x7f;
  target[offset + 3] = size & 0x7f;
  return true;
}

function readSyncSafe(data: Buffer, offset: number): number | null {
  const bytes = [data[offset], data[offset + 1], data[offset + 2], data[offset + 3]];
  if (bytes.some((value) => value === undefined || value > 0x7f)) return null;
  return ((bytes[0]! & 0x7f) << 21) | ((bytes[1]! & 0x7f) << 14) | ((bytes[2]! & 0x7f) << 7) | (bytes[3]! & 0x7f);
}

function embedMp3(data: Buffer, fingerprint: string): Buffer | null {
  const description = Buffer.from("KamFocusFingerprint\0", "latin1");
  const value = Buffer.from(fingerprint, "latin1");
  const frameBody = Buffer.concat([Buffer.from([0]), description, value]);
  const frame = Buffer.alloc(10 + frameBody.length);
  frame.write("TXXX", 0, "ascii");
  frame.writeUInt32BE(frameBody.length, 4);
  frameBody.copy(frame, 10);

  if (data.length < 10 || data.toString("ascii", 0, 3) !== "ID3") {
    const header = Buffer.alloc(10);
    header.write("ID3", 0, "ascii");
    header[3] = 3;
    if (!writeSyncSafe(header, 6, frame.length)) return null;
    return Buffer.concat([header, frame, data]);
  }

  const version = data[3];
  if ((version !== 3 && version !== 4) || (data[5]! & 0x10) !== 0) return null;
  const oldSize = readSyncSafe(data, 6);
  if (oldSize === null) return null;
  const oldEnd = 10 + oldSize;
  if (oldEnd > data.length) return null;
  if (version === 4 && !writeSyncSafe(frame, 4, frameBody.length)) return null;
  const newHeader = Buffer.from(data.subarray(0, 10));
  if (!writeSyncSafe(newHeader, 6, oldSize + frame.length)) return null;
  return Buffer.concat([newHeader, data.subarray(10, oldEnd), frame, data.subarray(oldEnd)]);
}

function embedWav(data: Buffer, fingerprint: string): Buffer | null {
  if (data.length < 12 || data.toString("ascii", 0, 4) !== "RIFF" || data.toString("ascii", 8, 12) !== "WAVE") return null;
  const riffEnd = data.readUInt32LE(4) + 8;
  if (riffEnd !== data.length) return null;
  let offset = 12;
  while (offset + 8 <= data.length) {
    const size = data.readUInt32LE(offset + 4);
    const next = offset + 8 + size + (size % 2);
    if (next > data.length) return null;
    offset = next;
  }
  if (offset !== data.length) return null;

  const comment = Buffer.from(`KamFocusFingerprint=${fingerprint}`, "utf8");
  const infoChunk = Buffer.alloc(8 + comment.length + (comment.length % 2));
  infoChunk.write("ICMT", 0, "ascii");
  infoChunk.writeUInt32LE(comment.length, 4);
  comment.copy(infoChunk, 8);
  const listPayload = Buffer.concat([Buffer.from("INFO", "ascii"), infoChunk]);
  const listChunk = Buffer.alloc(8 + listPayload.length + (listPayload.length % 2));
  listChunk.write("LIST", 0, "ascii");
  listChunk.writeUInt32LE(listPayload.length, 4);
  listPayload.copy(listChunk, 8);
  const output = Buffer.concat([data, listChunk]);
  if (output.length - 8 > 0xffffffff) return null;
  output.writeUInt32LE(output.length - 8, 4);
  return output;
}

const MP4_UUID = Buffer.from("60b7e3d64e414d9b9a4b4b464f435553", "hex");

function isCompleteMp4(data: Buffer): boolean {
  let offset = 0;
  let hasFileType = false;
  let hasMediaData = false;
  while (offset + 8 <= data.length) {
    const boxSize32 = data.readUInt32BE(offset);
    const type = data.toString("ascii", offset + 4, offset + 8);
    let headerSize = 8;
    let boxSize: number;
    if (boxSize32 === 1) {
      if (offset + 16 > data.length) return false;
      const largeSize = data.readBigUInt64BE(offset + 8);
      if (largeSize > BigInt(Number.MAX_SAFE_INTEGER)) return false;
      boxSize = Number(largeSize);
      headerSize = 16;
    } else if (boxSize32 === 0) {
      return false;
    } else {
      boxSize = boxSize32;
    }
    if (boxSize < headerSize || offset + boxSize > data.length) return false;
    if (type === "ftyp") hasFileType = true;
    if (type === "mdat") hasMediaData = true;
    offset += boxSize;
  }
  return offset === data.length && hasFileType && hasMediaData;
}

function embedMp4(data: Buffer, fingerprint: string): Buffer | null {
  if (data.length < 16 || !isCompleteMp4(data)) return null;
  const payload = Buffer.from(`KamFocusFingerprint:${fingerprint}`, "utf8");
  const size = 8 + MP4_UUID.length + payload.length;
  const box = Buffer.alloc(size);
  box.writeUInt32BE(size, 0);
  box.write("uuid", 4, "ascii");
  MP4_UUID.copy(box, 8);
  payload.copy(box, 8 + MP4_UUID.length);
  return Buffer.concat([data, box]);
}

export function embedFingerprint(data: Buffer, contentType: string, fingerprint: string): { data: Buffer; embedded: boolean } {
  const mime = contentType.toLowerCase().split(";")[0].trim();
  let result: Buffer | null = null;
  if (mime === "image/png") result = embedPng(data, fingerprint);
  else if (mime === "image/jpeg" || mime === "image/jpg") result = embedJpeg(data, fingerprint);
  else if (mime === "image/webp") result = embedWebp(data, fingerprint);
  else if (mime === "video/mp4" || mime === "application/mp4") result = embedMp4(data, fingerprint);
  else if (mime === "audio/mpeg" || mime === "audio/mp3") result = embedMp3(data, fingerprint);
  else if (mime === "audio/wav" || mime === "audio/x-wav" || mime === "audio/wave") result = embedWav(data, fingerprint);
  return result ? { data: result, embedded: true } : { data, embedded: false };
}
