import type { Express } from "express";
import { Readable } from "node:stream";
import { StorageUnavailableError, storageGetSignedUrl } from "../storage";
import { contentDisposition, verifyDownloadToken } from "../services/download-token";
import { verifyMediaLinkToken } from "../services/media-link";

/**
 * Seules les photos de profil passent par ce lien public (balise <Image> sans jeton).
 * Tout le reste du bucket privé (preuves de paiement, photos de référence, créations) reste
 * accessible uniquement par lien signé délivré après contrôle d’identité.
 */
export const PUBLIC_MEDIA_PREFIXES = ["avatars/"] as const;

export function isPublicMediaKey(key: string): boolean {
  if (!key || key.includes("..") || key.includes("\\") || key.includes("\0") || key.includes("//")) return false;
  return PUBLIC_MEDIA_PREFIXES.some((prefix) => key.startsWith(prefix)) && /^avatars\/\d+\/[A-Za-z0-9._-]+$/.test(key);
}

/** Types que l’on accepte de renvoyer en pièce jointe (jamais de HTML ni de script). */
const DOWNLOADABLE_TYPE = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|quicktime|webm)|audio\/(mpeg|mp3|wav|x-wav|mp4|aac|ogg|webm|flac))$/;

export function registerStorageProxy(app: Express) {
  // Téléchargement direct : même origine, « Content-Disposition: attachment », donc le navigateur
  // enregistre le fichier au lieu de l’ouvrir (aussi pour un <a download> ou un fetch → blob).
  app.get("/api/download/:token", async (req, res) => {
    const claims = verifyDownloadToken(String(req.params.token ?? ""));
    const normalizedContentType = claims?.contentType.split(";")[0].trim().toLowerCase() ?? "";
    if (!claims || !DOWNLOADABLE_TYPE.test(normalizedContentType)) {
      res.status(404).type("text/plain").send("Ce lien de téléchargement a expiré. Réessayez depuis l’application.");
      return;
    }
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    try {
      const upstream = await fetch(await storageGetSignedUrl(claims.key), { signal: controller.signal });
      if (!upstream.ok || !upstream.body) {
        await upstream.body?.cancel().catch(() => undefined);
        res.status(upstream.status === 404 ? 404 : 502).type("text/plain").send("Le fichier n’est pas disponible pour le moment.");
        return;
      }
      res.status(200);
      res.set({
        "Content-Type": normalizedContentType,
        "Content-Disposition": contentDisposition(claims.fileName),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Access-Control-Expose-Headers": "Content-Disposition, Content-Length",
      });
      const length = upstream.headers.get("content-length");
      if (length) res.set("Content-Length", length);
      Readable.fromWeb(upstream.body as never).on("error", () => res.destroy()).pipe(res);
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof StorageUnavailableError ? error.message : "Le stockage des médias est indisponible.";
      console.error(`[storage] téléchargement refusé : ${message}`);
      if (!res.headersSent) res.status(503).type("text/plain").send(message);
    }
  });

  // Lien média kamfocus.com/m/<jeton> : valide le jeton, puis redirige vers un lien signé Supabase frais (rien ne transite par le serveur).
  app.get("/m/:token", async (req, res) => {
    const key = verifyMediaLinkToken(String(req.params.token ?? ""));
    if (!key) {
      res.status(404).type("text/plain").send("Ce lien a expiré. Rouvrez le contenu depuis Kam Focus.");
      return;
    }
    try {
      const url = await storageGetSignedUrl(key);
      res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" });
      res.redirect(307, url);
    } catch (error) {
      const message = error instanceof StorageUnavailableError ? error.message : "Le stockage des médias est indisponible.";
      console.error(`[storage] lien média refusé : ${message}`);
      res.status(503).type("text/plain").send(message);
    }
  });

  app.get("/media/*", async (req, res) => {
    const key = (req.params as Record<string, string>)[0];
    if (!key) {
      res.status(400).type("text/plain").send("Chemin de média manquant.");
      return;
    }
    if (!isPublicMediaKey(key)) {
      res.status(404).type("text/plain").send("Cette adresse n’existe pas.");
      return;
    }
    try {
      const url = await storageGetSignedUrl(key);
      res.set("Cache-Control", "no-store");
      res.redirect(307, url);
    } catch (error) {
      const message = error instanceof StorageUnavailableError
        ? error.message
        : "Le stockage des médias est indisponible.";
      console.error(`[storage] lecture refusée : ${message}`);
      res.status(503).type("text/plain").send(message);
    }
  });
}
