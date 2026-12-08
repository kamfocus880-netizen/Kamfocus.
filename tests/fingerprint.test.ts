import { describe, expect, it } from "vitest";
import { createFingerprint, embedFingerprint } from "../server/services/fingerprint";

const fingerprint = "0123456789abcdef0123456789abcdef";

function mp4Box(type: string, payload: Buffer): Buffer {
  const box = Buffer.alloc(8 + payload.length);
  box.writeUInt32BE(box.length, 0);
  box.write(type, 4, "ascii");
  payload.copy(box, 8);
  return box;
}

function tinyPngHeader(): Buffer {
  const data = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(data, 0);
  data.writeUInt32BE(13, 8);
  data.write("IHDR", 12, "ascii");
  return data;
}

function tinyWavHeader(): Buffer {
  const data = Buffer.alloc(44);
  data.write("RIFF", 0, "ascii");
  data.writeUInt32LE(36, 4);
  data.write("WAVE", 8, "ascii");
  data.write("fmt ", 12, "ascii");
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(44_100, 24);
  data.writeUInt32LE(88_200, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36, "ascii");
  data.writeUInt32LE(0, 40);
  return data;
}

describe("empreinte Kam Focus", () => {
  it("crée un identifiant opaque de 128 bits au format hexadécimal", () => {
    expect(createFingerprint()).toMatch(/^[a-f0-9]{32}$/);
  });

  it("insère une métadonnée PNG après l’en-tête IHDR", () => {
    const result = embedFingerprint(tinyPngHeader(), "image/png", fingerprint);
    expect(result.embedded).toBe(true);
    expect(result.data.includes(Buffer.from(`KamFocusFingerprint\0${fingerprint}`))).toBe(true);
  });

  it("insère une métadonnée JPEG sans modifier les pixels encodés", () => {
    const input = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const result = embedFingerprint(input, "image/jpeg", fingerprint);
    expect(result.embedded).toBe(true);
    expect(result.data.includes(Buffer.from(`KamFocusFingerprint:${fingerprint}`))).toBe(true);
    expect(result.data.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
  });

  it("ajoute une boîte UUID non visuelle à un conteneur MP4 valide", () => {
    const input = Buffer.concat([
      mp4Box("ftyp", Buffer.from("isom0000", "ascii")),
      mp4Box("mdat", Buffer.from("encoded-video", "ascii")),
    ]);
    const result = embedFingerprint(input, "video/mp4", fingerprint);
    expect(result.embedded).toBe(true);
    expect(result.data.toString("ascii")).toContain("uuid");
    expect(result.data.toString("ascii")).toContain(`KamFocusFingerprint:${fingerprint}`);
  });

  it("ajoute un champ INFO/ICMT à un conteneur WAV valide", () => {
    const result = embedFingerprint(tinyWavHeader(), "audio/wav", fingerprint);
    expect(result.embedded).toBe(true);
    expect(result.data.toString("ascii")).toContain("KamFocusFingerprint=");
    expect(result.data.toString("ascii")).toContain(fingerprint);
    expect(result.data.readUInt32LE(4)).toBe(result.data.length - 8);
  });

  it("crée une trame ID3 TXXX si le MP3 ne contient pas encore de tag", () => {
    const result = embedFingerprint(Buffer.from("audio-frame-fixture"), "audio/mpeg", fingerprint);
    expect(result.embedded).toBe(true);
    expect(result.data.toString("ascii", 0, 3)).toBe("ID3");
    expect(result.data.includes(Buffer.from(`KamFocusFingerprint\0${fingerprint}`))).toBe(true);
  });

  it("ne prétend pas intégrer une empreinte WebP sans conteneur étendu VP8X", () => {
    const input = Buffer.from("RIFF0000WEBPVP8 ", "ascii");
    const result = embedFingerprint(input, "image/webp", fingerprint);
    expect(result.embedded).toBe(false);
    expect(result.data).toBe(input);
  });
});
