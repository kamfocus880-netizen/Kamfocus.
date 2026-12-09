import { cryptoConfigReason, configuredCryptoNetworks } from "../../shared/crypto-payments";
import { resolveMoovAvailability } from "../../shared/payments";
import { receiptAutoApproveEnabled } from "../services/payment-auto-approve";
import { ENV } from "./env";

export type FeatureState = {
  enabled: boolean;
  reason: string | null;
};

export type FeatureReport = {
  database: FeatureState;
  sessions: FeatureState;
  supabaseAuth: FeatureState;
  storage: FeatureState;
  gemini: FeatureState;
  huggingFaceImages: FeatureState;
  moov: FeatureState;
  airtelAutoApprove: FeatureState;
  moovAutoApprove: FeatureState;
  crypto: FeatureState;
  cryptoAutoApprove: FeatureState;
  notifications: FeatureState;
  mediaWorker: FeatureState;
  passkeys: FeatureState;
};

function off(reason: string): FeatureState {
  return { enabled: false, reason };
}

function on(): FeatureState {
  return { enabled: true, reason: null };
}

export function databaseConfigError(): string | null {
  const url = ENV.databaseUrl.trim();
  if (!url) {
    return "DATABASE_URL manquant : comptes, crédits et projets sont désactivés. Collez l’URI Postgres indiquée dans Supabase → Project Settings → Database.";
  }
  if (!/^postgres(ql)?:\/\//i.test(url)) {
    return "DATABASE_URL n’est pas une URI Postgres. Elle doit commencer par postgresql:// (Supabase, onglet Database).";
  }
  return null;
}

export function sessionConfigError(): string | null {
  const session = ENV.sessionJwtSecret;
  const phone = ENV.phoneIndexSecret;
  const missing: string[] = [];
  if (!session) missing.push("KAM_FOCUS_SESSION_JWT_SECRET");
  if (!phone) missing.push("KAM_FOCUS_PHONE_INDEX_SECRET");
  if (missing.length) {
    return `${missing.join(" et ")} manquant : les sessions et l’index téléphone sont désactivés. Chaque secret doit faire au moins 32 octets et les deux doivent être différents.`;
  }
  if (Buffer.byteLength(session, "utf8") < 32 || Buffer.byteLength(phone, "utf8") < 32) {
    return "KAM_FOCUS_SESSION_JWT_SECRET et KAM_FOCUS_PHONE_INDEX_SECRET doivent faire au moins 32 octets.";
  }
  if (session === phone) {
    return "KAM_FOCUS_SESSION_JWT_SECRET et KAM_FOCUS_PHONE_INDEX_SECRET doivent être deux secrets différents.";
  }
  return null;
}

export function supabaseAuthConfigError(): string | null {
  const missing: string[] = [];
  if (!ENV.supabaseUrl.trim()) missing.push("EXPO_PUBLIC_SUPABASE_URL");
  if (!ENV.supabasePublishableKey.trim()) missing.push("EXPO_PUBLIC_SUPABASE_KEY");
  if (missing.length) {
    return `${missing.join(" et ")} manquant : la connexion par courriel est désactivée.`;
  }
  return null;
}

export function storageConfigError(): string | null {
  const missing: string[] = [];
  if (!ENV.supabaseUrl.trim()) missing.push("EXPO_PUBLIC_SUPABASE_URL");
  if (!ENV.supabaseServiceRoleKey.trim()) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  if (missing.length) {
    return `${missing.join(" et ")} manquant : l’enregistrement des vidéos, images et reçus est désactivé. La clé service_role reste sur le serveur, jamais dans l’application.`;
  }
  return null;
}

export function describeFeatures(): FeatureReport {
  const databaseReason = databaseConfigError();
  const sessionReason = sessionConfigError();
  const authReason = supabaseAuthConfigError();
  const storageReason = storageConfigError();
  const gemini = ENV.geminiApiKey.trim();
  const huggingFace = ENV.huggingFaceToken.trim();
  const webhook = ENV.notificationWebhookUrl.trim();
  return {
    database: databaseReason ? off(databaseReason) : on(),
    sessions: sessionReason ? off(sessionReason) : on(),
    supabaseAuth: authReason ? off(authReason) : on(),
    storage: storageReason ? off(storageReason) : on(),
    gemini: gemini
      ? on()
      : off("GEMINI_API_KEY manquant : génération vidéo, transcription et assistant texte sont désactivés."),
    huggingFaceImages: huggingFace
      ? on()
      : off("HF_TOKEN manquant : génération et retouche de photos sont désactivées."),
    moov: (() => {
      const moov = resolveMoovAvailability(ENV.moovEnabled, ENV.moovRecipient);
      return moov.enabled ? on() : off(moov.reason ?? "Moov Money est désactivé.");
    })(),
    airtelAutoApprove: receiptAutoApproveEnabled(ENV.airtelAutoApprove)
      ? on()
      : off(ENV.geminiApiKey.trim()
        ? "KAM_FOCUS_AIRTEL_AUTO_APPROVE=false : un reçu Airtel conforme reste dans la file Admin."
        : "GEMINI_API_KEY manquant : le crédit automatique Airtel est désactivé."),
    moovAutoApprove: receiptAutoApproveEnabled(ENV.moovAutoApprove)
      ? on()
      : off(ENV.geminiApiKey.trim()
        ? "KAM_FOCUS_MOOV_AUTO_APPROVE=false : un reçu Moov conforme reste dans la file Admin."
        : "GEMINI_API_KEY manquant : le crédit automatique Moov est désactivé."),
    crypto: (() => {
      const networks = configuredCryptoNetworks({
        trc20: ENV.usdtTrc20Address,
        bep20: ENV.usdtBep20Address,
        binancePayId: ENV.binancePayId,
      });
      const reason = cryptoConfigReason(networks);
      return reason ? off(reason) : on();
    })(),
    cryptoAutoApprove: (() => {
      const networks = configuredCryptoNetworks({
        trc20: ENV.usdtTrc20Address,
        bep20: ENV.usdtBep20Address,
        binancePayId: ENV.binancePayId,
      });
      const chain = networks.some((item) => item.id === "trc20" || item.id === "bep20");
      if (!chain) return off("Aucune adresse USDT TRC20 ou BEP20 : le crédit crypto automatique est désactivé. Binance Pay reste manuel.");
      if (String(ENV.cryptoAutoApprove ?? "").trim().toLowerCase() === "false") {
        return off("KAM_FOCUS_CRYPTO_AUTO_APPROVE=false : un TxID USDT confirmé reste dans la file Admin.");
      }
      return on();
    })(),
    notifications: webhook || (!databaseReason && (ENV.adminEmails.trim() || ENV.adminPhones.trim()))
      ? on()
      : off(databaseReason
        ? "Base de données indisponible et NOTIFICATION_WEBHOOK_URL absent : les alertes administrateur sont seulement écrites dans les journaux du serveur."
        : "KAM_FOCUS_ADMIN_EMAILS absent : aucun compte Admin ne reçoit les alertes (NOTIFICATION_WEBHOOK_URL reste facultatif)."),
    mediaWorker: ENV.mediaWorkerEnabled
      ? on()
      : off("KAM_FOCUS_MEDIA_WORKER_ENABLED=false : le worker de génération ne tourne pas dans ce processus."),
    passkeys: /^[a-z0-9.-]+$/i.test(ENV.webauthnRpId) && ENV.webauthnOrigins.length > 0
      ? on()
      : off("KAM_FOCUS_WEBAUTHN_RP_ID ou KAM_FOCUS_WEBAUTHN_ORIGINS manquant : les Passkeys sont désactivées."),
  };
}

export function logFeatureReport(report: FeatureReport = describeFeatures()): void {
  for (const [name, state] of Object.entries(report) as Array<[string, FeatureState]>) {
    if (state.enabled) console.log(`[api] ${name} : activé`);
    else console.warn(`[api] ${name} : désactivé — ${state.reason}`);
  }
}
