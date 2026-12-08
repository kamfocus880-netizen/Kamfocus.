import { describe, expect, it } from "vitest";
import { VIDEO_SOURCE_MAX_BYTES, VIDEO_SOURCE_MAX_SECONDS, VIDEO_SOURCE_NOTICE, videoPromptWithSource, videoSourceInputSchema } from "../shared/video-source";
import { videoPromptWithOriginalDialogue } from "../shared/video-dialogue";

describe("Contrat et prompt de vidéo source", () => {
  it("borne le transport et rejette URL, clé, durée ou champs client non autorisés", () => {
    expect(VIDEO_SOURCE_MAX_BYTES).toBe(8 * 1024 * 1024);
    expect(VIDEO_SOURCE_MAX_SECONDS).toBe(15);
    expect(VIDEO_SOURCE_NOTICE).toContain("Photo = apparence");
    expect(VIDEO_SOURCE_NOTICE).toContain("Visage/synchronisation non garantis");
    const input = { contentType: "video/mp4", dataBase64: "AAAA" };
    expect(videoSourceInputSchema.parse(input)).toEqual(input);
    for (const extra of [{ uri: "file:///private.mp4" }, { url: "https://attacker.example/video.mp4" }, { key: "other-job" }, { durationSeconds: 1 }]) {
      expect(videoSourceInputSchema.safeParse({ ...input, ...extra }).success).toBe(false);
    }
    expect(videoSourceInputSchema.safeParse({ ...input, contentType: "image/jpeg" }).success).toBe(false);
    expect(videoSourceInputSchema.safeParse({ ...input, dataBase64: "A".repeat(Math.ceil(VIDEO_SOURCE_MAX_BYTES / 3) * 4 + 1) }).success).toBe(false);
  });

  it("conserve la description et les paroles tout en demandant la modification de la vidéo fournie", () => {
    const prompt = ' Le personnage entre à droite et dit "kef inti afe khabar chunu". ';
    const result = videoPromptWithOriginalDialogue(videoPromptWithSource(prompt, 6));
    expect(result.startsWith(prompt + "\n\n")).toBe(true);
    expect(result).toContain('"kef inti afe khabar chunu"');
    expect(result).toContain("Source-video edit instructions");
    expect(result).toContain("first reference image as the primary character identity anchor");
    expect(result).toContain("6 attached image(s)");
    expect(result).toContain("master temporal reference");
    expect(result).toContain("face geometry, eye spacing");
    expect(result).toContain("Avoid lag, jitter, temporal drift");
    expect(result).toContain("Do not retime, loop, extend");
    expect(result).not.toMatch(/<VIDEO_REF|<IMAGE_REF|<FIRST_FRAME/);
  });
});
