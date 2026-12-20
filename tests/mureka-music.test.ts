import { afterEach, describe, expect, it, vi } from "vitest";
import { compactMurekaPrompt, detectVocalGender, extractExplicitLyrics, generateMurekaMusic, splitMusicText } from "../server/services/mureka-music";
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
    expect(find(calls, "/v1/lyrics/generate")?.body).toMatchObject({ prompt: "Chanson festive de mariage à N'Djamena" });
    const song = find(calls, "/v1/song/generate")!.body!;
    expect(song.prompt).toBe("Chanson festive de mariage à N'Djamena");
    expect(String(song.lyrics)).toContain("Paroles générées automatiquement");
    expect(song.reference_id).toBeUndefined();
  });

  it("style + paroles balisées : prompt = style, lyrics = paroles", async () => {
    const { calls } = await run({ prompt: "Zouk romantique\n[Couplet 1]\nSous le ciel de N'Djamena\n[Refrain]\nOn danse" });
    expect(find(calls, "/v1/lyrics/generate")).toBeUndefined();
    const song = find(calls, "/v1/song/generate")!.body!;
    expect(song.prompt).toBe("Zouk romantique");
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
    expect(song.prompt).toBe("Afrobeat joyeux");
    expect(song.lyrics).toBe("Mes paroles à moi");
  });

  it("instrumental : le texte du champ sert de prompt", async () => {
    const { calls } = await run({ prompt: "Piano doux et pluie", instrumental: true });
    expect(find(calls, "/v1/instrumental/generate")!.body!.prompt).toBe("Piano doux et pluie");
  });
});
