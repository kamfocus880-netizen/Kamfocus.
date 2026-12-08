import type { Express } from "express";
import { StorageUnavailableError, storageGetSignedUrl } from "../storage";

export function registerStorageProxy(app: Express) {
  app.get("/media/*", async (req, res) => {
    const key = (req.params as Record<string, string>)[0];
    if (!key) {
      res.status(400).type("text/plain").send("Chemin de média manquant.");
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
