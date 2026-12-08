import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImagePickerAsset } from "expo-image-picker";
import {
  VIDEO_SOURCE_MAX_BYTES,
  VIDEO_SOURCE_MAX_SECONDS,
} from "../shared/video-source";

const mocks = vi.hoisted(() => ({
  platform: "web" as "web" | "ios",
  getInfoAsync: vi.fn(),
  readAsStringAsync: vi.fn(),
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mocks.platform;
    },
  },
}));
vi.mock("expo-file-system/legacy", () => ({
  EncodingType: { Base64: "base64" },
  getInfoAsync: mocks.getInfoAsync,
  readAsStringAsync: mocks.readAsStringAsync,
}));
vi.mock("../lib/video-reference-upload", () => ({
  VideoReferenceUploadError: class VideoReferenceUploadError extends Error {
    constructor(message: string) {
      super(message);
      this.name = "VideoReferenceUploadError";
    }
  },
}));

import { prepareVideoSourceUpload } from "../lib/video-source-upload";

const originalFileReader = globalThis.FileReader;

class StubFileReader {
  result: string | ArrayBuffer | null = null;
  onload: ((event: ProgressEvent<FileReader>) => unknown) | null = null;
  onerror: ((event: ProgressEvent<FileReader>) => unknown) | null = null;
  onabort: ((event: ProgressEvent<FileReader>) => unknown) | null = null;
  static calls = 0;

  readAsDataURL(blob: Blob): void {
    StubFileReader.calls += 1;
    void blob
      .arrayBuffer()
      .then((buffer) => {
        this.result = `data:${blob.type || "application/octet-stream"};base64,${Buffer.from(buffer).toString("base64")}`;
        this.onload?.({ target: this } as unknown as ProgressEvent<FileReader>);
      })
      .catch(() =>
        this.onerror?.({
          target: this,
        } as unknown as ProgressEvent<FileReader>),
      );
  }
}

function videoAsset(
  overrides: Partial<ImagePickerAsset> = {},
): ImagePickerAsset {
  return {
    uri: "blob:http://localhost/local-clip",
    width: 640,
    height: 360,
    type: "video",
    fileName: "clip.mp4",
    mimeType: "video/mp4",
    duration: 1_200,
    ...overrides,
  };
}

function webAsset(
  contents = "hello",
  overrides: Partial<ImagePickerAsset> = {},
): ImagePickerAsset {
  const file = new Blob([contents], { type: "video/mp4" }) as File;
  return videoAsset({ file, ...overrides });
}

beforeEach(() => {
  mocks.platform = "web";
  mocks.getInfoAsync
    .mockReset()
    .mockResolvedValue({ exists: true, isDirectory: false, size: 5 });
  mocks.readAsStringAsync.mockReset().mockResolvedValue("aGVsbG8=");
  StubFileReader.calls = 0;
  Object.defineProperty(globalThis, "FileReader", {
    configurable: true,
    writable: true,
    value: StubFileReader,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalFileReader) {
    Object.defineProperty(globalThis, "FileReader", {
      configurable: true,
      writable: true,
      value: originalFileReader,
    });
  } else {
    delete (globalThis as { FileReader?: typeof FileReader }).FileReader;
  }
});

describe("Préparation locale de la vidéo source", () => {
  it("encode le Blob web en mémoire et ne retourne que le contenu typé", async () => {
    const result = await prepareVideoSourceUpload(webAsset());
    expect(result).toEqual({
      contentType: "video/mp4",
      dataBase64: "aGVsbG8=",
    });
    expect(JSON.stringify(result)).not.toContain("local-clip");
    expect(JSON.stringify(result)).not.toContain("clip.mp4");
    expect(StubFileReader.calls).toBe(1);
    expect(mocks.getInfoAsync).not.toHaveBeenCalled();
  });

  it("accepte MP4, MOV/QuickTime et WebM sans deviner au-delà de leurs métadonnées", async () => {
    const mov = await prepareVideoSourceUpload(
      webAsset("mov", {
        fileName: "film.mov",
        uri: "blob:http://localhost/mov",
        mimeType: "video/quicktime",
        file: new Blob(["mov"], { type: "video/quicktime" }) as File,
      }),
    );
    const webm = await prepareVideoSourceUpload(
      webAsset("webm", {
        fileName: "film.webm",
        uri: "blob:http://localhost/webm",
        mimeType: "video/webm",
        file: new Blob(["webm"], { type: "video/webm" }) as File,
      }),
    );
    expect(mov.contentType).toBe("video/quicktime");
    expect(webm.contentType).toBe("video/webm");
  });

  it("utilise le repli blob: local, mais ne récupère jamais une URL HTTP distante", async () => {
    const localFetch = vi.fn().mockResolvedValue({
      ok: true,
      blob: async () => new Blob(["local"], { type: "video/mp4" }),
    });
    vi.stubGlobal("fetch", localFetch);
    const result = await prepareVideoSourceUpload(
      videoAsset({ file: undefined }),
    );
    expect(result.dataBase64).toBe("bG9jYWw=");
    expect(localFetch).toHaveBeenCalledWith("blob:http://localhost/local-clip");

    localFetch.mockClear();
    await expect(
      prepareVideoSourceUpload(
        videoAsset({
          uri: "https://media.example/clip.mp4",
          file: undefined,
        }),
      ),
    ).rejects.toThrow("n’a pas pu être préparée");
    expect(localFetch).not.toHaveBeenCalled();
  });

  it("vérifie la taille du Blob avant FileReader et accepte au plus 8 Mio", async () => {
    const oversizedBlob = new Blob(["x"], { type: "video/mp4" }) as File;
    Object.defineProperty(oversizedBlob, "size", {
      value: VIDEO_SOURCE_MAX_BYTES + 1,
    });
    await expect(
      prepareVideoSourceUpload(videoAsset({ file: oversizedBlob })),
    ).rejects.toThrow("dépasse 8 Mo");
    expect(StubFileReader.calls).toBe(0);
  });

  it("refuse une durée connue au-delà de 15 s avant toute lecture, mais accepte une durée absente", async () => {
    await expect(
      prepareVideoSourceUpload(
        videoAsset({ duration: VIDEO_SOURCE_MAX_SECONDS * 1_000 + 1 }),
      ),
    ).rejects.toThrow("dépasse 15 s");
    expect(StubFileReader.calls).toBe(0);
    const result = await prepareVideoSourceUpload(
      webAsset("hello", { duration: null }),
    );
    expect(result.dataBase64).toBe("aGVsbG8=");
  });

  it("rejette les types absents/invalides et les contradictions de MIME ou d’extension", async () => {
    await expect(
      prepareVideoSourceUpload(
        videoAsset({ fileName: "clip.avi", mimeType: "video/mp4" }),
      ),
    ).rejects.toThrow("MP4, MOV ou WebM");
    await expect(
      prepareVideoSourceUpload(
        videoAsset({ fileName: "clip.webm", mimeType: "video/mp4" }),
      ),
    ).rejects.toThrow("ne correspond pas");
    await expect(
      prepareVideoSourceUpload(videoAsset({ type: "image", file: undefined })),
    ).rejects.toThrow("MP4, MOV ou WebM");
    expect(StubFileReader.calls).toBe(0);
  });

  it("vérifie la taille native via Expo avant lecture Base64", async () => {
    mocks.platform = "ios";
    const asset = videoAsset({
      uri: "file:///private/clip.mp4",
      file: undefined,
    });
    const result = await prepareVideoSourceUpload(asset);
    expect(mocks.getInfoAsync).toHaveBeenCalledWith(asset.uri);
    expect(mocks.readAsStringAsync).toHaveBeenCalledWith(asset.uri, {
      encoding: "base64",
    });
    expect(result).toEqual({
      contentType: "video/mp4",
      dataBase64: "aGVsbG8=",
    });
  });

  it("ne lit pas un fichier natif trop lourd ou de taille inconnue", async () => {
    mocks.platform = "ios";
    mocks.getInfoAsync.mockResolvedValueOnce({
      exists: true,
      isDirectory: false,
      size: VIDEO_SOURCE_MAX_BYTES + 1,
    });
    await expect(
      prepareVideoSourceUpload(
        videoAsset({ uri: "file:///private/large.mp4", file: undefined }),
      ),
    ).rejects.toThrow("dépasse 8 Mo");
    expect(mocks.readAsStringAsync).not.toHaveBeenCalled();

    mocks.getInfoAsync.mockResolvedValueOnce({
      exists: true,
      isDirectory: false,
    });
    await expect(
      prepareVideoSourceUpload(
        videoAsset({ uri: "file:///private/unknown.mp4", file: undefined }),
      ),
    ).rejects.toThrow("n’a pas pu être préparée");
    expect(mocks.readAsStringAsync).not.toHaveBeenCalled();
  });

  it("rejette les données Base64 mal formées ou supérieures à 8 Mio avant retour", async () => {
    mocks.platform = "ios";
    mocks.readAsStringAsync.mockResolvedValueOnce("not base64!");
    await expect(
      prepareVideoSourceUpload(
        videoAsset({ uri: "file:///private/bad.mp4", file: undefined }),
      ),
    ).rejects.toThrow("lue correctement");

    const overLimitBase64 = "A".repeat(
      Math.ceil((VIDEO_SOURCE_MAX_BYTES + 1) / 3) * 4,
    );
    mocks.readAsStringAsync.mockResolvedValueOnce(overLimitBase64);
    await expect(
      prepareVideoSourceUpload(
        videoAsset({ uri: "file:///private/large.mp4", file: undefined }),
      ),
    ).rejects.toThrow("dépasse 8 Mo");
  });

  it("rejette un clip natif manquant avec un message utilisateur sans révéler son URI", async () => {
    mocks.platform = "ios";
    mocks.getInfoAsync.mockResolvedValue({ exists: false, isDirectory: false });
    const privateUri = "file:///private/account-secret/clip.mp4";
    await expect(
      prepareVideoSourceUpload(
        videoAsset({ uri: privateUri, file: undefined }),
      ),
    ).rejects.toThrow("n’a pas pu être préparée");
    expect(mocks.readAsStringAsync).not.toHaveBeenCalled();
  });
});
