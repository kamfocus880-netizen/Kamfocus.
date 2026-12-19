import express, { type Express } from "express";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** The same Expo export is served by the production container; Metro stays separate in development. */
export function registerWebAssets(app: Express, webRoot = path.resolve(process.cwd(), "web-dist")): boolean {
  const indexFile = path.join(webRoot, "index.html");
  if (!existsSync(indexFile)) return false;

  const manifestPath = path.join(webRoot, "routes.json");
  if (!existsSync(manifestPath)) {
    throw new Error("routes.json est absent du dossier web. Copiez public/routes.json à côté de index.html (pnpm web:build le fait si le fichier est dans public/).");
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    routes: { path: string }[];
  };
  const pagePaths = new Set(manifest.routes.map((route) => route.path));

  // API misses must not look like a successful application page.
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Cette adresse n’existe pas." });
  });
  app.use("/_expo/static", express.static(path.join(webRoot, "_expo/static"), {
    immutable: true,
    maxAge: "1y",
    fallthrough: false,
    dotfiles: "deny",
  }));
  // robots.txt et sitemap.xml (Google Search Console) : servis explicitement avec le bon type,
  // avant les fichiers statiques et le repli des pages.
  for (const [route, type] of [["/robots.txt", "text/plain; charset=utf-8"], ["/sitemap.xml", "application/xml; charset=utf-8"]] as const) {
    app.get(route, (_req, res, next) => {
      const file = path.join(webRoot, route.slice(1));
      if (!existsSync(file)) { next(); return; }
      res.setHeader("Content-Type", type);
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.sendFile(file, (error) => { if (error) next(error); });
    });
  }
  // Service worker des notifications push : jamais mis en cache, portée « / ».
  app.get("/sw.js", (_req, res, next) => {
    const file = path.join(webRoot, "sw.js");
    if (!existsSync(file)) { next(); return; }
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    res.setHeader("Service-Worker-Allowed", "/");
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(file, (error) => { if (error) next(error); });
  });
  app.get("/manifest.json", (_req, res, next) => {
    const file = path.join(webRoot, "manifest.json");
    if (!existsSync(file)) { next(); return; }
    res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.sendFile(file, (error) => { if (error) next(error); });
  });
  app.use(express.static(webRoot, {
    index: "index.html",
    extensions: ["html"],
    dotfiles: "deny",
    setHeaders(res, file) {
      if (file.endsWith(".html")) res.setHeader("Cache-Control", "no-store");
      else if (/\.[a-f0-9]{32}\./.test(file)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      else if (/\.(?:png|jpe?g|webp|svg|ico|woff2?|ttf)$/i.test(file)) res.setHeader("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
      else res.setHeader("Cache-Control", "no-cache");
    },
  }));
  app.get("*", (req, res, next) => {
    const pagePath = req.path.replace(/\/+$/, "") || "/";
    if (!pagePaths.has(pagePath)) {
      res.status(404).type("text/plain").send("Cette adresse n’existe pas.");
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(indexFile, (error) => { if (error) next(error); });
  });
  return true;
}
