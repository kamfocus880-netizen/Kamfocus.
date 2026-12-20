import { describe, expect, it } from "vitest";
import { compactMurekaPrompt, detectVocalGender, extractExplicitLyrics } from "../server/services/mureka-music";
import { applyMusicStyleSuggestion } from "../shared/music-suggestions";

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
