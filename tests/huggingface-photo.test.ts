import { beforeEach, describe, expect, it, vi } from "vitest";
import { editHuggingFaceImage, generateHuggingFaceImage } from "../server/services/media-providers";

const mocks = vi.hoisted(() => ({
  env: { huggingFaceToken: "hf_test_only", huggingFaceImageModel: "", huggingFaceEditModel: "", huggingFaceProvider: "", geminiApiKey: "must-not-be-used" },
}));
vi.mock("../server/_core/env", () => ({ ENV: mocks.env }));

const image = { data: Buffer.from("synthetic-image-bytes"), contentType: "image/jpeg" as const };
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("synthetic-result")]);
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const mapping = (value: unknown) => json({ inferenceProviderMapping: value });

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Object.assign(mocks.env, { huggingFaceToken: "hf_test_only", huggingFaceImageModel: "", huggingFaceEditModel: "", huggingFaceProvider: "" });
});

describe("Photos Hugging Face", () => {
  it("génère une image via fal-ai (file d’attente du routeur) et télécharge le résultat", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(mapping({ "fal-ai": { status: "live", providerId: "fal-ai/flux/schnell", task: "text-to-image" } }))
      .mockResolvedValueOnce(json({ request_id: "r1", status: "IN_QUEUE", response_url: "https://queue.fal.run/fal-ai/flux/requests/r1" }))
      .mockResolvedValueOnce(json({ status: "COMPLETED" }))
      .mockResolvedValueOnce(json({ images: [{ url: "https://v3.fal.media/files/out.png" }] }))
      .mockResolvedValueOnce(new Response(png, { headers: { "content-type": "image/png" } }));
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const promise = generateHuggingFaceImage("Un lion", "16:9");
    await vi.runAllTimersAsync();
    const result = await promise;
    expect(result.data).toEqual(png);
    expect(result.contentType).toBe("image/png");
    expect(result.usage).toMatchObject({ provider: "huggingface", model: "black-forest-labs/FLUX.1-schnell", via: "fal-ai" });
    expect(fetchMock.mock.calls[1][0]).toBe("https://router.huggingface.co/fal-ai/fal-ai/flux/schnell?_subdomain=queue");
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer hf_test_only");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ prompt: "Un lion", image_size: "landscape_16_9" });
    expect(fetchMock.mock.calls[2][0]).toBe("https://router.huggingface.co/fal-ai/fal-ai/flux/requests/r1/status?_subdomain=queue");
  });

  it("utilise hf-inference et retente après un 503 de chargement du modèle", async () => {
    mocks.env.huggingFaceImageModel = "stabilityai/stable-diffusion-3-medium-diffusers";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(mapping({ "hf-inference": { status: "live", providerId: "stabilityai/stable-diffusion-3-medium-diffusers", task: "text-to-image" } }))
      .mockResolvedValueOnce(json({ error: "loading", estimated_time: 1 }, 503))
      .mockResolvedValueOnce(new Response(png, { headers: { "content-type": "image/png" } }));
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const promise = generateHuggingFaceImage("Un lion");
    await vi.runAllTimersAsync();
    const result = await promise;
    expect(result.data).toEqual(png);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toBe("https://router.huggingface.co/hf-inference/models/stabilityai/stable-diffusion-3-medium-diffusers");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ inputs: "Un lion", parameters: { width: 1024, height: 1024 } });
  });

  it("retouche une photo via fal-ai avec l’image en data URL et la consigne", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(mapping({ "fal-ai": { status: "live", providerId: "fal-ai/flux-kontext/dev", task: "image-to-image" } }))
      .mockResolvedValueOnce(json({ images: [{ url: "https://v3.fal.media/files/edit.png" }] }))
      .mockResolvedValueOnce(new Response(png, { headers: { "content-type": "image/png" } }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await editHuggingFaceImage("enhance", image, "Améliorer la photo.");
    expect(result.contentType).toBe("image/png");
    expect(fetchMock.mock.calls[1][0]).toBe("https://router.huggingface.co/fal-ai/fal-ai/flux-kontext/dev?_subdomain=queue");
    const body = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(body.prompt).toBe("Améliorer la photo.");
    expect(body.image_url).toBe(`data:image/jpeg;base64,${image.data.toString("base64")}`);
    expect(JSON.stringify(fetchMock.mock.calls.map((call) => call[1]?.body ?? ""))).not.toContain("gemini");
  });

  it("explique en français un jeton refusé et des crédits épuisés", async () => {
    for (const [status, text] of [[401, "HF_TOKEN"], [402, "crédits gratuits"]] as const) {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(mapping({ "fal-ai": { status: "live", providerId: `fal-ai/x${status}`, task: "text-to-image" } }))
        .mockResolvedValueOnce(new Response("secret-body", { status }));
      vi.stubGlobal("fetch", fetchMock);
      mocks.env.huggingFaceImageModel = `org/model-${status}`;
      await expect(generateHuggingFaceImage("Un lion")).rejects.toThrow(text);
    }
  });

  it("refuse un modèle sans fournisseur compatible et une photo trop volumineuse avant tout appel", async () => {
    mocks.env.huggingFaceImageModel = "org/unsupported";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(mapping({ wavespeed: { status: "live", providerId: "x", task: "text-to-image" } })));
    await expect(generateHuggingFaceImage("Un lion")).rejects.toThrow("HF_IMAGE_MODEL");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(editHuggingFaceImage("merge", { ...image, data: Buffer.alloc(10 * 1024 * 1024 + 1) }, "Prompt")).rejects.toThrow("limites");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("exige HF_TOKEN", async () => {
    mocks.env.huggingFaceToken = "";
    await expect(generateHuggingFaceImage("Un lion")).rejects.toThrow("HF_TOKEN");
  });
});
