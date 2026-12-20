/**
 * Monétisation Kam Focus : packs rapides, Pack Mensuel « Créateur », publicité / sponsors,
 * commandes « pub / clip pro ». Fonctions pures partagées entre le serveur et l’application.
 */

/** Packs de démarrage en un appui (FCFA). Le montant libre existant (100 à 50 000) reste disponible. */
export const QUICK_STARTER_PACKS_XAF = [500, 1_000, 2_500, 5_000, 10_000] as const;

/** Numéro WhatsApp des commandes pro fourni par Abdoulaye (modifiable dans l’Admin). */
export const DEFAULT_PRO_WHATSAPP = "23566698848";

export const PAYMENT_METHODS_BADGE = "Airtel Money · Moov Money · USDT · dès 500 FCFA";

export const CREATOR_PLAN_DEFAULTS = { priceXaf: 5_000, credits: 5_500, days: 30 } as const;

export const MONETIZATION_SETTING_KEYS = {
  adsenseClientId: "adsense_client_id",
  sponsorEnabled: "sponsor_banner_enabled",
  sponsorTitle: "sponsor_banner_title",
  sponsorText: "sponsor_banner_text",
  sponsorUrl: "sponsor_banner_url",
  sponsorCta: "sponsor_banner_cta",
  proWhatsapp: "pro_whatsapp_number",
  creatorPriceXaf: "creator_plan_price_xaf",
  creatorCredits: "creator_plan_credits",
  creatorDays: "creator_plan_days",
} as const;

export type MonetizationSettings = {
  adsenseClientId: string;
  sponsorEnabled: boolean;
  sponsorTitle: string;
  sponsorText: string;
  sponsorUrl: string;
  sponsorCta: string;
  proWhatsapp: string;
  creatorPriceXaf: number;
  creatorCredits: number;
  creatorDays: number;
};

export const ADSENSE_CLIENT_PATTERN = /^ca-pub-\d{16}$/;

export function normalizeAdsenseClientId(raw: unknown): string | null {
  const value = String(raw ?? "").trim().toLowerCase();
  if (!value) return "";
  // Accepte aussi l’identifiant éditeur « pub-… » copié depuis AdSense.
  const candidate = /^\d{16}$/.test(value) ? "ca-pub-" + value : value.startsWith("pub-") ? "ca-" + value : value;
  return ADSENSE_CLIENT_PATTERN.test(candidate) ? candidate : null;
}

/** Numéro WhatsApp international (chiffres uniquement, 8 à 15 chiffres). Vide = non configuré. */
export function normalizeWhatsappNumber(raw: unknown): string | null {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  if (!/^[+\d\s().-]+$/.test(value)) return null;
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  return /^\d{8,15}$/.test(digits) ? digits : null;
}

/** Lien du sponsor : https://… ou chemin interne « /… ». Vide autorisé. */
export function normalizeSponsorUrl(raw: unknown): string | null {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  if (value.length > 500) return null;
  if (/^\/(?!\/)[^\s]*$/.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function cleanText(raw: unknown, max: number): string {
  return String(raw ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}

function intSetting(raw: unknown, fallback: number, min: number, max: number): number {
  const value = Number.parseInt(String(raw ?? ""), 10);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback;
}

export function readMonetizationSettings(settings: Record<string, string | undefined>): MonetizationSettings {
  const k = MONETIZATION_SETTING_KEYS;
  return {
    adsenseClientId: normalizeAdsenseClientId(settings[k.adsenseClientId]) ?? "",
    sponsorEnabled: String(settings[k.sponsorEnabled] ?? "false").trim().toLowerCase() === "true",
    sponsorTitle: cleanText(settings[k.sponsorTitle], 80),
    sponsorText: cleanText(settings[k.sponsorText], 240),
    sponsorUrl: normalizeSponsorUrl(settings[k.sponsorUrl]) ?? "",
    sponsorCta: cleanText(settings[k.sponsorCta], 40),
    proWhatsapp: normalizeWhatsappNumber(settings[k.proWhatsapp]) ?? "",
    creatorPriceXaf: intSetting(settings[k.creatorPriceXaf], CREATOR_PLAN_DEFAULTS.priceXaf, 100, 1_000_000),
    creatorCredits: intSetting(settings[k.creatorCredits], CREATOR_PLAN_DEFAULTS.credits, 0, 1_000_000),
    creatorDays: intSetting(settings[k.creatorDays], CREATOR_PLAN_DEFAULTS.days, 1, 366),
  };
}

export type PublicMonetizationConfig = {
  adsenseClientId: string | null;
  sponsor: { title: string; text: string; url: string; cta: string } | null;
  proWhatsapp: string | null;
  creatorPlan: { priceXaf: number; credits: number; days: number };
  quickPacksXaf: number[];
  paymentMethodsBadge: string;
};

export function publicMonetizationConfig(settings: MonetizationSettings): PublicMonetizationConfig {
  const sponsorVisible = settings.sponsorEnabled && Boolean(settings.sponsorTitle || settings.sponsorText);
  return {
    adsenseClientId: settings.adsenseClientId || null,
    sponsor: sponsorVisible
      ? { title: settings.sponsorTitle, text: settings.sponsorText, url: settings.sponsorUrl, cta: settings.sponsorCta || "Découvrir" }
      : null,
    proWhatsapp: settings.proWhatsapp || null,
    creatorPlan: { priceXaf: settings.creatorPriceXaf, credits: settings.creatorCredits, days: settings.creatorDays },
    quickPacksXaf: [...QUICK_STARTER_PACKS_XAF],
    paymentMethodsBadge: PAYMENT_METHODS_BADGE,
  };
}

/**
 * Publicité dans l’application : uniquement pour un compte gratuit qui n’a JAMAIS acheté de crédits
 * et qui n’a pas d’abonnement Créateur actif. Dès qu’un achat est validé ou qu’un pack Créateur est actif, plus aucune pub.
 */
export function shouldShowAdsInApp(input: { authenticated: boolean; hasPurchasedCredits: boolean; creatorActive: boolean }): boolean {
  return input.authenticated && !input.hasPurchasedCredits && !input.creatorActive;
}

/** Seuil du bandeau « solde bas » dans le studio : sous le coût de la création ou sous 100 crédits. */
export const LOW_CREDIT_THRESHOLD = 100;

export function isLowCredit(balance: number | undefined, creationCost: number): boolean {
  if (balance === undefined || !Number.isFinite(balance)) return false;
  return balance < Math.max(LOW_CREDIT_THRESHOLD, creationCost);
}

export const PRO_ORDER_SERVICES = ["pub_video", "clip_musical", "pack_visuels", "musique_sur_mesure"] as const;
export type ProOrderService = (typeof PRO_ORDER_SERVICES)[number];
export const PRO_ORDER_SERVICE_LABELS: Record<ProOrderService, string> = {
  pub_video: "Pub vidéo",
  clip_musical: "Clip musical",
  pack_visuels: "Pack visuels",
  musique_sur_mesure: "Musique sur mesure",
};
export const PRO_ORDER_BUDGETS = ["moins_10000", "10000_25000", "25000_50000", "plus_50000", "a_discuter"] as const;
export type ProOrderBudget = (typeof PRO_ORDER_BUDGETS)[number];
export const PRO_ORDER_BUDGET_LABELS: Record<ProOrderBudget, string> = {
  moins_10000: "Moins de 10 000 FCFA",
  "10000_25000": "10 000 à 25 000 FCFA",
  "25000_50000": "25 000 à 50 000 FCFA",
  plus_50000: "Plus de 50 000 FCFA",
  a_discuter: "À discuter",
};
export const PRO_ORDER_STATUSES = ["nouveau", "en_cours", "termine", "annule"] as const;
export type ProOrderStatus = (typeof PRO_ORDER_STATUSES)[number];

export type ProOrderInput = { name: string; contact: string; service: ProOrderService; budget: ProOrderBudget; brief: string };

export function validateProOrder(body: unknown): { ok: true; value: ProOrderInput } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Formulaire invalide." };
  const raw = body as Record<string, unknown>;
  // Champ piège anti-robot : doit rester vide.
  if (String(raw.website ?? "").trim() !== "") return { ok: false, error: "Formulaire invalide." };
  const name = cleanText(raw.name, 80);
  const contact = cleanText(raw.contact, 60);
  const brief = String(raw.brief ?? "").replace(/\u0000/g, "").trim().slice(0, 2_000);
  const service = String(raw.service ?? "") as ProOrderService;
  const budget = String(raw.budget ?? "a_discuter") as ProOrderBudget;
  if (name.length < 2) return { ok: false, error: "Indiquez votre nom (2 caractères minimum)." };
  if (contact.length < 5 || !/^[\p{L}\p{N}\s+@._()-]+$/u.test(contact)) return { ok: false, error: "Indiquez un numéro WhatsApp / téléphone valide." };
  if (!(PRO_ORDER_SERVICES as readonly string[]).includes(service)) return { ok: false, error: "Choisissez le type de service." };
  if (!(PRO_ORDER_BUDGETS as readonly string[]).includes(budget)) return { ok: false, error: "Choisissez un budget." };
  if (brief.length < 10) return { ok: false, error: "Décrivez votre projet (10 caractères minimum)." };
  return { ok: true, value: { name, contact, service, budget, brief } };
}

export const CREATOR_SUBSCRIPTION_STATUSES = ["requested", "active", "revoked", "rejected"] as const;
export type CreatorSubscriptionStatus = (typeof CREATOR_SUBSCRIPTION_STATUSES)[number];
export const CREATOR_PAYMENT_METHODS = ["airtel", "moov", "usdt"] as const;
export type CreatorPaymentMethod = (typeof CREATOR_PAYMENT_METHODS)[number];
