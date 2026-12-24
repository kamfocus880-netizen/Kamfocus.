import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { deflateRawSync } from "node:zlib";
const execFileAsync = promisify(execFile);
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildMurekaRemixPrompt, compactMurekaPrompt, detectVocalGender, detectVocalLanguage, estimateMelodyMixSeconds, extractExplicitLyrics, activeRmsDb, melodyMixGains, generateMurekaMusic, mixUserVoiceOverReferenceMelody, planMurekaReferenceDuration, readZipEntries, selectStems, splitMusicText, isArabicText, isFrenchText, prepareArabicLyricsForMureka, withArabicLanguageLock, withVocalLanguageLock, MUREKA_ARABIC_LANGUAGE_LOCK, MUREKA_FRENCH_LANGUAGE_LOCK, MUREKA_WARM_JOYFUL_VOCAL_PROMPT, restoreArabicStanzas } from "../server/services/mureka-music";
import { applyMusicStyleSuggestion } from "../shared/music-suggestions";
import { ENV } from "../server/_core/env";

describe("Mureka music helpers", () => {
  it("compacts long Tchadien Fanani briefs + extra details to <= 1024 chars while keeping user details", () => {
    const prompt = applyMusicStyleSuggestion("Chanson joyeuse de mariage à N'Djamena", "tchadien-fanani");
    expect(prompt.length).toBeGreaterThan(1024);
    const compacted = compactMurekaPrompt(prompt);
    expect(compacted.length).toBeLessThanOrEqual(1024);
    expect(compacted).toContain("Détails supplémentaires : Chanson joyeuse de mariage à N'Djamena");
    expect(compacted).toContain("Tchadienne Fanani");
  });

  it("keeps short prompts unchanged", () => {
    const short = "Afrobeat joyeux 108 BPM avec guitare et percussions";
    expect(compactMurekaPrompt(short)).toBe(short);
  });

  it("extracts explicit lyrics when structured tags are present", () => {
    const lyrics = "[Verse 1]\nSous le ciel de N'Djamena\n[Chorus]\nOn danse toute la nuit";
    expect(extractExplicitLyrics(lyrics)).toBe(lyrics);
    expect(extractExplicitLyrics("Just a short style description")).toBeNull();
  });

  it("detects explicit vocal gender hints", () => {
    expect(detectVocalGender("Chanson douce avec voix féminine")).toBe("female");
    expect(detectVocalGender("Afrobeat avec voix masculine")).toBe("male");
    expect(detectVocalGender("Afrobeat joyeux")).toBeUndefined();
  });
});

describe("champ unique « Paroles et style »", () => {
  it("traite une courte description de style comme un style (paroles générées)", () => {
    expect(splitMusicText("Chanson festive de mariage à N'Djamena")).toEqual({ style: "Chanson festive de mariage à N'Djamena", lyrics: "" });
    expect(splitMusicText("Afrobeat joyeux 108 BPM avec guitare et percussions")).toEqual({ style: "Afrobeat joyeux 108 BPM avec guitare et percussions", lyrics: "" });
  });

  it("sépare la description du style placée avant les balises [Couplet]/[Refrain]", () => {
    const split = splitMusicText("Zouk romantique, voix féminine\n[Couplet 1]\nSous le ciel de N'Djamena\n[Refrain]\nOn danse toute la nuit");
    expect(split.style).toBe("Zouk romantique, voix féminine");
    expect(split.lyrics).toBe("[Couplet 1]\nSous le ciel de N'Djamena\n[Refrain]\nOn danse toute la nuit");
  });

  it("garde des paroles balisées sans style comme paroles uniquement", () => {
    const split = splitMusicText("[Verse 1]\nHello my friend\n[Chorus]\nSing with me");
    expect(split).toEqual({ style: "", lyrics: "[Verse 1]\nHello my friend\n[Chorus]\nSing with me" });
  });

  it("traite un texte de plusieurs lignes sans balise comme des paroles, avec une ligne de style facultative", () => {
    expect(splitMusicText("Sous le ciel\nDe N'Djamena\nOn danse\nToute la nuit")).toEqual({ style: "", lyrics: "Sous le ciel\nDe N'Djamena\nOn danse\nToute la nuit" });
    expect(splitMusicText("Style : afrobeat joyeux\nSous le ciel\nDe N'Djamena\nOn danse")).toEqual({ style: "Style : afrobeat joyeux", lyrics: "Sous le ciel\nDe N'Djamena\nOn danse" });
  });

  it("garde les briefs de style multi-lignes comme description de style", () => {
    const brief = applyMusicStyleSuggestion("Mariage", "afrobeat");
    expect(splitMusicText(brief)).toEqual({ style: brief, lyrics: "" });
  });
});

type Call = { url: string; body: Record<string, unknown> | null };

function mockMureka() {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    let body: Record<string, unknown> | null = null;
    if (init?.body && typeof init.body === "string") body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push({ url, body });
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
    if (url.endsWith("/v1/files/upload")) return json({ id: "file-ref-1" });
    if (url.endsWith("/v1/lyrics/generate")) return json({ title: "Titre auto", lyrics: "[Verse]\nParoles générées automatiquement\n[Chorus]\nLa la la" });
    if (url.endsWith("/v1/song/generate") || url.endsWith("/v1/instrumental/generate")) return json({ id: "task-1", status: "preparing" });
    if (url.includes("/query/")) return json({ id: "task-1", status: "succeeded", model: "mureka-9", choices: [{ url: "https://cdn.example.com/song.mp3" }] });
    if (url === "https://cdn.example.com/song.mp3") return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "audio/mpeg" } });
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

describe("requêtes Mureka depuis le champ unique", () => {
  const previousKey = ENV.murekaApiKey;
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    ENV.murekaApiKey = previousKey;
  });

  async function run(input: Parameters<typeof generateMurekaMusic>[0]) {
    ENV.murekaApiKey = "test-key";
    const calls = mockMureka();
    vi.useFakeTimers();
    const promise = generateMurekaMusic(input);
    await vi.runAllTimersAsync();
    const result = await promise;
    return { calls, result };
  }

  const find = (calls: Call[], suffix: string) => calls.find((call) => call.url.endsWith(suffix));

  it("description de style seule : prompt = style, paroles générées", async () => {
    const { calls } = await run({ prompt: "Chanson festive de mariage à N'Djamena" });
    expect(String(find(calls, "/v1/lyrics/generate")?.body?.prompt)).toContain("Chanson festive de mariage à N'Djamena");
    const song = find(calls, "/v1/song/generate")!.body!;
    expect(String(song.prompt)).toContain("Chanson festive de mariage à N'Djamena");
    expect(String(song.prompt)).toContain(MUREKA_FRENCH_LANGUAGE_LOCK);
    expect(String(song.lyrics)).toContain("Paroles générées automatiquement");
    expect(song.reference_id).toBeUndefined();
  });

  it("style + paroles balisées : prompt = style, lyrics = paroles", async () => {
    const { calls } = await run({ prompt: "Zouk romantique\n[Couplet 1]\nSous le ciel de N'Djamena\n[Refrain]\nOn danse" });
    expect(find(calls, "/v1/lyrics/generate")).toBeUndefined();
    const song = find(calls, "/v1/song/generate")!.body!;
    expect(String(song.prompt)).toContain("Zouk romantique");
    expect(String(song.prompt)).toContain(MUREKA_FRENCH_LANGUAGE_LOCK);
    expect(song.lyrics).toBe("[Couplet 1]\nSous le ciel de N'Djamena\n[Refrain]\nOn danse");
  });

  it("paroles multi-lignes seules : paroles conservées, prompt neutre", async () => {
    const { calls } = await run({ prompt: "Sous le ciel\nDe N'Djamena\nOn danse\nToute la nuit" });
    expect(find(calls, "/v1/lyrics/generate")).toBeUndefined();
    const song = find(calls, "/v1/song/generate")!.body!;
    expect(song.lyrics).toBe("Sous le ciel\nDe N'Djamena\nOn danse\nToute la nuit");
    expect(typeof song.prompt).toBe("string");
    expect(String(song.prompt).length).toBeGreaterThan(3);
  });

  it("anciens clients : lyrics séparé + prompt de style", async () => {
    const { calls } = await run({ prompt: "Afrobeat joyeux", lyrics: "Mes paroles à moi" });
    const song = find(calls, "/v1/song/generate")!.body!;
    expect(String(song.prompt)).toContain("Afrobeat joyeux");
    expect(String(song.prompt)).toContain(MUREKA_FRENCH_LANGUAGE_LOCK);
    expect(song.lyrics).toBe("Mes paroles à moi");
  });

  it("instrumental : le texte du champ sert de prompt", async () => {
    const { calls } = await run({ prompt: "Piano doux et pluie", instrumental: true });
    expect(find(calls, "/v1/instrumental/generate")!.body!.prompt).toBe("Piano doux et pluie");
  });
});

describe("chanson de référence audio : Mureka Remix", () => {
  const previousKey = ENV.murekaApiKey;
  let dir = "";
  afterEach(async () => {
    vi.unstubAllGlobals();
    ENV.murekaApiKey = previousKey;
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = "";
  });

  type RefCall = { url: string; body: Record<string, unknown> | null; purpose?: string; file?: Buffer; fileName?: string };

  function mockRemixApi() {
    const calls: RefCall[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const call: RefCall = { url, body: null };
      if (init?.body instanceof FormData) {
        call.purpose = String(init.body.get("purpose"));
        const file = init.body.get("file");
        if (file instanceof Blob) {
          call.file = Buffer.from(await file.arrayBuffer());
          call.fileName = (file as File).name;
        }
      } else if (typeof init?.body === "string") {
        call.body = JSON.parse(init.body) as Record<string, unknown>;
      }
      calls.push(call);
      const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
      if (url.endsWith("/v1/files/upload")) return json({ id: "file-ref-1" });
      if (url.endsWith("/v1/lyrics/generate")) return json({ title: "Titre auto", lyrics: "[Verse]\nParoles générées automatiquement\n[Chorus]\nLa la la" });
      if (url.endsWith("/v1/song/remix") || url.endsWith("/v1/song/generate") || url.endsWith("/v1/instrumental/generate")) return json({ id: "task-1", status: "preparing" });
      if (url.includes("/query/")) return json({ id: "task-1", status: "succeeded", model: "mureka-9.5", choices: [{ url: "https://cdn.example.com/song.mp3" }] });
      if (url === "https://cdn.example.com/song.mp3") return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "audio/mpeg" } });
      return new Response("not found", { status: 404 });
    }));
    return calls;
  }

  async function makeClip(seconds: number, format: "mp3" | "m4a" | "wav", name: string): Promise<Buffer> {
    if (!dir) dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-mureka-test-"));
    const out = path.join(dir, format === "m4a" ? name + ".m4a" : name);
    const codec = format === "mp3" ? ["-c:a", "libmp3lame"] : format === "m4a" ? ["-c:a", "aac"] : ["-c:a", "pcm_s16le"];
    await execFileAsync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100", "-t", String(seconds), ...codec, out]);
    return readFile(out);
  }

  async function probe(data: Buffer): Promise<{ duration: number; codec: string; sampleRate: number; channels: number; bitRate: number }> {
    if (!dir) dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-mureka-test-"));
    const file = path.join(dir, "probe-" + Math.random().toString(36).slice(2) + ".bin");
    await writeFile(file, data);
    const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration,bit_rate:stream=codec_name,sample_rate,channels", "-of", "json", file]);
    const parsed = JSON.parse(stdout) as { format: { duration: string; bit_rate: string }; streams: { codec_name: string; sample_rate: string; channels: number }[] };
    return {
      duration: Number(parsed.format.duration),
      bitRate: Number(parsed.format.bit_rate),
      codec: parsed.streams[0].codec_name,
      sampleRate: Number(parsed.streams[0].sample_rate),
      channels: parsed.streams[0].channels,
    };
  }

  const find = (calls: RefCall[], suffix: string) => calls.find((call) => call.url.endsWith(suffix));
  const lyrics = "[Couplet 1]\nQuand le live s'allume\n[Refrain]\nGravés dans mon cœur pour la vie";

  it("Avec voix + référence : upload purpose=remix puis /v1/song/remix (mureka-9.5, n: 1, paroles, prompt fidèle)", async () => {
    ENV.murekaApiKey = "test-key";
    const calls = mockRemixApi();
    const clip = await makeClip(18, "mp3", "reference.mp3");
    const result = await generateMurekaMusic({ prompt: lyrics, referenceAudio: { data: clip, contentType: "audio/mpeg", fileName: "reference.mp3" } });

    const upload = find(calls, "/v1/files/upload")!;
    expect(upload.purpose).toBe("remix");
    expect(upload.fileName).toBe("reference.mp3");
    const info = await probe(upload.file!);
    expect(info.codec).toBe("mp3");
    expect(info.sampleRate).toBe(44100);
    expect(info.channels).toBe(2);
    expect(info.duration).toBeGreaterThan(17);
    expect(info.duration).toBeLessThan(19.5);

    const remix = find(calls, "/v1/song/remix")!.body!;
    expect(remix.upload_audio_id).toBe("file-ref-1");
    expect(remix.model).toBe("mureka-9.5");
    expect(remix.n).toBe(1);
    expect(remix.lyrics).toBe(lyrics);
    expect(remix.reference_id).toBeUndefined();
    const prompt = String(remix.prompt);
    expect(prompt.length).toBeLessThanOrEqual(1024);
    for (const word of ["exact original sound", "groove", "tempo", "rhythm pattern", "beat", "instrumentation", "arrangement", "without changing the genre", "provided lyrics"]) {
      expect(prompt).toContain(word);
    }
    expect(find(calls, "/v1/song/generate")).toBeUndefined();
    expect(calls.some((call) => call.url.includes("/v1/song/query/task-1"))).toBe(true);
    expect(find(calls, "/v1/lyrics/generate")).toBeUndefined();
    expect(result.model).toBe("mureka-9.5");
    expect(result.lyrics).toBe(lyrics);
  }, 30_000);

  it("Avec voix + référence + courte description de style : paroles générées, note ajoutée au prompt", async () => {
    ENV.murekaApiKey = "test-key";
    const calls = mockRemixApi();
    const clip = await makeClip(12, "wav", "clip.wav");
    await generateMurekaMusic({ prompt: "Chanson festive, voix féminine", referenceAudio: { data: clip, contentType: "audio/wav" } });
    expect(find(calls, "/v1/lyrics/generate")).toBeDefined();
    const remix = find(calls, "/v1/song/remix")!.body!;
    expect(String(remix.lyrics)).toContain("Paroles générées automatiquement");
    expect(String(remix.prompt)).toContain("Additional user note");
    expect(String(remix.prompt)).toContain("voix féminine");
  }, 30_000);

  it("référence déguisée (M4A nommé .mp3) de 6 s : convertie en MP3 propre et bouclée à 15 s pour le remix", async () => {
    ENV.murekaApiKey = "test-key";
    const calls = mockRemixApi();
    const clip = await makeClip(6, "m4a", "phone.mp3");
    await generateMurekaMusic({ prompt: lyrics, referenceAudio: { data: clip, contentType: "audio/mpeg", fileName: "phone.mp3" } });
    const upload = find(calls, "/v1/files/upload")!;
    expect(upload.purpose).toBe("remix");
    const info = await probe(upload.file!);
    expect(info.codec).toBe("mp3");
    expect(info.duration).toBeGreaterThan(14.5);
    expect(info.duration).toBeLessThan(15.6);
  }, 30_000);

  it("Instrumental + référence : toujours purpose=instrumental + /v1/instrumental/generate (référence courte bouclée à 32 s)", async () => {
    ENV.murekaApiKey = "test-key";
    const calls = mockRemixApi();
    const clip = await makeClip(18, "mp3", "reference.mp3");
    await generateMurekaMusic({ prompt: "Piano doux", instrumental: true, referenceAudio: { data: clip, contentType: "audio/mpeg" } });
    const upload = find(calls, "/v1/files/upload")!;
    expect(upload.purpose).toBe("instrumental");
    const info = await probe(upload.file!);
    expect(info.duration).toBeGreaterThan(31.5);
    expect(info.duration).toBeLessThan(32.6);
    expect(find(calls, "/v1/instrumental/generate")!.body).toMatchObject({ instrumental_id: "file-ref-1", n: 1 });
    expect(find(calls, "/v1/song/remix")).toBeUndefined();
  }, 30_000);

  it("Avec voix sans référence : /v1/song/generate (mureka-9, n: 1), sans upload", async () => {
    ENV.murekaApiKey = "test-key";
    const calls = mockRemixApi();
    await generateMurekaMusic({ prompt: lyrics });
    expect(find(calls, "/v1/files/upload")).toBeUndefined();
    expect(find(calls, "/v1/song/remix")).toBeUndefined();
    const song = find(calls, "/v1/song/generate")!.body!;
    expect(song.model).toBe("mureka-9.5");
    expect(song.n).toBe(1);
    expect(song.lyrics).toBe(lyrics);
  }, 30_000);

  it("règles de durée : remix 10–480 s, instrumental 30 s", () => {
    expect(planMurekaReferenceDuration("remix", 6)).toEqual({ loop: true, seconds: 15 });
    expect(planMurekaReferenceDuration("remix", 18.2)).toEqual({ loop: false, seconds: null });
    expect(planMurekaReferenceDuration("remix", 480)).toEqual({ loop: false, seconds: null });
    expect(planMurekaReferenceDuration("remix", 600)).toEqual({ loop: false, seconds: 480 });
    expect(planMurekaReferenceDuration("instrumental", 18)).toEqual({ loop: true, seconds: 32 });
    expect(planMurekaReferenceDuration("instrumental", 45)).toEqual({ loop: false, seconds: 30 });
    expect(buildMurekaRemixPrompt("x".repeat(3000)).length).toBeLessThanOrEqual(1024);
  });

  it("tolère une erreur transitoire 502 pendant le polling sans relancer une nouvelle création payante", async () => {
    ENV.murekaApiKey = "test-key";
    let queryCount = 0;
    let remixStarts = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/v1/song/generate")) {
        remixStarts += 1;
        return new Response(JSON.stringify({ id: "task-poll-retry", status: "preparing", model: "mureka-9" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/v1/song/query/task-poll-retry")) {
        queryCount += 1;
        if (queryCount === 1) return new Response("bad gateway", { status: 502 });
        return new Response(JSON.stringify({
          id: "task-poll-retry",
          status: "succeeded",
          model: "mureka-9",
          choices: [{ id: "c1", url: "https://cdn.mureka.ai/out.mp3" }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url === "https://cdn.mureka.ai/out.mp3") {
        return new Response(Buffer.from("ID3-ok"), { status: 200, headers: { "Content-Type": "audio/mpeg; charset=binary" } });
      }
      return new Response("unexpected", { status: 404 });
    }));

    const res = await generateMurekaMusic({ prompt: lyrics });
    expect(remixStarts).toBe(1);
    expect(queryCount).toBe(2);
    expect(res.contentType).toBe("audio/mpeg");
    expect(res.data).toEqual(Buffer.from("ID3-ok"));
  }, 30_000);
});

describe("Avec voix + référence : mélodie exacte + voix mixées", () => {
  const previousKey = ENV.murekaApiKey;
  let dir = "";
  afterEach(async () => {
    vi.unstubAllGlobals();
    ENV.murekaApiKey = previousKey;
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = "";
  });

  async function tone(freq: number, seconds: number, name: string): Promise<Buffer> {
    if (!dir) dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-melody-test-"));
    const out = path.join(dir, name);
    await execFileAsync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${freq}:sample_rate=44100`, "-t", String(seconds), "-ac", "2", "-c:a", "pcm_s16le", out]);
    return readFile(out);
  }

  async function mp3Clip(seconds: number): Promise<Buffer> {
    if (!dir) dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-melody-test-"));
    const out = path.join(dir, "ref.mp3");
    await execFileAsync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=44100", "-t", String(seconds), "-ac", "2", "-c:a", "libmp3lame", out]);
    return readFile(out);
  }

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

  async function probeFile(data: Buffer) {
    const file = path.join(dir, "probe-" + Math.random().toString(36).slice(2) + ".bin");
    await writeFile(file, data);
    const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_name,channels", "-of", "json", file]);
    const parsed = JSON.parse(stdout) as { format: { duration: string }; streams: { codec_name: string; channels: number }[] };
    return { duration: Number(parsed.format.duration), codec: parsed.streams[0].codec_name, channels: parsed.streams[0].channels };
  }

  async function bandVolume(data: Buffer, freq: number): Promise<number> {
    const file = path.join(dir, "band-" + Math.random().toString(36).slice(2) + ".mp3");
    await writeFile(file, data);
    const { stderr } = await execFileAsync("ffmpeg", ["-nostdin", "-hide_banner", "-i", file, "-af", `bandpass=f=${freq}:width_type=h:w=30,volumedetect`, "-f", "null", "-"]);
    const match = /mean_volume:\s*(-?[\d.]+|-inf) dB/.exec(stderr);
    return match ? (match[1] === "-inf" ? -120 : Number(match[1])) : -120;
  }

  const lyrics = "[Couplet 1]\nQuand le live s'allume\nIl y a des visages qui passent\n[Refrain]\nGravés dans mon cœur pour la vie";

  it("lit les archives ZIP des pistes séparées et choisit voix / accompagnement", () => {
    const zip = makeZip({ "out/vocals.wav": Buffer.from("voix"), "out/instrumental.wav": Buffer.from("melodie") });
    const entries = readZipEntries(zip);
    expect(entries.map((e) => e.name)).toEqual(["out/vocals.wav", "out/instrumental.wav"]);
    const stems = selectStems(entries);
    expect(stems.vocals?.toString()).toBe("voix");
    expect(stems.accompaniment.map((b) => b.toString())).toEqual(["melodie"]);
    expect(estimateMelodyMixSeconds("a".repeat(1850), 18)).toBeGreaterThan(100);
    expect(estimateMelodyMixSeconds("a".repeat(1850), 18)).toBeLessThan(130);
    expect(estimateMelodyMixSeconds("court", 18)).toBe(45);
  });

  it("sépare la référence, fait chanter les paroles sur sa mélodie puis mixe la mélodie exacte avec la nouvelle voix", async () => {
    ENV.murekaApiKey = "test-key";
    const refVocals = await tone(880, 18, "ref-vocals.wav");
    const refMelody = await tone(220, 18, "ref-melody.wav");
    const newVoice = await tone(660, 40, "new-voice.wav");
    const referenceZip = makeZip({ "vocals.wav": refVocals, "instrumental.wav": refMelody });
    const generatedZip = makeZip({ "vocals.wav": newVoice, "instrumental.wav": await tone(220, 40, "gen-acc.wav") });
    const clip = await mp3Clip(18);
    const calls: { url: string; body: Record<string, unknown> | null; purpose?: string; file?: Buffer }[] = [];
    let stemCalls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const call: { url: string; body: Record<string, unknown> | null; purpose?: string; file?: Buffer } = { url, body: null };
      if (init?.body instanceof FormData) {
        call.purpose = String(init.body.get("purpose"));
        const file = init.body.get("file");
        if (file instanceof Blob) call.file = Buffer.from(await file.arrayBuffer());
      } else if (typeof init?.body === "string") {
        call.body = JSON.parse(init.body) as Record<string, unknown>;
      }
      calls.push(call);
      const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
      if (url.endsWith("/v1/song/stem")) {
        stemCalls += 1;
        return json({ zip_url: stemCalls === 1 ? "https://cdn.example.com/ref.zip" : "https://cdn.example.com/gen.zip" });
      }
      if (url === "https://cdn.example.com/ref.zip") return new Response(new Uint8Array(referenceZip), { status: 200 });
      if (url === "https://cdn.example.com/gen.zip") return new Response(new Uint8Array(generatedZip), { status: 200 });
      if (url.endsWith("/v1/files/upload")) return json({ id: call.purpose === "audio" ? "bed-1" : "file-ref-1" });
      if (url.endsWith("/v1/track/generate")) return json({ id: "track-1", status: "preparing" });
      if (url.includes("/v1/song/query/track-1")) return json({ id: "track-1", status: "succeeded", model: "mureka", choices: [{ url: "https://cdn.example.com/voice.wav" }] });
      if (url === "https://cdn.example.com/voice.wav") return new Response(new Uint8Array(newVoice), { status: 200, headers: { "content-type": "audio/wav" } });
      return new Response("not found", { status: 404 });
    }));

    const result = await generateMurekaMusic({ prompt: lyrics, referenceAudio: { data: clip, contentType: "audio/mpeg", fileName: "reference.mp3" } });

    const bedUpload = calls.find((c) => c.url.endsWith("/v1/files/upload") && c.purpose === "audio")!;
    expect(bedUpload).toBeDefined();
    const bed = await probeFile(bedUpload.file!);
    expect(bed.duration).toBeGreaterThan(44);
    expect(bed.duration).toBeLessThan(46.5);
    // The uploaded backing is the reference melody (220 Hz) without the reference singer (880 Hz).
    expect(await bandVolume(bedUpload.file!, 220)).toBeGreaterThan(await bandVolume(bedUpload.file!, 880) + 20);

    const track = calls.find((c) => c.url.endsWith("/v1/track/generate"))!.body!;
    expect(track.generate_type).toBe("Vocals");
    expect(track.upload_audio_id).toBe("bed-1");
    expect(track.lyrics).toBe(lyrics);
    expect(String(track.prompt)).toContain("warm");
    expect(String(track.prompt)).toContain("joyful");
    expect(String(track.prompt)).toContain("backing track");
    expect(String(track.prompt).length).toBeLessThanOrEqual(1024);
    expect(calls.some((c) => c.url.endsWith("/v1/song/remix"))).toBe(false);

    expect(result.contentType).toBe("audio/mpeg");
    expect(result.model).toContain("melody-mix");
    const out = await probeFile(result.data);
    expect(out.codec).toBe("mp3");
    expect(out.channels).toBe(2);
    expect(out.duration).toBeGreaterThan(39);
    expect(out.duration).toBeLessThan(44);
    const melody = await bandVolume(result.data, 220);
    const voice = await bandVolume(result.data, 660);
    const oldSinger = await bandVolume(result.data, 880);
    expect(melody).toBeGreaterThan(-45);
    expect(voice).toBeGreaterThan(-45);
    // The sung voice must sit clearly above the reference melody (target about +4 to +5.5 dB).
    expect(voice).toBeGreaterThan(melody + 3);
    expect(oldSinger).toBeLessThan(melody - 20);
    expect(String(track.prompt)).toMatch(/melodic/i);
    expect(String(track.prompt)).toMatch(/tempo/i);
    expect(String(track.prompt)).not.toMatch(/syllable|pronunciation/i);
  }, 60_000);

  it("si la séparation échoue, repli sur Mureka Remix", async () => {
    ENV.murekaApiKey = "test-key";
    const clip = await mp3Clip(18);
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      urls.push(url);
      const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
      if (url.endsWith("/v1/files/upload")) return json({ id: "file-ref-1" });
      if (url.endsWith("/v1/song/remix")) return json({ id: "task-1", status: "preparing" });
      if (url.includes("/query/")) return json({ id: "task-1", status: "succeeded", model: "mureka-9.5", choices: [{ url: "https://cdn.example.com/song.mp3" }] });
      if (url === "https://cdn.example.com/song.mp3") return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "audio/mpeg" } });
      return new Response("nope", { status: 500 });
    }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const result = await generateMurekaMusic({ prompt: lyrics, referenceAudio: { data: clip, contentType: "audio/mpeg" } });
    warn.mockRestore();
    expect(urls.some((u) => u.endsWith("/v1/song/stem"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/v1/song/remix"))).toBe(true);
    expect(result.model).toBe("mureka-9.5");
  }, 60_000);
});

describe("mixage mélodie + voix : voix devant et rythme conservé", () => {
  it("retire une ligne d’instruction initiale des paroles et la garde comme note de style", () => {
    const split = splitMusicText("Instruction homme chaleureux et rythme avec la mélodie.\nQuand le live s'allume\nIl y a des visages qui passent\nMais il y a une lumière qui reste");
    expect(split.style).toMatch(/Instruction homme/);
    expect(split.lyrics.startsWith("Quand le live")).toBe(true);
    expect(split.lyrics).not.toMatch(/Instruction/);
  });

  it("détecte « homme » comme voix masculine", () => {
    expect(detectVocalGender("Instruction homme chaleureux et rythme avec la mélodie.")).toBe("male");
  });

  it("calcule des gains qui placent la voix au-dessus de la mélodie", () => {
    const gains = melodyMixGains(-25.6, -12.9);
    const lead = (gains.voiceDb - gains.bedDb) + (-25.6 - -12.9);
    expect(lead).toBeGreaterThan(3.2);
    expect(lead).toBeLessThan(4.6);
    const fallback = melodyMixGains(null, null);
    expect(fallback.voiceDb).toBeGreaterThan(fallback.bedDb);
  });

  it("mesure le niveau actif en ignorant les silences", () => {
    const sr = 16000;
    const samples = new Float32Array(sr * 4);
    for (let i = sr * 2; i < samples.length; i += 1) samples[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / sr);
    const level = activeRmsDb(samples, sr);
    expect(level).not.toBeNull();
    expect(level!).toBeGreaterThan(-20);
    expect(level!).toBeLessThan(-10);
  });
});

describe("« Ma voix + mélodie » : vraie voix de l’utilisateur mixée sur la mélodie de référence", () => {
  const previousKey = ENV.murekaApiKey;
  let dir = "";
  afterEach(async () => {
    vi.unstubAllGlobals();
    ENV.murekaApiKey = previousKey;
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = "";
  });

  async function tone(freq: number, seconds: number, name: string): Promise<Buffer> {
    if (!dir) dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-user-voice-test-"));
    const out = path.join(dir, name);
    await execFileAsync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=" + freq + ":sample_rate=44100", "-t", String(seconds), "-ac", "2", "-c:a", "pcm_s16le", out]);
    return readFile(out);
  }
  async function mp3(freq: number, seconds: number, name: string): Promise<Buffer> {
    if (!dir) dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-user-voice-test-"));
    const out = path.join(dir, name);
    await execFileAsync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=" + freq + ":sample_rate=44100", "-t", String(seconds), "-ac", "2", "-c:a", "libmp3lame", out]);
    return readFile(out);
  }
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
  async function probeFile(data: Buffer) {
    const file = path.join(dir, "probe-" + Math.random().toString(36).slice(2) + ".bin");
    await writeFile(file, data);
    const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_name,channels", "-of", "json", file]);
    const parsed = JSON.parse(stdout) as { format: { duration: string }; streams: { codec_name: string; channels: number }[] };
    return { duration: Number(parsed.format.duration), codec: parsed.streams[0].codec_name, channels: parsed.streams[0].channels };
  }
  async function bandVolume(data: Buffer, freq: number): Promise<number> {
    const file = path.join(dir, "band-" + Math.random().toString(36).slice(2) + ".mp3");
    await writeFile(file, data);
    const { stderr } = await execFileAsync("ffmpeg", ["-nostdin", "-hide_banner", "-i", file, "-af", "bandpass=f=" + freq + ":width_type=h:w=30,volumedetect", "-f", "null", "-"]);
    const match = /mean_volume:\s*(-?[\d.]+|-inf) dB/.exec(stderr);
    return match ? (match[1] === "-inf" ? -120 : Number(match[1])) : -120;
  }

  it("mixe la voix réelle envoyée sur la mélodie séparée, sans générer ni cloner de voix", async () => {
    ENV.murekaApiKey = "test-key";
    const refSinger = await tone(880, 12, "ref-vocals.wav");
    const refMelody = await tone(220, 12, "ref-melody.wav");
    const referenceZip = makeZip({ "vocals.wav": refSinger, "instrumental.wav": refMelody });
    const reference = await mp3(330, 12, "ref.mp3");
    const userVoice = await mp3(660, 20, "ma-voix.mp3");
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith("/v1/song/stem")) return new Response(JSON.stringify({ zip_url: "https://cdn.example.com/ref.zip" }), { status: 200, headers: { "content-type": "application/json" } });
      if (url === "https://cdn.example.com/ref.zip") return new Response(new Uint8Array(referenceZip), { status: 200 });
      return new Response("not found", { status: 404 });
    }));

    const result = await mixUserVoiceOverReferenceMelody({
      referenceAudio: { data: reference, contentType: "audio/mpeg", fileName: "reference.mp3" },
      userVoice: { data: userVoice, contentType: "audio/mpeg", fileName: "ma-voix.mp3" },
    });

    // Aucune génération de voix : seulement la séparation de la mélodie.
    expect(urls.some((u) => /\/v1\/(song\/generate|song\/remix|track\/generate|vocal)/.test(u))).toBe(false);
    expect(urls.filter((u) => u.endsWith("/v1/song/stem")).length).toBe(1);
    expect(result.removedReferenceVocals).toBe(true);
    const out = await probeFile(result.data);
    expect(out.codec).toBe("mp3");
    expect(out.channels).toBe(2);
    // Durée = durée de la voix de l’utilisateur (≈ 20 s + 2 s de fin), mélodie de 12 s bouclée.
    expect(out.duration).toBeGreaterThan(19.5);
    expect(out.duration).toBeLessThan(23.5);
    const melody = await bandVolume(result.data, 220);
    const voice = await bandVolume(result.data, 660);
    const oldSinger = await bandVolume(result.data, 880);
    expect(melody).toBeGreaterThan(-45);
    expect(voice).toBeGreaterThan(-45);
    expect(voice).toBeGreaterThan(melody + 3);
    expect(oldSinger).toBeLessThan(melody - 20);
  }, 60_000);

  it("refuse une voix silencieuse et échoue proprement si la mélodie ne peut pas être séparée (pas de repli simulé)", async () => {
    ENV.murekaApiKey = "test-key";
    if (!dir) dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-user-voice-test-"));
    const silentPath = path.join(dir, "silence.mp3");
    await execFileAsync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", "6", "-c:a", "libmp3lame", silentPath]);
    const silent = await readFile(silentPath);
    const reference = await mp3(330, 12, "ref.mp3");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    await expect(mixUserVoiceOverReferenceMelody({
      referenceAudio: { data: reference, contentType: "audio/mpeg" },
      userVoice: { data: silent, contentType: "audio/mpeg" },
    })).rejects.toThrow(/silencieux/);

    const voice = await mp3(660, 10, "voix.mp3");
    await expect(mixUserVoiceOverReferenceMelody({
      referenceAudio: { data: reference, contentType: "audio/mpeg" },
      userVoice: { data: voice, contentType: "audio/mpeg" },
    })).rejects.toThrow(/mélodie/);
  }, 60_000);
});

describe("paroles arabes chantées uniquement en arabe", () => {
  const arabicLyrics = [
    "[Intro]",
    "وقت اللايف يفتح",
    "في وجوه كتار يمرّوا",
    "",
    "[Chorus]",
    "يا إيلاف ديور",
    "في تيك توك في آلاف الناس",
    "",
    "[Outro]",
    "شكراً على كل شي",
  ].join("\n");

  it("détecte les paroles en écriture arabe", () => {
    expect(isArabicText(arabicLyrics)).toBe(true);
    expect(isArabicText("Quand le live s'allume")).toBe(false);
    expect(isArabicText("[Intro]\nيا ماما…\nmerci maman")).toBe(true);
  });

  it("garde chaque mot arabe tel quel, garde les balises de structure standard et retire les notes copiées", () => {
    const pasted = arabicLyrics + "\n\n***\n\nلو هتولّدها في Suno، جرب الستايل ده: \"Warm Afro-Arabic pop, 95 BPM\"\n";
    const cleaned = prepareArabicLyricsForMureka(pasted);
    expect(cleaned).toBe("[Intro]\nوقت اللايف يفتح\nفي وجوه كتار يمرّوا\n\n[Chorus]\nيا إيلاف ديور\nفي تيك توك في آلاف الناس\n\n[Outro]\nشكراً على كل شي");
    expect(cleaned).not.toMatch(/\[(?:مقدمة|مقطع|لازمة|جسر|خاتمة)\]/);
    expect(cleaned).not.toMatch(/Suno|Afro-Arabic/);
    const arabicWords = (text: string) => text.split(/\s+/).filter((w) => /[\u0600-\u06FF]/.test(w) && !/Suno|جرّب|جرب|هتولّدها|الستايل|ده:/.test(w));
    const withoutTags = (text: string) => text.replace(/\[[^\]]*\]/g, " ");
    expect(arabicWords(withoutTags(cleaned))).toEqual(arabicWords(withoutTags(arabicLyrics)));
  });

  it("demande un chant mélodique en arabe dans le prompt Mureka, sans mots qui poussent à la récitation", () => {
    const locked = withArabicLanguageLock("Sing the provided lyrics", true);
    expect(locked.startsWith(MUREKA_ARABIC_LANGUAGE_LOCK)).toBe(true);
    expect(locked).toContain("melodic singing");
    expect(locked).toContain("sung Arabic vocals");
    expect(locked).toContain("Arabic vocal");
    for (const prompt of [locked, withArabicLanguageLock("Sing", true, { keepReferenceTempo: true }), MUREKA_WARM_JOYFUL_VOCAL_PROMPT]) {
      expect(prompt).not.toMatch(/pronunciation|syllable|rhythmic phrasing|recit|spoken|rap\b|chant/i);
      expect(prompt).not.toMatch(/English|French|français|anglais/i);
    }
    expect(MUREKA_WARM_JOYFUL_VOCAL_PROMPT).toMatch(/melodic/i);
    expect(locked).toContain("122 BPM");
    // No negative wording and no other language names in the Mureka prompt.
    expect(locked).not.toMatch(/never|English|French/i);
    expect(withArabicLanguageLock("ballade lente", true)).not.toContain("122 BPM");
    expect(withArabicLanguageLock("Sing", true, { keepReferenceTempo: true })).not.toContain("122 BPM");
    expect(locked.length).toBeLessThanOrEqual(1024);
    expect(withArabicLanguageLock("Sing the provided lyrics", false)).toBe("Sing the provided lyrics");
  });

  describe("requêtes", () => {
    const previousKey = ENV.murekaApiKey;
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.useRealTimers();
      ENV.murekaApiKey = previousKey;
    });

    it("restaure des strophes séparées par des lignes vides quand les paroles arabes arrivent en un seul bloc", () => {
    const block = [
      "وقت اللايف يفتح", "في وجوه كتار يمرّوا", "لكن في نور واحد قاعد ما يغيب", "الغناية دي ليكي إنتي", "إيلاف ديور",
      "ورا الشاشة، مرات الزول يحس روحو وحيد", "يفتّش ليهو سند، بسمة وترحاب", "وإنتي جيتي بهدوء، بلا حس", "زي نجمة تضوّي ليلي",
      "ما في داعي لي كلام كتير عشان توري قيمتك", "كرمك يمشي طوالي للقلب", "كل هدية تنزل، كل معروف تسويه", "دا قوّة تعطيني ليها، ودا...", "عمري ما بنساهو",
      "يا إيلاف ديور", "حفرتي إسمك في حياتي", "في تيك توك في آلاف الناس", "لكن إنتي براكي، إنتي غير", "شكراً على القوّة، شكراً على المحبّة", "الله يعوّضك أضعاف كل يوم", "يا إيلاف ديور", "محفورة في قلبي طول العمر",
      "المسألة ما بس أسود، ورود ولا مجرّات", "دا الاحترام والطيبة اللي بتحطّيها في كل شي", "إنتي بتسندي حلمي، بترفعيني لي فوق", "عشان أقول ليكي شكراً، الكلام ما يكفي",
      "يا إيلاف ديور", "حفرتي إسمك في حياتي", "في تيك توك في آلاف الناس", "لكن إنتي براكي، إنتي غير", "شكراً على القوّة، شكراً على المحبّة", "الله يعوّضك أضعاف كل يوم", "يا إيلاف ديور", "محفورة في قلبي طول العمر",
      "البركة تمشي معاكي وين ما تمشي", "والنجاح والسلام ما يفارقوكي أبداً", "شكراً على كل شي",
    ].join("\n");
    // Le découpage du champ unique ne doit plus supprimer les lignes vides des paroles sans balises.
    const withBlank = "بيت أول هنا\nسطر ثاني هنا\n\nبيت ثاني هنا\nسطر رابع هنا";
    expect(splitMusicText(withBlank).lyrics).toBe(withBlank);
    const restored = prepareArabicLyricsForMureka(splitMusicText(block).lyrics);
    const stanzas = restored.split("\n\n");
    expect(stanzas.length).toBeGreaterThanOrEqual(4);
    const chorus = "يا إيلاف ديور\nحفرتي إسمك في حياتي\nفي تيك توك في آلاف الناس\nلكن إنتي براكي، إنتي غير\nشكراً على القوّة، شكراً على المحبّة\nالله يعوّضك أضعاف كل يوم\nيا إيلاف ديور\nمحفورة في قلبي طول العمر";
    expect(stanzas.filter((stanza) => stanza === chorus)).toHaveLength(2);
    expect(restored).not.toMatch(/\[/);
    const words = (text: string) => text.split(/\s+/).filter(Boolean);
    expect(words(restored)).toEqual(words(block));
    // Des paroles déjà structurées ne sont pas modifiées.
    expect(restoreArabicStanzas(withBlank)).toBe(withBlank);
  });

  it("envoie les paroles arabes avec leurs balises de structure standard et des tags de chant mélodique à /v1/song/generate", async () => {
      ENV.murekaApiKey = "test-key";
      const calls: { url: string; body: Record<string, unknown> | null }[] = [];
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body && typeof init.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
        calls.push({ url, body });
        const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
        if (url.endsWith("/v1/song/generate")) return json({ id: "task-ar", status: "preparing" });
        if (url.includes("/query/")) return json({ id: "task-ar", status: "succeeded", model: "mureka-9", choices: [{ url: "https://cdn.example.com/song.mp3" }] });
        if (url === "https://cdn.example.com/song.mp3") return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "audio/mpeg" } });
        return new Response("not found", { status: 404 });
      }));
      vi.useFakeTimers();
      const promise = generateMurekaMusic({ prompt: arabicLyrics + "\n\n***\n\nStyle: Warm Afro-Arabic pop" });
      await vi.runAllTimersAsync();
      const result = await promise;
      const song = calls.find((c) => c.url.endsWith("/v1/song/generate"))?.body;
      expect(song).toBeDefined();
      expect(calls.some((c) => c.url.endsWith("/v1/lyrics/generate"))).toBe(false);
      expect(String(song?.lyrics)).toBe("[Intro]\nوقت اللايف يفتح\nفي وجوه كتار يمرّوا\n\n[Chorus]\nيا إيلاف ديور\nفي تيك توك في آلاف الناس\n\n[Outro]\nشكراً على كل شي");
      expect(String(song?.prompt)).toContain("melodic singing");
      expect(String(song?.prompt)).not.toMatch(/pronunciation|syllable/i);
      expect(String(song?.prompt)).toContain("Arabic vocal");
      expect(String(song?.prompt)).toContain("native Arabic singer");
      expect(String(song?.prompt)).not.toMatch(/English|French/i);
      expect(song?.model).toBe("mureka-9.5");
      expect(result.lyrics).toBe(String(song?.lyrics));
    });

    it("ne modifie pas les paroles françaises", async () => {
      ENV.murekaApiKey = "test-key";
      const calls: { url: string; body: Record<string, unknown> | null }[] = [];
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body && typeof init.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
        calls.push({ url, body });
        const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
        if (url.endsWith("/v1/song/generate")) return json({ id: "task-fr", status: "preparing" });
        if (url.includes("/query/")) return json({ id: "task-fr", status: "succeeded", model: "mureka-9", choices: [{ url: "https://cdn.example.com/song.mp3" }] });
        if (url === "https://cdn.example.com/song.mp3") return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "audio/mpeg" } });
        return new Response("not found", { status: 404 });
      }));
      vi.useFakeTimers();
      const lyrics = "[Couplet 1]\nQuand le live s'allume\n[Refrain]\nGravés dans mon cœur";
      const promise = generateMurekaMusic({ prompt: lyrics });
      await vi.runAllTimersAsync();
      await promise;
      const song = calls.find((c) => c.url.endsWith("/v1/song/generate"))?.body;
      expect(song?.lyrics).toBe(lyrics);
      expect(String(song?.prompt)).not.toContain("exclusively in Arabic");
    });
  });
});

describe("voix serveur arabe et français sans ralentissement", () => {
  it("détecte le français et l’arabe automatiquement et respecte la sélection serveur explicite", () => {
    expect(isFrenchText("Quand le live s'allume, merci pour votre soutien et votre amour")).toBe(true);
    expect(isFrenchText("وقت اللايف يفتح في وجوه كتار")).toBe(false);
    expect(detectVocalLanguage("Quand le live s'allume, merci pour tout", "")).toBe("fr");
    expect(detectVocalLanguage("وقت اللايف يفتح في وجوه كتار", "")).toBe("ar");
    expect(detectVocalLanguage("Hello world", "", "fr")).toBe("fr");
    expect(detectVocalLanguage("Hello world", "", "ar")).toBe("ar");
  });

  it("applique un verrou vocal français et arabe avec tempo naturel (sans ralentissement)", () => {
    const frPrompt = withVocalLanguageLock("Chanson pop moderne", "fr", { gender: "male" });
    expect(frPrompt).toContain(MUREKA_FRENCH_LANGUAGE_LOCK);
    expect(frPrompt).toContain("expressive male French lead singer");
    expect(frPrompt).toContain("118 BPM");

    const arPrompt = withVocalLanguageLock("أغنية عربية حديثة", "ar", { gender: "female" });
    expect(arPrompt).toContain(MUREKA_ARABIC_LANGUAGE_LOCK);
    expect(arPrompt).toContain("expressive female Arabic lead singer");
    expect(arPrompt).toContain("122 BPM");

    const refPrompt = withVocalLanguageLock("Pop", "fr", { keepReferenceTempo: true });
    expect(refPrompt).toContain("without slowing down");
    expect(refPrompt).not.toContain("118 BPM");
  });

  it("évite l’étirement et le ralentissement de la piste d’accompagnement sur des paroles françaises ou courtes", () => {
    const frenchLyrics = Array.from({ length: 16 }, () => "Merci pour la force et pour tout votre soutien chaque jour").join("\n");
    const durFr = estimateMelodyMixSeconds(frenchLyrics, 220, "fr");
    expect(durFr).toBeLessThan(120);
    expect(durFr).toBeGreaterThanOrEqual(45);

    const shortArabic = "يا غالي شكراً على المحبة\nنورك يضوي حياتي كل يوم";
    const durShortWithLongRef = estimateMelodyMixSeconds(shortArabic, 240, "ar");
    expect(durShortWithLongRef).toBeLessThanOrEqual(60);
  });
});
