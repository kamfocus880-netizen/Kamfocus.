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
    expect(briefOf("tchadien-fanani")).toBe("Style: Musique Tchadienne Fanani (style fanani)\nTempo: 112 BPM\nInstruments: TRIPLET SHUFFLE RHYTHM IN COMPOUND 6/8 — every beat is divided into THREE equal triplet eighth notes (ONE-two-three, ONE-two-three), a lilting, galloping ternary swing like the Sudanese/Chadian daluka and tum-tum rhythm; absolutely NOT straight sixteenth notes, NOT a straight 4/4 pop beat. Son brut de clavier arrangeur oriental de fête tchadienne, direct, un peu lo-fi, médiums en avant, léger grain de sono de fête (pas de production pop occidentale léchée, pas d'Afrobeats). Percussions : boîte à rythmes vintage de clavier arrangeur au son sec, grosse caisse sur chaque temps ternaire, darbuka et daluka qui roulent en triolets continus « dum - tek tek, dum - tek tek », claquements de mains synthétiques secs sur les contretemps, petits toms synthétiques. Basse : basse synthé de clavier rebondissante jouant en croches de triolet, motif répétitif hypnotique. Mélodie : presets fins et brillants de clavier Casio / Yamaha : orgue nasillard, accordéon synthé, stabs de cuivres synthé, cordes synthé, riffs courts, rapides et répétitifs en gamme pentatonique tchado-soudanaise aux couleurs de maqam, phrasés en triolets. Voix : chant en arabe tchadien, voix naturelle sans Auto-Tune, légèrement nasillarde, vibrato et mélismes sahélo-arabes ; appel-réponse serré entre le chanteur solo et un petit chœur qui répond immédiatement ; le clavier répond entre les phrases.\nGroove: Fanani tchadien authentique, ternary 6/8 triplet groove around 112 BPM (dotted-quarter pulse), rolling « dum-tek-tek » shuffle, hypnotic and repetitive, festive. Mix brut, live, médiums en avant, peu de sous-graves, réverbe plate et écho sur la voix.");
    expect(briefOf("afrobeat")).toBe("Style: Afrobeat moderne\nTempo: 108 BPM\nInstruments: Batterie complexe, basse groovy, guitare, cuivres discrets, percussion.\nGroove: Énergique et hypnotique.");
    expect(briefOf("modern-sahel")).toBe("Style: Modern Sahel\nTempo: 100 BPM\nInstruments: Percussions africaines, basse profonde, synthé chaud, shaker.\nGroove: Fluide et dansant.");
  });

  it("donne à Soul Instrumental son propre brief au lieu du brief générique par défaut", () => {
    const soul = briefOf("soul-instrumental");
    expect(soul).toBe("Style: Soul Instrumental\nTempo: 92 BPM\nInstruments: Basse chaude, batterie douce et groovy, orgue Hammond / piano électrique Rhodes, guitare soul, cuivres feutrés.\nGroove: Chaleureux, fluide et organique.");
    expect(soul).not.toContain("Instrumental moderne");
    expect(applyMusicStyleSuggestion("", "soul-instrumental")).toBe(soul);
  });

  it("décrit pour Tchadien Fanani le style fanani tchadien authentique (6/8 ternaire, boîte à rythmes vintage, darbuka/daluka, clavier Casio/Yamaha, chant en arabe tchadien, appel-réponse avec chœur)", () => {
    const fanani = briefOf("tchadien-fanani");
    expect(fanani.startsWith("Style: Musique Tchadienne Fanani (style fanani)\nTempo: 112 BPM\n")).toBe(true);
    for (const marker of ["6/8", "ternaire", "triolet", "boîte à rythmes vintage", "darbuka", "daluka", "claquements de mains", "Casio / Yamaha", "pentatonique", "maqam", "arabe tchadien", "appel-réponse", "chœur", "sans Auto-Tune", "réverbe plate"]) {
      expect(fanani).toContain(marker);
    }
    expect(fanani.toLowerCase()).not.toContain("faradj");
    expect(fanani).not.toContain("Afro-pop / Afro-R&B");
    expect(fanani).not.toContain("100 BPM");
    expect(fanani).not.toContain("120 BPM");
    expect(fanani).toContain("6/8");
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
