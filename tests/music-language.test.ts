import { describe, expect, it, vi, afterEach } from "vitest";
import {
  buildMurekaRemixPrompt,
  compactPreservingPrefix,
  detectVocalLanguage,
  fallbackStructuredLyrics,
  isBengaliText,
  isEnglishText,
  lyricsGenerationPrompt,
  lyricsMatchLanguage,
  MUREKA_BENGALI_LANGUAGE_LOCK,
  MUREKA_ENGLISH_LANGUAGE_LOCK,
  MUREKA_REMIX_FAITHFUL_PROMPT,
  prepareLyricsForMureka,
  withVocalLanguageLock,
} from "../server/services/music-language";
import { generateMurekaMusic } from "../server/services/mureka-music";
import { ENV } from "../server/_core/env";

describe("compatibilité multilingue du serveur musical", () => {
  it("détecte les quatre langues du serveur", () => {
    expect(detectVocalLanguage("Quand le live s'allume, merci pour tout", "")).toBe("fr");
    expect(detectVocalLanguage("You are my love and I will sing this song with you tonight", "")).toBe("en");
    expect(detectVocalLanguage("وقت اللايف يفتح في وجوه كتار يمروا", "")).toBe("ar");
    expect(detectVocalLanguage("আমি তোমাকে ভালোবাসি এই গান তোমার জন্য", "")).toBe("bn");
    expect(detectVocalLanguage("Hello", "", "bn")).toBe("bn");
    expect(detectVocalLanguage("Hello", "", "en")).toBe("en");
    expect(isEnglishText("You are my love and I will sing this song with you")).toBe(true);
    expect(isBengaliText("আমি তোমাকে ভালোবাসি")).toBe(true);
  });

  it("prépare des paroles anglaises, françaises, arabes et bengali sans y laisser de notes de style", () => {
    const english = prepareLyricsForMureka("You are my light\nI sing for you tonight\n\n***\n\nStyle: warm pop 120 BPM", "en");
    expect(english).toContain("You are my light");
    expect(english).not.toMatch(/Style:|120 BPM/);

    const french = prepareLyricsForMureka("[Couplet 1]\nSous le ciel de N'Djamena\n[Refrain]\nOn danse", "fr");
    expect(french).toContain("[Couplet 1]");
    expect(french).toContain("On danse");

    const arabic = prepareLyricsForMureka("في ليلة الفرح يعلو الصوت\nنغني معا للأمل\n\nStyle: Warm Afro-Arabic pop", "ar");
    expect(arabic).toMatch(/[\u0600-\u06FF]/);
    expect(arabic).not.toMatch(/Afro-Arabic|Style:/);
    expect(arabic).toMatch(/\[Verse|\[Chorus/);

    const bengali = prepareLyricsForMureka("আমি তোমাকে ভালোবাসি\nএই গান তোমার জন্য\n\nStyle: modern pop", "bn");
    expect(bengali).toMatch(/[\u0980-\u09FF]/);
    expect(bengali).not.toMatch(/Style:|modern pop/);
    expect(bengali).toMatch(/\[Verse|\[Chorus/);
  });

  it("enveloppe les longues lignes arabes pour un chant plus clair, sans changer les mots", () => {
    const long = "يا حبيبي هذا الليل الطويل يحمل كل الكلام الذي أريد أن أقوله لك اليوم أمام الناس وفي قلبي";
    const prepared = prepareLyricsForMureka(long, "ar");
    const sung = prepared.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
    expect(sung).toBe(long);
    const sungLines = prepared.split("\n").filter((line) => line && !line.startsWith("["));
    expect(sungLines.length).toBeGreaterThan(1);
    expect(sungLines.every((line) => line.length <= 42)).toBe(true);
  });

  it("génère des consignes de paroles et un fallback structurés dans chaque langue", () => {
    expect(lyricsGenerationPrompt("mariage", "ar")).toMatch(/العربية/);
    expect(lyricsGenerationPrompt("wedding", "en")).toMatch(/English/);
    expect(lyricsGenerationPrompt("বিয়ে", "bn")).toMatch(/বাংলা/);
    expect(lyricsGenerationPrompt("mariage", "fr")).toMatch(/français/);
    expect(fallbackStructuredLyrics("thème", "en")).toContain("[Chorus]");
    expect(lyricsMatchLanguage("আমি গান গাই তোমার জন্য এই রাতে", "bn")).toBe(true);
    expect(lyricsMatchLanguage("Hello my friend", "ar")).toBe(false);
  });

  it("applique un verrou vocal anglais et bengali", () => {
    expect(withVocalLanguageLock("Pop song", "en")).toContain(MUREKA_ENGLISH_LANGUAGE_LOCK);
    expect(withVocalLanguageLock("বাংলা গান", "bn")).toContain(MUREKA_BENGALI_LANGUAGE_LOCK);
    expect(withVocalLanguageLock("Pop song", "en")).toContain("120 BPM");
  });
});

describe("remix : le tempo de la référence reste en tête du prompt Mureka", () => {
  it("conserve le préfixe fidèle même si la note utilisateur est très longue", () => {
    const prompt = buildMurekaRemixPrompt("x".repeat(3000), "ar", "female");
    expect(prompt.startsWith(MUREKA_REMIX_FAITHFUL_PROMPT.slice(0, 40))).toBe(true);
    expect(prompt).toContain("exact original sound");
    expect(prompt).toContain("Same BPM");
    expect(prompt).toContain("Modern Standard Arabic");
    expect(prompt.length).toBeLessThanOrEqual(1024);
    expect(compactPreservingPrefix(MUREKA_REMIX_FAITHFUL_PROMPT, "y".repeat(2000)).startsWith("Keep the uploaded track")).toBe(true);
  });
});

describe("pipeline Mureka mocké : langues serveur et remix", () => {
  const previousKey = ENV.murekaApiKey;
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    ENV.murekaApiKey = previousKey;
  });

  function mockSongApi() {
    const calls: { url: string; body: Record<string, unknown> | null }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
      calls.push({ url, body });
      const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
      if (url.endsWith("/v1/files/upload")) return json({ id: "file-1" });
      if (url.endsWith("/v1/lyrics/generate")) {
        const prompt = String(body?.prompt ?? "");
        if (/[\u0600-\u06FF]/.test(prompt) || /العربية/.test(prompt)) return json({ title: "عنوان", lyrics: "[Verse]\nنغني معا للأمل والنور\n[Chorus]\nيا فرحة القلب" });
        if (/[\u0980-\u09FF]/.test(prompt) || /বাংলা/.test(prompt)) return json({ title: "গান", lyrics: "[Verse]\nআমি তোমাকে ভালোবাসি\n[Chorus]\nএই গান তোমার জন্য" });
        if (/English/.test(prompt)) return json({ title: "Song", lyrics: "[Verse]\nYou are my light tonight\n[Chorus]\nI will sing with you" });
        return json({ title: "Titre", lyrics: "[Verse]\nParoles générées automatiquement\n[Chorus]\nLa la la" });
      }
      if (url.endsWith("/v1/song/generate") || url.endsWith("/v1/song/remix")) return json({ id: "task-1", status: "preparing" });
      if (url.includes("/query/")) return json({ id: "task-1", status: "succeeded", model: "mureka-9.5", choices: [{ url: "https://cdn.example.com/song.mp3" }] });
      if (url === "https://cdn.example.com/song.mp3") return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "audio/mpeg" } });
      return new Response("not found", { status: 404 });
    }));
    return calls;
  }

  it("envoie un verrou anglais à /v1/song/generate", async () => {
    ENV.murekaApiKey = "test-key";
    const calls = mockSongApi();
    vi.useFakeTimers();
    const promise = generateMurekaMusic({
      prompt: "[Verse 1]\nYou are my love and I will sing this song\n[Chorus]\nStay with me tonight my friend",
      voiceLanguage: "en",
    });
    await vi.runAllTimersAsync();
    await promise;
    const song = calls.find((call) => call.url.endsWith("/v1/song/generate"))!.body!;
    expect(String(song.prompt)).toContain("English pop song");
    expect(String(song.lyrics)).toContain("You are my love");
    expect(calls.some((call) => call.url.includes("generativelanguage.googleapis.com"))).toBe(false);
  });

  it("envoie un verrou bengali et des paroles bengali préparées", async () => {
    ENV.murekaApiKey = "test-key";
    const calls = mockSongApi();
    vi.useFakeTimers();
    const promise = generateMurekaMusic({
      prompt: "[Verse 1]\nআমি তোমাকে ভালোবাসি\n[Chorus]\nএই গান তোমার জন্য",
      voiceLanguage: "bn",
    });
    await vi.runAllTimersAsync();
    await promise;
    const song = calls.find((call) => call.url.endsWith("/v1/song/generate"))!.body!;
    expect(String(song.prompt)).toContain("Bengali pop song");
    expect(String(song.lyrics)).toMatch(/[\u0980-\u09FF]/);
  });

  it("interroge Mureka immédiatement, sans pause initiale de 4 secondes", async () => {
    ENV.murekaApiKey = "test-key";
    const calls = mockSongApi();
    const started = Date.now();
    await generateMurekaMusic({ prompt: "[Verse 1]\nQuand le live s'allume\n[Chorus]\nOn danse toute la nuit" });
    expect(calls.some((call) => call.url.includes("/query/"))).toBe(true);
    expect(Date.now() - started).toBeLessThan(1500);
  });
});
