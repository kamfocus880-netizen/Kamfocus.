import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { deflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../server/_core/env";
import { generateStudioMusic, shouldUseLyria4Hybrid } from "../server/services/hybrid-music";
import {
  buildLyria4DirectArrangementPrompt,
  LYRIA4_MODEL,
  planLyria4ReferenceDuration,
} from "../server/services/lyria4-music";

const execFileAsync = promisify(execFile);

function makeZip(files: Record<string, Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const nameBuf = Buffer.from(name);
    const compressed = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, compressed);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

describe("Lyria 4 helpers", () => {
  it("garde la durée d’une référence déjà dans les bornes 3–307 s", () => {
    expect(planLyria4ReferenceDuration(18)).toEqual({ loop: false, seconds: null });
    expect(planLyria4ReferenceDuration(2.2)).toEqual({ loop: true, seconds: 3 });
    expect(planLyria4ReferenceDuration(400)).toEqual({ loop: false, seconds: 307 });
  });

  it("écrit un prompt Direct arrangement verrouillé sur la timeline", () => {
    const prompt = buildLyria4DirectArrangementPrompt({
      lyrics: "[Verse]\nيا فرحة القلب",
      style: "Pop arabe",
      language: "ar",
      gender: "female",
      durationSeconds: 18,
    });
    expect(prompt).toContain("intact on its exact timeline from 0:00 to 0:18");
    expect(prompt).toContain("add vocals");
    expect(prompt).toContain("Modern Standard Arabic");
    expect(prompt).toContain("يا فرحة القلب");
    expect(prompt).toContain("Do not stretch");
  });
});

describe("pipeline hybride Mureka + Lyria 4", () => {
  const previousGemini = ENV.geminiApiKey;
  const previousMureka = ENV.murekaApiKey;
  let dir = "";

  afterEach(async () => {
    vi.unstubAllGlobals();
    ENV.geminiApiKey = previousGemini;
    ENV.murekaApiKey = previousMureka;
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = "";
  });

  async function mp3Clip(seconds: number, name = "ref.mp3"): Promise<Buffer> {
    if (!dir) dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-hybrid-test-"));
    const out = path.join(dir, name);
    await execFileAsync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=44100", "-t", String(seconds), "-ac", "2", "-c:a", "libmp3lame", out]);
    return readFile(out);
  }

  async function wavClip(seconds: number, name: string): Promise<Buffer> {
    if (!dir) dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-hybrid-test-"));
    const out = path.join(dir, name);
    await execFileAsync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100", "-t", String(seconds), "-ac", "2", "-c:a", "pcm_s16le", out]);
    return readFile(out);
  }

  const arabicLyrics = "[Verse 1]\nفي ليلة الفرح يعلو الصوت\nنغني معاً للأمل والنور\n\n[Chorus]\nيا فرحة القلب ابقي معنا";
  const frenchLyrics = "[Couplet 1]\nQuand le live s'allume\n[Refrain]\nGravés dans mon cœur pour la vie";
  const lyriaAudio = Buffer.from("ID3-lyria4-mock-audio");

  function json(value: unknown, status = 200) {
    return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
  }

  it("envoie une chanson arabe sans référence à lyria-4 quand GEMINI_API_KEY est présent", async () => {
    ENV.geminiApiKey = "gemini-test-key";
    ENV.murekaApiKey = "mureka-test-key";
    const calls: { url: string; body: Record<string, unknown> | null }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
      calls.push({ url, body });
      if (url === "https://generativelanguage.googleapis.com/v1beta/interactions") {
        return json({
          id: "lyria4-ar-1",
          status: "completed",
          output_audio: { data: lyriaAudio.toString("base64"), mime_type: "audio/mpeg" },
          output_text: arabicLyrics,
        });
      }
      return new Response("unexpected " + url, { status: 404 });
    }));

    expect(shouldUseLyria4Hybrid({ prompt: arabicLyrics, voiceLanguage: "ar" })).toBe(true);
    const result = await generateStudioMusic({ prompt: arabicLyrics, voiceLanguage: "ar", voiceGender: "female" });
    const lyria = calls.find((call) => call.url.endsWith("/interactions"))!.body!;
    expect(lyria.model).toBe(LYRIA4_MODEL);
    expect(String(lyria.input)).toContain("Modern Standard Arabic");
    expect(String(lyria.input)).toContain("يا فرحة القلب");
    expect(calls.some((call) => call.url.includes("api.mureka.ai"))).toBe(false);
    expect(result.provider).toBe("google-gemini");
    expect(result.model).toBe("lyria-4");
    expect(result.data.equals(lyriaAudio)).toBe(true);
    expect(result.fallbackFromLyria4).toBe(false);
  });

  it("sépare une chanson complète avec Mureka puis lance Lyria 4 en Direct arrangement", async () => {
    ENV.geminiApiKey = "gemini-test-key";
    ENV.murekaApiKey = "mureka-test-key";
    const fullSong = await mp3Clip(12, "full-song.mp3");
    const instrumental = await wavClip(12, "instrumental.wav");
    const vocals = await wavClip(12, "vocals.wav");
    const zip = makeZip({ "vocals.wav": vocals, "instrumental.wav": instrumental });
    const calls: { url: string; body: Record<string, unknown> | null }[] = [];

    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
      calls.push({ url, body });
      if (url.endsWith("/v1/song/stem")) return json({ zip_url: "https://cdn.example.com/stems.zip" });
      if (url === "https://cdn.example.com/stems.zip") return new Response(new Uint8Array(zip), { status: 200, headers: { "content-type": "application/zip" } });
      if (url === "https://generativelanguage.googleapis.com/v1beta/interactions") {
        return json({
          id: "lyria4-ref-1",
          status: "completed",
          steps: [{ type: "model_output", content: [{ type: "audio", data: lyriaAudio.toString("base64"), mime_type: "audio/mpeg" }] }],
        });
      }
      return new Response("unexpected " + url, { status: 404 });
    }));

    const result = await generateStudioMusic({
      prompt: arabicLyrics,
      voiceLanguage: "ar",
      referenceAudio: { data: fullSong, contentType: "audio/mpeg", fileName: "chanson-telephone.mp3" },
    });

    const stem = calls.find((call) => call.url.endsWith("/v1/song/stem"))!.body!;
    expect(stem.model).toBe("audio-separation-3");
    expect(String(stem.url)).toMatch(/^data:audio\/mpeg;base64,/);

    const lyria = calls.find((call) => call.url.endsWith("/interactions"))!.body!;
    expect(lyria.model).toBe("lyria-4");
    const blocks = lyria.input as Array<{ type: string; text?: string; mime_type?: string; data?: string }>;
    expect(blocks[0].type).toBe("text");
    expect(blocks[0].text).toContain("intact on its exact timeline");
    expect(blocks[0].text).toContain("add vocals");
    expect(blocks[0].text).toContain("يا فرحة القلب");
    expect(blocks[1]).toMatchObject({ type: "audio", mime_type: "audio/mpeg" });
    expect(typeof blocks[1].data).toBe("string");
    expect(blocks[1].data!.length).toBeGreaterThan(100);
    expect(calls.some((call) => call.url.endsWith("/v1/song/remix"))).toBe(false);
    expect(result.usedStemSeparation).toBe(true);
    expect(result.model).toBe("lyria-4");
    expect(result.provider).toBe("google-gemini");
  }, 30_000);

  it("après prohibited_content, isole la mélodie puis retente Lyria 4", async () => {
    ENV.geminiApiKey = "gemini-test-key";
    ENV.murekaApiKey = "mureka-test-key";
    const fullSong = await mp3Clip(10, "maybe-vocal.mp3");
    const instrumental = await wavClip(10, "clean-instrumental.wav");
    const zip = makeZip({ "instrumental.wav": instrumental, "vocals.wav": await wavClip(10, "lead.wav") });
    let lyriaCalls = 0;
    let stemCalls = 0;

    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/song/stem")) {
        stemCalls += 1;
        if (stemCalls === 1) return new Response("stem down", { status: 503 });
        return json({ zip_url: "https://cdn.example.com/stems.zip" });
      }
      if (url === "https://cdn.example.com/stems.zip") return new Response(new Uint8Array(zip), { status: 200 });
      if (url === "https://generativelanguage.googleapis.com/v1beta/interactions") {
        lyriaCalls += 1;
        if (lyriaCalls === 1) {
          return json({ error: { code: "prohibited_content", message: "vocals detected" } }, 400);
        }
        return json({
          id: "lyria4-retry",
          output_audio: { data: lyriaAudio.toString("base64"), mime_type: "audio/mpeg" },
        });
      }
      return new Response("unexpected " + url, { status: 404 });
    }));

    const result = await generateStudioMusic({
      prompt: arabicLyrics,
      voiceLanguage: "ar",
      referenceAudio: { data: fullSong, contentType: "audio/mpeg", fileName: "ref.mp3" },
    });
    expect(stemCalls).toBe(2);
    expect(lyriaCalls).toBe(2);
    expect(result.model).toBe("lyria-4");
    expect(result.usedStemSeparation).toBe(true);
    expect(result.data.equals(lyriaAudio)).toBe(true);
  }, 30_000);

  it("revient au remix Mureka si Lyria 4 échoue après la séparation", async () => {
    ENV.geminiApiKey = "gemini-test-key";
    ENV.murekaApiKey = "mureka-test-key";
    const fullSong = await mp3Clip(12, "fallback.mp3");
    const instrumental = await wavClip(12, "bed.wav");
    const zip = makeZip({ "instrumental.wav": instrumental });
    const calls: string[] = [];

    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/v1/song/stem")) return json({ zip_url: "https://cdn.example.com/stems.zip" });
      if (url === "https://cdn.example.com/stems.zip") return new Response(new Uint8Array(zip), { status: 200 });
      if (url === "https://generativelanguage.googleapis.com/v1beta/interactions") {
        return json({ error: { code: "unavailable", message: "lyria down" } }, 503);
      }
      if (url.endsWith("/v1/files/upload")) return json({ id: "file-ref-1" });
      if (url.endsWith("/v1/song/remix")) return json({ id: "task-remix", status: "preparing" });
      if (url.includes("/v1/song/query/task-remix")) {
        return json({ id: "task-remix", status: "succeeded", model: "mureka-9.5", choices: [{ url: "https://cdn.example.com/song.mp3" }] });
      }
      if (url === "https://cdn.example.com/song.mp3") return new Response(new Uint8Array(fullSong), { status: 200, headers: { "content-type": "audio/mpeg" } });
      return new Response("unexpected " + url, { status: 404 });
    }));

    const result = await generateStudioMusic({
      prompt: arabicLyrics,
      voiceLanguage: "ar",
      referenceAudio: { data: fullSong, contentType: "audio/mpeg" },
    });
    expect(calls.some((url) => url.endsWith("/v1/song/remix"))).toBe(true);
    expect(result.provider).toBe("mureka");
    expect(result.model).toBe("mureka-9.5");
    expect(result.fallbackFromLyria4).toBe(true);
  }, 30_000);

  it("sans GEMINI_API_KEY, une référence arabe reste sur le remix Mureka", async () => {
    ENV.geminiApiKey = "";
    ENV.murekaApiKey = "mureka-test-key";
    const clip = await mp3Clip(12, "mureka-only.mp3");
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/v1/files/upload")) return json({ id: "file-ref-1" });
      if (url.endsWith("/v1/song/remix")) return json({ id: "task-remix", status: "preparing" });
      if (url.includes("/query/")) return json({ id: "task-remix", status: "succeeded", model: "mureka-9.5", choices: [{ url: "https://cdn.example.com/song.mp3" }] });
      if (url === "https://cdn.example.com/song.mp3") return new Response(new Uint8Array(clip), { status: 200, headers: { "content-type": "audio/mpeg" } });
      return new Response("unexpected " + url, { status: 404 });
    }));

    expect(shouldUseLyria4Hybrid({ prompt: arabicLyrics, voiceLanguage: "ar", referenceAudio: { data: clip, contentType: "audio/mpeg" } })).toBe(false);
    const result = await generateStudioMusic({
      prompt: arabicLyrics,
      voiceLanguage: "ar",
      referenceAudio: { data: clip, contentType: "audio/mpeg" },
    });
    expect(calls.some((url) => url.includes("generativelanguage.googleapis.com"))).toBe(false);
    expect(calls.some((url) => url.endsWith("/v1/song/remix"))).toBe(true);
    expect(result.provider).toBe("mureka");
  }, 30_000);

  it("garde Mureka pour une chanson française sans référence même si Gemini est configuré", async () => {
    ENV.geminiApiKey = "gemini-test-key";
    ENV.murekaApiKey = "mureka-test-key";
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/v1/song/generate")) return json({ id: "task-fr", status: "preparing" });
      if (url.includes("/query/")) return json({ id: "task-fr", status: "succeeded", model: "mureka-9.5", choices: [{ url: "https://cdn.example.com/song.mp3" }] });
      if (url === "https://cdn.example.com/song.mp3") return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "audio/mpeg" } });
      return new Response("unexpected " + url, { status: 404 });
    }));

    const result = await generateStudioMusic({ prompt: frenchLyrics, voiceLanguage: "fr" });
    expect(calls.some((url) => url.includes("generativelanguage.googleapis.com"))).toBe(false);
    expect(calls.some((url) => url.endsWith("/v1/song/generate"))).toBe(true);
    expect(result.provider).toBe("mureka");
  });
});
