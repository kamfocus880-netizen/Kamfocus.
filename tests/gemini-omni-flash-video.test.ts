import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../server/_core/env";
import { minimumVideoDurationForSource } from "../shared/video-source";
import { DEFAULT_VIDEO_DURATION_SECONDS } from "../shared/video-duration";
import {
  GEMINI_OMNI_FLASH_MODEL,
  classifyInteractionFailure,
  googleGeneratedFileId,
  pollGeminiOmniFlashVideo,
  startGeminiOmniFlashVideo,
} from "../server/services/media-providers";
import { geminiRetryDelayMs, geminiWaitStartedAt, refundPendingMessage } from "../server/services/video-job-policy";

const originalKey = ENV.geminiApiKey;
type MockFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const interaction = (body: Record<string, unknown>) => json({ id: "v1_abc", ...body });
const videoStep = (content: Record<string, unknown>) => [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", ...content }] }];

beforeEach(() => { ENV.geminiApiKey = "unit-test-key-never-sent-to-network"; });
afterEach(() => vi.unstubAllGlobals());
afterAll(() => { ENV.geminiApiKey = originalKey; });

describe("Gemini Omni Flash — fichiers Google (URI officielles)", () => {
  it.each([
    "files/abc123",
    "files/abc123:download",
    "files/abc123:download?alt=media",
    "https://generativelanguage.googleapis.com/v1beta/files/abc123",
    "https://generativelanguage.googleapis.com/v1beta/files/abc123:download",
    "https://generativelanguage.googleapis.com/v1beta/files/abc123:download?alt=media",
  ])("accepte %s", (uri) => {
    expect(googleGeneratedFileId(uri)).toBe("abc123");
  });

  it.each([
    "https://attacker.example/v1beta/files/abc123:download?alt=media",
    "https://generativelanguage.googleapis.com/v1beta/files/abc123:download?alt=media&key=secret",
    "https://generativelanguage.googleapis.com/v1beta/files/abc123#frag",
    "https://generativelanguage.googleapis.com:8443/v1beta/files/abc123",
    "https://generativelanguage.googleapis.com/v1beta/models/abc123",
    "http://generativelanguage.googleapis.com/v1beta/files/abc123",
    "files/../abc",
  ])("refuse %s", (uri) => {
    expect(() => googleGeneratedFileId(uri)).toThrow();
  });

  it("conserve l’URI renvoyée à la création, normalisée en files/{id}", async () => {
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({
      id: "v1_created",
      status: "in_progress",
      steps: videoStep({ uri: "https://generativelanguage.googleapis.com/v1beta/files/gen42:download?alt=media" }),
    })));
    await expect(startGeminiOmniFlashVideo("Une scène")).resolves.toEqual({ interactionId: "v1_created", videoUri: "files/gen42" });
  });

  it("ignore une URI de création invalide au lieu d’échouer", async () => {
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({ id: "v1_created", steps: videoStep({ uri: "https://evil.example/x.mp4" }) })));
    await expect(startGeminiOmniFlashVideo("Une scène")).resolves.toEqual({ interactionId: "v1_created", videoUri: null });
  });
});

describe("Gemini Omni Flash — durée et clip source", () => {
  it("utilise la durée par défaut de l’application (8 s) et le modèle gemini-omni-1.2-flash", async () => {
    const fetchMock = vi.fn<MockFetch>(async () => json({ id: "v1_default" }));
    vi.stubGlobal("fetch", fetchMock);
    await startGeminiOmniFlashVideo("Une scène");
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(DEFAULT_VIDEO_DURATION_SECONDS).toBe(8);
    expect(body.model).toBe("gemini-omni-1.2-flash");
    expect(GEMINI_OMNI_FLASH_MODEL).toBe("gemini-omni-1.2-flash");
    expect(body.response_format.duration).toBe("8s");
  });

  it.each([
    [0.5, 8], [7.9, 8], [8, 8], [8.1, 10], [10, 10], [11.2, 12], [12.01, 15], [15, 15],
  ])("durée minimale pour un clip de %s s = %s s", (clip, expected) => {
    expect(minimumVideoDurationForSource(clip)).toBe(expected);
  });

  it("n’offre aucune durée pour un clip invalide ou plus long que 15 s", () => {
    for (const value of [0, -1, NaN, Infinity, 15.5, 20]) expect(minimumVideoDurationForSource(value)).toBeNull();
  });

  it("refuse avant tout appel réseau une durée plus courte que le clip à modifier", async () => {
    const fetchMock = vi.fn<MockFetch>();
    vi.stubGlobal("fetch", fetchMock);
    const image = { data: Buffer.from("img"), contentType: "image/jpeg" as const };
    const clip = { data: Buffer.from("vid"), contentType: "video/mp4" as const, durationSeconds: 12 };
    await expect(startGeminiOmniFlashVideo("Ajouter", "720p", [image], clip, 8)).rejects.toThrow("plus courte");
    await expect(startGeminiOmniFlashVideo("Ajouter", "720p", [image], clip, 10)).rejects.toThrow("plus courte");
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(json({ id: "v1_ok" }));
    await expect(startGeminiOmniFlashVideo("Ajouter", "720p", [image], clip, 12)).resolves.toMatchObject({ interactionId: "v1_ok" });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).response_format.duration).toBe("12s");
  });
});

describe("Gemini Omni Flash — suivi de l’interaction", () => {
  it.each(["in_progress", "queued"])("continue d’attendre quand le statut est %s", async (status) => {
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => interaction({ status })));
    await expect(pollGeminiOmniFlashVideo("v1_abc")).resolves.toEqual({ done: false });
  });

  it("préfère les données en ligne à l’URI et n’appelle pas l’API Files", async () => {
    const bytes = Buffer.from("inline-video");
    const fetchMock = vi.fn<MockFetch>(async () => interaction({
      status: "completed",
      steps: videoStep({ data: bytes.toString("base64"), uri: "files/ignored" }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(pollGeminiOmniFlashVideo("v1_abc")).resolves.toEqual({ done: true, video: { data: bytes, contentType: "video/mp4" } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("télécharge via l’URI officielle complète (:download?alt=media)", async () => {
    const fetchMock = vi.fn<MockFetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/interactions/v1_abc")) {
        return interaction({ status: "completed", steps: videoStep({ uri: "https://generativelanguage.googleapis.com/v1beta/files/gen42:download?alt=media" }) });
      }
      if (url.endsWith("/files/gen42")) return json({ state: "ACTIVE" });
      if (url.endsWith("/files/gen42:download?alt=media")) return new Response(Buffer.from("file-bytes"), { headers: { "content-type": "video/mp4" } });
      throw new Error(`Unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(pollGeminiOmniFlashVideo("v1_abc")).resolves.toMatchObject({ done: true, video: { data: Buffer.from("file-bytes") } });
  });

  it("se rabat sur l’URI mémorisée à la création quand la lecture ne renvoie ni données ni URI", async () => {
    const fetchMock = vi.fn<MockFetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/interactions/v1_abc")) return interaction({ status: "completed", steps: [{ type: "model_output", content: [] }] });
      if (url.endsWith("/files/gen42")) return json({ state: "ACTIVE" });
      if (url.endsWith(":download?alt=media")) return new Response(Buffer.from("from-creation-uri"), { headers: { "content-type": "video/mp4" } });
      throw new Error(`Unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(pollGeminiOmniFlashVideo("v1_abc", { creationUri: "files/gen42" })).resolves.toMatchObject({ done: true, video: { data: Buffer.from("from-creation-uri") } });
    await expect(pollGeminiOmniFlashVideo("v1_abc")).resolves.toMatchObject({ done: true, error: expect.stringContaining("sans fournir de vidéo") });
  });

  it("accepte un résultat « incomplete » seulement s’il contient une vidéo", async () => {
    const bytes = Buffer.from("partial-but-present");
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => interaction({ status: "incomplete", steps: videoStep({ data: bytes.toString("base64") }) })));
    await expect(pollGeminiOmniFlashVideo("v1_abc")).resolves.toMatchObject({ done: true, video: { data: bytes } });
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => interaction({ status: "incomplete", steps: [] })));
    await expect(pollGeminiOmniFlashVideo("v1_abc")).resolves.toMatchObject({ done: true, error: expect.stringContaining("incomplet") });
  });

  it("lit les erreurs d’une interaction échouée : quota => retry quota", async () => {
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => interaction({ status: "failed", errors: [{ code: "RESOURCE_EXHAUSTED", message: "private provider text" }] })));
    const result = await pollGeminiOmniFlashVideo("v1_abc");
    expect(result).toMatchObject({ done: true, retry: "quota", error: expect.stringContaining("RESOURCE_EXHAUSTED") });
    expect(JSON.stringify(result)).not.toContain("private provider text");
  });

  it("erreur temporaire => retry transient ; erreur définitive ou annulation => pas de retry", async () => {
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => interaction({ status: "failed", errors: [{ status: "UNAVAILABLE" }] })));
    await expect(pollGeminiOmniFlashVideo("v1_abc")).resolves.toMatchObject({ done: true, retry: "transient" });
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => interaction({ status: "failed", errors: [{ code: "INVALID_ARGUMENT" }] })));
    const permanent = await pollGeminiOmniFlashVideo("v1_abc");
    expect(permanent).toMatchObject({ done: true, error: expect.stringContaining("INVALID_ARGUMENT") });
    expect(permanent).not.toHaveProperty("retry");
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => interaction({ status: "failed" })));
    expect(await pollGeminiOmniFlashVideo("v1_abc")).not.toHaveProperty("retry");
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => interaction({ status: "cancelled" })));
    expect(await pollGeminiOmniFlashVideo("v1_abc")).toMatchObject({ done: true, error: expect.stringContaining("annulée") });
  });

  it("classifie les formes d’erreurs possibles sans exposer le texte du fournisseur", () => {
    expect(classifyInteractionFailure({ errors: ["rate_limit_exceeded"] }).retry).toBe("quota");
    expect(classifyInteractionFailure({ errors: [{ code: 429 }] }).retry).toBe("quota");
    expect(classifyInteractionFailure({ errors: [{ code: "DEADLINE_EXCEEDED" }] }).retry).toBe("transient");
    expect(classifyInteractionFailure({ error: { status: "INTERNAL" } }).retry).toBe("transient");
    expect(classifyInteractionFailure({ errors: [{ code: "PERMISSION_DENIED" }] })).toEqual({ retry: null, codes: ["PERMISSION_DENIED"], resolutionRejected: false, safety: false });
    expect(classifyInteractionFailure({})).toEqual({ retry: null, codes: [], resolutionRejected: false, safety: false });
  });
});

describe("politique de reprise des vidéos", () => {
  it("attend plus longtemps pour un quota que pour une erreur temporaire, avec plafond", () => {
    expect(geminiRetryDelayMs("quota", 0)).toBe(60_000);
    expect(geminiRetryDelayMs("quota", 10)).toBe(10 * 60_000);
    expect(geminiRetryDelayMs("transient", 0)).toBe(5_000);
    expect(geminiRetryDelayMs("transient", 10)).toBe(2 * 60_000);
    expect(geminiRetryDelayMs("transient", 0, 90_000)).toBe(90_000);
  });

  it("mesure le délai depuis le démarrage de l’interaction courante", () => {
    const created = new Date("2026-12-03T10:00:00Z");
    expect(geminiWaitStartedAt(created, "2026-12-03T10:40:00Z")).toBe(Date.parse("2026-12-03T10:40:00Z"));
    expect(geminiWaitStartedAt(created, "n’importe quoi")).toBe(created.getTime());
    expect(geminiWaitStartedAt(created, undefined)).toBe(created.getTime());
  });

  it("reconnaît le marqueur de remboursement en attente", () => {
    expect(refundPendingMessage("__refund_pending__:Échec Google")).toBe("Échec Google");
    expect(refundPendingMessage("Échec Google")).toBeNull();
    expect(refundPendingMessage(null)).toBeNull();
  });
});
