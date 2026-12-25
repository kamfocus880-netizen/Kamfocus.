import { describe, expect, it } from "vitest";
import {
  MAX_AUTO_VIDEO_SECONDS,
  MIN_AUTO_VIDEO_SECONDS,
  countPromptSequences,
  countTitledSceneHeadings,
  deriveVideoDuration,
  explicitDurationFromPrompt,
} from "../shared/video-auto-duration";
import { VIDEO_REQUEST_DURATION_OPTIONS } from "../shared/video-duration";
import { isValidSegmentPlan, planVideoSegments } from "../shared/video-segments";
import { videoCreditsForDuration } from "../shared/pricing";

describe("durée vidéo automatique selon le prompt et les séquences", () => {
  it("donne 8 secondes (minimum) à un prompt court d’une seule scène", () => {
    expect(deriveVideoDuration("Un lever de soleil sur les dunes.")).toMatchObject({ durationSeconds: 8, sequences: 1, segments: 1, reason: "prompt" });
    expect(deriveVideoDuration("").durationSeconds).toBe(MIN_AUTO_VIDEO_SECONDS);
  });

  it("compte les scènes numérotées, listes et transitions (puis / ensuite / then)", () => {
    expect(countPromptSequences("Scène 1 : un chat dort. Scène 2 : un chien court. Scène 3 : un oiseau chante.")).toBe(3);
    expect(countPromptSequences("1. Le soleil se lève\n2. Le marché s’anime\n3. Le soir tombe\n4. La nuit")).toBe(4);
    expect(countPromptSequences("Un homme entre, puis il s’assoit, ensuite il mange, enfin il part")).toBe(4);
    expect(countPromptSequences("Scene 1 a cat. Then scene 2 a dog.")).toBe(2);
    expect(countPromptSequences("Une scène calme au bord du lac")).toBe(1);
  });

  it("ne compte pas les mots entre guillemets (dialogue) comme des séquences", () => {
    expect(countPromptSequences("Il dit « bonjour puis merci ensuite au revoir » avec le sourire.")).toBe(1);
  });

  it("allonge la vidéo quand le prompt décrit plusieurs séquences (5 s par séquence, arrondi à une durée facturable)", () => {
    expect(deriveVideoDuration("Scène 1 : un chat. Scène 2 : un chien.").durationSeconds).toBe(10);
    expect(deriveVideoDuration("Scène 1 : un chat. Scène 2 : un chien. Scène 3 : un oiseau.")).toMatchObject({ durationSeconds: 15, sequences: 3, reason: "sequences" });
    const four = deriveVideoDuration("Un homme entre, puis il s’assoit, ensuite il mange, enfin il part");
    expect(four).toMatchObject({ durationSeconds: 30, sequences: 4, segments: 2, reason: "sequences" });
  });

  it("garde au moins la durée nécessaire aux dialogues entre guillemets", () => {
    const speech = "Il dit \"Bonjour à tous, je m’appelle Habib et je vous souhaite la bienvenue dans mon village aujourd’hui avec beaucoup de joie\".";
    expect(deriveVideoDuration(speech).durationSeconds).toBeGreaterThanOrEqual(10);
  });

  it("tient compte du niveau de détail d’un prompt long à une seule scène", () => {
    const detailed = Array.from({ length: 100 }, (_, index) => `mot${index}`).join(" ");
    expect(deriveVideoDuration(detailed).durationSeconds).toBe(12);
    const veryDetailed = Array.from({ length: 200 }, (_, index) => `mot${index}`).join(" ");
    expect(deriveVideoDuration(veryDetailed).durationSeconds).toBe(15);
  });

  it.each([
    ["Une vidéo de 30 secondes sur la mer", 30],
    ["Fais un clip de 2 minutes", 120],
    ["Fais un clip de 1 min 45", 105],
    ["Fais un clip de 105 secondes", 105],
    ["Une publicité de 1 min 30", 90],
    ["A 45 seconds video of a market", 45],
    ["Un film de 1 minute", 60],
    ["Une vidéo de 20 secondes", 15],
  ])("respecte la durée écrite dans le prompt : %s → %s s", (prompt, seconds) => {
    expect(deriveVideoDuration(prompt)).toMatchObject({ durationSeconds: seconds, reason: "explicit" });
  });

  it("ignore les durées citées dans un dialogue ou trop courtes pour être la longueur de la vidéo", () => {
    expect(explicitDurationFromPrompt("Il dit « attends 60 secondes » et sourit.")).toBeNull();
    expect(explicitDurationFromPrompt("Le chat attend 2 secondes puis saute.")).toBeNull();
    expect(explicitDurationFromPrompt("Un chat dans un jardin")).toBeNull();
  });

  it("borne toujours le résultat entre 8 s et 2 min, sur une durée facturable", () => {
    expect(deriveVideoDuration("Une vidéo de 10 minutes").durationSeconds).toBe(MAX_AUTO_VIDEO_SECONDS);
    expect(deriveVideoDuration("Une vidéo de 6 secondes").durationSeconds).toBe(8);
    const huge = deriveVideoDuration(Array.from({ length: 40 }, (_, index) => `Scène ${index + 1} : un plan.`).join(" "));
    expect(huge.durationSeconds).toBe(120);
    expect(huge.sequences).toBe(24);
    for (const prompt of ["a", "Scène 1. Scène 2.", "20 secondes", "3 minutes", "puis ".repeat(50)]) {
      const { durationSeconds, segments } = deriveVideoDuration(prompt);
      expect(VIDEO_REQUEST_DURATION_OPTIONS).toContain(durationSeconds);
      expect(() => videoCreditsForDuration(durationSeconds)).not.toThrow();
      if (durationSeconds > 15) {
        const plan = planVideoSegments(durationSeconds);
        expect(isValidSegmentPlan(plan, durationSeconds)).toBe(true);
        expect(plan).toHaveLength(segments);
      }
    }
  });


  it("compte les scènes titrées en début de ligne (INTRODUCTION :, DÉCOUVERTE : …) et ignore les blocs de métadonnées", () => {
    const episode = [
      "Réaliste 3D cinématique, style Unreal Engine, qualité standard mobile, profondeur de champ cinéma simple, éclairage naturel filtrant à travers les arbres d'une forêt tropicale dense, ambiance légèrement brumeuse.",
      "",
      "INTRODUCTION : Un groupe de 8 jeunes marche dans une forêt dense en montagne en riant et plaisantant.",
      "",
      "DÉCOUVERTE : Dans une clairière brumeuse apparaît un être gigantesque, humanoïde, avec un œil unique au milieu du visage.",
      "",
      "RÉACTION : Tous les jeunes crient de terreur et fuient en courant entre les arbres. Seule FOCUS reste figée sur place.",
      "",
      "CONTACT : Il s'approche lentement d'elle, sans agressivité, et s'agenouille devant elle pour être à sa hauteur.",
      "",
      "ÉVANOUISSEMENT : Un léger éclat bleu émane de la pierre, et FOCUS s'évanouit, tombant doucement dans ses bras.",
      "",
      "FUITE : Plus loin dans la forêt, les autres retrouvent les deux hommes masqués, puis remontent dans leur voiture et démarrent en trombe.",
      "",
      "POURSUITE : Portant toujours Focus évanouie, il entend le moteur s'éloigner. Il tente de les suivre, puis s'arrête au bord de la forêt.",
      "",
      "STYLE VISUEL : Réaliste simple, mouvements de caméra fluides, éclairage dramatique simple, musique orchestrale mystérieuse. Rythme cinématographique lent.",
    ].join("\n");
    expect(countTitledSceneHeadings(episode)).toBe(7);
    expect(deriveVideoDuration(episode)).toMatchObject({ sequences: 7, durationSeconds: 45, segments: 3, reason: "sequences" });
    expect(deriveVideoDuration(episode).durationSeconds).toBeGreaterThanOrEqual(45);
    expect(deriveVideoDuration(episode).durationSeconds).toBeLessThanOrEqual(60);
  });

  it("reconnaît aussi les titres en casse de titre et les chapitres numérotés", () => {
    expect(countPromptSequences("Introduction : un chat dort\nDécouverte : il voit un oiseau\nFin : il s'endort")).toBe(3);
    expect(countPromptSequences("CHAPITRE 1 : le départ\nCHAPITRE 2 : le voyage\nCONCLUSION : le retour")).toBe(3);
  });

  it("ne prend pas les répliques de dialogue ni les métadonnées pour des scènes titrées", () => {
    expect(countTitledSceneHeadings("Rikole dit : bonjour")).toBe(0);
    expect(countPromptSequences("Rikole dit : bonjour")).toBe(1);
    expect(countTitledSceneHeadings("Rikole dit : bonjour\nGorille répond : salut\nFocus demande : qui es-tu ?")).toBe(0);
    expect(countPromptSequences("Rikole dit : bonjour\nGorille répond : salut")).toBe(1);
    expect(countTitledSceneHeadings("Style : réaliste")).toBe(0);
    expect(countTitledSceneHeadings("Style : réaliste\nMusique : douce\nAmbiance : calme\nCaméra : travelling")).toBe(0);
    expect(deriveVideoDuration("Style : réaliste\nMusique : douce")).toMatchObject({ sequences: 1, durationSeconds: 8 });
    expect(countTitledSceneHeadings("INTRODUCTION : une seule scène titrée, le reste est une description.")).toBe(0);
  });

  it("avec un clip source : couvre le clip et reste dans un seul appel de 15 s", () => {
    expect(deriveVideoDuration("court", { hasSourceClip: true, sourceClipSeconds: 11.2 })).toMatchObject({ durationSeconds: 12, reason: "clip" });
    expect(deriveVideoDuration("Une vidéo de 60 secondes", { hasSourceClip: true, sourceClipSeconds: 11.2 }).durationSeconds).toBe(15);
    expect(deriveVideoDuration("Scène 1. Scène 2. Scène 3. Scène 4. Scène 5.", { hasSourceClip: true }).durationSeconds).toBe(15);
    expect(deriveVideoDuration("court", { hasSourceClip: true }).durationSeconds).toBe(8);
  });

  it("facture la durée automatique avec la grille existante (77 crédits pour 8 s, 1 000 pour 1 min 45 s, 1 143 pour 2 min)", () => {
    expect(videoCreditsForDuration(deriveVideoDuration("Un chat").durationSeconds)).toBe(77);
    expect(videoCreditsForDuration(deriveVideoDuration("Une vidéo de 1 min 45").durationSeconds)).toBe(1_000);
    expect(videoCreditsForDuration(deriveVideoDuration("Une vidéo de 2 minutes").durationSeconds)).toBe(1_143);
  });
});
