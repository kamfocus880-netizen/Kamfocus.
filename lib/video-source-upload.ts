import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import type { ImagePickerAsset } from "expo-image-picker";
import { VideoReferenceUploadError } from "./video-reference-upload";
import {
  VIDEO_SOURCE_MAX_BYTES,
  VIDEO_SOURCE_MAX_SECONDS,
  VIDEO_SOURCE_TYPES,
  type VideoSourceInput,
} from "../shared/video-source";

const TOO_LARGE_MESSAGE =
  "Cette vidéo dépasse 8 Mo. Choisissez un clip plus léger.";
const TOO_LONG_MESSAGE =
  "Cette vidéo dépasse 15 s. Choisissez un clip plus court, sans recadrage automatique.";
const INVALID_TYPE_MESSAGE = "Choisissez une vidéo MP4, MOV ou WebM.";
const UNREADABLE_MESSAGE =
  "Cette vidéo n’a pas pu être préparée. Choisissez-en une autre et réessayez.";
const INVALID_DATA_MESSAGE =
  "Cette vidéo n’a pas pu être lue correctement. Choisissez-la à nouveau.";

const MIME_TO_CONTENT_TYPE: Record<
  string,
  (typeof VIDEO_SOURCE_TYPES)[number]
> = {
  "video/mp4": "video/mp4",
  "video/quicktime": "video/quicktime",
  "video/webm": "video/webm",
};

const EXTENSION_TO_CONTENT_TYPE: Record<
  string,
  (typeof VIDEO_SOURCE_TYPES)[number]
> = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

function fail(message: string): never {
  throw new VideoReferenceUploadError(message);
}

function checkDuration(asset: ImagePickerAsset): void {
  if (asset.type != null && asset.type !== "video") {
    fail(INVALID_TYPE_MESSAGE);
  }
  if (asset.duration == null || !Number.isFinite(asset.duration)) return;
  if (asset.duration < 0)
    fail("La durée de cette vidéo est invalide. Choisissez un autre clip.");
  if (asset.duration > VIDEO_SOURCE_MAX_SECONDS * 1_000) fail(TOO_LONG_MESSAGE);
}

function normalizedMimeType(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  return value.split(";", 1)[0].trim().toLowerCase() || null;
}

function extensionFrom(value: string | null | undefined): string | null {
  if (!value) return null;
  const withoutQuery = value.split(/[?#]/, 1)[0].replace(/\\/g, "/");
  const basename = withoutQuery.slice(withoutQuery.lastIndexOf("/") + 1);
  const match = basename.match(/\.([a-z0-9]+)$/i);
  return match?.[1]?.toLowerCase() ?? null;
}

function resolveContentType(
  asset: ImagePickerAsset,
  fileMimeType?: string | null,
): (typeof VIDEO_SOURCE_TYPES)[number] {
  const mimeTypes = [asset.mimeType, fileMimeType]
    .map(normalizedMimeType)
    .filter(
      (value): value is string =>
        value !== null && value !== "application/octet-stream",
    );
  const mimeContentTypes = mimeTypes.map(
    (mimeType) => MIME_TO_CONTENT_TYPE[mimeType],
  );
  if (mimeContentTypes.some((contentType) => contentType === undefined))
    fail(INVALID_TYPE_MESSAGE);

  const extensions = [
    extensionFrom(asset.fileName),
    extensionFrom(asset.uri),
  ].filter((extension): extension is string => extension !== null);
  const extensionContentTypes = extensions.map(
    (extension) => EXTENSION_TO_CONTENT_TYPE[extension],
  );
  if (extensionContentTypes.some((contentType) => contentType === undefined))
    fail(INVALID_TYPE_MESSAGE);

  const declaredTypes = [...mimeContentTypes, ...extensionContentTypes];
  const firstType = declaredTypes[0];
  if (
    !firstType ||
    declaredTypes.some((contentType) => contentType !== firstType)
  ) {
    fail(
      firstType
        ? "Le format indiqué pour cette vidéo ne correspond pas à son fichier."
        : INVALID_TYPE_MESSAGE,
    );
  }
  return firstType;
}

function decodedBase64ByteLength(base64: string): number {
  if (
    !base64 ||
    base64.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)
  ) {
    fail(INVALID_DATA_MESSAGE);
  }
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const dataLength = base64.length - padding;
  if (
    (padding === 2 && dataLength % 4 !== 2) ||
    (padding === 1 && dataLength % 4 !== 3)
  ) {
    fail(INVALID_DATA_MESSAGE);
  }
  return (base64.length / 4) * 3 - padding;
}

function checkDataBase64(dataBase64: string): void {
  const byteLength = decodedBase64ByteLength(dataBase64);
  if (byteLength <= 0) fail(INVALID_DATA_MESSAGE);
  if (byteLength > VIDEO_SOURCE_MAX_BYTES) fail(TOO_LARGE_MESSAGE);
}

function checkBlobSize(size: number): void {
  if (!Number.isSafeInteger(size) || size <= 0) fail(INVALID_DATA_MESSAGE);
  if (size > VIDEO_SOURCE_MAX_BYTES) fail(TOO_LARGE_MESSAGE);
}

async function readWebBlob(blob: Blob): Promise<string> {
  checkBlobSize(blob.size);
  if (typeof FileReader === "undefined") fail(UNREADABLE_MESSAGE);

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(new VideoReferenceUploadError(UNREADABLE_MESSAGE));
    reader.onabort = () =>
      reject(new VideoReferenceUploadError(UNREADABLE_MESSAGE));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new VideoReferenceUploadError(INVALID_DATA_MESSAGE));
        return;
      }
      const comma = result.indexOf(",");
      if (comma < 0 || !/^data:[^,]*;base64$/i.test(result.slice(0, comma))) {
        reject(new VideoReferenceUploadError(INVALID_DATA_MESSAGE));
        return;
      }
      resolve(result.slice(comma + 1));
    };
    reader.readAsDataURL(blob);
  });
}

async function readWebAsset(
  asset: ImagePickerAsset,
): Promise<{ dataBase64: string; fileMimeType: string | null }> {
  const file = asset.file;
  if (typeof Blob !== "undefined" && file instanceof Blob) {
    return { dataBase64: await readWebBlob(file), fileMimeType: file.type };
  }

  // ImagePicker normally provides `file`; only fall back to an object URL, never a remote URL.
  if (!asset.uri.toLowerCase().startsWith("blob:")) fail(UNREADABLE_MESSAGE);
  try {
    const response = await fetch(asset.uri);
    if (!response.ok) fail(UNREADABLE_MESSAGE);
    const blob = await response.blob();
    return { dataBase64: await readWebBlob(blob), fileMimeType: blob.type };
  } catch (error) {
    if (error instanceof VideoReferenceUploadError) throw error;
    fail(UNREADABLE_MESSAGE);
  }
}

async function readNativeAsset(
  asset: ImagePickerAsset,
): Promise<{ dataBase64: string; fileMimeType: null }> {
  if (
    typeof asset.fileSize === "number" &&
    asset.fileSize > VIDEO_SOURCE_MAX_BYTES
  ) {
    fail(TOO_LARGE_MESSAGE);
  }

  try {
    const info = await FileSystem.getInfoAsync(asset.uri);
    if (
      !info.exists ||
      typeof info.size !== "number" ||
      !Number.isSafeInteger(info.size)
    ) {
      fail(UNREADABLE_MESSAGE);
    }
    checkBlobSize(info.size);
    const dataBase64 = await FileSystem.readAsStringAsync(asset.uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    return { dataBase64, fileMimeType: null };
  } catch (error) {
    if (error instanceof VideoReferenceUploadError) throw error;
    fail(UNREADABLE_MESSAGE);
  }
}

/** Read the picked clip locally only when submission preparation is requested. */
export async function prepareVideoSourceUpload(
  asset: ImagePickerAsset,
): Promise<VideoSourceInput> {
  checkDuration(asset);

  const contentType = resolveContentType(asset);
  let localData: { dataBase64: string; fileMimeType: string | null };
  try {
    localData =
      Platform.OS === "web"
        ? await readWebAsset(asset)
        : await readNativeAsset(asset);
  } catch (error) {
    if (error instanceof VideoReferenceUploadError) throw error;
    fail(UNREADABLE_MESSAGE);
  }

  const verifiedContentType = resolveContentType(asset, localData.fileMimeType);
  checkDataBase64(localData.dataBase64);
  return { contentType: verifiedContentType, dataBase64: localData.dataBase64 };
}
