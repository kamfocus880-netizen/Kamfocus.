import { readFileSync } from "node:fs";
import { imageSize } from "image-size";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  PHOTO_EDIT_MAX_BYTES,
  PHOTO_EDIT_TOTAL_MAX_BYTES,
  photoEditReferencesSchema,
  photoEditRequestSchema,
} from "../shared/photo-edit";
import {
  decodePhotoEditImage,
  loadPhotoEditImages,
  preparePhotoEditInput,
  storePhotoEditReferences,
  validatePhotoEditReferences,
} from "../server/services/photo-edit";
const mocks = vi.hoisted(() => ({ getProject: vi.fn(), put: vi.fn(), signed: vi.fn() }));
vi.mock("../server/db", () => ({ getProjectForUser: mocks.getProject }));
vi.mock("../server/storage", () => ({ storagePut: mocks.put, storageGetSignedUrl: mocks.signed }));

const bytes = readFileSync("assets/video-characters/forest-sprites.jpg");
const upload = { kind: "upload" as const, image: { contentType: "image/jpeg" as const, dataBase64: bytes.toString("base64") } };
const requestKey = "00000000-0000-4000-8000-000000000321";
const projectId = "00000000-0000-4000-8000-000000000123";
beforeEach(() => vi.clearAllMocks());

describe("Fusion et amélioration photo — entrées privées", () => {
  it("exige exactement une photo pour améliorer et deux à six pour fusionner, avec consentement", () => {
    expect(photoEditRequestSchema.safeParse({ requestKey, mode: "enhance", prompt: "", references: [upload], consent: true }).success).toBe(true);
    expect(photoEditRequestSchema.safeParse({ requestKey, mode: "enhance", references: [upload, upload], consent: true }).success).toBe(false);
    expect(photoEditRequestSchema.safeParse({ requestKey, mode: "merge", references: [upload], consent: true }).success).toBe(false);
    expect(photoEditRequestSchema.safeParse({ requestKey, mode: "merge", references: [upload, upload], consent: true }).success).toBe(true);
    expect(photoEditRequestSchema.safeParse({ requestKey, mode: "merge", references: [upload, upload], consent: false }).success).toBe(false);
    expect(photoEditRequestSchema.safeParse({ requestKey, mode: "merge", references: [upload, upload], consent: true, url: "https://external.test/image.jpg" }).success).toBe(false);
  });

  it("valide la base64 canonique, le format, les dimensions et les limites serveur", () => {
    expect(decodePhotoEditImage(upload.image).data.equals(bytes)).toBe(true);
    expect(() => decodePhotoEditImage({ ...upload.image, contentType: "image/png" })).toThrow("format");
    expect(() => decodePhotoEditImage({ ...upload.image, dataBase64: "file:///private.jpg" })).toThrow();
    expect(() => decodePhotoEditImage({ ...upload.image, dataBase64: Buffer.alloc(PHOTO_EDIT_MAX_BYTES + 1).toString("base64") })).toThrow();
    const large = { kind: "upload" as const, image: { contentType: "image/jpeg" as const, dataBase64: Buffer.alloc(Math.ceil(PHOTO_EDIT_TOTAL_MAX_BYTES / 2) + 1).toString("base64") } };
    expect(photoEditReferencesSchema.safeParse([large, large]).success).toBe(false);
  });

  it("refuse une photo de projet qui n’appartient pas au compte avant tout stockage", async () => {
    mocks.getProject.mockResolvedValue(null);
    await expect(validatePhotoEditReferences(37, "enhance", [{ kind: "project", projectId }])).rejects.toThrow("Choisissez une photo terminée");
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it("stocke les uploads sous clés aléatoires liées au compte et au job, jamais dans le payload public", async () => {
    mocks.put.mockImplementation(async (key: string) => ({ key: `${key.replace(".jpg", "_random.jpg")}`, url: `/media/${key}` }));
    const references = await storePhotoEditReferences(37, "job-id", [upload]);
    expect(references).toHaveLength(1);
    expect(references[0]).toMatchObject({ kind: "upload", key: expect.stringMatching(/^kam-focus\/photo-edit\/37\/job-id\/[A-Za-z0-9_-]+_random\.jpg$/) });
    expect(JSON.stringify(references)).not.toContain(bytes.toString("base64"));
    expect(JSON.stringify(references)).not.toContain("url");
  });

  it("ne charge aucune clé upload d’un autre compte ou d’un autre job", async () => {
    await expect(loadPhotoEditImages(37, "job-id", [{ kind: "upload", key: "kam-focus/photo-edit/37/other/photo.jpg" }])).rejects.toThrow("ne correspond pas");
    await expect(loadPhotoEditImages(37, "job-id", [{ kind: "upload", key: "kam-focus/photo-edit/38/job-id/photo.jpg" }])).rejects.toThrow("ne correspond pas");
    expect(mocks.signed).not.toHaveBeenCalled();
  });

  it("télécharge seulement la photo terminée du compte possesseur", async () => {
    mocks.getProject.mockResolvedValue({ kind: "image", status: "completed", mediaKey: "private/photo.jpg" });
    mocks.signed.mockResolvedValue("https://storage.example.test/photo.jpg");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(bytes, { headers: { "content-type": "image/jpeg" } })));
    const photos = await loadPhotoEditImages(37, "job-id", [{ kind: "project", projectId }]);
    expect(photos).toHaveLength(1);
    expect(photos[0].data.equals(bytes)).toBe(true);
    expect(mocks.getProject).toHaveBeenCalledWith(37, projectId);
    expect(mocks.signed).toHaveBeenCalledWith("private/photo.jpg", expect.any(AbortSignal));
  });

  it("assemble réellement deux photos en une planche de référence, sans fusionner dans le client", async () => {
    const board = await preparePhotoEditInput("merge", [
      { data: bytes, contentType: "image/jpeg" },
      { data: bytes, contentType: "image/jpeg" },
    ]);
    const dimensions = imageSize(board.data);
    expect(board.contentType).toBe("image/jpeg");
    expect(dimensions.width).toBe(1280);
    expect(dimensions.height).toBe(640);
    expect(board.data.length).toBeLessThan(10 * 1024 * 1024);
  });

  it("nettoie les métadonnées de la photo avant l’amélioration et renvoie une image exploitable", async () => {
    const cleaned = await preparePhotoEditInput("enhance", [{ data: bytes, contentType: "image/jpeg" }]);
    expect(cleaned.contentType).toBe("image/jpeg");
    expect(imageSize(cleaned.data).width).toBe(imageSize(bytes).width);
    expect(cleaned.data.length).toBeLessThan(10 * 1024 * 1024);
  });
});
