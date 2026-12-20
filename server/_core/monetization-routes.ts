import type { Express, Request, Response } from "express";
import { RateLimiter, clientIp } from "./security";
import { publicMonetizationConfig, validateProOrder } from "../../shared/monetization";
import { createProOrder, loadMonetizationSettings } from "../services/monetization";

/** 5 commandes pro par heure et par adresse IP (en plus de la limite globale /api). */
export const proOrderLimiter = new RateLimiter(5, 60 * 60_000);

type Deps = {
  loadConfig?: typeof loadMonetizationSettings;
  saveOrder?: typeof createProOrder;
  limiter?: RateLimiter;
};

export function registerMonetizationRoutes(app: Express, deps: Deps = {}): void {
  const loadConfig = deps.loadConfig ?? loadMonetizationSettings;
  const saveOrder = deps.saveOrder ?? createProOrder;
  const limiter = deps.limiter ?? proOrderLimiter;

  // Configuration publique (aucune donnée privée) : publicité, sponsor, WhatsApp pro, pack Créateur.
  app.get("/api/monetization-config", async (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-cache");
    try {
      res.json(publicMonetizationConfig(await loadConfig()));
    } catch {
      const { readMonetizationSettings } = await import("../../shared/monetization");
      res.json(publicMonetizationConfig(readMonetizationSettings({})));
    }
  });

  app.post("/api/pro-orders", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const hit = limiter.hit(clientIp(req));
    if (!hit.allowed) {
      res.setHeader("Retry-After", String(hit.retryAfterSeconds));
      res.status(429).json({ ok: false, error: "Trop de demandes envoyées. Réessayez dans un moment." });
      return;
    }
    const checked = validateProOrder(req.body);
    if (!checked.ok) {
      res.status(400).json({ ok: false, error: checked.error });
      return;
    }
    try {
      const created = await saveOrder(checked.value);
      res.status(201).json({ ok: true, id: created.id });
    } catch (error) {
      console.error("[pro-orders] enregistrement impossible :", error instanceof Error ? error.message.slice(0, 200) : "erreur");
      res.status(503).json({ ok: false, error: "Votre demande n’a pas pu être enregistrée. Réessayez dans un moment." });
    }
  });
}
