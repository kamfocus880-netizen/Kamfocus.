import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../server/_core/env";
import { VIDEO_DIALOGUE_INSTRUCTION, videoPromptWithOriginalDialogue } from "../shared/video-dialogue";
import { VIDEO_SOURCE_MAX_BYTES, videoPromptWithSource } from "../shared/video-source";
import { videoPromptWithReferences } from "../shared/video-inspiration";
import { VIDEO_DURATION_OPTIONS, type VideoDurationSeconds } from "../shared/video-duration";
import {
  GEMINI_OMNI_FLASH_MODEL,
  LYRIA_MODEL,
  generateLyriaMusic,
  pollGeminiOmniFlashVideo,
  startGeminiOmniFlashVideo,
} from "../server/services/media-providers";

const originalGeminiKey = ENV.geminiApiKey;
const TEST_API_KEY = "unit-test-key-never-sent-to-network";
type MockFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function requestHeaders(init?: RequestInit) {
  return new Headers(init?.headers);
}

describe("Gemini Interactions REST", () => {
  beforeEach(() => {
    ENV.geminiApiKey = TEST_API_KEY;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(() => {
    ENV.geminiApiKey = originalGeminiKey;
  });

  it("démarre une interaction vidéo en arrière-plan avec la résolution la plus basse (360p par défaut), livraison URI et stockage requis", async () => {
    const mockFetch = vi.fn<MockFetch>(async () => jsonResponse({ id: "v1_interaction_123", status: "in_progress" }));
    vi.stubGlobal("fetch", mockFetch);

    await expect(startGeminiOmniFlashVideo("Un plan de montagne au lever du soleil"))
      .resolves.toEqual({ interactionId: "v1_interaction_123", videoUri: null });

    expect(GEMINI_OMNI_FLASH_MODEL).toBe("gemini-omni-1.2-flash");
    const [url, init] = mockFetch.mock.calls[0];
    expect(String(url)).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(new URL(String(url)).searchParams.has("key")).toBe(false);
    expect(requestHeaders(init).get("x-goog-api-key")).toBeTruthy();
    expect(JSON.parse(String(init?.body))).toEqual({
      model: GEMINI_OMNI_FLASH_MODEL,
      input: videoPromptWithOriginalDialogue(videoPromptWithReferences("Un plan de montagne au lever du soleil", 0, { durationSeconds: 8 })),
      background: true,
      store: true,
      response_format: { type: "video", resolution: "360p", duration: "8s", delivery: "uri" },
    });
  });

  it.each(VIDEO_DURATION_OPTIONS)("transmet la durée vidéo choisie (%s s) à Gemini", async (duration) => {
    const mockFetch = vi.fn<MockFetch>(async () => jsonResponse({ id: `v1_duration_${duration}`, status: "in_progress" }));
    vi.stubGlobal("fetch", mockFetch);

    await startGeminiOmniFlashVideo("Une scène de test.", undefined, [], undefined, duration as VideoDurationSeconds);

    const body = JSON.parse(String(mockFetch.mock.calls[0][1]?.body));
    expect(body.response_format).toMatchObject({ duration: `${duration}s`, resolution: "360p" });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("transmet six références visuelles et le prompt au modèle compatible dans une seule requête", async () => {
    const mockFetch = vi.fn<MockFetch>(async () => jsonResponse({ id: "v1_visual_reference", status: "in_progress" }));
    vi.stubGlobal("fetch", mockFetch);
    const image = { data: Buffer.from("test-image-bytes"), contentType: "image/jpeg" as const };
    await startGeminiOmniFlashVideo("Les personnages marchent doucement.", "720p", Array(6).fill(image));
    const body = JSON.parse(String(mockFetch.mock.calls[0][1]?.body));
    expect(body.model).toBe(GEMINI_OMNI_FLASH_MODEL);
    expect(body.input).toHaveLength(7);
    expect(body.input[0]).toEqual({ type: "image", data: image.data.toString("base64"), mime_type: "image/jpeg" });
    expect(body.input.slice(0, 6).every((part: { type: string }) => part.type === "image")).toBe(true);
    expect(body.input[5].type).toBe("image");
    expect(body.input[6]).toMatchObject({ type: "text", text: expect.stringContaining("personnages marchent") });
    expect(body.input[6].text).toContain("6 attached image(s)");
    expect(body.input[6].text).toContain("never merge, swap or invent identities");
    expect(body.input[6].text).toContain("Temporal motion instructions");
    expect(body.input[6].text).toContain(VIDEO_DIALOGUE_INSTRUCTION);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    await expect(startGeminiOmniFlashVideo("Trop d’images", "720p", Array(7).fill(image))).rejects.toThrow("6 références");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("transmet les paroles phonétiques inchangées et la consigne sans traduction (référence : %s)", async (withReference) => {
    const mockFetch = vi.fn<MockFetch>(async () => jsonResponse({ id: "v1_original_dialogue", status: "in_progress" }));
    vi.stubGlobal("fetch", mockFetch);
    const prompt = 'Rikole dit exactement : "kef inti afe khabar chunu". Accent tchadien demandé.';
    const image = { data: Buffer.from("test-image-bytes"), contentType: "image/jpeg" as const };
    await startGeminiOmniFlashVideo(prompt, "720p", withReference ? [image] : []);
    const body = JSON.parse(String(mockFetch.mock.calls[0][1]?.body));
    const sentPrompt = withReference ? body.input.at(-1).text : body.input;
    expect(sentPrompt.startsWith(prompt + "\n\n")).toBe(true);
    expect(sentPrompt).toContain(VIDEO_DIALOGUE_INSTRUCTION);
    expect(sentPrompt).toContain('"kef inti afe khabar chunu"');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("rejette plus de 3 Mo cumulés avant tout appel Gemini", async () => {
    const mockFetch = vi.fn<MockFetch>();
    vi.stubGlobal("fetch", mockFetch);
    const image = { data: Buffer.alloc(1_600_000), contentType: "image/jpeg" as const };
    await expect(startGeminiOmniFlashVideo("Trop volumineux", "720p", [image, image])).rejects.toThrow("limite totale de 3 Mo");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("transmet la vidéo à modifier avec six photos et les paroles originales dans une seule interaction", async () => {
    const mockFetch = vi.fn<MockFetch>(async () => jsonResponse({ id: "v1_video_source_edit", status: "in_progress" }));
    vi.stubGlobal("fetch", mockFetch);
    const image = { data: Buffer.from("test-image"), contentType: "image/jpeg" as const };
    const source = { data: Buffer.from("test-video"), contentType: "video/mp4" as const, durationSeconds: 8 };
    const prompt = 'Le personnage de la photo entre dans la vidéo et dit "kef inti afe khabar chunu".';
    await expect(startGeminiOmniFlashVideo(prompt, "720p", Array(6).fill(image), source)).resolves.toMatchObject({ interactionId: "v1_video_source_edit" });
    const body = JSON.parse(String(mockFetch.mock.calls[0][1]?.body));
    expect(body.input).toHaveLength(8);
    expect(body.input[0]).toEqual({ type: "video", data: source.data.toString("base64"), mime_type: "video/mp4" });
    expect(body.input.slice(1, 7).every((part: { type: string }) => part.type === "image")).toBe(true);
    expect(body.input.at(-1).text).toContain(prompt);
    expect(body.input.at(-1).text).toContain("Source-video edit instructions");
    expect(body.input.at(-1).text).toContain("first reference image as the primary character identity anchor");
    expect(body.input.at(-1).text).toContain("master temporal reference");
    expect(body.input.at(-1).text).toContain("Avoid lag, jitter, temporal drift");
    expect(body.input.at(-1).text).toContain(VIDEO_DIALOGUE_INSTRUCTION);
    expect(body.background).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("refuse un clip trop long, volumineux ou sans photo avant tout démarrage facturable", async () => {
    const mockFetch = vi.fn<MockFetch>();
    vi.stubGlobal("fetch", mockFetch);
    const image = { data: Buffer.from("test-image"), contentType: "image/jpeg" as const };
    const source = { data: Buffer.from("test-video"), contentType: "video/mp4" as const, durationSeconds: 15 };
    await expect(startGeminiOmniFlashVideo("Ajouter", "720p", [], source)).rejects.toThrow("photo de personnage");
    await expect(startGeminiOmniFlashVideo("Ajouter", "720p", [image], { ...source, durationSeconds: 15.01 })).rejects.toThrow("15 secondes");
    await expect(startGeminiOmniFlashVideo("Ajouter", "720p", [image], { ...source, durationSeconds: NaN })).rejects.toThrow("15 secondes");
    await expect(startGeminiOmniFlashVideo("Ajouter", "720p", [image], { ...source, data: Buffer.alloc(VIDEO_SOURCE_MAX_BYTES + 1) })).rejects.toThrow("15 secondes");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("attend l’interaction et le traitement Files, puis télécharge la vidéo avec des limites de taille", async () => {
    let filePolls = 0;
    const mockFetch = vi.fn<MockFetch>(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/interactions/v1_interaction_123")) {
        return jsonResponse({
          id: "v1_interaction_123",
          status: "completed",
          steps: [{ type: "model_output", content: [{ type: "video", uri: "files/generated-video-123", mime_type: "video/mp4" }] }],
        });
      }
      if (url.endsWith("/files/generated-video-123")) {
        filePolls += 1;
        return jsonResponse({ state: filePolls === 1 ? "PROCESSING" : "ACTIVE" });
      }
      if (url.endsWith("/files/generated-video-123:download?alt=media")) {
        return new Response(Buffer.from("video-bytes"), { headers: { "content-type": "video/mp4" } });
      }
      throw new Error("Unexpected mocked request");
    });
    vi.stubGlobal("fetch", mockFetch);

    await expect(pollGeminiOmniFlashVideo("v1_interaction_123")).resolves.toEqual({ done: false });
    await expect(pollGeminiOmniFlashVideo("v1_interaction_123")).resolves.toEqual({
      done: true,
      video: { data: Buffer.from("video-bytes"), contentType: "video/mp4" },
    });
    expect(filePolls).toBe(2);
    const downloadCall = mockFetch.mock.calls.find(([url]) => String(url).includes(":download?alt=media"));
    expect(downloadCall).toBeDefined();
    expect(requestHeaders(downloadCall?.[1]).get("x-goog-api-key")).toBeTruthy();
  });

  it("n’envoie pas la clé Gemini sur une redirection de téléchargement", async () => {
    const mockFetch = vi.fn<MockFetch>(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/interactions/v1_interaction_123")) {
        return jsonResponse({
          status: "completed",
          steps: [{ type: "model_output", content: [{ type: "video", uri: "files/generated-video-123" }] }],
        });
      }
      if (String(input).endsWith("/files/generated-video-123")) return jsonResponse({ state: "ACTIVE" });
      if (String(input).endsWith(":download?alt=media")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://storage.googleapis.com/generated/video.mp4?signature=test" },
        });
      }
      if (String(input).startsWith("https://storage.googleapis.com/")) {
        return new Response(Buffer.from("redirected-video"), { headers: { "content-type": "video/mp4" } });
      }
      throw new Error("Unexpected mocked request");
    });
    vi.stubGlobal("fetch", mockFetch);

    const result = await pollGeminiOmniFlashVideo("v1_interaction_123");
    expect(result).toMatchObject({ done: true, video: { contentType: "video/mp4" } });
    const redirectedCall = mockFetch.mock.calls.find(([url]) => String(url).startsWith("https://storage.googleapis.com/"));
    expect(redirectedCall).toBeDefined();
    expect(requestHeaders(redirectedCall?.[1]).has("x-goog-api-key")).toBe(false);
    expect(redirectedCall?.[1]?.redirect).toBe("error");
  });

  it("refuse toute URI de fichier vidéo qui sort de l’hôte et du chemin Gemini attendus", async () => {
    const mockFetch = vi.fn<MockFetch>(async () => jsonResponse({
      status: "completed",
      steps: [{ type: "model_output", content: [{ type: "video", uri: "https://attacker.example/video.mp4" }] }],
    }));
    vi.stubGlobal("fetch", mockFetch);

    await expect(pollGeminiOmniFlashVideo("v1_interaction_123")).rejects.toThrow("URI vidéo Google");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("convertit un ancien identifiant d’opération vidéo (API retirée) en échec clair sans requête réseau", async () => {
    const mockFetch = vi.fn<MockFetch>();
    vi.stubGlobal("fetch", mockFetch);

    await expect(pollGeminiOmniFlashVideo("models/veo-3.1-generate-preview/operations/legacy123"))
      .resolves.toMatchObject({ done: true, error: expect.stringContaining("ancienne API de génération vidéo") });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("utilise les blocs audio et texte des steps REST Lyria avec stockage désactivé", async () => {
    const bytes = Buffer.from("ID3-mock-audio");
    const encoded = bytes.toString("base64");
    const mockFetch = vi.fn<MockFetch>(async () => jsonResponse({
      status: "completed",
      steps: [{
        type: "model_output",
        content: [
          { type: "text", text: "Paroles générées" },
          { type: "audio", mime_type: "audio/mpeg", data: encoded },
        ],
      }],
    }));
    vi.stubGlobal("fetch", mockFetch);

    await expect(generateLyriaMusic("Une chanson douce" )).resolves.toEqual({
      data: bytes,
      contentType: "audio/mpeg",
      lyrics: "Paroles générées",
    });
    expect(LYRIA_MODEL).toBe("lyria-3.5");
    const [url, init] = mockFetch.mock.calls[0];
    expect(String(url)).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(new URL(String(url)).searchParams.has("key")).toBe(false);
    expect(requestHeaders(init).get("x-goog-api-key")).toBeTruthy();
    expect(JSON.parse(String(init?.body))).toEqual({ model: LYRIA_MODEL, input: "Une chanson douce", store: false });
  });

  it("rejette les données audio absentes, invalides ou au-delà du plafond", async () => {
    const missingFetch = vi.fn<MockFetch>(async () => jsonResponse({
      status: "completed",
      steps: [{ type: "model_output", content: [{ type: "text", text: "Pas de piste" }] }],
    }));
    vi.stubGlobal("fetch", missingFetch);
    await expect(generateLyriaMusic("prompt")).rejects.toThrow("piste audio exploitable");

    const invalidFetch = vi.fn<MockFetch>(async () => jsonResponse({
      status: "completed",
      steps: [{ type: "model_output", content: [{ type: "audio", data: "%%%invalid%%%" }] }],
    }));
    vi.stubGlobal("fetch", invalidFetch);
    await expect(generateLyriaMusic("prompt")).rejects.toThrow("base64 invalides");

    const tooLarge = Buffer.alloc(15 * 1024 * 1024 + 1).toString("base64");
    const tooLargeFetch = vi.fn<MockFetch>(async () => jsonResponse({
      status: "completed",
      steps: [{ type: "model_output", content: [{ type: "audio", data: tooLarge }] }],
    }));
    vi.stubGlobal("fetch", tooLargeFetch);
    await expect(generateLyriaMusic("prompt")).rejects.toThrow("dépasse la limite autorisée");
  });
});
