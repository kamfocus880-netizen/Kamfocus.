import * as ImageManipulator from "expo-image-manipulator";
import type { ImagePickerAsset } from "expo-image-picker";
import { VIDEO_REFERENCE_MAX_BYTES, type VideoReferenceInput } from "@/shared/video-inspiration";

const MAX_IMAGE_DIMENSION = 1_024;
const JPEG_QUALITY = 0.6;

export class VideoReferenceUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VideoReferenceUploadError";
  }
}

function decodedBase64Size(base64: string): number {
  const normalized = base64.replace(/\s/g, "");
  const padding = normalized.endsWith("==") ? 2 : normalized.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((normalized.length * 3) / 4) - padding);
}

export async function prepareVideoReferenceUpload(asset: ImagePickerAsset): Promise<VideoReferenceInput> {
  const resize = asset.width >= asset.height
    ? asset.width > MAX_IMAGE_DIMENSION ? { width: MAX_IMAGE_DIMENSION } : undefined
    : asset.height > MAX_IMAGE_DIMENSION ? { height: MAX_IMAGE_DIMENSION } : undefined;
  const actions = resize ? [{ resize }] : [];

  let result: ImageManipulator.ImageResult;
  try {
    result = await ImageManipulator.manipulateAsync(asset.uri, actions, {
      compress: JPEG_QUALITY,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: true,
    });
  } catch {
    throw new VideoReferenceUploadError("Cette photo n’a pas pu être préparée. Choisissez-en une autre et réessayez.");
  }

  if (!result.base64) {
    throw new VideoReferenceUploadError("Cette photo n’a pas pu être lue. Choisissez-en une autre et réessayez.");
  }
  if (decodedBase64Size(result.base64) > VIDEO_REFERENCE_MAX_BYTES) {
    throw new VideoReferenceUploadError("Cette photo reste trop volumineuse après réduction. Choisissez une autre image.");
  }

  return {
    kind: "upload",
    image: {
      contentType: "image/jpeg",
      dataBase64: result.base64,
    },
  };
}
