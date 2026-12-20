import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerStorageProxy } from "./storageProxy";
import { registerShareRoutes } from "./share-routes";
import { registerApkDownload } from "./apk-download";
import { registerMonetizationRoutes } from "./monetization-routes";
import { readAppRelease } from "../services/app-release";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { createCorsMiddleware } from "./cors";
import { createCanonicalHostRedirect } from "./canonical-host";
import { describeFeatures, logFeatureReport, type FeatureReport } from "./features";
import { sql } from "drizzle-orm";
import { ensureAppSettings, getDb, readAppSettings } from "../db";
import { startCryptoConfirmationWorker } from "../services/crypto-confirmation-worker";
import { startMediaWorker } from "../services/media-service";
import { startEmailReminderWorker } from "../services/email-reminder";
import { registerWebAssets } from "./web-assets";
import { ENV } from "./env";
import { getPushPublicKey } from "../services/push-notifications";
import path from "node:path";
import { closeDb } from "../db";
import {
  buildContentSecurityPolicy,
  collectInlineScriptHashes,
  createApiRateLimit,
  createSecurityHeaders,
  RateLimiter,
  redactForLog,
  withTimeout,
} from "./security";

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : "erreur inconnue";
  return redactForLog(message).slice(0, 300);
}

/** Tailles maximales des corps JSON : les envois de fichiers (base64) passent par quelques procédures seulement. */
const LARGE_BODY_PROCEDURE = /(^|,)(media\.|wallet\.submit\w*(Proof)|profile\.uploadAvatar|community\.)/;
export const LARGE_JSON_LIMIT = "20mb";
export const DEFAULT_JSON_LIMIT = "1mb";

async function liveFeatures(): Promise<{ features: FeatureReport; settings: Record<string, string> }> {
  const features = describeFeatures();
  let settings: Record<string, string> = {};
  if (!features.database.enabled) return { features, settings };
  try {
    const db = await getDb();
    if (!db) {
      features.database = {
        enabled: false,
        reason: "DATABASE_URL est défini mais la connexion Postgres n’a pas pu être préparée.",
      };
      return { features, settings };
    }
    await withTimeout(db.execute(sql`select 1`), 5_000, "Postgres ne répond pas (5 s)");
    try {
      settings = await withTimeout(readAppSettings(), 5_000, "app_settings ne répond pas (5 s)");
    } catch (error) {
      features.database = {
        enabled: true,
        reason: `Postgres répond, mais app_settings est illisible (${safeError(error)}). Exécutez supabase/migrations dans l’éditeur SQL.`,
      };
    }
  } catch (error) {
    features.database = {
      enabled: false,
      reason: `Postgres injoignable : ${safeError(error)}`,
    };
  }
  return { features, settings };
}

async function startServer() {
  const app = express();
  const server = createServer(app);

  app.disable("x-powered-by");
  const webRoot = path.resolve(process.cwd(), "web-dist");
  app.use(createCanonicalHostRedirect());
  app.use(createSecurityHeaders(buildContentSecurityPolicy(collectInlineScriptHashes(webRoot))));
  app.use(createCorsMiddleware());
  app.use("/api", createApiRateLimit());
  app.use("/media", createApiRateLimit({ global: new RateLimiter(300, 5 * 60_000), rules: [] }));
  app.use("/s", createApiRateLimit({ global: new RateLimiter(600, 5 * 60_000), rules: [] }));
  const largeJson = express.json({ limit: LARGE_JSON_LIMIT });
  const smallJson = express.json({ limit: DEFAULT_JSON_LIMIT });
  app.use((req, res, next) => {
    let procedures = req.path.startsWith("/api/trpc/") ? req.path.slice("/api/trpc/".length) : "";
    try { procedures = decodeURIComponent(procedures); } catch { /* valeur brute */ }
    return (LARGE_BODY_PROCEDURE.test(procedures) ? largeJson : smallJson)(req, res, next);
  });
  app.use(express.urlencoded({ limit: "100kb", extended: false }));
  registerStorageProxy(app);
  registerShareRoutes(app);
  registerApkDownload(app);
  registerMonetizationRoutes(app);

  app.get("/api/health", async (_req, res) => {
    try {
      const { features, settings } = await liveFeatures();
      res.json({ ok: true, timestamp: Date.now(), features, settings });
    } catch (error) {
      console.error(`[api] health check failed: ${safeError(error)}`);
      res.status(500).json({
        ok: false,
        error: "Vérification de santé impossible.",
      });
    }
  });

  // Dernière version de l’APK Android : lue par l’application au démarrage (écran « Mise à jour disponible »).
  app.get("/api/app-version", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(await readAppRelease());
  });

  // Clé publique Web Push (VAPID) : publique par nature, utilisée par le navigateur pour s’abonner.
  app.get("/api/push/public-key", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.json(getPushPublicKey());
  });

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      onError({ error, path: procedure }) {
        if (error.code === "INTERNAL_SERVER_ERROR") {
          console.error(`[trpc] ${procedure ?? "?"} : ${redactForLog(error.cause ?? error)}`);
        }
      },
    }),
  );
  const webReady = registerWebAssets(app, webRoot);
  if (process.env.NODE_ENV === "production" && !webReady) {
    throw new Error("Les pages de l’application sont absentes (web-dist). Lancez pnpm web:build avant le démarrage en production.");
  }

  if (ENV.mediaWorkerEnabled) startMediaWorker();
  startEmailReminderWorker();
  startCryptoConfirmationWorker();
  const port = parseInt(process.env.PORT || "3000", 10);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`PORT invalide (${process.env.PORT ?? ""}). Indiquez un numéro de port, par exemple 3000.`);
  }
  // Délais HTTP : en-têtes 60 s, requête complète 5 min (envois lents en 3G), keep-alive > proxy Render.
  server.headersTimeout = 60_000;
  server.requestTimeout = 5 * 60_000;
  server.keepAliveTimeout = 65_000;
  registerProcessHandlers(server);
  server.listen(port, () => {
    console.log(`[api] server listening on port ${port}`);
    logFeatureReport();
    void ensureAppSettings().then((written) => {
      if (written) console.log("[api] réglages par défaut vérifiés (app_settings).");
    }).catch((error: unknown) => {
      console.error(`[api] impossible d’écrire app_settings : ${safeError(error)}. Exécutez supabase/migrations si la table n’existe pas. Le serveur reste démarré.`);
    });
  });
}

let shuttingDown = false;

/** Arrêt propre (SIGTERM de Render) : plus de nouvelles connexions, on laisse finir, puis on ferme Postgres. */
function gracefulShutdown(server: ReturnType<typeof createServer>, reason: string, exitCode = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[api] arrêt demandé (${reason}).`);
  const force = setTimeout(() => {
    console.error("[api] arrêt forcé après 10 s.");
    process.exit(exitCode || 1);
  }, 10_000);
  force.unref();
  server.close(() => {
    void closeDb().finally(() => {
      clearTimeout(force);
      process.exit(exitCode);
    });
  });
  server.closeIdleConnections?.();
}

function registerProcessHandlers(server: ReturnType<typeof createServer>): void {
  process.on("SIGTERM", () => gracefulShutdown(server, "SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown(server, "SIGINT"));
  process.on("unhandledRejection", (reason) => {
    // Journalisé sans arrêter le serveur : une promesse oubliée ne doit pas couper l’app pour tout le monde.
    console.error(`[api] promesse rejetée non gérée : ${redactForLog(reason)}`);
  });
  process.on("uncaughtException", (error) => {
    // État incertain : on journalise puis on redémarre proprement (Render relance le conteneur).
    console.error(`[api] exception non gérée : ${redactForLog(error)}`);
    gracefulShutdown(server, "uncaughtException", 1);
  });
}

startServer().catch((error: unknown) => {
  console.error(`[api] server failed to start: ${safeError(error)}`);
  process.exitCode = 1;
});
