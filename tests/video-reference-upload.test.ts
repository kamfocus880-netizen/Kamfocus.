import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ImagePickerAsset } from "expo-image-picker";
const mocks = vi.hoisted(() => ({ manipulate: vi.fn() }));
vi.mock("expo-image-manipulator", () => ({ manipulateAsync: mocks.manipulate, SaveFormat: { JPEG: "jpeg" } }));
import { prepareVideoReferenceUpload } from "../lib/video-reference-upload";
import { VIDEO_REFERENCE_MAX_BYTES } from "../shared/video-inspiration";
const photo = { uri: "file:///private-photo.jpg", width: 4000, height: 2000 } as ImagePickerAsset;

beforeEach(() => { mocks.manipulate.mockReset(); mocks.manipulate.mockResolvedValue({ base64: "AAAA", uri: "file:///prepared.jpg", width: 1024, height: 512 }); });
describe("Préparation locale d’une référence vidéo", () => {
  it("réduit proportionnellement, réencode en JPEG et ne transmet pas l’URI locale", async () => {
    const reference = await prepareVideoReferenceUpload(photo);
    expect(mocks.manipulate).toHaveBeenCalledWith(photo.uri, [{ resize: { width: 1024 } }], { compress: 0.6, format: "jpeg", base64: true });
    expect(reference).toEqual({ kind: "upload", image: { contentType: "image/jpeg", dataBase64: "AAAA" } });
    expect(JSON.stringify(reference)).not.toContain("private-photo");
  });
  it("ne recadre pas et choisit la hauteur pour une photo en portrait", async () => {
    await prepareVideoReferenceUpload({ ...photo, width: 2000, height: 4000 });
    expect(mocks.manipulate.mock.calls[0][1]).toEqual([{ resize: { height: 1024 } }]);
  });
  it("conserve une erreur compréhensible si la préparation échoue ou dépasse la borne", async () => {
    mocks.manipulate.mockRejectedValueOnce(new Error("Native failure"));
    await expect(prepareVideoReferenceUpload(photo)).rejects.toThrow("n’a pas pu être préparée");
    mocks.manipulate.mockResolvedValueOnce({ base64: Buffer.alloc(VIDEO_REFERENCE_MAX_BYTES + 1).toString("base64") });
    await expect(prepareVideoReferenceUpload(photo)).rejects.toThrow("trop volumineuse");
  });
});
