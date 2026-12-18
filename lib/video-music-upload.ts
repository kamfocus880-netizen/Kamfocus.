import {
  VIDEO_MUSIC_MAX_BYTES,
  inferVideoMusicContentType,
  type VideoMusicInput,
} from "@/shared/video-music";

export type VideoMusicSelection = {
  file: File;
  name: string;
  size: number;
  previewUrl: string;
};

export class VideoMusicUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VideoMusicUploadError";
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export async function prepareVideoMusicUpload(selection: VideoMusicSelection): Promise<VideoMusicInput> {
  if (!selection.file || selection.size <= 0) {
    throw new VideoMusicUploadError("Ce fichier audio est vide. Choisissez-en un autre.");
  }
  if (selection.size > VIDEO_MUSIC_MAX_BYTES) {
    throw new VideoMusicUploadError("Cette musique dépasse 8 Mo. Choisissez un fichier plus léger.");
  }
  const contentType = inferVideoMusicContentType(selection.file.type, selection.name);
  if (!contentType) {
    throw new VideoMusicUploadError("Format non pris en charge. Choisissez un fichier MP3, WAV, M4A, AAC ou OGG.");
  }
  try {
    const buffer = await selection.file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.byteLength === 0 || bytes.byteLength > VIDEO_MUSIC_MAX_BYTES) {
      throw new VideoMusicUploadError("Cette musique dépasse 8 Mo ou est vide.");
    }
    return {
      contentType,
      dataBase64: bytesToBase64(bytes),
      fileName: selection.name.slice(0, 160),
    };
  } catch (error) {
    if (error instanceof VideoMusicUploadError) throw error;
    throw new VideoMusicUploadError("Impossible de lire ce fichier audio. Réessayez avec un autre fichier.");
  }
}
