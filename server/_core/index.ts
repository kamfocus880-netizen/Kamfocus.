import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { createCorsMiddleware } from "./cors";
import { describeFeatures, logFeatureReport, type FeatureReport } from "./features";
import { sql } from "drizzle-orm";
import { ensureAppSettings, getDb, readAppSettings } from "../db";
import { startCryptoConfirmationWorker } from "../services/crypto-confirmation-worker";
import { startMediaWorker } from "../services/media-service";
import { registerWebAssets } from "./web-assets";
import { ENV } from "./env";

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : "erreur inconnue";
  return message.replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://***").slice(0, 300);
}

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
    await db.execute(sql`select 1`);
    try {
      settings = await readAppSettings();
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

  app.use(createCorsMiddleware());
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  registerStorageProxy(app);

  app.get("/api/health", async (_req, res) => {
    try {
      const { features, settings } = await liveFeatures();
      res.json({ ok: true, timestamp: Date.now(), features, settings });
    } catch (error) {
      console.error(`[api] health check failed: ${safeError(error)}`);
      res.status(500).json({
        ok: false,
        error: safeError(error),
        features: describeFeatures(),
      });
    }
  });

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    }),
  );
  const webReady = registerWebAssets(app);
  if (process.env.NODE_ENV === "production" && !webReady) {
    throw new Error("Les pages de l’application sont absentes (web-dist). Lancez pnpm web:build avant le démarrage en production.");
  }

  if (ENV.mediaWorkerEnabled) startMediaWorker();
  startCryptoConfirmationWorker();
  const port = parseInt(process.env.PORT || "3000", 10);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`PORT invalide (${process.env.PORT ?? ""}). Indiquez un numéro de port, par exemple 3000.`);
  }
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

startServer().catch((error: unknown) => {
  console.error(`[api] server failed to start: ${safeError(error)}`);
  process.exitCode = 1;
});
