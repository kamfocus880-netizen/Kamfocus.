import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { VIDEO_DIALOGUE_INSTRUCTION, VIDEO_DIALOGUE_NOTICE, videoPromptWithOriginalDialogue } from "../shared/video-dialogue";
import { videoPromptWithReferences } from "../shared/video-inspiration";

describe("Paroles vidéo dans la langue saisie", () => {
  it.each([
    'Rikole dit : "kef inti afe khabar chunu".',
    'Paroles : « السلام عليكم »',
    'Dialogue : "Bonjour, comment allez-vous ?"',
    '  Dialogue : "kef  inti\nafe khabar chunu".  ',
    "La caméra traverse un jardin. Aucun dialogue.",
  ])("conserve intégralement le texte utilisateur : %s", (prompt) => {
    expect(videoPromptWithOriginalDialogue(prompt)).toBe(`${prompt}\n\n${VIDEO_DIALOGUE_INSTRUCTION}`);
  });

  it("conserve aussi le script lorsque la consigne de références est ajoutée", () => {
    const prompt = 'Rikole dit : "kef inti afe khabar chunu".';
    const withReferences = videoPromptWithReferences(prompt, 6);
    const result = videoPromptWithOriginalDialogue(withReferences);
    expect(result.startsWith(prompt + "\n\n")).toBe(true);
    expect(result).toContain("6 attached image(s)");
    expect(result).toContain("never merge, swap or invent identities");
    expect(result).toContain("Temporal motion instructions");
    expect(result.endsWith(VIDEO_DIALOGUE_INSTRUCTION)).toBe(true);
  });

  it("ne transforme pas la description ou la consigne en paroles et n’impose pas le français", () => {
    expect(VIDEO_DIALOGUE_INSTRUCTION).toContain("Ne pas traduire, reformuler, corriger, compléter ni remplacer");
    expect(VIDEO_DIALOGUE_INSTRUCTION).toContain("transcription d’origine");
    expect(VIDEO_DIALOGUE_INSTRUCTION).toContain("sans imposer le français");
    expect(VIDEO_DIALOGUE_INSTRUCTION).toContain("uniquement aux paroles fournies");
    expect(VIDEO_DIALOGUE_INSTRUCTION).toContain("ne pas lire à voix haute les descriptions de scène ni cette consigne");
  });

  it("affiche une note vidéo compacte sans promettre l’exactitude de la prononciation", () => {
    const screen = readFileSync("components/creation-studio.tsx", "utf8");
    // Owner request (2026-12-08): the "Paroles …" note is hidden from the creation screen.
    expect(screen).not.toContain('{mode === "video" ? <InlineNotice>{VIDEO_DIALOGUE_NOTICE}</InlineNotice> : null}');
    expect(screen).toContain("Paroles exactes entre guillemets");
    expect(VIDEO_DIALOGUE_NOTICE.length).toBeLessThan(100);
    expect(VIDEO_DIALOGUE_NOTICE).toContain("aucune traduction ni reformulation demandée");
    expect(VIDEO_DIALOGUE_NOTICE).toContain("Prononciation non garantie");
  });
});
