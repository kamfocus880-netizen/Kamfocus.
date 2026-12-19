import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../server/_core/env";
import { generateLyriaMusic } from "../server/services/media-providers";

const originalGeminiKey = ENV.geminiApiKey;
type MockFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// ~4.5 MB of MP3-like bytes => ~6 M base64 characters, well past the ~4.5 M where the old regex overflowed the stack.
const largeAudio = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(4_500_000, 7)]);
const largeEncoded = largeAudio.toString("base64");

function interactionsAudio(data: string, mime = "audio/mpeg") {
  return jsonResponse({
    status: "completed",
    steps: [{ type: "model_output", content: [{ type: "text", text: "Paroles" }, { type: "audio", mime_type: mime, data }] }],
  });
}

function generateContentAudio(data: string) {
  return jsonResponse({ candidates: [{ content: { parts: [{ text: "Paroles" }, { inlineData: { mimeType: "audio/mpeg", data } }] } }] });
}

describe("Lyria : pistes audio volumineuses et routes de secours", () => {
  beforeEach(() => { ENV.geminiApiKey = "unit-test-key-never-sent-to-network"; });
  afterEach(() => { vi.unstubAllGlobals(); ENV.geminiApiKey = originalGeminiKey; });

  it("décode une piste complète de plusieurs Mo sans dépasser la pile (Interactions)", async () => {
    expect(largeEncoded.length).toBeGreaterThan(5_000_000);
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => interactionsAudio(largeEncoded)));
    const out = await generateLyriaMusic("chanson complète");
    expect(out.data.equals(largeAudio)).toBe(true);
    expect(out.contentType).toBe("audio/mpeg");
  });

  it("décode une piste complète de plusieurs Mo via generateContent (images de référence)", async () => {
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => generateContentAudio(largeEncoded)));
    const out = await generateLyriaMusic("chanson", [{ contentType: "image/jpeg", data: Buffer.from([0xff, 0xd8, 0xff]) } as never]);
    expect(out.data.equals(largeAudio)).toBe(true);
  });

  it("accepte le base64 avec retours à la ligne, URL-safe ou sans remplissage", async () => {
    const bytes = Buffer.from([0xfb, 0xff, 0x3e, 0x00, 0x01]);
    const encoded = bytes.toString("base64");
    for (const variant of [encoded.replace(/(.{4})/g, "$1\n"), encoded.replace(/\+/g, "-").replace(/\//g, "_"), encoded.replace(/=+$/, "")]) {
      vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => interactionsAudio(variant)));
      const out = await generateLyriaMusic("p");
      expect(out.data.equals(bytes)).toBe(true);
    }
  });

  it("rejette toujours un base64 invalide sur toutes les routes", async () => {
    const mockFetch = vi.fn<MockFetch>(async (url) => String(url).endsWith("/interactions")
      ? interactionsAudio("QUJD=QUJ=")
      : generateContentAudio("%%%invalid%%%"));
    vi.stubGlobal("fetch", mockFetch);
    await expect(generateLyriaMusic("p")).rejects.toThrow("base64 invalides");
    expect(mockFetch).toHaveBeenCalledTimes(4);
  });

  it("bascule sur generateContent quand Interactions échoue ou ne renvoie pas d’audio", async () => {
    const small = Buffer.from("ID3-small").toString("base64");
    const mockFetch = vi.fn<MockFetch>()
      .mockResolvedValueOnce(jsonResponse({ status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: "rien" }] }] }))
      .mockResolvedValueOnce(jsonResponse({ error: { message: "unavailable" } }, 503))
      .mockResolvedValueOnce(generateContentAudio(small));
    vi.stubGlobal("fetch", mockFetch);
    const out = await generateLyriaMusic("p");
    expect(out.data.toString()).toBe("ID3-small");
    expect(String(mockFetch.mock.calls[1][0])).toContain("/models/lyria-3.5:generateContent");
    expect(String(mockFetch.mock.calls[2][0])).toContain("/models/lyria-3-pro-preview:generateContent");
  });

  it("bascule après un délai dépassé (TimeoutError)", async () => {
    const small = Buffer.from("ID3-small").toString("base64");
    const mockFetch = vi.fn<MockFetch>()
      .mockRejectedValueOnce(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }))
      .mockResolvedValueOnce(generateContentAudio(small));
    vi.stubGlobal("fetch", mockFetch);
    await expect(generateLyriaMusic("p")).resolves.toMatchObject({ contentType: "audio/mpeg" });
  });

  it("ne change pas de route si la clé est refusée (401) et renvoie la première erreur", async () => {
    const mockFetch = vi.fn<MockFetch>(async () => jsonResponse({ error: { message: "bad key" } }, 401));
    vi.stubGlobal("fetch", mockFetch);
    await expect(generateLyriaMusic("p")).rejects.toMatchObject({ status: 401 });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
