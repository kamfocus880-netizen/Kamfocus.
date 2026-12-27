import { createHash, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import {
  createProjectAndJob,
  findProjectByFingerprint,
  getProjectForUser,
  getUserJob,
  getWalletSummary,
  listAdminAuditProjects,
  listUserProjects,
  writeAuditLog,
} from "./db";
import { ENV } from "./_core/env";
import { clientIp } from "./_core/security";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, generationProcedure, publicProcedure, router, verifiedProcedure, viewerProcedure } from "./_core/trpc";
import { storageGetClientUrl } from "./storage";
import { createFingerprint } from "./services/fingerprint";
import { huggingFaceEditModel, huggingFaceImageModel, GEMINI_OMNI_FLASH_MODEL, LYRIA_MODEL } from "./services/media-providers";
import { type MusicVoiceGender, type MusicVoiceLanguage } from "./services/mureka-music";
import { studioMusicProviderHint } from "./services/hybrid-music";
import { createVideoComposition } from "./services/media-service";
import { AppReleaseError, publishAppUpdate, readAppRelease } from "./services/app-release";
import { MAX_VERSION_CODE, SEMVER_PATTERN, isSafeApkUrl } from "../shared/app-update";
import { downloadPathFor } from "./services/download-token";
import { createShare, ShareUnavailableError } from "./services/share-links";
import { shareUrl } from "../shared/share-links";
import { longVideoProgress } from "./services/long-video";
import type { MediaKind } from "./services/media-service";
import { MANUAL_CODE_PATTERN } from "../shared/auth";
import { AuthConfigurationError, hasPhoneIndexSecret, hasSessionSigningSecret } from "./services/auth-security";
import { InvalidSessionError, revokeSession, rotateRefreshToken } from "./services/session-auth";
import { issueManualVerificationCode, ManualAuthError, verifyManualCode } from "./services/manual-auth";
import { exchangeSupabaseAccessToken, getGoogleIdentityClientId, getSupabasePublicConfig, linkVerifiedEmailToAccount, SupabaseAuthError } from "./services/supabase-auth";
import { COMMUNITY_KINDS, COMMUNITY_REACTIONS } from "../shared/community";
import { CREDIT_PACK_CREDITS, CREDIT_PACK_XAF, MUSIC_PRICE_CREDITS, PRICING_VERSION, VIDEO_PRICE_CREDITS, videoCreditsForDuration } from "../shared/pricing";
import { isLongVideoDuration, videoRequestDurationSchema, type VideoRequestDurationSeconds } from "../shared/video-duration";
import { deriveVideoDuration } from "../shared/video-auto-duration";
import { addCommunityComment, CommunityRateLimitError, createCommunityUploadTarget, listCommunityComments, listCommunityFeed, publishCommunityPost, setCommunityCommentHidden, setCommunityPostHidden, toggleCommunityReaction } from "./services/community";
import {
  completeAuthentication,
  completeRegistration,
  completeSignup,
  createAuthenticationChallenge,
  createRegistrationChallenge,
  createSignupChallenge,
  hasWebAuthnConfig,
  listUserPasskeys,
  deleteUserPasskey,
  WebAuthnError,
} from "./services/webauthn";
import {
  AirtelPaymentError,
  acceptAirtelQuote,
  cancelAirtelRequest,
  listAdminAirtelRequests,
  listUserAirtelRequests,
  quoteAirtel,
  requestAirtelQuote,
  reviewAirtel,
  submitAirtelPayment,
  startAirtelPayment,
} from "./services/airtel-payments";
import {
  MoovPaymentError,
  getMoovConfig,
  listAdminMoovRequests,
  listUserMoovRequests,
  reviewMoov,
  startMoovPayment,
  submitMoovPayment,
} from "./services/moov-payments";
import { getMoovProof, submitMoovProof } from "./services/moov-receipts";
import { reverseAutoCredit } from "./services/payment-auto-approve";
import { airtelAmountSchema, moovAmountSchema, paymentReferenceSchema, quotedCreditsSchema } from "../shared/payments";
import { getAirtelProof, submitAirtelProof } from "./services/airtel-receipts";
import { RECEIPT_CONTENT_TYPES, RECEIPT_MAX_BYTES } from "../shared/airtel-receipt";
import { videoReferencesSchema, type VideoReferenceInput } from "../shared/video-inspiration";
import { storeVideoReferences, validateVideoReferences } from "./services/video-references";
import { AdminCreditBonusError, grantAdminCreditBonus } from "./services/admin-credit-bonus";
import { AccountDeletionError, DELETE_CONFIRMATION, deleteAccount } from "./services/account-deletion";
import { ProfileError, getProfile, getWalletHistory, removeAvatar, setAvatar, setNotificationPrefs, updateDisplayName } from "./services/profile";
import { getPushPublicKey, getWebPushStatus, removeWebPushSubscription, saveWebPushSubscription, sendTestPush, sendWelcomeEngagementPush } from "./services/push-notifications";
import {
  CreatorSubscriptionError, activateCreatorSubscription, cancelCreatorRequest, getAdEligibility, getCreatorStatusForUser,
  listCreatorSubscriptionsForAdmin, listProOrders, loadMonetizationSettings, renewCreatorForUser, requestCreatorSubscription,
  revokeCreatorSubscription, saveMonetizationSettings, updateProOrderStatus,
} from "./services/monetization";
import {
  CREATOR_PAYMENT_METHODS, PRO_ORDER_STATUSES, normalizeAdsenseClientId, normalizeSponsorUrl, normalizeWhatsappNumber, shouldShowAdsInApp,
} from "../shared/monetization";
import { claimReferral, getReferralSummary } from "./services/referrals";
import { simpleSignupSchema } from "../shared/simple-signup";
import { registerSimplePhoneAccount, SimpleSignupError } from "./services/simple-signup";
import { countUnreadNotifications, listUserNotifications, markNotificationsRead, notifyCreditReceived, notifyFeedPost, notifyGenerationStarted, notifyPaymentReviewed, notifyPaymentStarted, notifyProofWaitingForAdmin, registerPushToken, removePushToken } from "./services/notifications";
import { minimumVideoDurationForSource, VIDEO_SOURCE_DURATION_TOO_SHORT_MESSAGE, videoSourceInputSchema, type VideoSourceClip } from "../shared/video-source";
import { prepareVideoSource, storeVideoSource } from "./services/video-source";
import { videoMusicInputSchema, type VideoMusicTrack } from "../shared/video-music";
import { prepareVideoMusic, storeVideoMusic } from "./services/video-music";
import { musicReferencesSchema, type MusicReferenceInput } from "../shared/music-references";
import { storeMusicReferences, validateMusicReferences } from "./services/music-references";
import { AdminDashboardError, getCreationMediaUrl, getDashboardCreations, getDashboardEvolution, getDashboardOverview, getDashboardUser, getDashboardVisits, listDashboardUsers } from "./services/admin-dashboard";
import { recordVisit } from "./services/visit-tracking";
import { photoEditRequestSchema, type PhotoEditMode, type PhotoEditReference } from "../shared/photo-edit";
import { storePhotoEditReferences, validatePhotoEditReferences } from "./services/photo-edit";
import { CryptoPaymentError, cryptoDepositOptions, getCryptoOptions, getCryptoPaymentProof, listAdminCryptoRequests, listUserCryptoRequests, reviewCryptoPayment, startCryptoPayment, submitCryptoPaymentProof, submitCryptoTransaction } from "./services/crypto-payments";
import { userFacingJobFailure } from "../shared/job-failure";
import { CRYPTO_NETWORK_IDS, cryptoAmountMicroUnitsSchema, cryptoContentTypeSchema, cryptoQuotedCreditsSchema, cryptoTxHashSchema, CRYPTO_MAX_TOPUP_CREDITS, CRYPTO_MIN_CREDITS, CRYPTO_PROOF_MAX_BYTES } from "../shared/crypto-payments";

const LONG_VIDEO_SOURCE_MESSAGE = "Une vidéo source ne peut être modifiée que sur 15 secondes maximum. Retirez le clip ou choisissez 15 s ou moins.";

function projectFailureText(metadata: string | null): string | null {
  if (!metadata) return null;
  try {
    const value = (JSON.parse(metadata) as { failure?: unknown }).failure;
    return typeof value === "string" ? value : null;
  } catch { return null; }
}

const MEDIA_MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
};

function mediaDownloadDetails(kind: "image" | "video" | "music", mediaKey: string, projectId: string) {
  const storedExtension = /\.([a-z0-9]+)$/i.exec(mediaKey)?.[1]?.toLowerCase();
  const fallbackExtension = kind === "image" ? "png" : kind === "video" ? "mp4" : "mp3";
  const extension = storedExtension && MEDIA_MIME_BY_EXTENSION[storedExtension] ? storedExtension : fallbackExtension;
  const contentType = MEDIA_MIME_BY_EXTENSION[extension] ?? "application/octet-stream";
  return { fileName: `kam-focus-${kind}-${projectId}.${extension}`, contentType };
}

const phoneSchema = z.string().trim().regex(/^\+[1-9]\d{7,14}$/, "Saisissez un numéro international valide, par exemple +XXX12345678.");
const promptSchema = z.string().trim().min(3).max(3_000);
const responseIdSchema = z.string().min(1).max(512);
const registrationResponseSchema = z.object({
  id: responseIdSchema,
  rawId: responseIdSchema,
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: z.string().min(1).max(16_000),
    attestationObject: z.string().min(1).max(32_000),
    transports: z.array(z.string().max(32)).max(8).optional(),
    authenticatorData: z.string().max(16_000).optional(),
    publicKey: z.string().max(16_000).optional(),
    publicKeyAlgorithm: z.number().int().optional(),
  }).passthrough(),
  authenticatorAttachment: z.string().max(32).optional(),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
}).passthrough();
const authenticationResponseSchema = z.object({
  id: responseIdSchema,
  rawId: responseIdSchema,
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: z.string().min(1).max(16_000),
    authenticatorData: z.string().min(1).max(16_000),
    signature: z.string().min(1).max(16_000),
    userHandle: z.string().max(512).optional(),
  }).passthrough(),
  authenticatorAttachment: z.string().max(32).optional(),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
}).passthrough();

function providerConfigured(kind: MediaKind): boolean {
  if (kind === "image") return Boolean(ENV.huggingFaceToken || ENV.geminiApiKey);
  if (kind === "music") return Boolean(ENV.murekaApiKey || ENV.geminiApiKey);
  return Boolean(ENV.geminiApiKey);
}

function requireMediaWorker(): void {
  if (!ENV.mediaWorkerEnabled) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Les créations sont en pause dans cet aperçu. Utilisez la version publiée quand elle est disponible." });
  }
}

/** Clé client pour la limite de débit : IP réelle (CF-Connecting-IP derrière Render/Cloudflare). */
function clientKeyFor(req: { headers?: Record<string, unknown>; socket?: { remoteAddress?: string } } | undefined): string {
  return clientIp(req).slice(0, 64);
}

function throwAuthError(error: unknown): never {
  if (error instanceof TRPCError) throw error;
  if (error instanceof ManualAuthError) {
    const code = error.kind === "rate_limited" ? "TOO_MANY_REQUESTS"
      : error.kind === "conflict" ? "CONFLICT"
        : error.kind === "configuration" ? "PRECONDITION_FAILED"
          : "UNAUTHORIZED";
    throw new TRPCError({ code, message: error.message, cause: error });
  }
  if (error instanceof SupabaseAuthError) {
    const code = error.kind === "invalid_token" ? "UNAUTHORIZED"
      : error.kind === "configuration" ? "PRECONDITION_FAILED"
        : error.kind === "identity_conflict" || error.kind === "email_taken" || error.kind === "already_linked" ? "CONFLICT"
          : "SERVICE_UNAVAILABLE";
    throw new TRPCError({ code, message: error.message });
  }
  if (error instanceof WebAuthnError) {
    const code = error.kind === "configuration" ? "PRECONDITION_FAILED"
      : error.kind === "not_found" || error.kind === "no_credentials" ? "NOT_FOUND"
        : error.kind === "conflict" ? "CONFLICT"
          : error.kind === "rate_limited" ? "TOO_MANY_REQUESTS"
            : "UNAUTHORIZED";
    throw new TRPCError({ code, message: error.message, cause: error });
  }
  if (error instanceof AuthConfigurationError) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message, cause: error });
  }
  if (error instanceof InvalidSessionError) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "La session a expiré. Connectez-vous à nouveau.", cause: error });
  }
  throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Le service d’authentification est temporairement indisponible.", cause: error });
}

function throwAirtelPaymentError(error: unknown): never {
  if (error instanceof TRPCError) throw error;
  if (error instanceof AirtelPaymentError) {
    const code = error.kind === "not_found" ? "NOT_FOUND"
      : error.kind === "conflict" ? "CONFLICT"
        : error.kind === "rate_limit" ? "TOO_MANY_REQUESTS"
          : error.kind === "configuration" ? "PRECONDITION_FAILED"
            : "BAD_REQUEST";
    const message = error.kind === "not_found" ? "Demande Airtel introuvable."
      : error.kind === "conflict" ? "Cette demande ne peut pas être traitée dans son état actuel."
        : error.kind === "rate_limit" ? "Limite de demandes atteinte. Réessayez plus tard."
          : error.kind === "configuration" ? "Le service de paiement Airtel n’est pas disponible."
            : "Les informations de paiement ne correspondent pas.";
    throw new TRPCError({ code, message });
  }
  throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "La demande de paiement n’a pas pu être traitée." });
}

async function withAirtelPaymentErrors<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throwAirtelPaymentError(error);
  }
}

function throwMoovPaymentError(error: unknown): never {
  if (error instanceof TRPCError) throw error;
  if (error instanceof MoovPaymentError) {
    const code = error.kind === "not_found" ? "NOT_FOUND"
      : error.kind === "conflict" ? "CONFLICT"
        : error.kind === "rate_limit" ? "TOO_MANY_REQUESTS"
          : error.kind === "configuration" ? "PRECONDITION_FAILED"
            : "BAD_REQUEST";
    const message = error.kind === "not_found" ? "Demande Moov introuvable."
      : error.kind === "conflict" ? "Cette demande Moov ne peut pas être traitée dans son état actuel."
        : error.kind === "rate_limit" ? "Limite de demandes Moov atteinte. Réessayez plus tard."
          : error.kind === "configuration" ? "Le service de paiement Moov n’est pas disponible."
            : "Vérifiez le montant ou la référence du paiement Moov.";
    throw new TRPCError({ code, message, cause: error });
  }
  throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "La demande Moov n’a pas pu être traitée." });
}

async function withMoovPaymentErrors<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throwMoovPaymentError(error);
  }
}

function throwCryptoPaymentError(error: unknown): never {
  if (error instanceof TRPCError) throw error;
  if (error instanceof CryptoPaymentError) {
    const code = error.kind === "not_found" ? "NOT_FOUND"
      : error.kind === "conflict" ? "CONFLICT"
        : error.kind === "rate_limit" ? "TOO_MANY_REQUESTS"
          : error.kind === "configuration" ? "PRECONDITION_FAILED" : "BAD_REQUEST";
    const message = error.kind === "not_found" ? "Demande crypto introuvable."
      : error.kind === "conflict" ? "Cette demande crypto ne peut pas être traitée dans son état actuel."
        : error.kind === "rate_limit" ? "Limite de demandes crypto atteinte. Réessayez plus tard."
          : error.kind === "configuration" ? "Le service de paiement crypto n’est pas disponible."
            : "Vérifiez le montant, le TXID ou la preuve crypto.";
    throw new TRPCError({ code, message, cause: error });
  }
  throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "La demande crypto n’a pas pu être traitée." });
}

async function withCryptoPaymentErrors<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); } catch (error) { throwCryptoPaymentError(error); }
}

async function createJob(input: {
  userId: number;
  kind: MediaKind;
  prompt: string;
  aspectRatio?: "1:1" | "16:9" | "9:16" | "4:3" | "3:4";
  creditCost?: number;
  durationSeconds?: VideoRequestDurationSeconds;
  videoReferences?: VideoReferenceInput[];
  sourceVideo?: VideoSourceClip;
  backgroundMusic?: VideoMusicTrack;
  musicReferences?: MusicReferenceInput[];
  musicLyrics?: string;
  musicInstrumental?: boolean;
  musicVoiceLanguage?: MusicVoiceLanguage;
  musicVoiceGender?: MusicVoiceGender;
  musicReferenceAudio?: VideoMusicTrack;
  musicUserVoice?: VideoMusicTrack;
  photoEdit?: { mode: PhotoEditMode; prompt: string; references: PhotoEditReference[]; consent: true };
  model?: string;
  idempotencyKey?: string;
}) {
  const stableId = (scope: "project" | "job") => {
    if (!input.idempotencyKey) return randomUUID();
    const digest = createHash("sha256").update(`kam-focus:${scope}:${input.userId}:${input.idempotencyKey}`).digest();
    digest[6] = (digest[6] & 0x0f) | 0x50;
    digest[8] = (digest[8] & 0x3f) | 0x80;
    const hex = digest.subarray(0, 16).toString("hex");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  const projectId = stableId("project");
  const jobId = stableId("job");
  const fingerprint = createFingerprint();
  const musicHint = input.kind === "music" ? studioMusicProviderHint({
    instrumental: input.musicInstrumental,
    hasReference: Boolean(input.musicReferenceAudio),
    language: input.musicVoiceLanguage && input.musicVoiceLanguage !== "auto" ? input.musicVoiceLanguage : undefined,
  }) : null;
  const provider = input.kind === "image" ? "huggingface" : input.kind === "music" ? musicHint!.provider : "google-gemini";
  const model = input.model ?? (input.kind === "image" ? huggingFaceImageModel() : input.kind === "video" ? GEMINI_OMNI_FLASH_MODEL : musicHint?.model ?? LYRIA_MODEL);
  if (input.idempotencyKey) {
    const existing = await getUserJob(input.userId, jobId);
    if (existing) return { jobId: existing.id, projectId: existing.projectId };
  }
  try { await createProjectAndJob({
    projectId,
    jobId,
    userId: input.userId,
    kind: input.kind,
    prompt: input.prompt,
    provider,
    model,
    fingerprint,
    requestPayload: JSON.stringify({
      prompt: input.prompt,
      aspectRatio: input.aspectRatio,
      durationSeconds: input.durationSeconds,
      reservedCredits: input.creditCost ?? 0,
      ...(input.musicLyrics ? { musicLyrics: input.musicLyrics } : {}),
      ...(input.musicInstrumental ? { musicInstrumental: true } : {}),
      ...(input.musicVoiceLanguage && input.musicVoiceLanguage !== "auto" ? { musicVoiceLanguage: input.musicVoiceLanguage } : {}),
      ...(input.musicVoiceGender && input.musicVoiceGender !== "auto" ? { musicVoiceGender: input.musicVoiceGender } : {}),
    }),
    prepareRequestPayload: input.videoReferences?.length || input.sourceVideo || input.backgroundMusic || input.musicReferences?.length || input.musicReferenceAudio || input.musicUserVoice || input.photoEdit ? async () => JSON.stringify({
      prompt: input.prompt,
      reservedCredits: input.creditCost ?? 0,
      durationSeconds: input.durationSeconds,
      ...(input.musicLyrics ? { musicLyrics: input.musicLyrics } : {}),
      ...(input.musicInstrumental ? { musicInstrumental: true } : {}),
      ...(input.musicVoiceLanguage && input.musicVoiceLanguage !== "auto" ? { musicVoiceLanguage: input.musicVoiceLanguage } : {}),
      ...(input.musicVoiceGender && input.musicVoiceGender !== "auto" ? { musicVoiceGender: input.musicVoiceGender } : {}),
      ...(input.videoReferences?.length ? { videoReferences: await storeVideoReferences(input.userId, jobId, input.videoReferences) } : {}),
      ...(input.sourceVideo ? { sourceVideo: await storeVideoSource(input.userId, jobId, input.sourceVideo), sourceConsent: true, sourceConsentedAt: new Date().toISOString() } : {}),
      ...(input.backgroundMusic ? { backgroundMusic: await storeVideoMusic(input.userId, jobId, input.backgroundMusic) } : {}),
      ...(input.musicReferences?.length ? { musicReferences: await storeMusicReferences(input.userId, jobId, input.musicReferences) } : {}),
      ...(input.musicReferenceAudio ? { musicReferenceAudio: await storeVideoMusic(input.userId, jobId, input.musicReferenceAudio) } : {}),
      ...(input.musicUserVoice ? { musicUserVoice: await storeVideoMusic(input.userId, jobId, input.musicUserVoice) } : {}),
      ...(input.photoEdit ? { photoEdit: {
        mode: input.photoEdit.mode,
        prompt: input.photoEdit.prompt,
        references: await storePhotoEditReferences(input.userId, jobId, input.photoEdit.references),
        consent: input.photoEdit.consent,
        consentedAt: new Date().toISOString(),
      } } : {}),
    }) : undefined,
    creditCost: input.creditCost ?? 0,
  }); } catch (error) {
    if (input.idempotencyKey) {
      const existing = await getUserJob(input.userId, jobId);
      if (existing) return { jobId: existing.id, projectId: existing.projectId };
    }
    throw error;
  }
  notifyGenerationStarted({ userId: input.userId, jobId, projectId, kind: input.kind, creditCost: input.creditCost ?? 0 });
  return { jobId, projectId };
}

async function withProfileErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ProfileError) {
      throw new TRPCError({ code: error.kind === "invalid" ? "BAD_REQUEST" : error.kind === "not_found" ? "NOT_FOUND" : "SERVICE_UNAVAILABLE", message: error.message });
    }
    throw error;
  }
}

const dashboardRangeSchema = z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]).default(30);

async function withDashboardErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AdminDashboardError) {
      throw new TRPCError({ code: error.kind === "not_found" ? "NOT_FOUND" : "SERVICE_UNAVAILABLE", message: error.message });
    }
    throw error;
  }
}

export const appRouter = router({
  system: systemRouter,
  community: router({
    // Lecture publique du fil (visiteurs sans compte) : sans utilisateur, aucun champ propre à un membre
    // (réaction personnelle, « Vous ») n’est renvoyé, et les publications masquées restent invisibles.
    feed: publicProcedure.query(({ ctx }) => listCommunityFeed(
      ctx.user ? ctx.user.id : null,
      Boolean(ctx.user && ctx.isVerified && ctx.user.role === "admin"),
    )),
    // Lecture publique des commentaires ; écrire un commentaire ou réagir exige toujours un compte (viewerProcedure).
    comments: publicProcedure.input(z.object({ postId: z.string().uuid() })).query(({ ctx, input }) => listCommunityComments(
      input.postId,
      ctx.user ? ctx.user.id : null,
      Boolean(ctx.user && ctx.isVerified && ctx.user.role === "admin"),
    )),
    uploadTarget: adminProcedure.input(z.object({
      kind: z.enum(["photo", "video"]),
      contentType: z.string().min(1).max(64),
      sizeBytes: z.number().int().positive().max(25 * 1024 * 1024),
    })).mutation(({ ctx, input }) => createCommunityUploadTarget({ userId: ctx.user.id, ...input })),
    publish: adminProcedure.input(z.object({
      kind: z.enum(COMMUNITY_KINDS),
      content: z.string().trim().max(4_000).default(""),
      mediaKey: z.string().max(512).optional(),
      linkUrl: z.string().trim().max(2_048).optional(),
    })).mutation(async ({ ctx, input }) => {
      const post = await publishCommunityPost({ authorUserId: ctx.user.id, ...input });
      notifyFeedPost({ postId: post.id, authorUserId: ctx.user.id, preview: input.content || (input.kind === "photo" ? "Nouvelle photo publiée." : input.kind === "video" ? "Nouvelle vidéo publiée." : "") });
      return post;
    }),
    addComment: viewerProcedure.input(z.object({ postId: z.string().uuid(), content: z.string().trim().min(1).max(1_000) })).mutation(async ({ ctx, input }) => {
      try {
        return await addCommunityComment(input.postId, ctx.user.id, input.content);
      } catch (error) {
        if (error instanceof CommunityRateLimitError) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: error.message });
        if (error instanceof Error && error.message === "Cette publication n’est plus disponible.") throw new TRPCError({ code: "NOT_FOUND", message: error.message });
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Le commentaire n’a pas pu être envoyé." });
      }
    }),
    react: viewerProcedure.input(z.object({ postId: z.string().uuid(), emoji: z.enum(COMMUNITY_REACTIONS) })).mutation(async ({ ctx, input }) => {
      try {
        return await toggleCommunityReaction(input.postId, ctx.user.id, input.emoji);
      } catch {
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "La réaction n’a pas pu être enregistrée." });
      }
    }),
    hidePost: adminProcedure.input(z.object({ postId: z.string().uuid(), hidden: z.boolean() })).mutation(({ ctx, input }) => setCommunityPostHidden(input.postId, input.hidden, ctx.user.id)),
    hideComment: adminProcedure.input(z.object({ commentId: z.string().uuid(), hidden: z.boolean() })).mutation(({ ctx, input }) => setCommunityCommentHidden(input.commentId, input.hidden, ctx.user.id)),
  }),
  auth: router({
    me: publicProcedure.query(({ ctx }) => ctx.user && ctx.isVerified ? {
      id: ctx.user.id,
      role: ctx.user.role,
      isVerified: true as const,
      email: ctx.email,
      phoneVerified: ctx.phoneVerified,
    } : null),
    publicConfig: publicProcedure.query(() => {
      const config = getSupabasePublicConfig();
      return config ? { configured: true as const, ...config, googleClientId: getGoogleIdentityClientId() } : { configured: false as const, url: null, publishableKey: null, googleClientId: null };
    }),
    exchangeSupabase: publicProcedure.input(z.object({ accessToken: z.string().min(20).max(8_192) })).mutation(async ({ input }) => {
      try {
        return await exchangeSupabaseAccessToken(input.accessToken);
      } catch (error) {
        throwAuthError(error);
      }
    }),
    providers: publicProcedure.query(() => ({
      sessions: hasSessionSigningSecret(),
      manualAuth: false,
      manualCodes: hasSessionSigningSecret() && hasPhoneIndexSecret(),
      adminBootstrap: false,
      passkeys: hasWebAuthnConfig() && hasSessionSigningSecret() && hasPhoneIndexSecret(),
      emailAuth: Boolean(getSupabasePublicConfig()),
    })),
    verifyManualCode: verifiedProcedure.input(z.object({
      phone: phoneSchema,
      code: z.string().trim().regex(MANUAL_CODE_PATTERN),
    })).mutation(async ({ ctx, input }) => {
      try {
        return await verifyManualCode(input.phone, input.code, ctx.user.id);
      } catch (error) {
        throwAuthError(error);
      }
    }),
    refresh: publicProcedure.input(z.object({ refreshToken: z.string().min(40).max(128) })).mutation(async ({ input }) => {
      try {
        const result = await rotateRefreshToken(input.refreshToken);
        return {
          ...result.tokens,
          user: result.user,
        };
      } catch (error) {
        throwAuthError(error);
      }
    }),
    logout: verifiedProcedure.mutation(async ({ ctx }) => {
      await revokeSession(ctx.authSessionId);
      return { success: true } as const;
    }),
    passkeyRegistrationOptions: verifiedProcedure.mutation(async ({ ctx }) => {
      try {
        return await createRegistrationChallenge(ctx.user.id);
      } catch (error) {
        throwAuthError(error);
      }
    }),
    verifyPasskeyRegistration: verifiedProcedure.input(z.object({
      challengeId: z.string().uuid(),
      response: registrationResponseSchema,
    })).mutation(async ({ ctx, input }) => {
      try {
        await completeRegistration({
          userId: ctx.user.id,
          challengeId: input.challengeId,
          response: input.response as RegistrationResponseJSON,
        });
        return { success: true } as const;
      } catch (error) {
        throwAuthError(error);
      }
    }),
    passkeyAuthenticationOptions: publicProcedure.mutation(async () => {
      try {
        return await createAuthenticationChallenge();
      } catch (error) {
        throwAuthError(error);
      }
    }),
    verifyPasskeyAuthentication: publicProcedure.input(z.object({
      challengeId: z.string().uuid(),
      response: authenticationResponseSchema,
    })).mutation(async ({ input }) => {
      try {
        const result = await completeAuthentication({
          challengeId: input.challengeId,
          response: input.response as AuthenticationResponseJSON,
        });
        return { ...result.tokens, user: result.user };
      } catch (error) {
        throwAuthError(error);
      }
    }),
    // Création de compte par Passkey (voir PASSKEY_SIGNUP.md) : publiques, challenge « signup » à usage unique.
    passkeySignupOptions: publicProcedure.input(z.object({
      displayName: z.string().max(200),
      email: z.string().max(320).optional().nullable(),
    })).mutation(async ({ ctx, input }) => {
      try {
        return await createSignupChallenge({ displayName: input.displayName, email: input.email ?? null, clientKey: clientKeyFor(ctx.req) });
      } catch (error) {
        throwAuthError(error);
      }
    }),
    verifyPasskeySignup: publicProcedure.input(z.object({
      challengeId: z.string().uuid(),
      response: registrationResponseSchema,
    })).mutation(async ({ input }) => {
      try {
        const result = await completeSignup({
          challengeId: input.challengeId,
          response: input.response as RegistrationResponseJSON,
        });
        return { ...result.tokens, user: result.user };
      } catch (error) {
        throwAuthError(error);
      }
    }),
    simpleSignup: publicProcedure.input(simpleSignupSchema).mutation(async ({ ctx, input }) => {
      try {
        const result = await registerSimplePhoneAccount({
          fullName: input.fullName,
          phone: input.phone,
          ip: clientIp(ctx.req),
        });
        return {
          user: result.user,
          accessToken: result.tokens.accessToken,
          refreshToken: result.tokens.refreshToken,
        };
      } catch (error) {
        if (error instanceof SimpleSignupError) {
          const code = error.kind === "conflict" ? "CONFLICT"
            : error.kind === "rate_limit" ? "TOO_MANY_REQUESTS"
              : error.kind === "configuration" ? "SERVICE_UNAVAILABLE"
                : "BAD_REQUEST";
          throw new TRPCError({ code, message: error.message });
        }
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "L’inscription n’a pas pu aboutir. Réessayez plus tard." });
      }
    }),
    passkeys: verifiedProcedure.query(({ ctx }) => listUserPasskeys(ctx.user.id)),
    deletePasskey: verifiedProcedure.input(z.object({ id: z.string().regex(/^[a-f0-9]{16}$/) })).mutation(async ({ ctx, input }) => {
      try {
        await deleteUserPasskey(ctx.user.id, input.id);
        return { success: true } as const;
      } catch (error) {
        throwAuthError(error);
      }
    }),
  }),
  providers: router({
  availability: publicProcedure.query(() => ({
      manualAuth: false,
      adminBootstrap: false,
      manualCodes: hasSessionSigningSecret() && hasPhoneIndexSecret(),
      emailAuth: Boolean(getSupabasePublicConfig()),
      passkeys: hasWebAuthnConfig() && hasSessionSigningSecret() && hasPhoneIndexSecret(),
      image: providerConfigured("image"),
      video: providerConfigured("video"),
      music: providerConfigured("music"),
      videoPriceCredits: VIDEO_PRICE_CREDITS,
      musicPriceCredits: MUSIC_PRICE_CREDITS,
      pricingVersion: PRICING_VERSION,
      creditPackCredits: CREDIT_PACK_CREDITS,
      creditPackXaf: CREDIT_PACK_XAF,
      mediaWorker: ENV.mediaWorkerEnabled,
      airtelMoney: true,
      moovMoney: getMoovConfig().enabled,
      moovRecipient: getMoovConfig().enabled ? getMoovConfig().recipient : null,
      crypto: getCryptoOptions().enabled,
      usdtFcfaRate: getCryptoOptions().rateFcfaPerUsdt,
      cryptoNetworks: getCryptoOptions().networks.map(({ id, label, address, warning }) => ({ id, label, address, warning })),
      bankCard: false,
    })),
  }),
  wallet: router({
    summary: verifiedProcedure.query(({ ctx }) => getWalletSummary(ctx.user.id)),
    history: verifiedProcedure.query(({ ctx }) => withProfileErrors(() => getWalletHistory(ctx.user.id))),
    airtelRequests: verifiedProcedure.query(({ ctx }) => withAirtelPaymentErrors(() => listUserAirtelRequests(ctx.user.id))),
    moovRequests: verifiedProcedure.query(({ ctx }) => withMoovPaymentErrors(() => listUserMoovRequests(ctx.user.id))),
    cryptoRequests: verifiedProcedure.query(({ ctx }) => withCryptoPaymentErrors(() => listUserCryptoRequests(ctx.user.id))),
    cryptoOptions: verifiedProcedure.query(() => withCryptoPaymentErrors(() => cryptoDepositOptions())),
    startCryptoPayment: verifiedProcedure.input(z.object({
      amountMicroUnits: cryptoAmountMicroUnitsSchema,
      expectedCredits: cryptoQuotedCreditsSchema.min(CRYPTO_MIN_CREDITS).max(CRYPTO_MAX_TOPUP_CREDITS),
      requestKey: z.string().uuid(),
      network: z.enum(CRYPTO_NETWORK_IDS).optional(),
    })).mutation(({ ctx, input }) => withCryptoPaymentErrors(async () => {
      const result = await startCryptoPayment({ userId: ctx.user.id, ...input });
      notifyPaymentStarted({ userId: ctx.user.id, operator: "crypto", requestId: result.id, credits: result.quotedCredits, amountLabel: `${(Number(result.amountMicroUnits) / 1_000_000).toLocaleString("fr-FR", { maximumFractionDigits: 6 })} USDT` });
      return result;
    })),
    submitCryptoTransaction: verifiedProcedure.input(z.object({
      requestId: z.string().uuid(),
      transactionHash: z.string().trim().min(6).max(128),
    })).mutation(({ ctx, input }) => withCryptoPaymentErrors(async () => {
      const result = await submitCryptoTransaction({ userId: ctx.user.id, ...input });
      notifyProofWaitingForAdmin({ operator: "crypto", requestId: input.requestId });
      return result;
    })),
    submitCryptoPaymentProof: verifiedProcedure.input(z.object({
      requestId: z.string().uuid(),
      transactionHash: cryptoTxHashSchema,
      contentType: cryptoContentTypeSchema,
      dataBase64: z.string().min(4).max(Math.ceil(CRYPTO_PROOF_MAX_BYTES / 3) * 4),
    })).mutation(({ ctx, input }) => withCryptoPaymentErrors(async () => {
      const result = await submitCryptoPaymentProof({ userId: ctx.user.id, ...input });
      notifyProofWaitingForAdmin({ operator: "crypto", requestId: input.requestId });
      return result;
    })),
    cryptoProof: verifiedProcedure.input(z.object({ requestId: z.string().uuid() }))
      .query(({ ctx, input }) => withCryptoPaymentErrors(() => getCryptoPaymentProof({ userId: ctx.user.id, ...input }))),
    startMoovPayment: verifiedProcedure.input(z.object({
      amountXaf: moovAmountSchema,
      expectedCredits: quotedCreditsSchema,
      requestKey: z.string().uuid(),
    })).mutation(({ ctx, input }) => withMoovPaymentErrors(async () => {
      const result = await startMoovPayment({ userId: ctx.user.id, ...input });
      notifyPaymentStarted({ userId: ctx.user.id, operator: "moov", requestId: result.id, credits: result.quotedCredits, amountLabel: `${result.amountXaf.toLocaleString("fr-FR")} FCFA` });
      return result;
    })),
    submitMoovPayment: verifiedProcedure.input(z.object({
      requestId: z.string().uuid(),
      transactionReference: paymentReferenceSchema,
    })).mutation(({ ctx, input }) => withMoovPaymentErrors(async () => {
      const result = await submitMoovPayment({ userId: ctx.user.id, ...input });
      notifyProofWaitingForAdmin({ operator: "moov", requestId: input.requestId });
      return result;
    })),
    submitMoovProof: verifiedProcedure.input(z.object({
      requestId: z.string().uuid(),
      contentType: z.enum(RECEIPT_CONTENT_TYPES),
      dataBase64: z.string().min(4).max(Math.ceil(RECEIPT_MAX_BYTES / 3) * 4),
    })).mutation(({ ctx, input }) => withMoovPaymentErrors(async () => {
      const result = await submitMoovProof({ userId: ctx.user.id, ...input });
      notifyProofWaitingForAdmin({ operator: "moov", requestId: input.requestId });
      return result;
    })),
    moovProof: verifiedProcedure.input(z.object({ requestId: z.string().uuid() }))
      .query(({ ctx, input }) => withMoovPaymentErrors(() => getMoovProof({ userId: ctx.user.id, ...input }))),
    startAirtelPayment: verifiedProcedure.input(z.object({
      amountXaf: airtelAmountSchema, expectedCredits: quotedCreditsSchema, requestKey: z.string().uuid(),
    })).mutation(({ ctx, input }) => withAirtelPaymentErrors(async () => {
      const result = await startAirtelPayment({ userId: ctx.user.id, ...input });
      notifyPaymentStarted({ userId: ctx.user.id, operator: "airtel", requestId: result.id, credits: result.quotedCredits, amountLabel: `${result.amountXaf.toLocaleString("fr-FR")} FCFA` });
      return result;
    })),
    submitAirtelProof: verifiedProcedure.input(z.object({ requestId: z.string().uuid(), contentType: z.enum(RECEIPT_CONTENT_TYPES), dataBase64: z.string().min(4).max(Math.ceil(RECEIPT_MAX_BYTES / 3) * 4) }))
      .mutation(({ ctx, input }) => withAirtelPaymentErrors(async () => {
        const result = await submitAirtelProof({ userId: ctx.user.id, ...input });
        notifyProofWaitingForAdmin({ operator: "airtel", requestId: input.requestId });
        return result;
      })),
    airtelProof: verifiedProcedure.input(z.object({ requestId: z.string().uuid() }))
      .query(({ ctx, input }) => withAirtelPaymentErrors(() => getAirtelProof({ userId: ctx.user.id, ...input }))),
    requestAirtelQuote: verifiedProcedure.input(z.object({
      amountXaf: airtelAmountSchema,
      requestKey: z.string().uuid(),
    })).mutation(({ ctx, input }) => withAirtelPaymentErrors(() => requestAirtelQuote({ userId: ctx.user.id, ...input }))),
    acceptAirtelQuote: verifiedProcedure.input(z.object({ requestId: z.string().uuid(), expectedCredits: quotedCreditsSchema }))
      .mutation(({ ctx, input }) => withAirtelPaymentErrors(() => acceptAirtelQuote({ userId: ctx.user.id, ...input }))),
    submitAirtelPayment: verifiedProcedure.input(z.object({
      requestId: z.string().uuid(),
      transactionReference: paymentReferenceSchema,
      acceptedQuotedCredits: quotedCreditsSchema,
    })).mutation(({ ctx, input }) => withAirtelPaymentErrors(async () => {
      const result = await submitAirtelPayment({ userId: ctx.user.id, ...input });
      notifyProofWaitingForAdmin({ operator: "airtel", requestId: input.requestId });
      return result;
    })),
    cancelAirtelRequest: verifiedProcedure.input(z.object({
      requestId: z.string().uuid(),
    })).mutation(({ ctx, input }) => withAirtelPaymentErrors(() => cancelAirtelRequest({ userId: ctx.user.id, ...input }))),
  }),
  profile: router({
    get: verifiedProcedure.query(({ ctx }) => withProfileErrors(async () => {
      const profile = await getProfile(ctx.user.id);
      return { ...profile, role: ctx.user.role, email: ctx.email, hasRecoveryEmail: Boolean(ctx.email), loginMethod: ctx.user.loginMethod };
    })),
    updateName: verifiedProcedure.input(z.object({ displayName: z.string().max(200) }))
      .mutation(({ ctx, input }) => withProfileErrors(() => updateDisplayName(ctx.user.id, input.displayName))),
    setNotificationPrefs: verifiedProcedure.input(z.object({
      payments: z.boolean().optional(), generation: z.boolean().optional(), feed: z.boolean().optional(),
    }))
      .mutation(({ ctx, input }) => withProfileErrors(() => setNotificationPrefs(ctx.user.id, input))),
    uploadAvatar: verifiedProcedure.input(z.object({
      contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
      dataBase64: z.string().min(4).max(Math.ceil(2 * 1024 * 1024 / 3) * 4),
    })).mutation(({ ctx, input }) => withProfileErrors(() => setAvatar(ctx.user.id, input.contentType, input.dataBase64))),
    removeAvatar: verifiedProcedure.mutation(({ ctx }) => withProfileErrors(() => removeAvatar(ctx.user.id))),
  }),
  account: router({
    /** Compte créé par Passkey : lie un email confirmé par code (preuve Supabase). Jamais de fusion de comptes. */
    linkEmail: verifiedProcedure.input(z.object({ accessToken: z.string().min(20).max(8_192) })).mutation(async ({ ctx, input }) => {
      try {
        return await linkVerifiedEmailToAccount(ctx.user.id, input.accessToken);
      } catch (error) {
        throwAuthError(error);
      }
    }),
    delete: verifiedProcedure.input(z.object({ confirmation: z.literal(DELETE_CONFIRMATION) })).mutation(async ({ ctx }) => {
      try {
        return await deleteAccount({ userId: ctx.user.id, email: ctx.email, role: ctx.user.role });
      } catch (error) {
        if (error instanceof AccountDeletionError) {
          throw new TRPCError({ code: error.kind === "admin" || error.kind === "busy" || error.kind === "payment_pending" ? "FORBIDDEN" : error.kind === "not_found" ? "NOT_FOUND" : "SERVICE_UNAVAILABLE", message: error.message });
        }
        console.error(`[Account] suppression en échec : ${error instanceof Error ? error.name : "erreur"}`);
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "La suppression du compte n’a pas pu aboutir. Réessayez plus tard." });
      }
    }),
  }),
  projects: router({
    list: viewerProcedure.query(async ({ ctx }) => {
      const rows = await listUserProjects(ctx.user.id);
      return rows.map(({ project, progressPercent, progressLabel }) => ({
        id: project.id,
        title: project.title,
        kind: project.kind,
        prompt: project.prompt,
        model: project.model,
        status: project.status,
        progressPercent: progressPercent ?? 0,
        progressLabel: progressLabel ?? "Votre demande attend son tour",
        createdAt: project.createdAt,
        hasMedia: Boolean(project.mediaKey),
        creditsSpent: project.creditsSpent,
        failureMessage: project.status === "failed" ? userFacingJobFailure(projectFailureText(project.metadata)) : null,
      }));
    }),
    job: viewerProcedure.input(z.object({ jobId: z.string().uuid() })).query(async ({ ctx, input }) => {
      const job = await getUserJob(ctx.user.id, input.jobId);
      if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Travail introuvable." });
      const project = await getProjectForUser(ctx.user.id, job.projectId);
      return {
        id: job.id,
        status: job.status,
        progressPercent: job.progressPercent,
        progressLabel: job.progressLabel,
        createdAt: job.createdAt,
        lastError: job.status === "failed" ? "La création n’a pas abouti. Vérifiez vos projets ou réessayez plus tard." : null,
        failureMessage: job.status === "failed" ? userFacingJobFailure(job.lastError) : null,
        longVideo: longVideoProgress(job.requestPayload),
        nextAttemptAt: job.nextAttemptAt,
        hasResult: Boolean(project?.mediaKey),
      };
    }),
    downloadUrl: viewerProcedure.input(z.object({ projectId: z.string().uuid() })).mutation(async ({ ctx, input }) => {
      const project = await getProjectForUser(ctx.user.id, input.projectId);
      if (!project || project.status !== "completed" || !project.mediaKey) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Le média terminé est introuvable dans votre compte." });
      }
      try {
        const details = mediaDownloadDetails(project.kind, project.mediaKey, project.id);
        return {
          url: await storageGetClientUrl(project.mediaKey),
          expiresInSeconds: 3600,
          ...details,
          downloadPath: downloadPathFor({ key: project.mediaKey, ...details }),
        };
      } catch {
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Le téléchargement du média est temporairement indisponible." });
      }
    }),
  }),
  shares: router({
    /** Lien permanent kamfocus.com/s/<id> d’une création de l’utilisateur ou d’une publication du fil (créé seulement quand la personne partage). */
    create: viewerProcedure.input(z.discriminatedUnion("source", [
      z.object({ source: z.literal("project"), id: z.string().uuid() }),
      z.object({ source: z.literal("post"), id: z.string().uuid() }),
    ])).mutation(async ({ ctx, input }) => {
      try {
        const share = await createShare(ctx.user.id, input);
        return { id: share.id, kind: share.kind, url: shareUrl(share.id, ENV.publicOrigin) };
      } catch (error) {
        if (error instanceof ShareUnavailableError) throw new TRPCError({ code: "NOT_FOUND", message: error.message });
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Le lien de partage n’a pas pu être créé. Réessayez." });
      }
    }),
  }),
  media: router({
    createImage: generationProcedure.input(z.object({
      prompt: promptSchema,
      aspectRatio: z.enum(["1:1", "16:9", "9:16", "4:3", "3:4"]).default("1:1"),
    })).mutation(async ({ ctx, input }) => {
      requireMediaWorker();
      if (!providerConfigured("image")) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La création d’images n’est pas disponible pour le moment." });
      return createJob({
        userId: ctx.user.id,
        kind: "image",
        prompt: input.prompt,
        aspectRatio: input.aspectRatio,
      });
    }),
    editPhoto: verifiedProcedure.input(photoEditRequestSchema).mutation(async ({ ctx, input }) => {
      requireMediaWorker();
      if (!providerConfigured("image")) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La retouche photo n’est pas disponible pour le moment." });
      try { await validatePhotoEditReferences(ctx.user.id, input.mode, input.references); }
      catch { throw new TRPCError({ code: "BAD_REQUEST", message: "Une ou plusieurs photos ne sont pas valides. Choisissez des images qui vous appartiennent et respectez les limites indiquées." }); }
      const prompt = input.prompt || (input.mode === "enhance" ? "Amélioration légère de la qualité de cette photo." : "Créer une seule scène naturelle à partir des personnes et sujets des photos de référence.");
      return createJob({
        userId: ctx.user.id,
        kind: "image",
        prompt,
        aspectRatio: input.aspectRatio,
        model: huggingFaceEditModel(),
        idempotencyKey: input.requestKey,
        photoEdit: { mode: input.mode, prompt: input.prompt, references: input.references, consent: input.consent },
      });
    }),
    createVideo: verifiedProcedure.input(z.object({
      prompt: promptSchema,
      // Optional and no longer sent by the app: without it the duration is derived from the prompt and its sequences.
      durationSeconds: videoRequestDurationSchema.optional(),
      references: videoReferencesSchema.optional(),
      sourceVideo: videoSourceInputSchema.optional(),
      sourceConsent: z.boolean().optional(),
      backgroundMusic: videoMusicInputSchema.optional(),
    }).strict().superRefine((input, context) => {
      // A source clip is edited in a single Gemini call (15 s max): never accept it for a long video.
      if (input.sourceVideo && input.durationSeconds !== undefined && isLongVideoDuration(input.durationSeconds)) {
        context.addIssue({ code: "custom", message: LONG_VIDEO_SOURCE_MESSAGE });
      }
      if (input.sourceVideo && (!input.references?.length || input.sourceConsent !== true)) {
        context.addIssue({ code: "custom", message: "Ajoutez une photo de personnage et confirmez votre autorisation pour ces contenus." });
      }
    })).mutation(async ({ ctx, input }) => {
      requireMediaWorker();
      if (!providerConfigured("video")) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La génération vidéo n’est pas disponible pour le moment." });
      try { await validateVideoReferences(ctx.user.id, input.references ?? []); }
      catch { throw new TRPCError({ code: "BAD_REQUEST", message: "Une référence n’est pas valide ou ne vous appartient pas. Choisissez une autre photo." }); }
      // Automatic duration: derived from the prompt and the sequences it describes (explicit duration, scenes, dialogue, detail).
      // A client that still sends durationSeconds keeps its exact request (API compatibility).
      let durationSeconds: VideoRequestDurationSeconds = input.durationSeconds
        ?? deriveVideoDuration(input.prompt, { hasSourceClip: Boolean(input.sourceVideo) }).durationSeconds;
      let creditCost = videoCreditsForDuration(durationSeconds);
      // No minimum balance: the only requirement is that the balance covers this duration's own price.
      // Checked before any preparation or reservation (the reservation itself is atomic and re-checks).
      const wallet = await getWalletSummary(ctx.user.id);
      if (wallet.balanceCredits < creditCost) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Cette génération coûte ${creditCost} crédits. Votre solde est insuffisant.` });
      }
      let sourceVideo: VideoSourceClip | undefined;
      if (input.sourceVideo) {
        try { sourceVideo = await prepareVideoSource(input.sourceVideo, ctx.user.id); }
        catch { throw new TRPCError({ code: "BAD_REQUEST", message: "La vidéo n’a pas pu être préparée. Choisissez un clip MP4, MOV ou WebM de 15 secondes et 8 Mo maximum, puis réessayez." }); }
        // Checked before any credit is reserved: the output must cover the whole source clip.
        const minimumDuration = minimumVideoDurationForSource(sourceVideo.durationSeconds);
        if (minimumDuration === null) throw new TRPCError({ code: "BAD_REQUEST", message: VIDEO_SOURCE_DURATION_TOO_SHORT_MESSAGE });
        if (input.durationSeconds === undefined) {
          // Automatic duration: raised to cover the prepared clip, then re-priced and re-checked against the balance.
          durationSeconds = deriveVideoDuration(input.prompt, { hasSourceClip: true, sourceClipSeconds: sourceVideo.durationSeconds }).durationSeconds;
          creditCost = videoCreditsForDuration(durationSeconds);
          if (wallet.balanceCredits < creditCost) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Cette génération coûte ${creditCost} crédits. Votre solde est insuffisant.` });
          }
        } else if (durationSeconds < minimumDuration) {
          throw new TRPCError({ code: "BAD_REQUEST", message: VIDEO_SOURCE_DURATION_TOO_SHORT_MESSAGE });
        }
      }
      let backgroundMusic: VideoMusicTrack | undefined;
      if (input.backgroundMusic) {
        try { backgroundMusic = await prepareVideoMusic(input.backgroundMusic, ctx.user.id); }
        catch (error) {
          const message = error instanceof Error && error.message.trim()
            ? error.message
            : "La musique n’a pas pu être préparée. Choisissez un fichier MP3, WAV, M4A, AAC ou OGG de 8 Mo maximum.";
          throw new TRPCError({ code: "BAD_REQUEST", message });
        }
      }
      try {
        return await createJob({ userId: ctx.user.id, kind: "video", prompt: input.prompt, durationSeconds, creditCost, videoReferences: input.references, sourceVideo, backgroundMusic });
      } catch (error) {
        if (error instanceof Error && error.name === "InsufficientCreditsError") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Cette génération coûte ${creditCost} crédits. Votre solde est insuffisant.` });
        throw error;
      }
    }),
    createMusic: verifiedProcedure.input(z.object({
      // Single "Paroles et style" field; may be empty when a reference audio track is provided.
      prompt: z.string().trim().max(3_000).default(""),
      lyrics: z.string().trim().max(5_000).optional(),
      instrumental: z.boolean().optional(),
      voiceLanguage: z.enum(["auto", "ar", "fr", "en", "bn"]).optional(),
      voiceGender: z.enum(["auto", "male", "female"]).optional(),
      referenceAudio: videoMusicInputSchema.optional(),
      /** « Ma voix + mélodie » : voix réelle de l’utilisateur (enregistrée au micro ou importée). */
      userVoiceAudio: videoMusicInputSchema.optional(),
      references: musicReferencesSchema.optional(),
    }).strict()).mutation(async ({ ctx, input }) => {
      requireMediaWorker();
      if (!providerConfigured("music")) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La génération musicale n’est pas disponible pour le moment." });
      if (input.userVoiceAudio && !input.referenceAudio) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Ajoutez la chanson de référence dont la mélodie sera mixée avec votre voix." });
      }
      if (!input.referenceAudio && input.prompt.length < 3 && (input.lyrics ?? "").trim().length < 3) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Écrivez vos paroles ou décrivez le style, ou ajoutez une chanson de référence." });
      }
      if (input.references?.length) {
        try { await validateMusicReferences(ctx.user.id, input.references); }
        catch { throw new TRPCError({ code: "BAD_REQUEST", message: "Une image de référence n’est pas valide ou ne vous appartient pas. Choisissez une autre photo." }); }
      }
      let musicUserVoice: VideoMusicTrack | undefined;
      if (input.userVoiceAudio) {
        try { musicUserVoice = await prepareVideoMusic(input.userVoiceAudio, ctx.user.id); }
        catch {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Votre voix n’a pas pu être préparée. Utilisez un enregistrement ou un fichier MP3, M4A, WAV, AAC, OGG ou WebM de 8 Mo maximum." });
        }
      }
      let musicReferenceAudio: VideoMusicTrack | undefined;
      if (input.referenceAudio) {
        try { musicReferenceAudio = await prepareVideoMusic(input.referenceAudio, ctx.user.id); }
        catch (error) {
          const message = error instanceof Error && error.message.trim()
            ? error.message
            : "La chanson de référence n’a pas pu être préparée. Choisissez un fichier MP3, M4A, WAV, AAC ou OGG de 8 Mo maximum.";
          throw new TRPCError({ code: "BAD_REQUEST", message });
        }
      }
      try {
        return await createJob({
          userId: ctx.user.id,
          kind: "music",
          prompt: input.prompt || (input.lyrics ?? "").trim() || "Chanson inspirée de la chanson de référence audio",
          creditCost: MUSIC_PRICE_CREDITS,
          musicReferences: input.references,
          musicLyrics: input.lyrics || undefined,
          musicInstrumental: input.instrumental === true && !musicUserVoice,
          musicVoiceLanguage: input.voiceLanguage && input.voiceLanguage !== "auto" ? input.voiceLanguage : undefined,
          musicVoiceGender: input.voiceGender && input.voiceGender !== "auto" ? input.voiceGender : undefined,
          musicReferenceAudio,
          ...(musicUserVoice ? { musicUserVoice } : {}),
        });
      } catch (error) {
        if (error instanceof Error && error.name === "InsufficientCreditsError") {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Cette piste coûte ${MUSIC_PRICE_CREDITS} crédits. Votre solde est insuffisant.` });
        }
        throw error;
      }
    }),
    composeVideo: verifiedProcedure.input(z.object({ videoProjectId: z.string().uuid(), musicProjectId: z.string().uuid() })).mutation(async ({ ctx, input }) => {
      requireMediaWorker();
      try {
        return await createVideoComposition(ctx.user.id, input.videoProjectId, input.musicProjectId);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("Choisissez")) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Impossible d’enregistrer cet assemblage vidéo." });
      }
    }),
  }),
  notifications: router({
    list: verifiedProcedure.input(z.object({ limit: z.number().int().min(1).max(100).default(50) }).optional())
      .query(({ ctx, input }) => listUserNotifications(ctx.user.id, input?.limit ?? 50)),
    unreadCount: verifiedProcedure.query(({ ctx }) => countUnreadNotifications(ctx.user.id)),
    markRead: verifiedProcedure.input(z.object({ ids: z.array(z.number().int().positive()).max(200).optional() }).optional())
      .mutation(({ ctx, input }) => markNotificationsRead(ctx.user.id, input?.ids)),
    registerPushToken: verifiedProcedure.input(z.object({ token: z.string().min(10).max(255), platform: z.enum(["android", "ios"]) }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await registerPushToken(ctx.user.id, input.token, input.platform);
        } catch {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Le jeton de notification n’a pas pu être enregistré." });
        }
      }),
    removePushToken: verifiedProcedure.input(z.object({ token: z.string().min(10).max(255) }))
      .mutation(({ ctx, input }) => removePushToken(ctx.user.id, input.token)),
    /** Web Push (navigateur fermé) : clé publique VAPID. */
    webPushConfig: publicProcedure.query(() => getPushPublicKey()),
    webPushStatus: verifiedProcedure.query(({ ctx }) => getWebPushStatus(ctx.user.id)),
    subscribeWebPush: verifiedProcedure.input(z.object({
      endpoint: z.string().url().max(2000),
      keys: z.object({ p256dh: z.string().min(80).max(140), auth: z.string().min(16).max(64) }),
      locale: z.string().max(12).optional(),
      welcome: z.boolean().optional(),
    })).mutation(async ({ ctx, input }) => {
      try {
        const userAgent = ctx.req.headers["user-agent"];
        const saved = await saveWebPushSubscription(ctx.user.id, { endpoint: input.endpoint, keys: input.keys }, typeof userAgent === "string" ? userAgent : null, input.locale);
        if (input.welcome) {
          void sendWelcomeEngagementPush(ctx.user.id).catch(() => undefined);
        }
        return saved;
      } catch {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Les notifications n’ont pas pu être activées sur ce navigateur." });
      }
    }),
    unsubscribeWebPush: verifiedProcedure.input(z.object({ endpoint: z.string().url().max(2000) }))
      .mutation(({ ctx, input }) => removeWebPushSubscription(ctx.user.id, input.endpoint)),
    sendTestPush: verifiedProcedure.mutation(({ ctx }) => sendTestPush(ctx.user.id)),
  }),
  monetization: router({
    /** Droit d’afficher une publicité dans l’application : compte gratuit n’ayant jamais acheté et sans pack Créateur actif. */
    adEligibility: verifiedProcedure.query(async ({ ctx }) => {
      const eligibility = await getAdEligibility(ctx.user.id);
      return { ...eligibility, showAds: shouldShowAdsInApp({ authenticated: true, ...eligibility }) };
    }),
    creatorStatus: verifiedProcedure.query(({ ctx }) => getCreatorStatusForUser(ctx.user.id)),
    requestCreator: verifiedProcedure.input(z.object({
      paymentMethod: z.enum(CREATOR_PAYMENT_METHODS),
      paymentReference: z.string().trim().max(80).optional(),
    }).strict()).mutation(async ({ ctx, input }) => {
      try {
        return await requestCreatorSubscription({ userId: ctx.user.id, ...input });
      } catch (error) {
        if (error instanceof CreatorSubscriptionError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        throw error;
      }
    }),
    cancelCreatorRequest: verifiedProcedure.input(z.object({ id: z.number().int().positive() }).strict())
      .mutation(({ ctx, input }) => cancelCreatorRequest(ctx.user.id, input.id)),
    adminSettings: adminProcedure.query(() => loadMonetizationSettings()),
    adminSaveSettings: adminProcedure.input(z.object({
      adsenseClientId: z.string().max(60).optional(),
      sponsorEnabled: z.boolean().optional(),
      sponsorTitle: z.string().max(80).optional(),
      sponsorText: z.string().max(240).optional(),
      sponsorUrl: z.string().max(500).optional(),
      sponsorCta: z.string().max(40).optional(),
      proWhatsapp: z.string().max(30).optional(),
      creatorPriceXaf: z.number().int().min(100).max(1_000_000).optional(),
      creatorCredits: z.number().int().min(0).max(1_000_000).optional(),
      creatorDays: z.number().int().min(1).max(366).optional(),
    }).strict()).mutation(async ({ input }) => {
      const values: Record<string, string> = {};
      if (input.adsenseClientId !== undefined) {
        const id = normalizeAdsenseClientId(input.adsenseClientId);
        if (id === null) throw new TRPCError({ code: "BAD_REQUEST", message: "Identifiant AdSense invalide : il doit ressembler à ca-pub- suivi de 16 chiffres." });
        values.adsenseClientId = id;
      }
      if (input.proWhatsapp !== undefined) {
        const phone = normalizeWhatsappNumber(input.proWhatsapp);
        if (phone === null) throw new TRPCError({ code: "BAD_REQUEST", message: "Numéro WhatsApp invalide : utilisez le format international, par exemple +235 …" });
        values.proWhatsapp = phone;
      }
      if (input.sponsorUrl !== undefined) {
        const url = normalizeSponsorUrl(input.sponsorUrl);
        if (url === null) throw new TRPCError({ code: "BAD_REQUEST", message: "Lien du sponsor invalide : utilisez une adresse https:// ou un chemin /…" });
        values.sponsorUrl = url;
      }
      if (input.sponsorEnabled !== undefined) values.sponsorEnabled = input.sponsorEnabled ? "true" : "false";
      for (const key of ["sponsorTitle", "sponsorText", "sponsorCta"] as const) if (input[key] !== undefined) values[key] = input[key]!.trim();
      for (const key of ["creatorPriceXaf", "creatorCredits", "creatorDays"] as const) if (input[key] !== undefined) values[key] = String(input[key]);
      return saveMonetizationSettings(values);
    }),
    adminCreatorList: adminProcedure.input(z.object({ filter: z.enum(["pending", "active", "all"]).default("all") }).optional())
      .query(({ input }) => listCreatorSubscriptionsForAdmin(input?.filter ?? "all")),
    adminCreatorActivate: adminProcedure.input(z.object({ id: z.number().int().positive() }).strict())
      .mutation(async ({ ctx, input }) => {
        try { return await activateCreatorSubscription({ id: input.id, adminUserId: ctx.user.id }); }
        catch (error) { if (error instanceof CreatorSubscriptionError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message }); throw error; }
      }),
    adminCreatorRenew: adminProcedure.input(z.object({ userId: z.number().int().positive(), paymentMethod: z.enum(CREATOR_PAYMENT_METHODS).default("airtel") }).strict())
      .mutation(async ({ ctx, input }) => {
        try { return await renewCreatorForUser({ ...input, adminUserId: ctx.user.id }); }
        catch (error) { if (error instanceof CreatorSubscriptionError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message }); throw error; }
      }),
    adminCreatorRevoke: adminProcedure.input(z.object({ id: z.number().int().positive(), reject: z.boolean().default(false) }).strict())
      .mutation(async ({ ctx, input }) => {
        try { return await revokeCreatorSubscription({ ...input, adminUserId: ctx.user.id }); }
        catch (error) { if (error instanceof CreatorSubscriptionError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message }); throw error; }
      }),
    adminProOrders: adminProcedure.input(z.object({ status: z.enum([...PRO_ORDER_STATUSES, "all"]).default("all") }).optional())
      .query(({ input }) => listProOrders(input?.status ?? "all")),
    adminUpdateProOrder: adminProcedure.input(z.object({ id: z.number().int().positive(), status: z.enum(PRO_ORDER_STATUSES) }).strict())
      .mutation(async ({ input }) => {
        const updated = await updateProOrderStatus(input.id, input.status);
        if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "Commande introuvable." });
        return updated;
      }),
  }),
  referrals: router({
    summary: verifiedProcedure.query(({ ctx }) => getReferralSummary(ctx.user.id)),
    claim: verifiedProcedure.input(z.object({ code: z.string().trim().min(4).max(32) }).strict())
      .mutation(({ ctx, input }) => claimReferral({ referredUserId: ctx.user.id, code: input.code })),
  }),
  analytics: router({
    /** Page vue du site web (sans cookie ni IP stockée ; voir server/services/visit-tracking.ts). */
    trackVisit: publicProcedure.input(z.object({
      path: z.string().min(1).max(300),
      referrer: z.string().max(500).nullish(),
      timezone: z.string().max(64).nullish(),
      language: z.string().max(35).nullish(),
      screenWidth: z.number().int().min(0).max(20_000).nullish(),
    })).mutation(async ({ ctx, input }) => {
      try {
        const recorded = await recordVisit({
          ip: clientIp(ctx.req),
          userAgent: typeof ctx.req.headers["user-agent"] === "string" ? ctx.req.headers["user-agent"] : undefined,
          cfCountry: ctx.req.headers["cf-ipcountry"],
          userId: ctx.user?.id ?? null,
          input,
        });
        return { ok: true, recorded };
      } catch {
        return { ok: true, recorded: false };
      }
    }),
  }),
  admin: router({
    dashboardOverview: adminProcedure.query(() => withDashboardErrors(() => getDashboardOverview())),
    dashboardUsers: adminProcedure.input(z.object({
      search: z.string().trim().max(80).optional(),
      sort: z.enum(["recent", "active", "creations", "credits"]).default("recent"),
      limit: z.number().int().min(1).max(100).default(30),
      offset: z.number().int().min(0).max(100_000).default(0),
      includeDeleted: z.boolean().default(false),
    })).query(({ input }) => withDashboardErrors(() => listDashboardUsers(input))),
    dashboardUser: adminProcedure.input(z.object({ userId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }))
      .query(({ input }) => withDashboardErrors(() => getDashboardUser(input.userId))),
    dashboardVisits: adminProcedure.input(z.object({ days: dashboardRangeSchema }))
      .query(({ input }) => withDashboardErrors(() => getDashboardVisits(input.days))),
    dashboardCreations: adminProcedure.input(z.object({
      days: dashboardRangeSchema,
      kind: z.enum(["image", "video", "music"]).optional(),
      status: z.enum(["completed", "failed", "in_progress"]).optional(),
    })).query(({ input }) => withDashboardErrors(() => getDashboardCreations(input))),
    dashboardEvolution: adminProcedure.input(z.object({ days: dashboardRangeSchema }))
      .query(({ input }) => withDashboardErrors(() => getDashboardEvolution(input.days))),
    creationMedia: adminProcedure.input(z.object({ projectId: z.string().uuid() })).mutation(({ ctx, input }) => withDashboardErrors(async () => {
      const result = await getCreationMediaUrl(input.projectId);
      await writeAuditLog({ actorUserId: ctx.user.id, action: "creation.media.view", targetType: "project", targetId: input.projectId, metadata: null });
      return result;
    })),
    cryptoProof: adminProcedure.input(z.object({ requestId: z.string().uuid() }))
      .query(({ input }) => withCryptoPaymentErrors(() => getCryptoPaymentProof({ userId: null, ...input }))),
    cryptoRequests: adminProcedure.input(z.object({
      filter: z.enum(["pending", "history", "all"]).default("pending"),
      cursor: z.object({ createdAt: z.date(), id: z.string().uuid() }).optional(),
    }).optional()).query(({ input }) => withCryptoPaymentErrors(() => listAdminCryptoRequests(input))),
    reverseCryptoAuto: adminProcedure.input(z.object({ requestId: z.string().uuid() }))
      .mutation(({ ctx, input }) => withCryptoPaymentErrors(async () => {
        const result = await reverseAutoCredit({ operator: "crypto", requestId: input.requestId, adminUserId: ctx.user.id });
        if (!result.reversed) throw new CryptoPaymentError("conflict");
        return result;
      })),
    reviewCrypto: adminProcedure.input(z.object({
      requestId: z.string().uuid(),
      decision: z.enum(["approved", "rejected"]),
      verifiedTransactionHash: cryptoTxHashSchema.optional(),
      verifiedAmountMicroUnits: cryptoAmountMicroUnitsSchema.optional(),
      verifiedOnChain: z.boolean().optional(),
    })).mutation(({ ctx, input }) => withCryptoPaymentErrors(async () => {
      const result = await reviewCryptoPayment({ adminUserId: ctx.user.id, ...input });
      notifyPaymentReviewed({ operator: "crypto", requestId: input.requestId, decision: input.decision, credited: Number((result as { credited?: number }).credited ?? 0) });
      return result;
    })),
    airtelProof: adminProcedure.input(z.object({ requestId: z.string().uuid() }))
      .query(({ input }) => withAirtelPaymentErrors(() => getAirtelProof({ userId: null, ...input }))),
    airtelRequests: adminProcedure.input(z.object({
      filter: z.enum(["pending", "history", "all"]).default("pending"),
      cursor: z.object({ createdAt: z.date(), id: z.string().uuid() }).optional(),
    }).optional()).query(({ input }) => withAirtelPaymentErrors(() => listAdminAirtelRequests(input))),
    moovRequests: adminProcedure.input(z.object({
      filter: z.enum(["pending", "history", "all"]).default("pending"),
      cursor: z.object({ createdAt: z.date(), id: z.string().uuid() }).optional(),
    }).optional()).query(({ input }) => withMoovPaymentErrors(() => listAdminMoovRequests(input))),
    reverseMoovAuto: adminProcedure.input(z.object({ requestId: z.string().uuid() }))
      .mutation(({ ctx, input }) => withMoovPaymentErrors(async () => {
        const result = await reverseAutoCredit({ operator: "moov", requestId: input.requestId, adminUserId: ctx.user.id });
        if (!result.reversed) throw new MoovPaymentError("conflict");
        return result;
      })),
    reverseAirtelAuto: adminProcedure.input(z.object({ requestId: z.string().uuid() }))
      .mutation(({ ctx, input }) => withAirtelPaymentErrors(async () => {
        const result = await reverseAutoCredit({ operator: "airtel", requestId: input.requestId, adminUserId: ctx.user.id });
        if (!result.reversed) throw new AirtelPaymentError("conflict");
        return result;
      })),
    reviewMoov: adminProcedure.input(z.object({
      requestId: z.string().uuid(),
      decision: z.enum(["approved", "rejected"]),
      confirmedAmountXaf: moovAmountSchema.optional(),
      expectedCredits: quotedCreditsSchema.optional(),
      expectedReference: paymentReferenceSchema.optional(),
      verifiedInMoov: z.boolean().optional(),
    })).mutation(({ ctx, input }) => withMoovPaymentErrors(async () => {
      const result = await reviewMoov({ adminUserId: ctx.user.id, ...input });
      notifyPaymentReviewed({ operator: "moov", requestId: input.requestId, decision: input.decision, credited: result.credited });
      return result;
    })),
    quoteAirtel: adminProcedure.input(z.object({
      requestId: z.string().uuid(),
      credits: quotedCreditsSchema,
      expectedAmountXaf: airtelAmountSchema,
    })).mutation(({ ctx, input }) => withAirtelPaymentErrors(() => quoteAirtel({ adminUserId: ctx.user.id, ...input }))),
    reviewAirtel: adminProcedure.input(z.object({
      requestId: z.string().uuid(),
      decision: z.enum(["approved", "rejected"]),
      confirmedAmountXaf: airtelAmountSchema.optional(),
      expectedCredits: quotedCreditsSchema.optional(),
      expectedReference: paymentReferenceSchema.optional(),
      proofHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      receivedInAirtel: z.boolean().optional(),
      adminManualOverride: z.boolean().optional(),
    })).mutation(({ ctx, input }) => withAirtelPaymentErrors(async () => {
      const result = await reviewAirtel({ adminUserId: ctx.user.id, ...input });
      notifyPaymentReviewed({ operator: "airtel", requestId: input.requestId, decision: input.decision, credited: result.credited });
      return result;
    })),
    grantCreditBonus: adminProcedure.input(z.object({
      targetUserId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      credits: z.number().int().min(1).max(100_000),
      reason: z.string().trim().min(1).max(120),
      requestKey: z.string().uuid(),
    })).mutation(async ({ ctx, input }) => {
      try {
        const result = await grantAdminCreditBonus({ adminUserId: ctx.user.id, ...input });
        if (!result.replayed) notifyCreditReceived({ userId: input.targetUserId, credits: result.credited, requestId: input.requestKey, source: "bonus" });
        return result;
      } catch (error) {
        if (error instanceof AdminCreditBonusError) {
          const code = error.kind === "not_found" ? "NOT_FOUND"
            : error.kind === "conflict" ? "CONFLICT"
              : error.kind === "invalid" ? "BAD_REQUEST" : "SERVICE_UNAVAILABLE";
          throw new TRPCError({ code, message: error.kind === "not_found" ? "Ce compte n’existe pas." : error.kind === "conflict" ? "Cette opération a déjà été utilisée avec d’autres valeurs." : error.kind === "invalid" ? "Vérifiez le nombre de crédits et le motif." : "Le portefeuille est temporairement indisponible." });
        }
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Le bonus n’a pas pu être ajouté." });
      }
    }),
    appRelease: adminProcedure.query(() => readAppRelease()),
    publishAppUpdate: adminProcedure.input(z.object({
      latestVersion: z.string().trim().regex(SEMVER_PATTERN),
      latestVersionCode: z.number().int().positive().max(MAX_VERSION_CODE),
      releaseNotes: z.string().trim().max(1_000).default(""),
      mandatory: z.boolean().default(false),
      apkUrl: z.string().trim().max(500).refine((value) => isSafeApkUrl(value)).optional(),
      notifyUsers: z.boolean().default(true),
    })).mutation(async ({ ctx, input }) => {
      try {
        const result = await publishAppUpdate(input);
        await writeAuditLog({
          actorUserId: ctx.user.id,
          action: "app.release.publish",
          targetType: "app_settings",
          targetId: null,
          metadata: JSON.stringify({ version: result.release.latestVersion, versionCode: result.release.latestVersionCode, mandatory: result.release.mandatory, broadcast: result.broadcast }),
        }).catch(() => undefined);
        return { ...result.release, notified: result.notified, ...result.broadcast };
      } catch (error) {
        if (error instanceof AppReleaseError && error.kind === "invalid") throw new TRPCError({ code: "BAD_REQUEST", message: "Vérifiez le numéro de version." });
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "La mise à jour n’a pas pu être publiée. Réessayez dans un instant." });
      }
    }),
    issueManualCode: adminProcedure.input(z.object({ phone: phoneSchema, userId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      try {
        const result = await issueManualVerificationCode(input.phone, input.userId, ctx.user.id);
        return result;
      } catch (error) {
        throwAuthError(error);
      }
    }),
    auditProjects: adminProcedure.input(z.object({ limit: z.number().int().min(1).max(100).default(50) })).query(async ({ input }) => {
      const projects = await listAdminAuditProjects(input.limit);
      return projects.map((project) => {
        let metadata: Record<string, unknown> = {};
        try { metadata = project.metadata ? JSON.parse(project.metadata) as Record<string, unknown> : {}; } catch { metadata = {}; }
        return {
          id: project.id,
          userId: project.userId,
          kind: project.kind,
          title: project.title,
          status: project.status,
          provider: project.provider,
          model: project.model,
          createdAt: project.createdAt,
          auditFingerprint: typeof metadata.auditFingerprint === "string" ? metadata.auditFingerprint : null,
          auditAppVersion: typeof metadata.auditAppVersion === "string" ? metadata.auditAppVersion : null,
          auditTimestamp: typeof metadata.auditTimestamp === "string" ? metadata.auditTimestamp : null,
        };
      });
    }),
    searchFingerprint: adminProcedure.input(z.object({ fingerprint: z.string().trim().regex(/^[a-f0-9]{32}$/i) })).mutation(async ({ ctx, input }) => {
      const result = await findProjectByFingerprint(input.fingerprint);
      await writeAuditLog({
        actorUserId: ctx.user.id,
        action: "fingerprint.search",
        targetType: "project",
        targetId: result?.project.id ?? null,
        metadata: JSON.stringify({ fingerprint: input.fingerprint, found: Boolean(result) }),
      });
      if (!result) return null;
      return {
        creatorId: result.creatorId,
        timestamp: result.project.createdAt,
        prompt: result.project.prompt,
        model: result.project.model,
        status: result.project.status,
      };
    }),
  }),
});

export type AppRouter = typeof appRouter;
