import type { Express, Request, Response } from "express";
import { Readable } from "node:stream";
import { isShareId, sharePublicOrigin } from "../../shared/share-links";
import { ENV } from "./env";
import { resolveShare, type ResolvedShare } from "../services/share-links";
import { renderSharePage, renderUnavailablePage, shareLocale, SHARE_PLAYER_SCRIPT } from "../services/share-page";
import { shareThumbnail } from "../services/share-thumbnail";
import { contentDisposition } from "../services/download-token";
import { StorageUnavailableError, storageGetSignedUrl } from "../storage";

export type ShareRouteDeps = {
  resolve: (id: string) => Promise<ResolvedShare | null>;
  signedUrl: (key: string) => Promise<string>;
  fetchImpl: typeof fetch;
  thumbnail: typeof shareThumbnail;
  origin: (req: Request) => string;
};

function requestOrigin(req: Request): string {
  const configured = sharePublicOrigin(ENV.publicOrigin);
  const host = (req.headers.host ?? "").toLowerCase().replace(/:\d+$/, "");
  // En développement local, l’adresse de la requête est utilisée pour que les liens restent testables.
  if (/^(localhost|127\.0\.0\.1)$/.test(host)) return `${req.protocol}://${req.headers.host}`;
  return configured;
}

const defaultDeps: ShareRouteDeps = {
  resolve: resolveShare,
  signedUrl: (key) => storageGetSignedUrl(key),
  fetchImpl: (input, init) => fetch(input, init),
  thumbnail: shareThumbnail,
  origin: requestOrigin,
};

function sendPage(res: Response, status: number, html: string, cache: string): void {
  res.status(status);
  res.set({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": cache, Vary: "Accept-Language" });
  res.send(html);
}

/**
 * Liens de partage permanents : /s/<id> (page + aperçu), /s/<id>/media (fichier, Range pris en charge) et
 * /s/<id>/poster.jpg (miniature). L’adresse du stockage n’apparaît jamais : un lien signé neuf est demandé à chaque lecture.
 */
export function registerShareRoutes(app: Express, overrides: Partial<ShareRouteDeps> = {}): void {
  const deps = { ...defaultDeps, ...overrides };

  app.get("/share-player.js", (_req, res) => {
    res.set({ "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "public, max-age=3600" });
    res.send(SHARE_PLAYER_SCRIPT);
  });

  app.get("/s/:id", async (req, res) => {
    const locale = shareLocale(req.query.lang, req.headers["accept-language"]);
    const id = String(req.params.id ?? "");
    try {
      const share = isShareId(id) ? await deps.resolve(id) : null;
      if (!share) { sendPage(res, 404, renderUnavailablePage(locale), "no-store"); return; }
      sendPage(res, 200, renderSharePage({ id, kind: share.kind, contentType: share.contentType, description: share.description, origin: deps.origin(req), locale }), "public, max-age=60");
    } catch (error) {
      console.error(`[share] page indisponible : ${error instanceof Error ? error.name : "erreur"}`);
      sendPage(res, 503, renderUnavailablePage(locale), "no-store");
    }
  });

  app.get("/s/:id/poster.jpg", async (req, res) => {
    const id = String(req.params.id ?? "");
    try {
      const share = isShareId(id) ? await deps.resolve(id) : null;
      if (!share) { res.status(404).type("text/plain").send("Cette adresse n’existe pas."); return; }
      const image = await deps.thumbnail(id, share.kind, () => deps.signedUrl(share.mediaKey));
      if (!image) { res.status(404).type("text/plain").send("Cette adresse n’existe pas."); return; }
      res.set({ "Content-Type": "image/jpeg", "Content-Length": String(image.length), "Cache-Control": "public, max-age=3600" });
      res.send(image);
    } catch (error) {
      console.error(`[share] miniature indisponible : ${error instanceof Error ? error.name : "erreur"}`);
      res.status(503).type("text/plain").send("La miniature est indisponible pour le moment.");
    }
  });

  const media = async (req: Request, res: Response) => {
    const id = String(req.params.id ?? "");
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    try {
      const share = isShareId(id) ? await deps.resolve(id) : null;
      if (!share) { res.status(404).type("text/plain").send("Cette adresse n’existe pas."); return; }
      const range = typeof req.headers.range === "string" && /^bytes=\d*-\d*(,\s*\d*-\d*)*$/.test(req.headers.range) ? req.headers.range : undefined;
      const upstream = await deps.fetchImpl(await deps.signedUrl(share.mediaKey), { headers: range ? { Range: range } : {}, signal: controller.signal });
      if (upstream.status === 416) {
        await upstream.body?.cancel().catch(() => undefined);
        const total = /\/(\d+)$/.exec(upstream.headers.get("content-range") ?? "")?.[1];
        res.status(416).set("Content-Range", `bytes */${total ?? "*"}`).end();
        return;
      }
      if (!upstream.ok || !upstream.body) {
        await upstream.body?.cancel().catch(() => undefined);
        res.status(upstream.status === 404 ? 404 : 502).type("text/plain").send("Le fichier n’est pas disponible pour le moment.");
        return;
      }
      const download = req.query.download === "1";
      const fileName = `kam-focus-${share.kind}-${share.id}.${share.extension}`;
      res.status(upstream.status === 206 ? 206 : 200);
      res.set({
        "Content-Type": share.contentType,
        "Content-Disposition": download ? contentDisposition(fileName) : "inline",
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "cross-origin",
        "Access-Control-Expose-Headers": "Content-Length, Content-Range, Content-Disposition",
      });
      const length = upstream.headers.get("content-length");
      const contentRange = upstream.headers.get("content-range");
      if (length) res.set("Content-Length", length);
      if (contentRange) res.set("Content-Range", contentRange);
      if (req.method === "HEAD") {
        await upstream.body.cancel().catch(() => undefined);
        res.end();
        return;
      }
      Readable.fromWeb(upstream.body as never).on("error", () => res.destroy()).pipe(res);
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof StorageUnavailableError ? error.message : "Le stockage des médias est indisponible.";
      console.error(`[share] lecture refusée : ${error instanceof Error ? error.name : "erreur"}`);
      if (!res.headersSent) res.status(503).type("text/plain").send(message);
    }
  };
  app.get("/s/:id/media", media);
  app.head("/s/:id/media", media);
}
