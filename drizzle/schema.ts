import {
  bigint,
  boolean,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

const tz = { mode: "date" as const, withTimezone: true };

function createdAt() {
  return timestamp("createdAt", tz).defaultNow().notNull();
}

function updatedAt() {
  return timestamp("updatedAt", tz).defaultNow().notNull().$onUpdate(() => new Date());
}

export const userRole = pgEnum("user_role", ["user", "admin"]);
export const transactionKind = pgEnum("transaction_kind", ["credit", "debit", "refund", "reserve", "capture"]);
export const projectKind = pgEnum("project_kind", ["image", "video", "music"]);
export const projectStatus = pgEnum("project_status", ["queued", "processing", "completed", "failed"]);
export const jobStatus = pgEnum("job_status", ["queued", "processing", "retry_wait", "completed", "failed"]);
export const communityKind = pgEnum("community_kind", ["text", "photo", "video", "link"]);
export const sessionSource = pgEnum("session_source", ["legacy", "supabase-email", "passkey"]);
export const manualCodePurpose = pgEnum("manual_code_purpose", ["verification", "admin_bootstrap"]);
export const webauthnCeremony = pgEnum("webauthn_ceremony", ["registration", "authentication", "signup"]);
export const airtelPaymentStatus = pgEnum("airtel_payment_status", [
  "awaiting_quote",
  "quoted",
  "submitted",
  "approved",
  "rejected",
  "cancelled",
]);
export const settlementStatus = pgEnum("settlement_status", ["initiated", "submitted", "approved", "rejected"]);
export const receiptState = pgEnum("receipt_state", ["analysing", "review", "mismatch", "unavailable"]);

export const users = pgTable("users", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  /** Provider subject; manual accounts use a random opaque identifier. */
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  /** Legacy nullable column retained for compatibility; the manual flow never writes raw phones here. */
  phone: varchar("phone", { length: 32 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: userRole("role").default("user").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  lastSignedIn: timestamp("lastSignedIn", tz).defaultNow().notNull(),
}, (table) => [uniqueIndex("users_phone_uq").on(table.phone)]);

export const wallets = pgTable(
  "wallets",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    userId: integer("userId").notNull(),
    balanceCredits: integer("balanceCredits").default(0).notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex("wallets_user_id_uq").on(table.userId)],
);

export const transactions = pgTable(
  "transactions",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    userId: integer("userId").notNull(),
    kind: transactionKind("kind").notNull(),
    amountCredits: integer("amountCredits").notNull(),
    idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull(),
    referenceId: varchar("referenceId", { length: 64 }),
    metadata: text("metadata"),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("transactions_idempotency_uq").on(table.idempotencyKey),
    index("transactions_user_created_idx").on(table.userId, table.createdAt),
  ],
);

export const projects = pgTable(
  "projects",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: integer("userId").notNull(),
    kind: projectKind("kind").notNull(),
    title: varchar("title", { length: 160 }),
    prompt: text("prompt").notNull(),
    provider: varchar("provider", { length: 64 }).notNull(),
    model: varchar("model", { length: 128 }).notNull(),
    status: projectStatus("status").default("queued").notNull(),
    mediaKey: varchar("mediaKey", { length: 512 }),
    fingerprint: varchar("fingerprint", { length: 64 }).notNull(),
    creditsSpent: integer("creditsSpent").default(0).notNull(),
    metadata: text("metadata"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("projects_fingerprint_uq").on(table.fingerprint),
    index("projects_user_created_idx").on(table.userId, table.createdAt),
  ],
);

export const generationJobs = pgTable(
  "generation_jobs",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    projectId: varchar("projectId", { length: 36 }).notNull(),
    userId: integer("userId").notNull(),
    providerJobId: varchar("providerJobId", { length: 1024 }),
    status: jobStatus("status").default("queued").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    nextAttemptAt: timestamp("nextAttemptAt", tz).defaultNow().notNull(),
    lockedUntil: timestamp("lockedUntil", tz),
    requestPayload: text("requestPayload").notNull(),
    lastError: text("lastError"),
    progressPercent: integer("progressPercent").default(0).notNull(),
    progressLabel: varchar("progressLabel", { length: 120 }).default("Votre demande attend son tour").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("generation_jobs_status_next_idx").on(table.status, table.nextAttemptAt),
    index("generation_jobs_user_created_idx").on(table.userId, table.createdAt),
  ],
);

/** Public announcements and media posted by an authenticated administrator. */
export const communityPosts = pgTable(
  "community_posts",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    authorUserId: integer("authorUserId").notNull(),
    kind: communityKind("kind").notNull(),
    content: text("content").notNull(),
    mediaKey: varchar("mediaKey", { length: 512 }),
    linkUrl: varchar("linkUrl", { length: 2048 }),
    /** Lien de réseau social : plateforme reconnue, adresse finale, lecteur intégré et aperçu gardé. */
    platform: varchar("platform", { length: 16 }),
    sourceUrl: varchar("sourceUrl", { length: 2048 }),
    embedUrl: varchar("embedUrl", { length: 2048 }),
    previewTitle: varchar("previewTitle", { length: 300 }),
    previewAuthor: varchar("previewAuthor", { length: 200 }),
    previewImageKey: varchar("previewImageKey", { length: 512 }),
    previewImageUrl: varchar("previewImageUrl", { length: 2048 }),
    hiddenAt: timestamp("hiddenAt", tz),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("community_posts_created_idx").on(table.createdAt),
    index("community_posts_hidden_created_idx").on(table.hiddenAt, table.createdAt),
    index("community_posts_author_created_idx").on(table.authorUserId, table.createdAt),
  ],
);

/** Public comments; authors are shown only as anonymous members, never by profile name. */
export const communityComments = pgTable(
  "community_comments",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    postId: varchar("postId", { length: 36 }).notNull(),
    userId: integer("userId").notNull(),
    content: varchar("content", { length: 1000 }).notNull(),
    hiddenAt: timestamp("hiddenAt", tz),
    createdAt: createdAt(),
  },
  (table) => [
    index("community_comments_post_created_idx").on(table.postId, table.createdAt),
    index("community_comments_user_created_idx").on(table.userId, table.createdAt),
    index("community_comments_hidden_idx").on(table.hiddenAt),
  ],
);

/** One current emoji reaction per signed-in or pseudonymous member and post. */
export const communityReactions = pgTable(
  "community_reactions",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    postId: varchar("postId", { length: 36 }).notNull(),
    userId: integer("userId").notNull(),
    emoji: varchar("emoji", { length: 16 }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("community_reactions_post_user_uq").on(table.postId, table.userId),
    index("community_reactions_post_emoji_idx").on(table.postId, table.emoji),
  ],
);

export const auditLogs = pgTable("audit_logs", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  actorUserId: integer("actorUserId"),
  action: varchar("action", { length: 128 }).notNull(),
  targetType: varchar("targetType", { length: 64 }),
  targetId: varchar("targetId", { length: 64 }),
  metadata: text("metadata"),
  createdAt: createdAt(),
}, (table) => [index("audit_actor_created_idx").on(table.actorUserId, table.createdAt)]);

/** A stable keyed phone digest; raw phone, name and age are not stored by the manual flow. */
export const authUserSecurity = pgTable(
  "auth_user_security",
  {
    userId: integer("userId").primaryKey(),
    phoneHash: varchar("phoneHash", { length: 64 }).notNull(),
    isVerified: boolean("isVerified").default(false).notNull(),
    verifiedAt: timestamp("verifiedAt", tz),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex("auth_user_security_phone_hash_uq").on(table.phoneHash)],
);

export const authSessions = pgTable(
  "auth_sessions",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: integer("userId").notNull(),
    source: sessionSource("source").default("legacy").notNull(),
    refreshTokenHash: varchar("refreshTokenHash", { length: 64 }).notNull(),
    refreshExpiresAt: timestamp("refreshExpiresAt", tz).notNull(),
    revokedAt: timestamp("revokedAt", tz),
    createdAt: createdAt(),
    lastUsedAt: timestamp("lastUsedAt", tz).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("auth_sessions_refreshTokenHash_unique").on(table.refreshTokenHash),
    index("auth_sessions_user_revoked_idx").on(table.userId, table.revokedAt),
  ],
);

/** A Supabase subject linked only after a server-verified, confirmed email proof. */
export const authEmailIdentities = pgTable(
  "auth_email_identities",
  {
    subject: varchar("subject", { length: 36 }).primaryKey(),
    userId: integer("userId").notNull(),
    verifiedEmail: varchar("verifiedEmail", { length: 320 }).notNull(),
    verifiedAt: timestamp("verifiedAt", tz).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("auth_email_identities_user_id_uq").on(table.userId),
    uniqueIndex("auth_email_identities_email_uq").on(table.verifiedEmail),
  ],
);

/** Anonymous server session; only token and installation-key digests are persisted. */
export const authGuestSessions = pgTable(
  "auth_guest_sessions",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: integer("userId").notNull(),
    installationHash: varchar("installationHash", { length: 64 }).notNull(),
    tokenHash: varchar("tokenHash", { length: 64 }).notNull(),
    expiresAt: timestamp("expiresAt", tz).notNull(),
    revokedAt: timestamp("revokedAt", tz),
    createdAt: createdAt(),
    lastUsedAt: timestamp("lastUsedAt", tz).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("auth_guest_sessions_install_hash_uq").on(table.installationHash),
    uniqueIndex("auth_guest_sessions_token_hash_uq").on(table.tokenHash),
    uniqueIndex("auth_guest_sessions_user_uq").on(table.userId),
    index("auth_guest_sessions_expiry_idx").on(table.expiresAt, table.revokedAt),
  ],
);

/** One atomic daily count per pseudonymous guest user; the date is UTC. */
export const guestGenerationUsage = pgTable(
  "guest_generation_usage",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    userId: integer("userId").notNull(),
    usageDate: date("usageDate", { mode: "string" }).notNull(),
    generationCount: integer("generationCount").default(0).notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("guest_generation_usage_user_day_uq").on(table.userId, table.usageDate),
    index("guest_generation_usage_day_idx").on(table.usageDate),
  ],
);

/** Persistent throttle table; both counters are keyed by the phone HMAC, never raw phone. */
export const authOtpLimits = pgTable("auth_otp_limits", {
  phoneHash: varchar("phoneHash", { length: 64 }).primaryKey(),
  sendWindowStartedAt: timestamp("sendWindowStartedAt", tz),
  sendCount: integer("sendCount").default(0).notNull(),
  lastSentAt: timestamp("lastSentAt", tz),
  verifyWindowStartedAt: timestamp("verifyWindowStartedAt", tz),
  verifyCount: integer("verifyCount").default(0).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const authManualCodes = pgTable(
  "auth_manual_codes",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    phoneHash: varchar("phoneHash", { length: 64 }).notNull(),
    codeHash: varchar("codeHash", { length: 64 }).notNull(),
    purpose: manualCodePurpose("purpose").notNull(),
    grantAdmin: boolean("grantAdmin").default(false).notNull(),
    issuedByUserId: integer("issuedByUserId"),
    /** Null only for historical rows; new verification codes are bound to one email-linked account. */
    targetUserId: integer("targetUserId"),
    expiresAt: timestamp("expiresAt", tz).notNull(),
    attempts: integer("attempts").default(0).notNull(),
    consumedAt: timestamp("consumedAt", tz),
    createdAt: createdAt(),
  },
  (table) => [
    index("auth_manual_codes_phone_created_idx").on(table.phoneHash, table.createdAt),
    index("auth_manual_codes_expiry_idx").on(table.expiresAt, table.consumedAt),
  ],
);

export const authPasskeys = pgTable(
  "auth_passkeys",
  {
    credentialId: varchar("credentialId", { length: 512 }).primaryKey(),
    userId: integer("userId").notNull(),
    publicKey: text("publicKey").notNull(),
    counter: bigint("counter", { mode: "number" }).default(0).notNull(),
    transports: text("transports"),
    deviceType: varchar("deviceType", { length: 32 }),
    backedUp: boolean("backedUp").default(false).notNull(),
    createdAt: createdAt(),
    lastUsedAt: timestamp("lastUsedAt", tz),
  },
  (table) => [index("auth_passkeys_user_created_idx").on(table.userId, table.createdAt)],
);

export const authWebAuthnChallenges = pgTable(
  "auth_webauthn_challenges",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: integer("userId"),
    challenge: varchar("challenge", { length: 255 }).notNull(),
    ceremony: webauthnCeremony("ceremony").notNull(),
    expiresAt: timestamp("expiresAt", tz).notNull(),
    consumedAt: timestamp("consumedAt", tz),
    /** Inscription par Passkey uniquement : nom affiché, email facultatif non vérifié, empreinte du client. */
    signupDisplayName: varchar("signupDisplayName", { length: 80 }),
    signupEmail: varchar("signupEmail", { length: 320 }),
    clientHash: varchar("clientHash", { length: 64 }),
    createdAt: createdAt(),
  },
  (table) => [
    index("auth_webauthn_challenges_client_created_idx").on(table.clientHash, table.createdAt),
    index("auth_webauthn_challenges_ceremony_created_idx").on(table.ceremony, table.createdAt),
    index("auth_webauthn_challenges_user_ceremony_idx").on(table.userId, table.ceremony),
    index("auth_webauthn_challenges_expiry_idx").on(table.expiresAt, table.consumedAt),
  ],
);

/** Airtel manual-payment requests; transaction references are opaque, never phone numbers. */
export const airtelPaymentRequests = pgTable(
  "airtel_payment_requests",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    requestKey: varchar("requestKey", { length: 36 }).notNull(),
    userId: integer("userId").notNull(),
    amountXaf: integer("amountXaf").notNull(),
    quotedCredits: integer("quotedCredits"),
    status: airtelPaymentStatus("status").default("awaiting_quote").notNull(),
    transactionReference: varchar("transactionReference", { length: 64 }),
    transactionReferenceHash: varchar("transactionReferenceHash", { length: 64 }),
    quotedByUserId: integer("quotedByUserId"),
    reviewedByUserId: integer("reviewedByUserId"),
    createdAt: createdAt(),
    quotedAt: timestamp("quotedAt", tz),
    quoteExpiresAt: timestamp("quoteExpiresAt", tz),
    acceptedAt: timestamp("acceptedAt", tz),
    requiresReceipt: boolean("requiresReceipt").default(false).notNull(),
    submittedAt: timestamp("submittedAt", tz),
    reviewedAt: timestamp("reviewedAt", tz),
    cancelledAt: timestamp("cancelledAt", tz),
    autoApproved: boolean("autoApproved").default(false).notNull(),
    autoApproveReason: varchar("autoApproveReason", { length: 240 }),
  },
  (table) => [
    uniqueIndex("airtel_payment_requests_request_key_uq").on(table.requestKey),
    uniqueIndex("airtel_payment_requests_reference_hash_uq").on(table.transactionReferenceHash),
    index("airtel_payment_requests_user_created_idx").on(table.userId, table.createdAt),
    index("airtel_payment_requests_status_created_idx").on(table.status, table.createdAt),
  ],
);

/** Moov Money manual-settlement requests; wallet credit requires verified Admin approval. */
export const moovPaymentRequests = pgTable(
  "moov_payment_requests",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    requestKey: varchar("requestKey", { length: 36 }).notNull(),
    userId: integer("userId").notNull(),
    amountXaf: integer("amountXaf").notNull(),
    quotedCredits: integer("quotedCredits").notNull(),
    status: settlementStatus("status").default("initiated").notNull(),
    transactionReference: varchar("transactionReference", { length: 64 }),
    transactionReferenceHash: varchar("transactionReferenceHash", { length: 64 }),
    createdAt: createdAt(),
    submittedAt: timestamp("submittedAt", tz),
    reviewedByUserId: integer("reviewedByUserId"),
    reviewedAt: timestamp("reviewedAt", tz),
    autoApproved: boolean("autoApproved").default(false).notNull(),
    autoApproveReason: varchar("autoApproveReason", { length: 240 }),
  },
  (table) => [
    uniqueIndex("moov_payment_requests_request_key_uq").on(table.requestKey),
    uniqueIndex("moov_payment_requests_reference_hash_uq").on(table.transactionReferenceHash),
    index("moov_payment_requests_user_created_idx").on(table.userId, table.createdAt),
    index("moov_payment_requests_status_created_idx").on(table.status, table.createdAt),
  ],
);

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type Project = typeof projects.$inferSelect;
export type GenerationJob = typeof generationJobs.$inferSelect;

/** Receipt bytes stay in object storage; never persist raw SMS text or extracted phone numbers. */
export const airtelPaymentProofs = pgTable("airtel_payment_proofs", {
  requestId: varchar("requestId", { length: 36 }).primaryKey(),
  mediaKey: varchar("mediaKey", { length: 512 }).notNull(),
  contentType: varchar("contentType", { length: 32 }).notNull(),
  sizeBytes: integer("sizeBytes").notNull(),
  imageHash: varchar("imageHash", { length: 64 }).notNull(),
  state: receiptState("state").notNull(),
  issues: text("issues"),
  extractedReference: varchar("extractedReference", { length: 64 }),
  extractedAmountXaf: integer("extractedAmountXaf"),
  transactionAt: timestamp("transactionAt", tz),
  recipientMatches: boolean("recipientMatches").default(false).notNull(),
  amountMatches: boolean("amountMatches").default(false).notNull(),
  dateMatches: boolean("dateMatches").default(false).notNull(),
  attempts: integer("attempts").default(1).notNull(),
  analysisToken: varchar("analysisToken", { length: 36 }).notNull(),
  lockedUntil: timestamp("lockedUntil", tz),
  analysedAt: timestamp("analysedAt", tz),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [uniqueIndex("airtel_payment_proofs_image_hash_uq").on(table.imageHash)]);

export const airtelReceiptHashes = pgTable("airtel_receipt_hashes", {
  imageHash: varchar("imageHash", { length: 64 }).primaryKey(),
  requestId: varchar("requestId", { length: 36 }).notNull(),
  createdAt: createdAt(),
}, (table) => [index("airtel_receipt_hashes_request_idx").on(table.requestId)]);

/** BNB Smart Chain manual-payment requests; credits are added only after Admin verification. */
export const cryptoPaymentRequests = pgTable("crypto_payment_requests", {
  id: varchar("id", { length: 36 }).primaryKey(),
  requestKey: varchar("requestKey", { length: 36 }).notNull(),
  userId: integer("userId").notNull(),
  amountMicroUnits: integer("amountMicroUnits").notNull(),
  quotedCredits: integer("quotedCredits").notNull(),
  status: settlementStatus("status").default("initiated").notNull(),
  transactionHash: varchar("transactionHash", { length: 128 }),
  network: varchar("network", { length: 16 }).default("bep20").notNull(),
  receiveAddress: varchar("receiveAddress", { length: 128 }).default("").notNull(),
  rateFcfaPerUsdt: integer("rateFcfaPerUsdt").default(606).notNull(),
  chainStatus: varchar("chainStatus", { length: 16 }).default("unchecked").notNull(),
  chainDetail: text("chainDetail"),
  autoApproved: boolean("autoApproved").default(false).notNull(),
  autoApproveReason: varchar("autoApproveReason", { length: 240 }),
  createdAt: createdAt(),
  submittedAt: timestamp("submittedAt", tz),
  reviewedByUserId: integer("reviewedByUserId"),
  reviewedAt: timestamp("reviewedAt", tz),
}, (table) => [
  uniqueIndex("crypto_payment_requests_request_key_uq").on(table.requestKey),
  uniqueIndex("crypto_payment_requests_tx_hash_uq").on(table.transactionHash),
  index("crypto_payment_requests_user_created_idx").on(table.userId, table.createdAt),
  index("crypto_payment_requests_status_created_idx").on(table.status, table.createdAt),
]);

/** Moov receipt bytes stay in private storage. The row has no public URL. */
export const moovPaymentProofs = pgTable("moov_payment_proofs", {
  requestId: varchar("requestId", { length: 36 }).primaryKey(),
  mediaKey: varchar("mediaKey", { length: 512 }).notNull(),
  contentType: varchar("contentType", { length: 32 }).notNull(),
  sizeBytes: integer("sizeBytes").notNull(),
  imageHash: varchar("imageHash", { length: 64 }).notNull(),
  state: receiptState("state").notNull(),
  issues: text("issues"),
  extractedReference: varchar("extractedReference", { length: 64 }),
  extractedAmountXaf: integer("extractedAmountXaf"),
  transactionAt: timestamp("transactionAt", tz),
  recipientMatches: boolean("recipientMatches").default(false).notNull(),
  amountMatches: boolean("amountMatches").default(false).notNull(),
  dateMatches: boolean("dateMatches").default(false).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [uniqueIndex("moov_payment_proofs_image_hash_uq").on(table.imageHash)]);

/** One normalized transfer reference, shared by Airtel and Moov, so the same receipt cannot credit twice. */
export const paymentReferenceClaims = pgTable("payment_reference_claims", {
  referenceKey: varchar("referenceKey", { length: 64 }).primaryKey(),
  operator: varchar("operator", { length: 16 }).notNull(),
  requestId: varchar("requestId", { length: 36 }).notNull(),
  userId: integer("userId").notNull(),
  createdAt: createdAt(),
});

/** Original image bytes stay in private object storage; this table contains no public URL. */
export const cryptoPaymentProofs = pgTable("crypto_payment_proofs", {
  requestId: varchar("requestId", { length: 36 }).primaryKey(),
  mediaKey: varchar("mediaKey", { length: 512 }).notNull(),
  contentType: varchar("contentType", { length: 32 }).notNull(),
  sizeBytes: integer("sizeBytes").notNull(),
  imageHash: varchar("imageHash", { length: 64 }).notNull(),
  createdAt: createdAt(),
}, (table) => [uniqueIndex("crypto_payment_proofs_image_hash_uq").on(table.imageHash)]);

/** Operator-editable defaults. The server seeds these and does not require them to boot. */
export const appSettings = pgTable("app_settings", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: text("value").notNull(),
  updatedAt: updatedAt(),
});

/** In-app notifications (French text). `dedupeKey` makes each event notify a user at most once. */
export const notifications = pgTable("notifications", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  userId: integer("userId").notNull(),
  type: varchar("type", { length: 40 }).notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  body: text("body").notNull(),
  data: text("data"),
  dedupeKey: varchar("dedupeKey", { length: 160 }),
  readAt: timestamp("readAt", tz),
  createdAt: createdAt(),
}, (table) => [
  index("notifications_user_created_idx").on(table.userId, table.createdAt),
  index("notifications_user_type_created_idx").on(table.userId, table.type, table.createdAt),
  uniqueIndex("notifications_user_dedupe_uq").on(table.userId, table.dedupeKey),
]);

/** Expo push tokens (one row per device). */
export const pushTokens = pgTable("push_tokens", {
  token: varchar("token", { length: 255 }).primaryKey(),
  userId: integer("userId").notNull(),
  platform: varchar("platform", { length: 16 }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [index("push_tokens_user_idx").on(table.userId)]);

/** Off-app push: Web Push subscriptions (VAPID) and, structurally, Expo tokens. See push-notifications.ts. */
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  userId: integer("userId").notNull(),
  kind: varchar("kind", { length: 8 }).$type<"web" | "expo">().notNull(),
  endpoint: text("endpoint"),
  p256dh: varchar("p256dh", { length: 140 }),
  auth: varchar("auth", { length: 64 }),
  expoPushToken: varchar("expoPushToken", { length: 255 }),
  platform: varchar("platform", { length: 16 }),
  userAgent: varchar("userAgent", { length: 300 }),
  locale: varchar("locale", { length: 8 }),
  failureCount: integer("failureCount").default(0).notNull(),
  lastError: varchar("lastError", { length: 300 }),
  lastSuccessAt: timestamp("lastSuccessAt", tz),
  disabledAt: timestamp("disabledAt", tz),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("push_subscriptions_endpoint_uq").on(table.endpoint),
  uniqueIndex("push_subscriptions_expo_token_uq").on(table.expoPushToken),
  index("push_subscriptions_user_active_idx").on(table.userId),
]);

/** Profile photo (Supabase Storage key) and per-type notification preferences. The display name stays in `users.name`. */
export const userProfiles = pgTable("user_profiles", {
  userId: integer("userId").primaryKey(),
  avatarKey: varchar("avatarKey", { length: 512 }),
  notifyPayments: boolean("notifyPayments").default(true).notNull(),
  notifyGeneration: boolean("notifyGeneration").default(true).notNull(),
  notifyFeed: boolean("notifyFeed").default(true).notNull(),
  /** Email saisi à l’inscription Passkey, non vérifié : sert seulement à pré-remplir « Ajouter un email ». */
  pendingEmail: varchar("pendingEmail", { length: 320 }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Pages vues du site web (statistiques Admin). Pas d’adresse IP : empreinte HMAC quotidienne + lieu déduit côté serveur. */
export const pageVisits = pgTable("page_visits", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  createdAt: createdAt(),
  path: varchar("path", { length: 160 }).notNull(),
  referrerHost: varchar("referrerHost", { length: 120 }),
  visitorHash: varchar("visitorHash", { length: 32 }).notNull(),
  userId: integer("userId"),
  country: varchar("country", { length: 2 }),
  region: varchar("region", { length: 80 }),
  city: varchar("city", { length: 80 }),
  clientTimezone: varchar("clientTimezone", { length: 64 }),
  deviceType: varchar("deviceType", { length: 12 }),
  browser: varchar("browser", { length: 32 }),
  os: varchar("os", { length: 32 }),
  language: varchar("language", { length: 16 }),
  screenWidth: integer("screenWidth"),
}, (table) => [
  index("page_visits_created_idx").on(table.createdAt),
  index("page_visits_user_created_idx").on(table.userId, table.createdAt),
  index("page_visits_visitor_created_idx").on(table.visitorHash, table.createdAt),
]);

/**
 * Liens de partage permanents (https://kamfocus.com/s/<id>). L’identifiant est aléatoire (12 caractères,
 * ~71 bits) : seul ce que la personne a choisi de partager est accessible. Aucun lien du stockage n’est gardé ici :
 * le fichier est relu à chaque visite depuis la création ou la publication d’origine.
 */
export const mediaShares = pgTable("media_shares", {
  id: varchar("id", { length: 16 }).primaryKey(),
  /** "project" (création de l’utilisateur) ou "post" (publication du fil). */
  source: varchar("source", { length: 8 }).notNull(),
  projectId: varchar("projectId", { length: 36 }),
  postId: varchar("postId", { length: 36 }),
  /** Propriétaire de la création, ou personne ayant créé le lien pour une publication. */
  userId: integer("userId").notNull(),
  createdAt: createdAt(),
  revokedAt: timestamp("revokedAt", tz),
}, (table) => [
  uniqueIndex("media_shares_project_uq").on(table.projectId),
  uniqueIndex("media_shares_post_uq").on(table.postId),
  index("media_shares_user_idx").on(table.userId),
]);
