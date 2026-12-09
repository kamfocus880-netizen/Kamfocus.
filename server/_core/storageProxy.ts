import type { Express } from "express";
import { StorageUnavailableError, storageGetSignedUrl } from "../storage";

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

export function registerStorageProxy(app: Express) {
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
