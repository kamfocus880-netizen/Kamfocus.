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
    expect(briefOf("tchadien-fanani")).toBe("Style: Musique Tchadienne Fanani (style fanani)\nTempo: 122 BPM\nInstruments: Orchestre Fanani tchadien moderne de N'Djamena au son studio propre et chaleureux : percussions authentiques en avant (daluka / derbouka en terre cuite, tambours à main sahéliens / tam-tam, claquements de mains rythmiques en contretemps, maracas / shakers légers) ; oud mélodique aux riffs vifs et pincés, clavier / orgue électronique et accordéon sahélien jouant des thèmes accrocheurs en gamme pentatonique tchado-soudanaise, guitare électrique claire aux arpèges fluides, basse électrique chaude et ronde. Voix : chant principal expressif, chaleureux et joyeux au phrasé pentatonique sahélien avec légers ornements naturels (sans Auto-Tune robotique), soutenu par des chœurs entraînants en appel-réponse.\nGroove: Authentique Fanani tchadien / fête populaire de N'Djamena (tradition sahélo-soudanaise des fananin) : cadence ternaire 6/8 ou 12/8 dansante, balancement polyrythmique 3:2 façon daluka / tum-tum, mélodies pentatoniques à cinq notes, énergie festive, dansante, nostalgique et conviviale (pas d'Afrobeats, pas de trap ni de beat électro 4/4). Mix studio moderne net et équilibré : percussions précises, basse ronde, oud et clavier lumineux, voix claire au premier plan.");
    expect(briefOf("afrobeat")).toBe("Style: Afrobeat moderne\nTempo: 108 BPM\nInstruments: Batterie complexe, basse groovy, guitare, cuivres discrets, percussion.\nGroove: Énergique et hypnotique.");
    expect(briefOf("modern-sahel")).toBe("Style: Modern Sahel\nTempo: 100 BPM\nInstruments: Percussions africaines, basse profonde, synthé chaud, shaker.\nGroove: Fluide et dansant.");
  });

  it("donne à Soul Instrumental son propre brief au lieu du brief générique par défaut", () => {
    const soul = briefOf("soul-instrumental");
    expect(soul).toBe("Style: Soul Instrumental\nTempo: 92 BPM\nInstruments: Basse chaude, batterie douce et groovy, orgue Hammond / piano électrique Rhodes, guitare soul, cuivres feutrés.\nGroove: Chaleureux, fluide et organique.");
    expect(soul).not.toContain("Instrumental moderne");
    expect(applyMusicStyleSuggestion("", "soul-instrumental")).toBe(soul);
  });

  it("décrit pour Tchadien Fanani le vrai style fanani tchadien (pentatonique, 6/8, daluka, oud, clavier)", () => {
    const fanani = briefOf("tchadien-fanani");
    expect(fanani.startsWith("Style: Musique Tchadienne Fanani (style fanani)\nTempo: 122 BPM\n")).toBe(true);
    for (const marker of ["6/8", "daluka", "derbouka", "claquements de mains", "oud", "pentatonique", "clavier", "accordéon", "appel-réponse"]) {
      expect(fanani).toContain(marker);
    }
    expect(fanani.toLowerCase()).not.toContain("faradj");
    expect(fanani).not.toContain("sub-basse");
    expect(fanani).not.toContain("Auto-Tune stylistique");
    expect(applyMusicStyleSuggestion("", "tchadien-fanani")).toBe(fanani);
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
