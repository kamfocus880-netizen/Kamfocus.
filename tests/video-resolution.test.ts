import { afterEach, describe, expect, it } from "vitest";
import { ENV } from "../server/_core/env";
import { DEFAULT_VIDEO_RESOLUTION, parseVideoResolution, VIDEO_RESOLUTION, VIDEO_RESOLUTION_SIZE } from "../shared/video-duration";
import { isResolutionFailure, isSafetyOrContentFailure, preferredVideoResolution, resolutionRetryTarget, shouldFallbackTo720p } from "../server/services/video-resolution";

const original = ENV.videoResolution;
const originalAllow720p = ENV.allow720pFallback;

afterEach(() => {
  ENV.videoResolution = original;
  ENV.allow720pFallback = originalAllow720p;
});

describe("résolution vidéo configurée (KAM_FOCUS_VIDEO_RESOLUTION)", () => {
  it("vaut 360p par défaut, y compris pour une valeur vide ou inconnue", () => {
    expect(VIDEO_RESOLUTION).toBe("360p");
    expect(DEFAULT_VIDEO_RESOLUTION).toBe("360p");
    expect(parseVideoResolution("")).toBe("360p");
    expect(parseVideoResolution("1080p")).toBe("360p");
    expect(parseVideoResolution("4k")).toBe("360p");
    expect(parseVideoResolution(undefined)).toBe("360p");
    ENV.videoResolution = "";
    expect(preferredVideoResolution()).toBe("360p");
  });

  it("KAM_FOCUS_VIDEO_RESOLUTION=720p force le 720p (sans essayer le 360p)", () => {
    ENV.videoResolution = "720p";
    expect(preferredVideoResolution()).toBe("720p");
    ENV.videoResolution = " 720P ";
    expect(preferredVideoResolution()).toBe("720p");
    expect(shouldFallbackTo720p("720p", false, { resolutionRejected: true })).toBe(false);
  });

  it("les dimensions d’assemblage suivent la résolution retenue", () => {
    expect(VIDEO_RESOLUTION_SIZE["360p"]).toEqual({ width: 640, height: 360 });
    expect(VIDEO_RESOLUTION_SIZE["720p"]).toEqual({ width: 1280, height: 720 });
  });
});

describe("repli 360p → 720p uniquement pour un échec de résolution", () => {
  it("détecte un refus de création lié à la résolution", () => {
    expect(isResolutionFailure({
      status: 400,
      body: JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "Invalid value for field resolution: 360p" } }),
    })).toBe(true);
    expect(isResolutionFailure({
      status: 400,
      body: "resolution 360p is not supported",
    })).toBe(true);
    expect(isResolutionFailure({
      codes: ["INVALID_ARGUMENT"],
      message: "Unsupported resolution \"360p\"",
    })).toBe(true);
    expect(isResolutionFailure({
      codes: ["FAILED_PRECONDITION"],
      message: "Output resolution 360p is not available for this task",
    })).toBe(true);
  });

  it("ne replie pas sur un argument invalide générique, un quota, ou une erreur temporaire", () => {
    expect(isResolutionFailure({ status: 400, body: JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "duration must be between 3 and 15" } }) })).toBe(false);
    expect(isResolutionFailure({ codes: ["INVALID_ARGUMENT"] })).toBe(false);
    expect(isResolutionFailure({ status: 400, body: "" })).toBe(false);
    expect(isResolutionFailure({ status: 429, body: "quota" })).toBe(false);
    expect(isResolutionFailure({ status: 500, message: "INTERNAL" })).toBe(false);
    expect(isResolutionFailure({ codes: ["UNAVAILABLE"] })).toBe(false);
  });

  it("ne replie jamais après un échec de sécurité ou de contenu", () => {
    expect(isSafetyOrContentFailure("PROHIBITED_CONTENT")).toBe(true);
    expect(isResolutionFailure({
      status: 400,
      body: JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "Request blocked by SAFETY policy; resolution 360p" } }),
    })).toBe(false);
    expect(shouldFallbackTo720p("360p", false, {
      status: 400,
      body: "SAFETY: prompt blocked",
    })).toBe(false);
  });

  it("n’autorise qu’un seul repli, depuis le 360p uniquement (repli 720p activé explicitement)", () => {
    ENV.allow720pFallback = "true";
    expect(shouldFallbackTo720p("360p", false, { resolutionRejected: true })).toBe(true);
    expect(shouldFallbackTo720p("360p", true, { resolutionRejected: true })).toBe(false);
    expect(shouldFallbackTo720p("720p", false, { resolutionRejected: true })).toBe(false);
  });
});

describe("tarif v4 : pas de repli 720p sans KAM_FOCUS_ALLOW_720P_FALLBACK=true", () => {
  it("par défaut, un refus de résolution 360p est retenté une seule fois en 360p", () => {
    ENV.allow720pFallback = "";
    expect(resolutionRetryTarget("360p", false, { resolutionRejected: true })).toBe("360p");
    expect(resolutionRetryTarget("360p", true, { resolutionRejected: true })).toBeNull();
    expect(shouldFallbackTo720p("360p", false, { resolutionRejected: true })).toBe(false);
  });

  it("KAM_FOCUS_ALLOW_720P_FALLBACK=true autorise l’unique repli en 720p", () => {
    ENV.allow720pFallback = "true";
    expect(resolutionRetryTarget("360p", false, { resolutionRejected: true })).toBe("720p");
    expect(shouldFallbackTo720p("360p", false, { resolutionRejected: true })).toBe(true);
    ENV.allow720pFallback = "1";
    expect(resolutionRetryTarget("360p", false, { resolutionRejected: true })).toBe("360p");
  });

  it("aucune nouvelle tentative de résolution pour un échec de sécurité ou générique", () => {
    ENV.allow720pFallback = "true";
    expect(resolutionRetryTarget("360p", false, { status: 400, body: "SAFETY: prompt blocked" })).toBeNull();
    expect(resolutionRetryTarget("360p", false, { codes: ["INVALID_ARGUMENT"] })).toBeNull();
    expect(resolutionRetryTarget("720p", false, { resolutionRejected: true })).toBeNull();
  });
});
