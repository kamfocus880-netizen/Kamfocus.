import { beforeEach, describe, expect, it, vi } from "vitest";
import { editFreeAiImage } from "../server/services/media-providers";
const mocks = vi.hoisted(() => ({ env: { freeAiApiKey: "test-only-freeai-key", geminiApiKey: "must-not-be-used" } }));
vi.mock("../server/_core/env", () => ({ ENV: mocks.env }));

const image = { data: Buffer.from("synthetic-image-bytes"), contentType: "image/jpeg" as const };
const output = Buffer.from("synthetic-result-image");
function mockSuccess() {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ image_url: "https://cdn.free.ai/result.png", free_ai_usage: { tokens_charged: 4_000 } }), { headers: { "content-type": "application/json" } }))
    .mockResolvedValueOnce(new Response(output, { headers: { "content-type": "image/png" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => { vi.unstubAllGlobals(); mocks.env.freeAiApiKey = "test-only-freeai-key"; });

describe("Retouche et amélioration Free.ai", () => {
  it("envoie une seule planche image et une consigne de fusion par multipart Free.ai", async () => {
    const fetchMock = mockSuccess();
    const result = await editFreeAiImage("merge", image, "Rassembler les sujets dans un parc.");
    expect(result.data).toEqual(output);
    expect(result.contentType).toBe("image/png");
    expect(result.usage).toMatchObject({ tokens_charged: 4_000 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.free.ai/v1/image/edit/");
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ Authorization: "Bearer test-only-freeai-key" });
    const form = fetchMock.mock.calls[0][1].body as FormData;
    expect(form.get("prompt")).toBe("Rassembler les sujets dans un parc.");
    expect((form.get("image") as File).type).toBe("image/jpeg");
    expect(form.get("model")).toBeNull();
    expect(JSON.stringify([...form.entries()])).not.toContain("gemini");
  });

  it("utilise la route d’amélioration documentée avec une image, sans champ prompt/modèle", async () => {
    const fetchMock = mockSuccess();
    const result = await editFreeAiImage("enhance", image, "ignored");
    expect(result.data).toEqual(output);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.free.ai/v1/image/enhance/");
    const form = fetchMock.mock.calls[0][1].body as FormData;
    expect(form.has("image")).toBe(true);
    expect(form.has("prompt")).toBe(false);
    expect(form.has("model")).toBe(false);
  });

  it("refuse une photo trop volumineuse ou un résultat d’URL non sécurisé avant le deuxième téléchargement", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(editFreeAiImage("merge", { ...image, data: Buffer.alloc(10 * 1024 * 1024 + 1) }, "Prompt")).rejects.toThrow("limites");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
