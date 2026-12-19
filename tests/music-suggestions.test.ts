import { describe, expect, it } from "vitest";
import {
  MUSIC_EXTRA_DETAILS_LABEL,
  MUSIC_STYLE_IDS,
  MUSIC_STYLE_SUGGESTIONS,
  activeMusicStyle,
  applyMusicStyleSuggestion,
  splitMusicPrompt,
} from "../shared/music-suggestions";

const briefOf = (id: string) => MUSIC_STYLE_SUGGESTIONS.find((style) => style.id === id)!.brief;

describe("suggestions de styles musicaux", () => {
  it("propose les 5 styles de la maquette, dans l’ordre", () => {
    expect(MUSIC_STYLE_SUGGESTIONS.map((style) => [style.id, style.label])).toEqual([
      ["orgone-funk", "Orgone Funk / Soul"],
      ["tchadien-fanani", "Tchadien Fanani"],
      ["afrobeat", "Afrobeat Groove"],
      ["modern-sahel", "Modern Sahel"],
      ["soul-instrumental", "Soul Instrumental"],
    ]);
    expect([...MUSIC_STYLE_IDS]).toEqual(MUSIC_STYLE_SUGGESTIONS.map((style) => style.id));
  });

  it("reprend mot pour mot les briefs de la maquette", () => {
    expect(briefOf("orgone-funk")).toBe("Style: Orgone Funk / Soul\nTempo: 98 BPM\nInstruments: Basse électrique chaude et ronde, batterie tight (kick sur 1 & 3, snare sur 2 & 4), orgue/clavinet, guitare rythmique légère.\nGroove: Pocket funk moderne, très dansant et organique.");
    expect(briefOf("tchadien-fanani")).toBe("Style: Musique Tchadienne Fanani (style fanani)\nTempo: 102 BPM\nInstruments: Percussions riches (derbouka + djembe), basse ronde, clavier mélodique chaud, shaker.\nGroove: Dansant, syncopé, chaleureux, ambiance Sahel.");
    expect(briefOf("afrobeat")).toBe("Style: Afrobeat moderne\nTempo: 108 BPM\nInstruments: Batterie complexe, basse groovy, guitare, cuivres discrets, percussion.\nGroove: Énergique et hypnotique.");
    expect(briefOf("modern-sahel")).toBe("Style: Modern Sahel\nTempo: 100 BPM\nInstruments: Percussions africaines, basse profonde, synthé chaud, shaker.\nGroove: Fluide et dansant.");
  });

  it("donne à Soul Instrumental son propre brief au lieu du brief générique par défaut", () => {
    const soul = briefOf("soul-instrumental");
    expect(soul).toBe("Style: Soul Instrumental\nTempo: 92 BPM\nInstruments: Basse chaude, batterie douce et groovy, orgue Hammond / piano électrique Rhodes, guitare soul, cuivres feutrés.\nGroove: Chaleureux, fluide et organique.");
    expect(soul).not.toContain("Instrumental moderne");
    expect(applyMusicStyleSuggestion("", "soul-instrumental")).toBe(soul);
  });

  it("chaque style a un brief distinct au même format (Style, Tempo, Instruments, Groove)", () => {
    const briefs = MUSIC_STYLE_SUGGESTIONS.map((style) => style.brief);
    expect(new Set(briefs).size).toBe(briefs.length);
    for (const brief of briefs) {
      const lines = brief.split("\n");
      expect(lines).toHaveLength(4);
      expect(lines[0]).toMatch(/^Style: /);
      expect(lines[1]).toMatch(/^Tempo: \d+ BPM$/);
      expect(lines[2]).toMatch(/^Instruments: /);
      expect(lines[3]).toMatch(/^Groove: /);
      expect(brief.length).toBeLessThan(3_000);
    }
  });

  it("place le brief dans un champ vide", () => {
    expect(applyMusicStyleSuggestion("", "afrobeat")).toBe(briefOf("afrobeat"));
    expect(activeMusicStyle(briefOf("afrobeat"))).toBe("afrobeat");
  });

  it("garde les détails écrits par l’utilisateur sous « Détails supplémentaires »", () => {
    const next = applyMusicStyleSuggestion("  sans batterie au début  ", "modern-sahel");
    expect(next).toBe(briefOf("modern-sahel") + "\n\n" + MUSIC_EXTRA_DETAILS_LABEL + " sans batterie au début");
    expect(splitMusicPrompt(next)).toEqual({ styleId: "modern-sahel", extra: "sans batterie au début" });
  });

  it("changer de style remplace le brief et conserve les détails", () => {
    const first = applyMusicStyleSuggestion("avec un solo de guitare", "orgone-funk");
    const second = applyMusicStyleSuggestion(first, "soul-instrumental");
    expect(second).toBe(briefOf("soul-instrumental") + "\n\n" + MUSIC_EXTRA_DETAILS_LABEL + " avec un solo de guitare");
    const third = applyMusicStyleSuggestion(applyMusicStyleSuggestion("", "tchadien-fanani"), "afrobeat");
    expect(third).toBe(briefOf("afrobeat"));
  });

  it("retoucher le même style retire son brief et garde les détails", () => {
    const withDetails = applyMusicStyleSuggestion("plus lent", "soul-instrumental");
    expect(applyMusicStyleSuggestion(withDetails, "soul-instrumental")).toBe("plus lent");
    expect(applyMusicStyleSuggestion(briefOf("soul-instrumental"), "soul-instrumental")).toBe("");
    expect(activeMusicStyle("plus lent")).toBeNull();
  });
});
