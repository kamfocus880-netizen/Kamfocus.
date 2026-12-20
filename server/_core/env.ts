export const ENV = {
  cookieSecret: process.env.JWT_SECRET ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  isProduction: process.env.NODE_ENV === "production",
  mediaWorkerEnabled: process.env.KAM_FOCUS_MEDIA_WORKER_ENABLED !== "false",
  /** Hugging Face Inference Providers token (photos). HUGGINGFACE_API_KEY is accepted as an alias. */
  huggingFaceToken: process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || "",
  huggingFaceImageModel: process.env.HF_IMAGE_MODEL ?? "",
  huggingFaceEditModel: process.env.HF_IMAGE_EDIT_MODEL ?? "",
  /** Optional: force "hf-inference" or "fal-ai" when a model is served by both. */
  huggingFaceProvider: process.env.HF_IMAGE_PROVIDER ?? "",
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  /** Official Mureka API key (music generation with vocals, instrumentals & audio reference). */
  murekaApiKey: process.env.MUREKA_API_KEY ?? "",
  /** Optional override for Mureka model (e.g. "mureka-9", "mureka-9.5", "auto"). */
  murekaModel: process.env.MUREKA_MODEL ?? "",
  sessionJwtSecret: process.env.KAM_FOCUS_SESSION_JWT_SECRET ?? "",
  phoneIndexSecret: process.env.KAM_FOCUS_PHONE_INDEX_SECRET ?? "",
  adminEmails: process.env.KAM_FOCUS_ADMIN_EMAILS ?? "",
  /** ID client Google (public). Défini seulement quand https://kamfocus.com est une origine JavaScript autorisée : active le bouton Google d’origine kamfocus.com. */
  googleWebClientId: process.env.KAM_FOCUS_GOOGLE_CLIENT_ID ?? "",
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? "",
  supabasePublishableKey: process.env.EXPO_PUBLIC_SUPABASE_KEY ?? "",
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  adminPhones: process.env.KAM_FOCUS_ADMIN_PHONES ?? "",
  webauthnRpId: process.env.KAM_FOCUS_WEBAUTHN_RP_ID ?? "",
  webauthnOrigins: (process.env.KAM_FOCUS_WEBAUTHN_ORIGINS ?? process.env.KAM_FOCUS_WEBAUTHN_ORIGIN ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  /** Moov Money manual flow: on unless KAM_FOCUS_MOOV_ENABLED=false. */
  moovEnabled: process.env.KAM_FOCUS_MOOV_ENABLED !== "false",
  /** Merchant Moov number. Empty hides Moov; there is no built-in recipient. */
  moovRecipient: process.env.KAM_FOCUS_MOOV_RECIPIENT ?? "",
  /** Empty uses the built-in Airtel number. Not a private key. */
  airtelRecipient: process.env.KAM_FOCUS_AIRTEL_RECIPIENT ?? "",
  airtelAutoApprove: process.env.KAM_FOCUS_AIRTEL_AUTO_APPROVE ?? "",
  moovAutoApprove: process.env.KAM_FOCUS_MOOV_AUTO_APPROVE ?? "",
  autoApproveDailyCap: process.env.KAM_FOCUS_AUTO_APPROVE_DAILY_CAP ?? "",
  /** FCFA (and therefore credits) granted per 1 USDT. Empty uses 606. */
  usdtFcfaRate: process.env.KAM_FOCUS_USDT_FCFA_RATE ?? "",
  usdtTrc20Address: process.env.KAM_FOCUS_USDT_TRC20_ADDRESS ?? "",
  usdtBep20Address: process.env.KAM_FOCUS_USDT_BEP20_ADDRESS ?? "",
  binancePayId: process.env.KAM_FOCUS_BINANCE_PAY_ID ?? "",
  /** Public explorer check. Off unless set to true, so a missing explorer never blocks manual review. */
  cryptoAutoVerify: process.env.KAM_FOCUS_CRYPTO_AUTO_VERIFY === "true",
  /** Empty means on when a TRC20 or BEP20 address exists. "false" forces the admin queue. */
  cryptoAutoApprove: process.env.KAM_FOCUS_CRYPTO_AUTO_APPROVE ?? "",
  appVersion: process.env.KAM_FOCUS_APP_VERSION ?? "1.0.8",
  /**
   * Preferred Gemini Omni Flash output resolution: "360p" (default) or "720p" to force 720p.
   * Read through preferredVideoResolution(); missing or unknown values mean 360p.
   */
  videoResolution: process.env.KAM_FOCUS_VIDEO_RESOLUTION ?? "",
  /**
   * "true" allows the single 360p → 720p retry when Google rejects 360p. Default (off): the clip is
   * retried once at 360p instead, so a video is never rendered at the ~3× more expensive 720p.
   */
  allow720pFallback: process.env.KAM_FOCUS_ALLOW_720P_FALLBACK ?? "",
  notificationWebhookUrl: process.env.NOTIFICATION_WEBHOOK_URL ?? "",
  /** Optional Expo access token (only needed if "enhanced push security" is on in Expo). */
  expoAccessToken: process.env.EXPO_ACCESS_TOKEN ?? "",
  /** Web Push (VAPID, RFC 8292). The public key is sent to browsers; the private key stays on the server. */
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY ?? "",
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY ?? "",
  vapidSubject: process.env.VAPID_SUBJECT ?? "",
  /** Minimum minutes between two "new post" notifications for the same user. Empty = 180. */
  feedNotifyIntervalMinutes: process.env.KAM_FOCUS_FEED_NOTIFY_MINUTES ?? "",
  publicOrigin: process.env.KAM_FOCUS_PUBLIC_ORIGIN ?? process.env.EXPO_PUBLIC_APP_URL ?? "",
};
