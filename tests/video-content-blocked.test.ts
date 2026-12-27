import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../server/_core/env";
import { pollGeminiOmniFlashVideo } from "../server/services/media-providers";
import { classifyJobFailure, userFacingJobFailure } from "../shared/job-failure";

const originalKey = ENV.geminiApiKey;

beforeEach(() => {
  ENV.geminiApiKey = "unit-test-key-never-sent-to-network";
});

afterEach(() => {
  ENV.geminiApiKey = originalKey;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Échec vidéo par filtre de contenu Google (content_blocked)", () => {
  it("enregistre un refus de sécurité explicite quand Google bloque la demande", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      id: "v1_blocked",
      status: "failed",
      errors: [{
        code: "content_blocked",
        message: "Input blocked: The prompt contains sensitive words that violate Google's Generative AI Prohibited Use policy.",
      }],
    }), { status: 200, headers: { "content-type": "application/json" } })));

    const result = await pollGeminiOmniFlashVideo("v1_Chdtestblocked123");
    expect(result).toMatchObject({ done: true });
    const error = (result as { error?: string }).error ?? "";
    expect(error).toContain("règles de sécurité");
    expect((result as { retry?: string }).retry).toBeUndefined();
    expect(classifyJobFailure(error)).toBe("content");
    expect(userFacingJobFailure(error)).toBe("La demande a été refusée par les règles de sécurité du service. Modifiez la description ou les photos.");
  });

  it("garde le message générique pour un échec non lié à la sécurité", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      id: "v1_other",
      status: "failed",
      errors: [{ code: "SOMETHING_ELSE", message: "unexpected" }],
    }), { status: 200, headers: { "content-type": "application/json" } })));
    const result = await pollGeminiOmniFlashVideo("v1_Chdtestother123");
    expect((result as { error?: string }).error).toBe("La génération vidéo Google Gemini Omni Flash a échoué.");
  });
});
