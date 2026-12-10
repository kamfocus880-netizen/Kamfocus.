import { beforeEach, describe, expect, it, vi } from "vitest";
import { editImageWithFallback } from "../server/services/media-providers";
import { PHOTO_FACE_LOCK_INSTRUCTION, photoEditPrompt } from "../shared/photo-edit";
import { VIDEO_FACE_FOCUS_INSTRUCTION, VIDEO_FACE_LOCK_INSTRUCTION, videoPromptWithReferences } from "../shared/video-inspiration";
import { videoPromptWithSource } from "../shared/video-source";

const mocks = vi.hoisted(() => ({
  env: { huggingFaceToken: "", huggingFaceImageModel: "", huggingFaceEditModel: "", huggingFaceProvider: "", geminiApiKey: "gem_test_only" },
}));
vi.mock("../server/_core/env", () => ({ ENV: mocks.env }));

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("synthetic-result")]);
const geminiOk = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: png.toString("base64") } }] } }] }), { status: 200, headers: { "content-type": "application/json" } });
const board = { data: Buffer.from("board-bytes"), contentType: "image/jpeg" as const };
const first = { data: Buffer.from("first-face"), contentType: "image/jpeg" as const };
const second = { data: Buffer.from("second-face"), contentType: "image/png" as const };

beforeEach(() => {
  vi.unstubAllGlobals();
  delete process.env.GEMINI_IMAGE_FALLBACK_DAILY_CAP;
  Object.assign(mocks.env, { huggingFaceToken: "", geminiApiKey: "gem_test_only" });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("Visages conservés — photos", () => {
  it("verrouille l’identité en premier dans l’amélioration et la fusion, sans l’appliquer aux visages pour la demande de l’utilisateur", () => {
    const enhance = photoEditPrompt("enhance", "", 1);
    expect(enhance.startsWith(PHOTO_FACE_LOCK_INSTRUCTION)).toBe(true);
    expect(PHOTO_FACE_LOCK_INSTRUCTION).toContain("exactly identical");
    expect(PHOTO_FACE_LOCK_INSTRUCTION).toContain("skin tone");
    expect(enhance).toContain("No beautification");
    const merge = photoEditPrompt("merge", "Sur une plage", 3);
    expect(merge.startsWith(PHOTO_FACE_LOCK_INSTRUCTION)).toBe(true);
    expect(merge).toContain("merge the 3 supplied photos");
    expect(merge).toContain("never to the faces): Sur une plage");
    expect(merge).toContain("never alter, redraw or restyle them");
  });

  it("fusion Gemini : chaque visage est envoyé comme image séparée, pas seulement dans la planche", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(geminiOk());
    vi.stubGlobal("fetch", fetchMock);
    await editImageWithFallback("merge", board, "prompt", undefined, [first, second]);
    const parts = JSON.parse(fetchMock.mock.calls[0][1].body).contents[0].parts;
    expect(parts).toHaveLength(3);
    expect(parts[0]).toEqual({ text: "prompt" });
    expect(parts[1].inlineData).toEqual({ mimeType: "image/jpeg", data: first.data.toString("base64") });
    expect(parts[2].inlineData).toEqual({ mimeType: "image/png", data: second.data.toString("base64") });
  });

  it("amélioration Gemini : une seule image, et la planche reste utilisée sans photos d’origine", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => geminiOk());
    vi.stubGlobal("fetch", fetchMock);
    await editImageWithFallback("enhance", first, "prompt", undefined, [first, second]);
    await editImageWithFallback("merge", board, "prompt");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).contents[0].parts).toHaveLength(2);
    const boardParts = JSON.parse(fetchMock.mock.calls[1][1].body).contents[0].parts;
    expect(boardParts).toHaveLength(2);
    expect(boardParts[1].inlineData.data).toBe(board.data.toString("base64"));
  });
});

describe("Visages conservés — vidéos", () => {
  it("ajoute le verrou d’identité et le cadrage sur le visage quand des photos sont jointes", () => {
    const withPhoto = videoPromptWithReferences("Action", 1);
    expect(withPhoto).toContain(VIDEO_FACE_LOCK_INSTRUCTION);
    expect(withPhoto).toContain(VIDEO_FACE_FOCUS_INSTRUCTION);
    expect(withPhoto).toContain("the exact same face");
    expect(withPhoto).toContain("medium close-up");
    const without = videoPromptWithReferences("Action", 0);
    expect(without).not.toContain("Face identity lock");
    expect(without).not.toContain("Face focus and framing");
  });

  it("clip source : verrou d’identité sans imposer un autre cadrage que celui du clip", () => {
    const result = videoPromptWithSource("Action", 1);
    expect(result).toContain(VIDEO_FACE_LOCK_INSTRUCTION);
    expect(result).not.toContain("Face focus and framing");
  });
});
