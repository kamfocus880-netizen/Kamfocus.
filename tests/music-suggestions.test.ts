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
    expect(briefOf("tchadien-fanani")).toBe("Style: Musique Tchadienne Fanani (style fanani)\nTempo: 120 BPM\nInstruments: Son authentique de clavier arrangeur oriental de mariage et de fête de N'Djamena (synthétiseur arrangeur Yamaha / Korg / Casio joué en one-man-band : chaleureux, énergique, médiums en avant, ni Afrobeats 808 moderne ni groupe folklorique acoustique). Rythme : beat de boîte à rythmes quantifié, entraînant et galopant, avec kick électronique punchy, roulements rapides et continus en doubles-croches de darbuka, bongo et tam-tam synthétiques, claquements de mains électroniques nets et secs en contretemps. Basse : basse synthé FM ronde et rebondissante jouant des motifs walking rythmiques dans le médium-grave (pas de graves 808 profonds et grondants). Mélodie : lead lumineux et nasillard d'orgue électrique / accordéon synthé, stabs de cuivres synthé staccato percutants, accents de flûte synthé ou de cordes synthé. Gamme pentatonique arabe tchado-soudanaise avec de légères notes de passage de maqam arabe (Bayati / Rast) sur une harmonie de tonique statique et hypnotique. Voix : chant masculin solo, énergique, légèrement rauque et granuleux, bien en avant, phrasé rythmique rapide avec de courtes mélismes émouvantes en fin de phrase, voix naturelle avec réverbe de salle live chaleureuse et écho (pas d'Auto-Tune robotique, pas de grand chœur pop).\nGroove: Fanani tchadien de mariage et de fête populaire de N'Djamena, son clavier arrangeur live : tempo dansant rapide autour de 120 BPM au rebond galopant, accompagnement automatique de clavier arrangeur, appel-réponse incessant et serré entre la voix et le clavier : le chanteur livre une phrase et le clavier répond aussitôt par un riff rapide et virtuose d'orgue synthé ou de cuivres synthé. Énergie festive, dansante et entraînante ; mix chaud et médiums en avant, voix naturelle au premier plan, clavier qui dialogue en permanence avec le chant.");
    expect(briefOf("afrobeat")).toBe("Style: Afrobeat moderne\nTempo: 108 BPM\nInstruments: Batterie complexe, basse groovy, guitare, cuivres discrets, percussion.\nGroove: Énergique et hypnotique.");
    expect(briefOf("modern-sahel")).toBe("Style: Modern Sahel\nTempo: 100 BPM\nInstruments: Percussions africaines, basse profonde, synthé chaud, shaker.\nGroove: Fluide et dansant.");
  });

  it("donne à Soul Instrumental son propre brief au lieu du brief générique par défaut", () => {
    const soul = briefOf("soul-instrumental");
    expect(soul).toBe("Style: Soul Instrumental\nTempo: 92 BPM\nInstruments: Basse chaude, batterie douce et groovy, orgue Hammond / piano électrique Rhodes, guitare soul, cuivres feutrés.\nGroove: Chaleureux, fluide et organique.");
    expect(soul).not.toContain("Instrumental moderne");
    expect(applyMusicStyleSuggestion("", "soul-instrumental")).toBe(soul);
  });

  it("décrit pour Tchadien Fanani le vrai style fanani tchadien (clavier arrangeur de N'Djamena, darbuka synthé, appel-réponse voix/clavier)", () => {
    const fanani = briefOf("tchadien-fanani");
    expect(fanani.startsWith("Style: Musique Tchadienne Fanani (style fanani)\nTempo: 120 BPM\n")).toBe(true);
    for (const marker of ["clavier arrangeur", "darbuka", "bongo", "tam-tam", "claquements de mains", "basse synthé FM", "orgue électrique", "accordéon", "cuivres synthé", "pentatonique", "maqam", "appel-réponse", "voix naturelle"]) {
      expect(fanani).toContain(marker);
    }
    expect(fanani.toLowerCase()).not.toContain("faradj");
    expect(fanani).not.toContain("sub-basse");
    expect(fanani).not.toContain("Auto-Tune stylistique");
    expect(fanani).not.toContain("6/8");
    expect(fanani).not.toMatch(/\boud\b/);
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
