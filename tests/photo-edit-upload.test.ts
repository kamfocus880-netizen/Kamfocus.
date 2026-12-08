import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ImagePickerAsset } from "expo-image-picker";
import { preparePhotoEditUpload } from "../lib/photo-edit-upload";

const mocks = vi.hoisted(() => ({ manipulate: vi.fn() }));
vi.mock("expo-image-manipulator", () => ({
  manipulateAsync: mocks.manipulate,
  SaveFormat: { JPEG: "jpeg" },
}));

const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const photo = {
  uri: "file:///private-photo.jpg",
  width: 6_000,
  height: 4_000,
  type: "image",
} as ImagePickerAsset;

function base64ForSize(bytes: number): string {
  return Buffer.alloc(bytes).toString("base64");
}

beforeEach(() => {
  mocks.manipulate.mockReset();
  mocks.manipulate.mockResolvedValue({
    base64: "AAAA",
    uri: "file:///prepared.jpg",
    width: 6_000,
    height: 4_000,
  });
});

describe("Préparation locale des photos Kam Focus", () => {
  it("réencode sans redimensionner en JPEG et ne transmet jamais l’URI locale", async () => {
    const reference = await preparePhotoEditUpload({
      ...photo,
      mimeType: "image/heic",
    });

    expect(mocks.manipulate).toHaveBeenCalledTimes(1);
    expect(mocks.manipulate).toHaveBeenCalledWith(photo.uri, [], {
      compress: 0.9,
      format: "jpeg",
      base64: true,
    });
    expect(reference).toEqual({
      kind: "upload",
      image: { contentType: "image/jpeg", dataBase64: "AAAA" },
    });
    expect(JSON.stringify(reference)).not.toContain("private-photo");
  });

  it("accepte exactement 10 Mio de données décodées", async () => {
    const base64 = base64ForSize(PHOTO_MAX_BYTES);
    mocks.manipulate.mockResolvedValueOnce({ base64 });

    const reference = await preparePhotoEditUpload(photo);

    expect(reference.image.dataBase64).toBe(base64);
    expect(mocks.manipulate).toHaveBeenCalledTimes(1);
  });

  it("redimensionne le côté le plus long à 4096 puis 3072 si nécessaire", async () => {
    const oversized = base64ForSize(PHOTO_MAX_BYTES + 1);
    mocks.manipulate
      .mockResolvedValueOnce({ base64: oversized })
      .mockResolvedValueOnce({ base64: oversized })
      .mockResolvedValueOnce({ base64: "AAAA" });

    await preparePhotoEditUpload(photo);

    expect(mocks.manipulate).toHaveBeenNthCalledWith(1, photo.uri, [], {
      compress: 0.9,
      format: "jpeg",
      base64: true,
    });
    expect(mocks.manipulate).toHaveBeenNthCalledWith(
      2,
      photo.uri,
      [{ resize: { width: 4_096 } }],
      { compress: 0.85, format: "jpeg", base64: true },
    );
    expect(mocks.manipulate).toHaveBeenNthCalledWith(
      3,
      photo.uri,
      [{ resize: { width: 3_072 } }],
      { compress: 0.75, format: "jpeg", base64: true },
    );
  });

  it("redimensionne par hauteur pour une photo portrait et ne grossit pas les petites photos", async () => {
    const portrait = { ...photo, width: 3_000, height: 6_000 };
    const oversized = base64ForSize(PHOTO_MAX_BYTES + 1);
    mocks.manipulate
      .mockResolvedValueOnce({ base64: oversized })
      .mockResolvedValueOnce({ base64: "AAAA" });

    await preparePhotoEditUpload(portrait);
    expect(mocks.manipulate).toHaveBeenNthCalledWith(
      2,
      portrait.uri,
      [{ resize: { height: 4_096 } }],
      { compress: 0.85, format: "jpeg", base64: true },
    );

    mocks.manipulate.mockReset();
    mocks.manipulate
      .mockResolvedValueOnce({ base64: oversized })
      .mockResolvedValueOnce({ base64: "AAAA" });
    await preparePhotoEditUpload({ ...photo, width: 2_000, height: 1_000 });
    expect(mocks.manipulate.mock.calls[1][1]).toEqual([]);
  });

  it("refuse les URI distantes et les vidéos sans lancer de chargement réseau", async () => {
    await expect(
      preparePhotoEditUpload({
        ...photo,
        uri: "https://example.com/photo.jpg",
      }),
    ).rejects.toThrow("Les photos distantes ne sont pas téléchargées");
    await expect(
      preparePhotoEditUpload({ ...photo, type: "video" } as ImagePickerAsset),
    ).rejects.toThrow("Choisissez un fichier photo");
    expect(mocks.manipulate).not.toHaveBeenCalled();
  });

  it("retourne des erreurs conviviales si l’image ne peut pas être lue ou reste trop grosse", async () => {
    mocks.manipulate.mockResolvedValue({ base64: "" });
    await expect(preparePhotoEditUpload(photo)).rejects.toThrow(
      "Cette photo n’a pas pu être lue",
    );

    mocks.manipulate.mockResolvedValue({
      base64: base64ForSize(PHOTO_MAX_BYTES + 1),
    });
    await expect(preparePhotoEditUpload(photo)).rejects.toThrow(
      "Cette photo reste trop volumineuse après réduction",
    );
  });

  it("masque les détails natifs quand la préparation échoue", async () => {
    mocks.manipulate.mockRejectedValue(new Error("native filesystem detail"));

    await expect(preparePhotoEditUpload(photo)).rejects.toThrow(
      "Cette photo n’a pas pu être préparée",
    );
  });
});
