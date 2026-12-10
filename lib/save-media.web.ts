import { safeFileName, type SaveMediaInput, type SaveMediaResult } from "./save-media-types";

/**
 * Enregistrement direct sur l’appareil (Web).
 * - Ordinateur et Android (Chrome) : lien <a download> vers /api/download/<jeton>. Le serveur répond avec
 *   « Content-Disposition: attachment » : le fichier va dans les téléchargements, sans lecteur ni nouvel onglet.
 * - iPhone / iPad (Safari) : le fichier est récupéré, puis le menu de partage propose « Enregistrer la
 *   vidéo / l’image » (galerie). Si Safari refuse le partage après l’attente du téléchargement, on renvoie
 *   « ready » : un second toucher ouvre le menu. Sans partage de fichiers, repli sur le lien en pièce jointe.
 */
export function isIosBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent ?? "";
  return /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && (navigator.maxTouchPoints ?? 0) > 1);
}

function absoluteUrl(path: string): string {
  return new URL(path, typeof window !== "undefined" ? window.location.href : "https://kamfocus.com").toString();
}

function clickDownloadLink(href: string, fileName: string) {
  const link = document.createElement("a");
  link.href = href;
  link.download = fileName;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  setTimeout(() => link.remove(), 1_000);
}

async function fetchFile(href: string, fileName: string, contentType: string): Promise<File> {
  const response = await fetch(href, { credentials: "omit" });
  if (!response.ok) throw new Error("download-failed");
  const blob = await response.blob();
  return new File([blob], fileName, { type: blob.type && blob.type !== "application/octet-stream" ? blob.type : contentType });
}

function isAbort(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: string }).name === "AbortError";
}

export async function saveMediaToDevice(input: SaveMediaInput): Promise<SaveMediaResult> {
  if (typeof document === "undefined") throw new Error("download-failed");
  const fileName = safeFileName(input.fileName);
  const href = absoluteUrl(input.downloadPath ?? input.url);

  if (isIosBrowser() && typeof navigator.share === "function" && typeof navigator.canShare === "function") {
    const file = await fetchFile(href, fileName, input.contentType);
    if (navigator.canShare({ files: [file] })) {
      const share = async (): Promise<SaveMediaResult> => {
        try {
          await navigator.share({ files: [file], title: "Kam Focus" });
          return { status: "shared" };
        } catch (error) {
          if (isAbort(error)) return { status: "cancelled" };
          throw error;
        }
      };
      try {
        return await share();
      } catch {
        // Safari exige un toucher récent pour ouvrir le menu : on propose un second toucher.
        return { status: "ready", finish: share };
      }
    }
  }

  if (input.downloadPath) {
    clickDownloadLink(href, fileName);
    return { status: "downloaded" };
  }
  // Lien direct d’une autre origine : l’attribut download serait ignoré, on passe par un blob.
  const file = await fetchFile(href, fileName, input.contentType);
  const objectUrl = URL.createObjectURL(file);
  clickDownloadLink(objectUrl, fileName);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  return { status: "downloaded" };
}
