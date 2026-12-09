import { and, desc, eq, sql } from "drizzle-orm";
import {
  airtelPaymentRequests,
  cryptoPaymentRequests,
  moovPaymentRequests,
  projects,
  transactions,
  userProfiles,
  users,
} from "../../drizzle/schema";
import { getDb } from "../db";
import { mediaProxyPath, storagePut, storageRemove } from "../storage";

export type ProfileErrorKind = "invalid" | "not_found" | "unavailable";
export class ProfileError extends Error {
  constructor(readonly kind: ProfileErrorKind, message?: string) {
    super(message ?? kind);
    this.name = "ProfileError";
  }
}

export const DISPLAY_NAME_MAX = 60;
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type AvatarContentType = (typeof AVATAR_CONTENT_TYPES)[number];

export type NotificationPrefs = { payments: boolean; generation: boolean; feed: boolean };
export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = { payments: true, generation: true, feed: true };

async function requireDb() {
  const db = await getDb();
  if (!db) throw new ProfileError("unavailable", "La base de données n’est pas disponible.");
  return db;
}

/** Trims, collapses spaces and drops control characters. Returns null when nothing usable is left. */
export function normalizeDisplayName(value: string): string | null {
  const cleaned = value.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length > DISPLAY_NAME_MAX) return null;
  return cleaned;
}

function avatarExtension(contentType: AvatarContentType): string {
  return contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
}

export function hasAvatarSignature(data: Buffer, contentType: string): boolean {
  if (contentType === "image/jpeg") return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (contentType === "image/png") return data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (contentType === "image/webp") return data.length >= 12 && data.subarray(0, 4).toString() === "RIFF" && data.subarray(8, 12).toString() === "WEBP";
  return false;
}

export function decodeAvatar(dataBase64: string, contentType: string): Buffer {
  if (!(AVATAR_CONTENT_TYPES as readonly string[]).includes(contentType)
    || dataBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(dataBase64)
    || dataBase64.length > Math.ceil(AVATAR_MAX_BYTES / 3) * 4) throw new ProfileError("invalid", "Image non valide ou trop lourde (2 Mo maximum).");
  const bytes = Buffer.from(dataBase64, "base64");
  if (!bytes.length || bytes.length > AVATAR_MAX_BYTES || !hasAvatarSignature(bytes, contentType)) {
    throw new ProfileError("invalid", "Image non valide ou trop lourde (2 Mo maximum).");
  }
  return bytes;
}

export async function getProfile(userId: number) {
  const db = await requireDb();
  const [user] = await db.select({ name: users.name, email: users.email, loginMethod: users.loginMethod, createdAt: users.createdAt })
    .from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new ProfileError("not_found");
  const [profile] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  const counts = await db.select({ kind: projects.kind, value: sql<number>`count(*)` }).from(projects)
    .where(and(eq(projects.userId, userId), eq(projects.status, "completed"))).groupBy(projects.kind);
  const creations = { image: 0, video: 0, music: 0 };
  for (const row of counts) creations[row.kind] = Number(row.value);
  return {
    displayName: user.name ?? null,
    email: user.email,
    memberSince: user.createdAt,
    avatarUrl: profile?.avatarKey ? mediaProxyPath(profile.avatarKey) : null,
    notifications: {
      payments: profile?.notifyPayments ?? true,
      generation: profile?.notifyGeneration ?? true,
      feed: profile?.notifyFeed ?? true,
    } satisfies NotificationPrefs,
    creations,
    /** Email saisi à l’inscription Passkey, non vérifié (null sinon). */
    pendingEmail: profile?.pendingEmail ?? null,
  };
}

export async function updateDisplayName(userId: number, rawName: string): Promise<{ displayName: string }> {
  const name = normalizeDisplayName(rawName);
  if (!name) throw new ProfileError("invalid", `Saisissez un nom de 1 à ${DISPLAY_NAME_MAX} caractères.`);
  const db = await requireDb();
  const updated = await db.update(users).set({ name, updatedAt: new Date() }).where(eq(users.id, userId)).returning({ id: users.id });
  if (updated.length === 0) throw new ProfileError("not_found");
  return { displayName: name };
}

export async function setNotificationPrefs(userId: number, patch: Partial<NotificationPrefs>): Promise<NotificationPrefs> {
  const db = await requireDb();
  const now = new Date();
  const set: Partial<typeof userProfiles.$inferInsert> = { updatedAt: now };
  if (patch.payments !== undefined) set.notifyPayments = patch.payments;
  if (patch.generation !== undefined) set.notifyGeneration = patch.generation;
  if (patch.feed !== undefined) set.notifyFeed = patch.feed;
  const [row] = await db.insert(userProfiles).values({ userId, createdAt: now, ...set })
    .onConflictDoUpdate({ target: userProfiles.userId, set })
    .returning({ payments: userProfiles.notifyPayments, generation: userProfiles.notifyGeneration, feed: userProfiles.notifyFeed });
  return row ?? { ...DEFAULT_NOTIFICATION_PREFS, ...patch };
}

export async function setAvatar(userId: number, contentType: string, dataBase64: string): Promise<{ avatarUrl: string }> {
  const bytes = decodeAvatar(dataBase64, contentType);
  const db = await requireDb();
  const [previous] = await db.select({ avatarKey: userProfiles.avatarKey }).from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  let stored: { key: string };
  try {
    stored = await storagePut(`avatars/${userId}/avatar.${avatarExtension(contentType as AvatarContentType)}`, bytes, contentType);
  } catch {
    throw new ProfileError("unavailable", "La photo n’a pas pu être enregistrée. Réessayez plus tard.");
  }
  const now = new Date();
  await db.insert(userProfiles).values({ userId, avatarKey: stored.key, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: userProfiles.userId, set: { avatarKey: stored.key, updatedAt: now } });
  if (previous?.avatarKey && previous.avatarKey !== stored.key) await storageRemove([previous.avatarKey]).catch(() => undefined);
  return { avatarUrl: mediaProxyPath(stored.key) };
}

export async function removeAvatar(userId: number): Promise<{ success: true }> {
  const db = await requireDb();
  const [previous] = await db.select({ avatarKey: userProfiles.avatarKey }).from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  await db.update(userProfiles).set({ avatarKey: null, updatedAt: new Date() }).where(eq(userProfiles.userId, userId));
  if (previous?.avatarKey) await storageRemove([previous.avatarKey]).catch(() => undefined);
  return { success: true };
}

export type PaymentHistoryItem = {
  id: string;
  operator: "airtel" | "moov" | "crypto";
  /** FCFA for mobile money, USDT micro-units for crypto. */
  amount: number;
  unit: "XAF" | "USDT_MICRO";
  credits: number | null;
  status: string;
  createdAt: Date;
};

/** Payment requests (all operators) and credit transactions of one user, newest first. */
export async function getWalletHistory(userId: number, limit = 40) {
  const db = await requireDb();
  const bound = Math.min(Math.max(limit, 1), 100);
  const [airtel, moov, crypto, ledger] = await Promise.all([
    db.select({ id: airtelPaymentRequests.id, amount: airtelPaymentRequests.amountXaf, credits: airtelPaymentRequests.quotedCredits, status: airtelPaymentRequests.status, createdAt: airtelPaymentRequests.createdAt })
      .from(airtelPaymentRequests).where(eq(airtelPaymentRequests.userId, userId)).orderBy(desc(airtelPaymentRequests.createdAt)).limit(bound),
    db.select({ id: moovPaymentRequests.id, amount: moovPaymentRequests.amountXaf, credits: moovPaymentRequests.quotedCredits, status: moovPaymentRequests.status, createdAt: moovPaymentRequests.createdAt })
      .from(moovPaymentRequests).where(eq(moovPaymentRequests.userId, userId)).orderBy(desc(moovPaymentRequests.createdAt)).limit(bound),
    db.select({ id: cryptoPaymentRequests.id, amount: cryptoPaymentRequests.amountMicroUnits, credits: cryptoPaymentRequests.quotedCredits, status: cryptoPaymentRequests.status, createdAt: cryptoPaymentRequests.createdAt })
      .from(cryptoPaymentRequests).where(eq(cryptoPaymentRequests.userId, userId)).orderBy(desc(cryptoPaymentRequests.createdAt)).limit(bound),
    db.select({ id: transactions.id, kind: transactions.kind, amountCredits: transactions.amountCredits, createdAt: transactions.createdAt })
      .from(transactions).where(eq(transactions.userId, userId)).orderBy(desc(transactions.createdAt), desc(transactions.id)).limit(bound),
  ]);
  const payments: PaymentHistoryItem[] = [
    ...airtel.map((row) => ({ ...row, operator: "airtel" as const, unit: "XAF" as const })),
    ...moov.map((row) => ({ ...row, operator: "moov" as const, unit: "XAF" as const })),
    ...crypto.map((row) => ({ ...row, operator: "crypto" as const, unit: "USDT_MICRO" as const })),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, bound);
  return {
    payments,
    transactions: ledger.map((row) => ({
      id: row.id,
      // credit = bought/bonus, debit/capture = spent, refund = refunded, reserve = held for a creation.
      kind: row.kind,
      amountCredits: row.amountCredits,
      createdAt: row.createdAt,
    })),
  };
}
