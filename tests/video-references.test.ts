import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  VIDEO_MAX_REFERENCES,
  VIDEO_REFERENCE_NOTICE,
  VIDEO_REFERENCE_MAX_BYTES,
  VIDEO_SUGGESTED_IDS,
  VIDEO_SUGGESTIONS,
  videoReferencesSchema,
  videoPromptWithReferences,
} from "../shared/video-inspiration";

const mocks = vi.hoisted(() => ({ getProject: vi.fn(), put: vi.fn(), signed: vi.fn() }));
vi.mock("../server/db", () => ({ getProjectForUser: mocks.getProject }));
vi.mock("../server/storage", () => ({ storagePut: mocks.put, storageGetSignedUrl: mocks.signed }));
import { decodeVideoImage, loadVideoReferences, storeVideoReferences, validateVideoReferences } from "../server/services/video-references";
const bytes = readFileSync("assets/video-characters/forest-sprites.jpg");
const photo = { contentType: "image/jpeg" as const, dataBase64: bytes.toString("base64") };

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());
describe("Références et suggestions vidéo", () => {
  it("propose des idées courtes avec la loutre nommée Rikole et deux scènes en duo", () => {
    expect(VIDEO_SUGGESTIONS.every((item) => item.prompt.length >= 3 && item.prompt.length <= 3000 && item.title.length <= 24)).toBe(true);
    expect(VIDEO_SUGGESTIONS.find((item) => item.id === "rikole-intro")).toMatchObject({ title: "Rikole", imageId: "rikole", referenceId: "rikole" });
    expect(VIDEO_SUGGESTIONS.find((item) => item.id === "rikole-duo")).toMatchObject({ imageId: "rikole-gorilla", referenceId: "rikole-gorilla" });
    expect(VIDEO_SUGGESTIONS.find((item) => item.id === "rikole-mission")).toMatchObject({ imageId: "rikole-mission", referenceId: "rikole-mission" });
    expect(VIDEO_SUGGESTIONS.some((item) => !item.referenceId)).toBe(true);
    expect(VIDEO_MAX_REFERENCES).toBe(6);
    expect(VIDEO_REFERENCE_NOTICE).toContain("Photos = apparence");
    expect(VIDEO_REFERENCE_NOTICE).toContain("clip source guide le mouvement");
    const noReferences = videoPromptWithReferences("Action", 0);
    const sixReferences = videoPromptWithReferences("Action", 6);
    expect(noReferences.startsWith("Action\n\n")).toBe(true);
    expect(noReferences).toContain("Temporal motion instructions");
    expect(sixReferences).toContain("6 attached image(s)");
    expect(sixReferences).toContain("canonical visual references");
    expect(sixReferences).toContain("eye spacing");
    expect(sixReferences).toContain("never merge, swap or invent identities");
    expect(sixReferences).toContain("Temporal motion instructions");
    expect(sixReferences).toContain("Avoid lag, temporal drift, jitter");
  });

  it("permet zéro à six références mais refuse la septième et les URL libres", () => {
    const six = Array.from({ length: VIDEO_MAX_REFERENCES }, (_, index) => ({ kind: "suggested" as const, id: VIDEO_SUGGESTED_IDS[index % VIDEO_SUGGESTED_IDS.length] }));
    expect(videoReferencesSchema.parse([])).toEqual([]);
    expect(videoReferencesSchema.parse(six)).toHaveLength(6);
    expect(videoReferencesSchema.safeParse([...six, six[0]]).success).toBe(false);
    expect(videoReferencesSchema.safeParse([{ kind: "upload", url: "https://external.test/photo.jpg" }]).success).toBe(false);
    expect(videoReferencesSchema.safeParse([{ kind: "suggested", id: "../../private" }]).success).toBe(false);
  });

  it("borne à 3 Mo les six photos envoyées ensemble", () => {
    const onePhoto = { kind: "upload" as const, image: { contentType: "image/jpeg" as const, dataBase64: Buffer.alloc(VIDEO_REFERENCE_MAX_BYTES).toString("base64") } };
    expect(videoReferencesSchema.safeParse(Array(6).fill(onePhoto)).success).toBe(true);
    expect(videoReferencesSchema.safeParse(Array(6).fill(onePhoto).concat(onePhoto)).success).toBe(false);
  });

  it("vérifie les bytes, le format et la borne réelle d’une photo", () => {
    expect(decodeVideoImage(photo).data.equals(bytes)).toBe(true);
    expect(() => decodeVideoImage({ ...photo, contentType: "image/png" })).toThrow("format");
    expect(() => decodeVideoImage({ ...photo, dataBase64: "file:///secret" })).toThrow();
    expect(() => decodeVideoImage({ ...photo, dataBase64: Buffer.alloc(VIDEO_REFERENCE_MAX_BYTES + 1).toString("base64") })).toThrow();
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it("refuse une photo de projet appartenant à un autre compte avant stockage", async () => {
    mocks.getProject.mockResolvedValue(null);
    await expect(validateVideoReferences(7, [{ kind: "project", projectId: "00000000-0000-4000-8000-000000000123" }])).rejects.toThrow("appartient");
    expect(mocks.getProject).toHaveBeenCalledWith(7, "00000000-0000-4000-8000-000000000123");
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it("ne conserve que les clés de photos dans le payload, jamais les bytes ou une URL client", async () => {
    mocks.put.mockImplementation(async (key: string) => ({ key, url: `/media/${key}` }));
    const refs = await storeVideoReferences(7, "job", [{ kind: "suggested", id: "forest-sprites" }, { kind: "upload", image: photo }]);
    expect(refs[0]).toEqual({ kind: "suggested", id: "forest-sprites" });
    expect(refs[1]).toMatchObject({ kind: "upload", key: expect.stringMatching(/^kam-focus\/video-reference\/7\/job\//) });
    expect(JSON.stringify(refs)).not.toContain(photo.dataBase64);
    expect(JSON.stringify(refs)).not.toContain("url");
    expect(mocks.put).toHaveBeenCalledTimes(1);
    expect(mocks.put.mock.calls[0][3]).toBeInstanceOf(AbortSignal);
  });

  it("charge les quatre images suggérées depuis les assets locaux, sans upload externe", async () => {
    const references = VIDEO_SUGGESTED_IDS.map((id) => ({ kind: "suggested" as const, id }));
    const images = await loadVideoReferences(7, "job", references);
    expect(images).toHaveLength(VIDEO_SUGGESTED_IDS.length);
    expect(images.every((image) => image.data.length > 0)).toBe(true);
    expect(images[0].data.equals(bytes)).toBe(true);
    expect(mocks.put).not.toHaveBeenCalled();
    expect(mocks.signed).not.toHaveBeenCalled();
  });

  it("applique la limite totale à plusieurs images de projet avant de les transmettre", async () => {
    const projectJpeg = Buffer.concat([bytes, Buffer.alloc(1_800_000)]);
    mocks.getProject.mockResolvedValue({ kind: "image", status: "completed", mediaKey: "private/project-image.jpg" });
    mocks.signed.mockResolvedValue("https://storage.example/project-image.jpg");
    const fetchMock = vi.fn(async () => new Response(projectJpeg, { status: 200, headers: { "content-type": "image/jpeg", "content-length": String(projectJpeg.length) } }));
    vi.stubGlobal("fetch", fetchMock);
    const references = [
      { kind: "project" as const, projectId: "00000000-0000-4000-8000-000000000123" },
      { kind: "project" as const, projectId: "00000000-0000-4000-8000-000000000124" },
    ];
    await expect(loadVideoReferences(7, "job", references)).rejects.toThrow("limite totale de 3 Mo");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refuse une clé de photo d’un autre job avant de demander une URL signée", async () => {
    await expect(loadVideoReferences(7, "job", [{ kind: "upload", key: "kam-focus/video-reference/7/other/image.jpg" }])).rejects.toThrow("n’appartient");
    expect(mocks.signed).not.toHaveBeenCalled();
  });
  it("propose « Publicité de produit » et « Faire un film » avec leur image de référence, en tête de liste", async () => {
    expect(VIDEO_SUGGESTIONS.slice(0, 2).map((item) => item.id)).toEqual(["product-ad", "make-a-film"]);
    expect(VIDEO_SUGGESTIONS[0]).toMatchObject({ title: "Publicité de produit", imageId: "publicite-produit", referenceId: "publicite-produit" });
    expect(VIDEO_SUGGESTIONS[1]).toMatchObject({ title: "Faire un film", imageId: "faire-un-film", referenceId: "faire-un-film" });
    for (const id of ["publicite-produit", "faire-un-film"] as const) {
      expect(VIDEO_SUGGESTED_IDS).toContain(id);
      expect(videoReferencesSchema.safeParse([{ kind: "suggested", id }]).success).toBe(true);
      const [image] = await loadVideoReferences(7, "job", [{ kind: "suggested", id }]);
      expect(image.contentType).toBe("image/jpeg");
      expect(image.data.length).toBeGreaterThan(20_000);
      expect(image.data.length).toBeLessThan(250 * 1024);
      // The GitHub copy stores the image as base64: restore-binary-assets.mjs must rebuild the same bytes.
      const restored = Buffer.from(readFileSync(`binary-assets/assets/video-characters/${id}.jpg.b64`, "utf8").replace(/\s+/g, ""), "base64");
      expect(restored.equals(image.data)).toBe(true);
    }
  });

  it("traduit les deux nouvelles idées (titre et description) en anglais, arabe et bengali", () => {
    for (const lang of ["en", "ar", "bn"]) {
      const catalog = JSON.parse(readFileSync(`locales/${lang}.json`, "utf8")) as Record<string, string>;
      for (const item of VIDEO_SUGGESTIONS.slice(0, 2)) {
        for (const key of [item.title, item.prompt]) {
          expect(catalog[key], `${lang}: ${key}`).toBeTruthy();
          expect(catalog[key]).not.toBe(key);
        }
      }
    }
  });
});
