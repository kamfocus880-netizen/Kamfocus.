import { beforeEach, describe, expect, it, vi } from "vitest";
import { editImageWithFallback, generateImageWithFallback } from "../server/services/media-providers";

const mocks = vi.hoisted(() => ({
  env: { huggingFaceToken: "hf_test_only", huggingFaceImageModel: "", huggingFaceEditModel: "", huggingFaceProvider: "", geminiApiKey: "gem_test_only" },
}));
vi.mock("../server/_core/env", () => ({ ENV: mocks.env }));

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("synthetic-result")]);
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const mapping = json.bind(null, { inferenceProviderMapping: { "fal-ai": { status: "live", providerId: "fal-ai/flux/schnell", task: "text-to-image" } } });
const geminiOk = () => json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: png.toString("base64") } }] } }] });
const image = { data: Buffer.from("synthetic-image-bytes"), contentType: "image/jpeg" as const };

beforeEach(() => {
  vi.unstubAllGlobals();
  delete process.env.GEMINI_IMAGE_FALLBACK_DAILY_CAP;
  Object.assign(mocks.env, { huggingFaceToken: "hf_test_only", huggingFaceImageModel: "", geminiApiKey: "gem_test_only" });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("Photos : bascule sur Gemini quand Hugging Face échoue", () => {
  it("utilise Hugging Face sans appeler Gemini quand tout va bien", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(mapping())
      .mockResolvedValueOnce(json({ images: [{ url: "data:image/png;base64," + png.toString("base64") }] }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await generateImageWithFallback("Un lion");
    expect(result.usage).toMatchObject({ provider: "huggingface" });
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("generativelanguage"))).toBe(false);
  });

  it("bascule sur Gemini quand les crédits Hugging Face sont épuisés (402)", async () => {
    mocks.env.huggingFaceImageModel = "org/credits-out";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(mapping())
      .mockResolvedValueOnce(new Response("nope", { status: 402 }))
      .mockResolvedValueOnce(geminiOk());
    vi.stubGlobal("fetch", fetchMock);
    const result = await generateImageWithFallback("Un lion", "16:9");
    expect(result.data).toEqual(png);
    expect(result.contentType).toBe("image/png");
    expect(result.usage).toMatchObject({ provider: "google-gemini", model: "gemini-3.1-flash-lite-image" });
    const [url, init] = fetchMock.mock.calls[2];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite-image:generateContent");
    expect(init.headers["x-goog-api-key"]).toBe("gem_test_only");
    expect(JSON.parse(init.body)).toMatchObject({ generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9" } } });
  });

  it("essaie le second modèle Gemini si le premier échoue", async () => {
    mocks.env.huggingFaceToken = "";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("down", { status: 503 }))
      .mockResolvedValueOnce(geminiOk());
    vi.stubGlobal("fetch", fetchMock);
    const result = await generateImageWithFallback("Un lion");
    expect(result.usage).toMatchObject({ model: "gemini-2.5-flash-image" });
  });

  it("renvoie l’erreur Hugging Face quand Gemini échoue aussi, et ne rappelle pas Gemini après un refus de sécurité", async () => {
    mocks.env.huggingFaceImageModel = "org/credits-out-2";
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(mapping())
      .mockResolvedValueOnce(new Response("nope", { status: 402 }))
      .mockResolvedValue(new Response("down", { status: 500 })));
    await expect(generateImageWithFallback("Un lion")).rejects.toThrow(/crédits gratuits/);

    mocks.env.huggingFaceToken = "";
    const blocked = vi.fn().mockResolvedValue(json({ promptFeedback: { blockReason: "SAFETY" } }));
    vi.stubGlobal("fetch", blocked);
    await expect(generateImageWithFallback("x")).rejects.toThrow(/sécurité/);
    expect(blocked).toHaveBeenCalledTimes(1);
  });

  it("ne bascule pas sans clé Gemini ou quand le plafond quotidien est à 0", async () => {
    mocks.env.huggingFaceToken = "";
    mocks.env.geminiApiKey = "";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(generateImageWithFallback("x")).rejects.toThrow(/HF_TOKEN/);
    mocks.env.geminiApiKey = "gem_test_only";
    process.env.GEMINI_IMAGE_FALLBACK_DAILY_CAP = "0";
    await expect(generateImageWithFallback("x")).rejects.toThrow(/HF_TOKEN/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("retouche avec Gemini en envoyant la photo en pièce jointe quand Hugging Face échoue", async () => {
    mocks.env.huggingFaceImageModel = "";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ inferenceProviderMapping: { "fal-ai": { status: "live", providerId: "fal-ai/flux-kontext/dev", task: "image-to-image" } } }))
      .mockResolvedValueOnce(new Response("nope", { status: 429 }))
      .mockResolvedValueOnce(geminiOk());
    vi.stubGlobal("fetch", fetchMock);
    const result = await editImageWithFallback("enhance", image, "Améliorer la photo.");
    expect(result.usage).toMatchObject({ provider: "google-gemini" });
    const body = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(body.contents[0].parts[0]).toEqual({ text: "Améliorer la photo." });
    expect(body.contents[0].parts[1].inlineData).toEqual({ mimeType: "image/jpeg", data: image.data.toString("base64") });
    expect(body.generationConfig.imageConfig).toBeUndefined();
  });
});
