import { randomUUID } from "node:crypto";
import { and, eq, inArray, or } from "drizzle-orm";
import {
  airtelPaymentProofs,
  airtelPaymentRequests,
  auditLogs,
  authEmailIdentities,
  authGuestSessions,
  authManualCodes,
  authPasskeys,
  authSessions,
  authUserSecurity,
  communityComments,
  communityPosts,
  communityReactions,
  cryptoPaymentProofs,
  cryptoPaymentRequests,
  generationJobs,
  mediaShares,
  guestGenerationUsage,
  moovPaymentProofs,
  moovPaymentRequests,
  notifications,
  projects,
  pushTokens,
  userProfiles,
  users,
  wallets,
} from "../../drizzle/schema";
import { getDb } from "../db";
import { supabaseAdminClient, storageListRecursive, storageRemove } from "../storage";
import { roleForVerifiedEmail } from "./email-identity";

export const DELETE_CONFIRMATION = "SUPPRIMER";

export type AccountDeletionErrorKind = "admin" | "busy" | "payment_pending" | "not_found" | "unavailable";
export class AccountDeletionError extends Error {
  constructor(readonly kind: AccountDeletionErrorKind) {
    super(kind === "admin" ? "Un compte administrateur ne peut pas être supprimé."
      : kind === "busy" ? "Une création est en cours. Attendez qu’elle se termine avant de supprimer votre compte."
        : kind === "payment_pending" ? "Un paiement est en cours de vérification. Attendez son traitement avant de supprimer votre compte."
          : kind === "not_found" ? "Compte introuvable."
            : "La suppression n’est pas disponible pour le moment. Réessayez plus tard.");
    this.name = "AccountDeletionError";
  }
}

export type DeleteAccountResult = {
  success: true;
  /** False when the sign-in identity at Supabase could not be removed (the data is gone anyway). */
  authUserDeleted: boolean;
  /** Number of storage objects submitted for deletion. */
  filesRemoved: number;
};

const STORAGE_PREFIXES = (userId: number) => [
  `kam-focus/${userId}`,
  `kam-focus/video-source/${userId}`,
  `kam-focus/video-reference/${userId}`,
  `kam-focus/photo-edit/${userId}`,
  `kam-focus/payment-proofs/${userId}`,
  `kam-focus/payment-proofs/crypto/${userId}`,
  `kam-focus/payment-proofs/moov/${userId}`,
  `avatars/${userId}`,
];

/**
 * Deletes the personal data of an account and anonymizes what must stay for accounting:
 * the users row (no name, email or phone), wallet ledger and payment requests keep only the numeric id.
 * Remaining credits are lost. Admin accounts are refused.
 */
export async function deleteAccount(input: { userId: number; email: string | null; role: string }): Promise<DeleteAccountResult> {
  if (input.role === "admin" || (input.email && roleForVerifiedEmail(input.email) === "admin")) throw new AccountDeletionError("admin");
  const db = await getDb();
  if (!db) throw new AccountDeletionError("unavailable");
  const { userId } = input;

  const [user] = await db.select({ id: users.id, openId: users.openId }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new AccountDeletionError("not_found");

  const active = await db.select({ id: generationJobs.id }).from(generationJobs)
    .where(and(eq(generationJobs.userId, userId), inArray(generationJobs.status, ["queued", "processing", "retry_wait"]))).limit(1);
  if (active.length) throw new AccountDeletionError("busy");

  const [airtelOpen, moovOpen, cryptoOpen] = await Promise.all([
    db.select({ id: airtelPaymentRequests.id }).from(airtelPaymentRequests).where(and(eq(airtelPaymentRequests.userId, userId), eq(airtelPaymentRequests.status, "submitted"))).limit(1),
    db.select({ id: moovPaymentRequests.id }).from(moovPaymentRequests).where(and(eq(moovPaymentRequests.userId, userId), eq(moovPaymentRequests.status, "submitted"))).limit(1),
    db.select({ id: cryptoPaymentRequests.id }).from(cryptoPaymentRequests).where(and(eq(cryptoPaymentRequests.userId, userId), eq(cryptoPaymentRequests.status, "submitted"))).limit(1),
  ]);
  if (airtelOpen.length || moovOpen.length || cryptoOpen.length) throw new AccountDeletionError("payment_pending");

  // Collect everything that points to storage and to the sign-in identity before the rows disappear.
  const [identity] = await db.select({ subject: authEmailIdentities.subject }).from(authEmailIdentities).where(eq(authEmailIdentities.userId, userId)).limit(1);
  // Compte social sans email (Facebook, Google) : le sujet Supabase est porté par users.openId = supabase_<sujet>.
  const socialSubject = /^supabase_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(user.openId ?? "")?.[1] ?? null;
  const [profile] = await db.select({ avatarKey: userProfiles.avatarKey }).from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  const projectKeys = await db.select({ key: projects.mediaKey }).from(projects).where(eq(projects.userId, userId));
  const postRows = await db.select({ id: communityPosts.id, key: communityPosts.mediaKey }).from(communityPosts).where(eq(communityPosts.authorUserId, userId));
  const [airtelIds, moovIds, cryptoIds] = await Promise.all([
    db.select({ id: airtelPaymentRequests.id }).from(airtelPaymentRequests).where(eq(airtelPaymentRequests.userId, userId)),
    db.select({ id: moovPaymentRequests.id }).from(moovPaymentRequests).where(eq(moovPaymentRequests.userId, userId)),
    db.select({ id: cryptoPaymentRequests.id }).from(cryptoPaymentRequests).where(eq(cryptoPaymentRequests.userId, userId)),
  ]);
  const proofKeys: string[] = [];
  if (airtelIds.length) proofKeys.push(...(await db.select({ key: airtelPaymentProofs.mediaKey }).from(airtelPaymentProofs).where(inArray(airtelPaymentProofs.requestId, airtelIds.map((r) => r.id)))).map((r) => r.key));
  if (moovIds.length) proofKeys.push(...(await db.select({ key: moovPaymentProofs.mediaKey }).from(moovPaymentProofs).where(inArray(moovPaymentProofs.requestId, moovIds.map((r) => r.id)))).map((r) => r.key));
  if (cryptoIds.length) proofKeys.push(...(await db.select({ key: cryptoPaymentProofs.mediaKey }).from(cryptoPaymentProofs).where(inArray(cryptoPaymentProofs.requestId, cryptoIds.map((r) => r.id)))).map((r) => r.key));
  const postIds = postRows.map((row) => row.id);
  const storageKeys = [
    ...projectKeys.map((row) => row.key), ...postRows.map((row) => row.key), ...proofKeys, profile?.avatarKey ?? null,
  ].filter((key): key is string => Boolean(key));

  await db.transaction(async (tx) => {
    await tx.delete(authSessions).where(eq(authSessions.userId, userId));
    await tx.delete(authGuestSessions).where(eq(authGuestSessions.userId, userId));
    await tx.delete(guestGenerationUsage).where(eq(guestGenerationUsage.userId, userId));
    await tx.delete(authPasskeys).where(eq(authPasskeys.userId, userId));
    await tx.delete(authUserSecurity).where(eq(authUserSecurity.userId, userId));
    await tx.delete(authEmailIdentities).where(eq(authEmailIdentities.userId, userId));
    await tx.delete(authManualCodes).where(or(eq(authManualCodes.targetUserId, userId), eq(authManualCodes.issuedByUserId, userId)));
    await tx.delete(notifications).where(eq(notifications.userId, userId));
    await tx.delete(pushTokens).where(eq(pushTokens.userId, userId));
    await tx.delete(userProfiles).where(eq(userProfiles.userId, userId));
    await tx.delete(communityReactions).where(eq(communityReactions.userId, userId));
    await tx.delete(communityComments).where(eq(communityComments.userId, userId));
    if (postIds.length) {
      await tx.delete(communityReactions).where(inArray(communityReactions.postId, postIds));
      await tx.delete(communityComments).where(inArray(communityComments.postId, postIds));
      await tx.delete(communityPosts).where(inArray(communityPosts.id, postIds));
    }
    await tx.delete(mediaShares).where(eq(mediaShares.userId, userId));
    if (postIds.length) await tx.delete(mediaShares).where(inArray(mediaShares.postId, postIds));
    await tx.delete(generationJobs).where(eq(generationJobs.userId, userId));
    await tx.delete(projects).where(eq(projects.userId, userId));
    if (airtelIds.length) await tx.delete(airtelPaymentProofs).where(inArray(airtelPaymentProofs.requestId, airtelIds.map((r) => r.id)));
    if (moovIds.length) await tx.delete(moovPaymentProofs).where(inArray(moovPaymentProofs.requestId, moovIds.map((r) => r.id)));
    if (cryptoIds.length) await tx.delete(cryptoPaymentProofs).where(inArray(cryptoPaymentProofs.requestId, cryptoIds.map((r) => r.id)));
    await tx.delete(wallets).where(eq(wallets.userId, userId));
    // The users row stays as an anonymous number so the payment and credit ledger remains consistent.
    await tx.update(users).set({
      name: null, email: null, phone: null, loginMethod: "deleted", role: "user",
      openId: `deleted:${randomUUID()}`, updatedAt: new Date(),
    }).where(eq(users.id, userId));
    await tx.insert(auditLogs).values({
      actorUserId: null, action: "account.deleted", targetType: "user", targetId: String(userId),
      metadata: JSON.stringify({ projects: projectKeys.length, files: storageKeys.length }),
    });
  });

  // Files: explicit keys plus every folder the app writes for this user. Best effort, never blocks the deletion.
  let filesRemoved = 0;
  try {
    const listed: string[] = [];
    for (const prefix of STORAGE_PREFIXES(userId)) listed.push(...await storageListRecursive(prefix).catch(() => []));
    filesRemoved = await storageRemove([...storageKeys, ...listed]);
  } catch (error) {
    console.warn(`[Account] fichiers non supprimés : ${error instanceof Error ? error.name : "erreur"}`);
  }

  let authUserDeleted = false;
  const subjectsToDelete = [...new Set([identity?.subject, socialSubject].filter((value): value is string => Boolean(value)))];
  if (subjectsToDelete.length) {
    try {
      const results = await Promise.all(subjectsToDelete.map((subject) => supabaseAdminClient().auth.admin.deleteUser(subject)));
      const error = results.find((result) => result.error)?.error;
      authUserDeleted = !error;
      if (error) console.warn("[Account] identité de connexion non supprimée.");
    } catch (error) {
      console.warn(`[Account] identité de connexion non supprimée : ${error instanceof Error ? error.name : "erreur"}`);
    }
  }
  return { success: true, authUserDeleted, filesRemoved };
}
