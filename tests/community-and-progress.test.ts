import { describe, expect, it } from "vitest";
import { COMMUNITY_REACTIONS, extensionForCommunityMedia, isSafeCommunityLink } from "../shared/community";
import { clampInFlightProgress, estimateGenerationProgress } from "../server/services/generation-progress";

describe("community content contracts", () => {
  it("accepts only credential-free HTTPS links", () => {
    expect(isSafeCommunityLink("https://example.com/news")).toBe(true);
    expect(isSafeCommunityLink("http://example.com")).toBe(false);
    expect(isSafeCommunityLink("javascript:alert(1)")).toBe(false);
    expect(isSafeCommunityLink("https://user:pass@example.com")).toBe(false);
  });

  it("matches photos and video to supported storage types", () => {
    expect(extensionForCommunityMedia("photo", "image/jpeg")).toBe("jpg");
    expect(extensionForCommunityMedia("photo", "image/webp")).toBe("webp");
    expect(extensionForCommunityMedia("photo", "image/heic")).toBeNull();
    expect(extensionForCommunityMedia("video", "video/mp4")).toBe("mp4");
    expect(extensionForCommunityMedia("video", "video/quicktime")).toBeNull();
    expect(COMMUNITY_REACTIONS).toHaveLength(5);
  });
});

describe("generation progress estimate", () => {
  it("advances proportionally but never presents the estimate as completion", () => {
    const options = { startPercent: 10, maxPercent: 90, estimatedDurationMs: 100_000 };
    expect(estimateGenerationProgress(0, options)).toBe(10);
    expect(estimateGenerationProgress(50_000, options)).toBe(50);
    expect(estimateGenerationProgress(200_000, options)).toBe(90);
    expect(clampInFlightProgress(100)).toBe(99);
  });

  it("handles invalid durations and clamps in-flight updates", () => {
    expect(estimateGenerationProgress(500, { startPercent: 15, maxPercent: 85, estimatedDurationMs: 0 })).toBe(15);
    expect(clampInFlightProgress(-2)).toBe(0);
    expect(clampInFlightProgress(72.8)).toBe(72);
  });
});
