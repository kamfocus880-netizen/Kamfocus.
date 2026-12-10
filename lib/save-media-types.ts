export type SaveMediaKind = "image" | "video" | "music";

export type SaveMediaInput = {
  /** Lien signé direct du stockage (utilisé par l’application mobile). */
  url: string;
  /** Chemin /api/download/<jeton> qui répond en pièce jointe (utilisé par le Web, même origine). */
  downloadPath?: string | null;
  fileName: string;
  contentType: string;
  kind: SaveMediaKind;
};

export type SaveMediaResult =
  /** Le navigateur a lancé le téléchargement (dossier Téléchargements). */
  | { status: "downloaded" }
  /** Le menu de partage a été ouvert avec le fichier (iPhone : « Enregistrer la vidéo/l’image »). */
  | { status: "shared" }
  | { status: "saved-gallery" }
  | { status: "saved-files" }
  | { status: "cancelled" }
  | { status: "permission-denied" }
  /** iPhone : le fichier est prêt, un second toucher ouvre le menu « Enregistrer ». */
  | { status: "ready"; finish: () => Promise<SaveMediaResult> };

export function safeFileName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "").slice(0, 120);
  return cleaned || "kam-focus";
}
