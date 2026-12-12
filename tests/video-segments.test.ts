import { describe, expect, it } from "vitest";
import { isValidSegmentPlan, planVideoSegments, segmentContinuityPrompt, shouldAttachContinuityFrame } from "../shared/video-segments";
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

  it("n’attache la dernière image avec des références que jusqu’à 10 s", () => {
    expect(shouldAttachContinuityFrame(15, 0)).toBe(true);
    expect(shouldAttachContinuityFrame(15, 1)).toBe(false);
    expect(shouldAttachContinuityFrame(10, 1)).toBe(true);
    expect(shouldAttachContinuityFrame(12, 2)).toBe(false);
    expect(shouldAttachContinuityFrame(8, 1)).toBe(true);
    expect(shouldAttachContinuityFrame(2, 0)).toBe(false);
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
    expect(segmentContinuityPrompt("Une scène", 2, 3)).toContain("final part");
  });
});
