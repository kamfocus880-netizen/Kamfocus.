import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { safeFileName, type SaveMediaInput, type SaveMediaResult } from "./save-media-types";

/**
 * Enregistrement direct sur l’appareil (application mobile).
 * Le fichier est téléchargé dans le cache, puis :
 * - photo / vidéo : enregistré dans la galerie (expo-media-library, demande d’autorisation) ;
 * - musique : Android → bibliothèque musicale, sinon dossier choisi ; iPhone → menu « Enregistrer dans Fichiers ».
 * Si le module galerie n’existe pas dans cette version installée de l’application, ou si l’autorisation est
 * refusée, le menu de partage prend le relais.
 */
type MediaLibraryModule = typeof import("expo-media-library");

async function loadMediaLibrary(): Promise<MediaLibraryModule | null> {
  try {
    return await import("expo-media-library");
  } catch {
    return null;
  }
}

async function shareFile(uri: string, input: SaveMediaInput): Promise<SaveMediaResult> {
  if (!(await Sharing.isAvailableAsync())) throw new Error("download-failed");
  await Sharing.shareAsync(uri, {
    mimeType: input.contentType,
    UTI: input.kind === "video" ? "public.movie" : input.kind === "image" ? "public.image" : "public.audio",
    dialogTitle: "Kam Focus",
  });
  return { status: "shared" };
}

async function saveToChosenFolder(uri: string, input: SaveMediaInput): Promise<SaveMediaResult> {
  const access = FileSystem.StorageAccessFramework;
  const permission = await access.requestDirectoryPermissionsAsync(access.getUriForDirectoryInRoot("Download"));
  if (!permission.granted || !permission.directoryUri) return { status: "cancelled" };
  const extension = /\.([^.]+)$/.exec(input.fileName)?.[1];
  const baseName = extension ? input.fileName.slice(0, -(extension.length + 1)) : input.fileName;
  const destination = await access.createFileAsync(permission.directoryUri, baseName, input.contentType);
  await FileSystem.copyAsync({ from: uri, to: destination });
  return { status: "saved-files" };
}

export async function saveMediaToDevice(input: SaveMediaInput): Promise<SaveMediaResult> {
  if (!FileSystem.cacheDirectory) throw new Error("download-failed");
  const target = `${FileSystem.cacheDirectory}${Date.now()}-${safeFileName(input.fileName)}`;
  const downloaded = await FileSystem.downloadAsync(input.url, target);
  if (downloaded.status < 200 || downloaded.status >= 300) throw new Error("download-failed");
  try {
    const library = await loadMediaLibrary();
    if (library && (input.kind === "image" || input.kind === "video" || Platform.OS === "android")) {
      try {
        const permission = input.kind === "music"
          ? await library.requestPermissionsAsync(true, ["audio"])
          : await library.requestPermissionsAsync(true, [input.kind === "video" ? "video" : "photo"]);
        if (permission.granted) {
          await library.saveToLibraryAsync(downloaded.uri);
          return { status: input.kind === "music" ? "saved-files" : "saved-gallery" };
        }
        if (input.kind !== "music") {
          await shareFile(downloaded.uri, input).catch(() => undefined);
          return { status: "permission-denied" };
        }
      } catch {
        // module natif indisponible ou refus du système : repli ci-dessous
      }
    }
    if (Platform.OS === "android") return await saveToChosenFolder(downloaded.uri, input);
    return await shareFile(downloaded.uri, input);
  } finally {
    await FileSystem.deleteAsync(downloaded.uri, { idempotent: true }).catch(() => undefined);
  }
}
