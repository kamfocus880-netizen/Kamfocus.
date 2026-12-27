import { describe, expect, it } from "vitest";
import { SEGMENT_SCENE_CONTINUATION, isValidSegmentPlan, parseMultiSceneScript, planVideoSegments, segmentContinuityPrompt, segmentScenePrompt, shouldAttachContinuityFrame, shouldSendUserReferencesWithContinuity } from "../shared/video-segments";
import { extractCharacterBible, fallbackContinuityReminder } from "../shared/video-character-bible";
import { LONG_VIDEO_DURATION_OPTIONS, VIDEO_REQUEST_DURATION_OPTIONS, isLongVideoDuration, videoRequestDurationSchema } from "../shared/video-duration";
import { videoCreditsForDuration } from "../shared/pricing";

describe("découpage des vidéos longues", () => {
  it.each([
    [8, [8]], [15, [15]], [30, [15, 15]], [45, [15, 15, 15]], [60, [15, 15, 15, 15]],
    [90, [15, 15, 15, 15, 15, 15]], [105, [15, 15, 15, 15, 15, 15, 15]], [120, [15, 15, 15, 15, 15, 15, 15, 15]],
    [50, [15, 15, 15, 5]], [33, [15, 15, 3]], [31, [15, 8, 8]], [32, [15, 9, 8]], [16, [8, 8]], [17, [9, 8]], [3, [3]],
  ])("%i s → %j", (total, plan) => {
    expect(planVideoSegments(total)).toEqual(plan);
    expect(isValidSegmentPlan(plan, total)).toBe(true);
  });

  it("chaque durée 3–120 s donne des segments valides (3–15 s) de somme exacte", () => {
    for (let total = 3; total <= 120; total += 1) {
      const plan = planVideoSegments(total);
      expect(isValidSegmentPlan(plan, total)).toBe(true);
    }
  });

  it("refuse les durées hors limites ou non entières", () => {
    for (const bad of [0, 2, 121, 10.5, Number.NaN]) expect(() => planVideoSegments(bad)).toThrow();
    expect(isValidSegmentPlan([16], 16)).toBe(false);
    expect(isValidSegmentPlan([2, 14], 16)).toBe(false);
    expect(isValidSegmentPlan([15], 16)).toBe(false);
  });

  it("propose jusqu’à 2 minutes et facture 1 000 crédits pour 1 min 45 s (105 s), proportionnel", () => {
    expect(VIDEO_REQUEST_DURATION_OPTIONS).toEqual([8, 10, 12, 15, 30, 45, 60, 90, 105, 120]);
    expect(LONG_VIDEO_DURATION_OPTIONS.every(isLongVideoDuration)).toBe(true);
    expect(isLongVideoDuration(15)).toBe(false);
    expect(videoCreditsForDuration(105)).toBe(1_000);
    expect(videoCreditsForDuration(120)).toBe(1_143);
    expect(videoCreditsForDuration(30)).toBe(286);
    expect(videoRequestDurationSchema.safeParse(105).success).toBe(true);
    expect(videoRequestDurationSchema.safeParse(120).success).toBe(true);
    expect(videoRequestDurationSchema.safeParse(100).success).toBe(false);
  });

  it("attache toujours la dernière image de continuité, et n’ajoute les photos utilisateur que jusqu’à 10 s", () => {
    expect(shouldAttachContinuityFrame(15, 0)).toBe(true);
    expect(shouldAttachContinuityFrame(15, 1)).toBe(true);
    expect(shouldAttachContinuityFrame(10, 1)).toBe(true);
    expect(shouldAttachContinuityFrame(12, 2)).toBe(true);
    expect(shouldAttachContinuityFrame(8, 1)).toBe(true);
    expect(shouldAttachContinuityFrame(2, 0)).toBe(false);
    expect(shouldSendUserReferencesWithContinuity(15, 1)).toBe(false);
    expect(shouldSendUserReferencesWithContinuity(10, 1)).toBe(true);
    expect(shouldSendUserReferencesWithContinuity(12, 2)).toBe(false);
    expect(shouldSendUserReferencesWithContinuity(8, 0)).toBe(false);
  });

  it("ajoute les consignes de continuité selon la position du segment et les images réellement envoyées", () => {
    expect(segmentContinuityPrompt("Une scène", 0, 1)).toBe("Une scène");
    const first = segmentContinuityPrompt("Une scène", 0, 3);
    expect(first).toContain("part 1 of 3");
    expect(first).not.toContain("starting frame of this part");
    expect(first).not.toContain("last attached image");
    const withFrame = segmentContinuityPrompt("Une scène", 1, 3, { continuityFrameAttached: true, referenceCount: 0 });
    expect(withFrame).toContain("starting frame of this part");
    expect(withFrame).toContain("Do not end with a fade");
    expect(withFrame).not.toContain("first and last keyframes");
    const withRefsAndFrame = segmentContinuityPrompt("Une scène", 1, 3, { continuityFrameAttached: true, referenceCount: 1 });
    expect(withRefsAndFrame).toContain("not first and last keyframes");
    expect(withRefsAndFrame).not.toContain("exact last frame of the previous part");
    const promptOnly = segmentContinuityPrompt("Une scène", 1, 3, { continuityFrameAttached: false, referenceCount: 1 });
    expect(promptOnly).toContain("There is no ending keyframe");
    expect(promptOnly).not.toContain("last attached image");
    expect(withFrame).toContain("same pose, limb positions, facing direction");
    expect(segmentContinuityPrompt("Une scène", 2, 3)).toContain("final part");
  });
});

const EPISODE_7 = `Réaliste 3D cinématique, style Unreal Engine, qualité standard mobile, profondeur de champ cinéma simple, éclairage naturel filtrant à travers les arbres d'une forêt tropicale dense, ambiance légèrement brumeuse.

INTRODUCTION : Un groupe de 8 jeunes (6 filles + 2 hommes) marche dans une forêt dense en montagne en riant et plaisantant. Les deux hommes portent l'un un masque de Joker, l'autre un masque de référence. Les 6 filles ont des tenues décontractées : l'une a des cheveux rouges et s'appelle Focus, une autre a les cheveux jaunes, une autre les cheveux blancs, et trois autres ont les cheveux noirs. Les deux hommes marchent ensemble devant, les 6 filles les suivent en groupe.

DÉCOUVERTE : Dans une clairière brumeuse entourée de grands arbres et de rochers moussus apparaît KAM — un être gigantesque (environ 3 mètres), humanoïde, avec un œil unique au milieu du visage, peau gris-vert comme l'écorce d'un arbre, silhouette imposante mais calme.

RÉACTION : Tous les jeunes crient de terreur et fuient en courant entre les arbres. Seule FOCUS (cheveux rouges) reste figée sur place, paralysée, regardant KAM droit dans les yeux.

CONTACT : KAM s'approche lentement d'elle, sans agressivité, et s'agenouille devant elle pour être à sa hauteur. Focus est stupéfaite, yeux écarquillés. KAM regarde la médaille en pierre qu'elle porte autour du cou, puis tend lentement sa grande main et touche délicatement la médaille du bout du doigt.

ÉVANOUISSEMENT : Au moment où KAM touche la médaille, un léger éclat bleu émane de la pierre, et FOCUS s'évanouit, tombant doucement dans les bras de KAM qui la rattrape avant qu'elle ne touche le sol.

FUITE : Plus loin dans la forêt, les 5 autres filles retrouvent les 2 hommes masqués. Elles leur expliquent en panique ce qui s'est passé. Tous les 7 remontent précipitamment dans leur voiture garée en lisière de forêt et démarrent en trombe, laissant FOCUS derrière eux.

POURSUITE : KAM, portant toujours Focus évanouie dans ses bras, entend le moteur de la voiture s'éloigner. Il tente de les suivre, mais sa grande taille et sa démarche lourde ne lui permettent pas de courir vite. Il s'arrête au bord de la forêt, regarde la voiture disparaître, puis baisse les yeux vers Focus dans ses bras.

STYLE VISUEL : Réaliste simple, textures correctes, mouvements de caméra fluides (travelling avant, plans larges, gros plans émotionnels), éclairage dramatique simple, sons ambiants de forêt, musique orchestrale mystérieuse, palette de couleurs verts profonds, bruns terreux et touches de bleu lumineux autour de la médaille. Rythme cinématographique lent.`;

describe("bible personnage pour les séquences suivantes", () => {
  it("extrait les descriptions d’apparence de tout l’épisode, y compris celles de la première scène", () => {
    const bible = extractCharacterBible(EPISODE_7);
    expect(bible).toContain("cheveux rouges");
    expect(bible).toContain("Focus");
    expect(bible).toContain("œil unique");
    expect(bible).toContain("STYLE VISUEL");
    expect(bible).not.toMatch(/^INTRODUCTION\s*:/m);
  });

  it("le rappel de repli verrouille personnages, pose et mouvement pour une suite", () => {
    const reminder = fallbackContinuityReminder({
      bible: extractCharacterBible(EPISODE_7),
      index: 1,
      count: 3,
      continuityFrameAttached: true,
    });
    expect(reminder).toContain("Canonical character bible");
    expect(reminder).toContain("cheveux rouges");
    expect(reminder).toContain("same pose");
    expect(reminder).toContain("Do not freeze, jump-cut");
  });
});

const headingsOf = (text: string, labels: readonly string[]) => labels.filter((label) => text.includes(`${label} :`));

describe("répartition des scènes d’un épisode entre les segments", () => {
  const TITLES = ["INTRODUCTION", "DÉCOUVERTE", "RÉACTION", "CONTACT", "ÉVANOUISSEMENT", "FUITE", "POURSUITE"];

  it("sépare le préambule, les 7 scènes titrées et le bloc STYLE VISUEL", () => {
    const parsed = parseMultiSceneScript(EPISODE_7);
    expect(parsed).not.toBeNull();
    expect(parsed!.preamble.startsWith("Réaliste 3D cinématique")).toBe(true);
    expect(parsed!.scenes.map((scene) => scene.split(" :")[0])).toEqual(TITLES);
    expect(parsed!.footer).toHaveLength(1);
    expect(parsed!.footer[0].startsWith("STYLE VISUEL :")).toBe(true);
  });

  it("épisode à 7 scènes titrées sur 45 s : 3 segments, chaque scène une seule fois, dans l’ordre (2, 3, 2)", () => {
    const plan = planVideoSegments(45);
    expect(plan).toEqual([15, 15, 15]);
    const parts = plan.map((_, index) => segmentScenePrompt(EPISODE_7, index, plan.length));
    expect(parts.every((part) => part.partitioned)).toBe(true);
    expect(parts.map((part) => part.sceneNumbers)).toEqual([[1, 2], [3, 4, 5], [6, 7]]);
    expect(headingsOf(parts[0].prompt, TITLES)).toEqual(["INTRODUCTION", "DÉCOUVERTE"]);
    expect(headingsOf(parts[1].prompt, TITLES)).toEqual(["RÉACTION", "CONTACT", "ÉVANOUISSEMENT"]);
    expect(headingsOf(parts[2].prompt, TITLES)).toEqual(["FUITE", "POURSUITE"]);
    expect(parts[2].prompt).toContain("voiture");
    for (const part of parts) {
      expect(part.prompt).toContain("Réaliste 3D cinématique, style Unreal Engine");
      expect(part.prompt).toContain("STYLE VISUEL : Réaliste simple");
    }
    expect(parts[0].prompt).not.toContain(SEGMENT_SCENE_CONTINUATION);
    expect(parts[1].prompt.startsWith(SEGMENT_SCENE_CONTINUATION)).toBe(true);
    expect(parts[2].prompt.startsWith(SEGMENT_SCENE_CONTINUATION)).toBe(true);
    // Chaque scène apparaît dans exactement un segment.
    for (const title of TITLES) expect(parts.filter((part) => part.prompt.includes(`${title} :`))).toHaveLength(1);
  });

  it("scènes numérotées « Scène 1 » … « Scène 6 » réparties proprement sur 2 segments", () => {
    const script = [
      "Style dessin animé, village au bord du fleuve.",
      "Scène 1 : Le pêcheur prépare sa pirogue.",
      "Scène 2 : Il rame jusqu’au milieu du fleuve.",
      "Scene 3: Un grand poisson saute près de lui.",
      "Scène 4 : Il lance son filet.",
      "Scène 5 : Il revient au village avec le poisson.",
      "Scène 6 : Les enfants l’accueillent en chantant.",
      "MUSIQUE : tambours doux.",
    ].join("\n");
    const a = segmentScenePrompt(script, 0, 2);
    const b = segmentScenePrompt(script, 1, 2);
    expect(a.sceneNumbers).toEqual([1, 2, 3]);
    expect(b.sceneNumbers).toEqual([4, 5, 6]);
    expect(a.prompt).toContain("Scène 1 :");
    expect(a.prompt).toContain("Scene 3:");
    expect(a.prompt).not.toContain("Scène 4 :");
    expect(b.prompt).toContain("Scène 6 :");
    expect(b.prompt).not.toContain("Scène 1 :");
    for (const part of [a, b]) {
      expect(part.prompt).toContain("Style dessin animé, village au bord du fleuve.");
      expect(part.prompt).toContain("MUSIQUE : tambours doux.");
    }
  });

  it("liste numérotée « 1. … » répartie sur les segments", () => {
    const script = "1. Le chat dort.\n2. Le chat se réveille.\n3. Le chat mange.\n4. Le chat sort.";
    expect(segmentScenePrompt(script, 0, 2).sceneNumbers).toEqual([1, 2]);
    expect(segmentScenePrompt(script, 1, 2).sceneNumbers).toEqual([3, 4]);
    expect(segmentScenePrompt(script, 1, 2).prompt).not.toContain("Le chat dort");
  });

  it("description continue sans scènes : prompt inchangé pour chaque segment", () => {
    const single = "Un lever de soleil sur la mer, puis une barque passe lentement, ensuite les mouettes s’envolent.";
    expect(parseMultiSceneScript(single)).toBeNull();
    for (let index = 0; index < 3; index += 1) {
      expect(segmentScenePrompt(single, index, 3)).toEqual({ prompt: single, partitioned: false, sceneNumbers: [] });
    }
    expect(segmentScenePrompt(EPISODE_7, 0, 1).prompt).toBe(EPISODE_7);
  });

  it("moins de scènes que de segments : on garde le prompt complet", () => {
    const two = "INTRODUCTION : A.\nFIN : B.";
    expect(segmentScenePrompt(two, 0, 3).partitioned).toBe(false);
    expect(segmentScenePrompt(two, 0, 3).prompt).toBe(two);
  });

  it("un prompt découpé n’ajoute pas la consigne de fenêtre temporelle sur la description entière", () => {
    const part = segmentScenePrompt(EPISODE_7, 1, 3);
    const text = segmentContinuityPrompt(part.prompt, 1, 3, { segmentSeconds: [15, 15, 15], scenesPartitioned: true });
    expect(text).not.toContain("This part covers seconds");
    expect(text).toContain("part 2 of 3");
    expect(segmentContinuityPrompt("Une scène", 1, 3, { segmentSeconds: [15, 15, 15] })).toContain("This part covers seconds 15 to 30");
  });
});
