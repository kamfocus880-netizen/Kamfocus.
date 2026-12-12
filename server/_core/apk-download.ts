import type { Express } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ENV } from "./env";
import { createApiRateLimit, RateLimiter } from "./security";

export const APK_ROUTES = ["/kamfocus.apk", "/download/kamfocus.apk"] as const;
export const APK_FILE_NAME = "kamfocus.apk";
export const APK_CONTENT_TYPE = "application/vnd.android.package-archive";
/**
 * L’APK (≈ 67 Mo) dépasse la limite de 50 Mo par fichier de Supabase Storage : il est conservé en deux morceaux
 * dans le bucket public « downloads » du projet Kam Focus, et recollé à la volée ici (adresse Supabase jamais montrée).
 */
export const APK_BUCKET = "downloads";
export const APK_PART_NAMES = ["kamfocus.apk.part1", "kamfocus.apk.part2"] as const;

export function defaultApkPartUrls(supabaseUrl: string = ENV.supabaseUrl): string[] {
  const base = supabaseUrl.trim().replace(/\/$/, "");
  if (!base) return [];
  return APK_PART_NAMES.map((name) => `${base}/storage/v1/object/public/${APK_BUCKET}/${name}`);
}

/** Sert l’application Android sous le nom kamfocus.apk (téléchargement, jamais affichée dans le navigateur). */
export function registerApkDownload(app: Express, partUrls: () => string[] = defaultApkPartUrls): void {
  const limit = createApiRateLimit({ global: new RateLimiter(30, 5 * 60_000), rules: [] });
  for (const route of APK_ROUTES) {
    app.get(route, limit, async (req, res) => {
      const urls = partUrls();
      const abort = new AbortController();
      res.on("close", () => abort.abort());
      const unavailable = () => {
        if (!res.headersSent) res.status(404).type("text/plain").send("L’application Android n’est pas disponible pour le moment.");
      };
      if (!urls.length) { unavailable(); return; }
      try {
        const parts = await Promise.all(urls.map((url) => fetch(url, { signal: abort.signal })));
        if (parts.some((part) => !part.ok || !part.body)) {
          for (const part of parts) void part.body?.cancel().catch(() => undefined);
          unavailable();
          return;
        }
        const total = parts.reduce((sum, part) => sum + Number(part.headers.get("content-length") ?? NaN), 0);
        res.status(200);
        res.setHeader("Content-Type", APK_CONTENT_TYPE);
        res.setHeader("Content-Disposition", `attachment; filename="${APK_FILE_NAME}"`);
        res.setHeader("Cache-Control", "public, max-age=300");
        res.setHeader("X-Content-Type-Options", "nosniff");
        if (Number.isFinite(total) && total > 0) res.setHeader("Content-Length", String(total));
        if (req.method === "HEAD") {
          for (const part of parts) void part.body?.cancel().catch(() => undefined);
          res.end();
          return;
        }
        async function* chunks() {
          for (const part of parts) yield* (part.body as unknown as AsyncIterable<Uint8Array>);
        }
        await pipeline(Readable.from(chunks()), res);
      } catch (error) {
        if (abort.signal.aborted) return;
        if (res.headersSent) { res.destroy(); return; }
        console.error(`[apk] téléchargement impossible : ${error instanceof Error ? error.message.slice(0, 160) : "erreur"}`);
        res.status(502).type("text/plain").send("Le téléchargement n’a pas pu démarrer. Réessayez dans un instant.");
      }
    });
  }
}
