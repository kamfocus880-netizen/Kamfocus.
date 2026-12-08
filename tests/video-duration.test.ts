import { describe, expect, it } from "vitest";
import {
  DEFAULT_VIDEO_DURATION_SECONDS,
  VIDEO_DURATION_OPTIONS,
  videoDurationSchema,
} from "../shared/video-duration";

describe("choix de la durée vidéo", () => {
  it("propose des durées de 8 secondes ou plus et sélectionne 8 secondes par défaut", () => {
    expect(VIDEO_DURATION_OPTIONS).toEqual([8, 10, 12, 15]);
    expect(DEFAULT_VIDEO_DURATION_SECONDS).toBe(8);
  });

  it.each(VIDEO_DURATION_OPTIONS)("accepte %s secondes", (duration) => {
    expect(videoDurationSchema.parse(duration)).toBe(duration);
  });

  it.each([3, 7, 9, 11, 16, 8.5, "8"])("refuse une durée non proposée (%s)", (duration) => {
    expect(videoDurationSchema.safeParse(duration).success).toBe(false);
  });
});
