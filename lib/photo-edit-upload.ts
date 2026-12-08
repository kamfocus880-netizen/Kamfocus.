import * as ImageManipulator from "expo-image-manipulator";
import type { ImagePickerAsset } from "expo-image-picker";
import type { PhotoEditReference } from "@/shared/photo-edit";

const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const FIRST_RESIZE_SIDE = 4_096;
const SECOND_RESIZE_SIDE = 3_072;

type PhotoEditUploadReference = Extract<PhotoEditReference, { kind: "upload" }>;

export class PhotoEditUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotoEditUploadError";
  }
}

function decodedBase64Size(base64: string): number {
  const normalized = base64.replace(/\s/g, "");
  const padding = normalized.endsWith("==")
    ? 2
    : normalized.endsWith("=")
      ? 1
      : 0;
  return Math.max(0, Math.floor((normalized.length * 3) / 4) - padding);
}

function resizeAction(
  asset: ImagePickerAsset,
  longestSide: number,
): ImageManipulator.Action[] {
  const { width, height } = asset;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return [];
  }

  const currentLongestSide = Math.max(width, height);
  if (currentLongestSide <= longestSide) return [];

  if (width >= height) return [{ resize: { width: longestSide } }];
  return [{ resize: { height: longestSide } }];
}

function isRemoteUri(uri: string): boolean {
  return /^https?:\/\//i.test(uri);
}

export async function preparePhotoEditUpload(
  asset: ImagePickerAsset,
): Promise<PhotoEditUploadReference> {
  if (asset.type != null && asset.type !== "image") {
    throw new PhotoEditUploadError(
      "Choisissez un fichier photo, pas une vidéo.",
    );
  }
  if (!asset.uri || isRemoteUri(asset.uri)) {
    throw new PhotoEditUploadError(
      "Choisissez une photo enregistrée sur cet appareil. Les photos distantes ne sont pas téléchargées.",
    );
  }

  const attempts: {
    actions: ImageManipulator.Action[];
    compress: number;
  }[] = [
    { actions: [], compress: 0.9 },
    { actions: resizeAction(asset, FIRST_RESIZE_SIDE), compress: 0.85 },
    { actions: resizeAction(asset, SECOND_RESIZE_SIDE), compress: 0.75 },
  ];

  let lastFailure: "prepare" | "read" | "size" = "size";
  for (const attempt of attempts) {
    let result: ImageManipulator.ImageResult;
    try {
      result = await ImageManipulator.manipulateAsync(
        asset.uri,
        attempt.actions,
        {
          compress: attempt.compress,
          format: ImageManipulator.SaveFormat.JPEG,
          base64: true,
        },
      );
    } catch {
      lastFailure = "prepare";
      continue;
    }

    if (!result.base64) {
      lastFailure = "read";
      continue;
    }
    if (decodedBase64Size(result.base64) > PHOTO_MAX_BYTES) {
      lastFailure = "size";
      continue;
    }

    return {
      kind: "upload",
      image: {
        contentType: "image/jpeg",
        dataBase64: result.base64,
      },
    };
  }

  if (lastFailure === "prepare") {
    throw new PhotoEditUploadError(
      "Cette photo n’a pas pu être préparée. Choisissez-en une autre et réessayez.",
    );
  }
  if (lastFailure === "read") {
    throw new PhotoEditUploadError(
      "Cette photo n’a pas pu être lue. Choisissez-en une autre et réessayez.",
    );
  }
  throw new PhotoEditUploadError(
    "Cette photo reste trop volumineuse après réduction. Choisissez une autre image.",
  );
}
