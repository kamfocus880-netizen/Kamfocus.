import { eq, sql } from "drizzle-orm";
import { transactions, users, wallets } from "../../drizzle/schema";
import { getDb } from "../db";
import {
  REFERRED_BONUS_CREDITS,
  REFERRER_REWARD_CREDITS,
  parseReferralCode,
  referralCodeForUserId,
  referralLinkForCode,
} from "../../shared/referral";
import { sendPushToUser } from "./push-notifications";

const INT32_MAX = 2_147_483_647;
const MAX_ACCOUNT_AGE_FOR_CLAIM_MS = 7 * 24 * 60 * 60 * 1000;

let tableReadyPromise: Promise<void> | null = null;

export async function ensureReferralTables(): Promise<void> {
  if (tableReadyPromise) return tableReadyPromise;
  tableReadyPromise = (async () => {
    const db = await getDb();
    if (!db) return;
    const existingRaw = await db.execute(sql`SELECT to_regclass('public.referrals') AS r`);
    const existing = (Array.isArray(existingRaw) ? existingRaw : (existingRaw as { rows?: Array<{ r?: unknown }> }).rows ?? []) as Array<{ r?: unknown }>;
    if (existing[0]?.r) return;
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS referrals (
        id SERIAL PRIMARY KEY,
        referrer_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        referred_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        referral_code VARCHAR(32) NOT NULL,
        referrer_credits INTEGER NOT NULL DEFAULT 50,
        referred_credits INTEGER NOT NULL DEFAULT 25,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    await db.execute(sql`
      CREATE INDEX IF NOT EXISTS referrals_referrer_idx ON referrals(referrer_user_id)
    `);
  })().catch((error) => {
    tableReadyPromise = null;
    throw error;
  });
  return tableReadyPromise;
}

export type ReferralSummary = {
  code: string;
  shareUrl: string;
  rewardPerFriend: number;
  friendBonus: number;
  invitedCount: number;
  totalCreditsEarned: number;
};

export async function getReferralSummary(userId: number): Promise<ReferralSummary> {
  const code = referralCodeForUserId(userId);
  const shareUrl = referralLinkForCode(code);
  const base: ReferralSummary = {
    code,
    shareUrl,
    rewardPerFriend: REFERRER_REWARD_CREDITS,
    friendBonus: REFERRED_BONUS_CREDITS,
    invitedCount: 0,
    totalCreditsEarned: 0,
  };
  const db = await getDb();
  if (!db) return base;
  try {
    await ensureReferralTables();
    const result = await db.execute(sql`
      SELECT
        COUNT(*)::int AS invited_count,
        COALESCE(SUM(referrer_credits), 0)::int AS total_credits
      FROM referrals
      WHERE referrer_user_id = ${userId}
    `);
    const rows = Array.isArray(result) ? result : (result as { rows?: unknown[] }).rows ?? [];
    const row = (rows[0] ?? {}) as { invited_count?: number; total_credits?: number };
    return {
      ...base,
      invitedCount: Number(row.invited_count ?? 0),
      totalCreditsEarned: Number(row.total_credits ?? 0),
    };
  } catch (error) {
    console.warn("[Referrals] summary error:", error instanceof Error ? error.name : "unknown");
    return base;
  }
}

export type ClaimReferralResult = {
  claimed: boolean;
  reason?: "invalid_code" | "self_referral" | "referrer_not_found" | "account_too_old" | "already_claimed" | "db_unavailable";
  referrerCredits?: number;
  referredCredits?: number;
};

export async function claimReferral(input: {
  referredUserId: number;
  code: string;
  now?: Date;
}): Promise<ClaimReferralResult> {
  const parsed = parseReferralCode(input.code);
  if (!parsed) return { claimed: false, reason: "invalid_code" };
  if (parsed.referrerUserId === input.referredUserId) return { claimed: false, reason: "self_referral" };

  const db = await getDb();
  if (!db) return { claimed: false, reason: "db_unavailable" };
  await ensureReferralTables();

  const now = input.now ?? new Date();
  const outcome = await db.transaction(async (tx): Promise<ClaimReferralResult> => {
    const [referred] = await tx.select({ id: users.id, createdAt: users.createdAt }).from(users)
      .where(eq(users.id, input.referredUserId)).limit(1).for("update");
    if (!referred) return { claimed: false, reason: "invalid_code" };
    if (referred.createdAt && now.getTime() - referred.createdAt.getTime() > MAX_ACCOUNT_AGE_FOR_CLAIM_MS) {
      return { claimed: false, reason: "account_too_old" };
    }

    const [referrer] = await tx.select({ id: users.id }).from(users)
      .where(eq(users.id, parsed.referrerUserId)).limit(1).for("update");
    if (!referrer) return { claimed: false, reason: "referrer_not_found" };

    const inserted = await tx.execute(sql`
      INSERT INTO referrals (referrer_user_id, referred_user_id, referral_code, referrer_credits, referred_credits)
      VALUES (${referrer.id}, ${referred.id}, ${parsed.code}, ${REFERRER_REWARD_CREDITS}, ${REFERRED_BONUS_CREDITS})
      ON CONFLICT (referred_user_id) DO NOTHING
      RETURNING id
    `);
    const insertedRows = Array.isArray(inserted) ? inserted : (inserted as { rows?: unknown[] }).rows ?? [];
    if (insertedRows.length === 0) return { claimed: false, reason: "already_claimed" };

    // Credit referrer (+50)
    await tx.insert(wallets).values({ userId: referrer.id, balanceCredits: 0 }).onConflictDoNothing({ target: wallets.userId });
    const [referrerWallet] = await tx.select().from(wallets).where(eq(wallets.userId, referrer.id)).limit(1).for("update");
    if (referrerWallet) {
      const nextReferrer = Math.min(INT32_MAX, referrerWallet.balanceCredits + REFERRER_REWARD_CREDITS);
      await tx.update(wallets).set({ balanceCredits: nextReferrer }).where(eq(wallets.userId, referrer.id));
    }
    await tx.insert(transactions).values({
      userId: referrer.id,
      kind: "credit",
      amountCredits: REFERRER_REWARD_CREDITS,
      idempotencyKey: `referral_reward:${referred.id}`,
      referenceId: parsed.code,
      metadata: JSON.stringify({ type: "referral_reward", referredUserId: referred.id, code: parsed.code }),
    }).onConflictDoNothing({ target: transactions.idempotencyKey });

    // Credit invited friend (+25 welcome bonus)
    await tx.insert(wallets).values({ userId: referred.id, balanceCredits: 0 }).onConflictDoNothing({ target: wallets.userId });
    const [referredWallet] = await tx.select().from(wallets).where(eq(wallets.userId, referred.id)).limit(1).for("update");
    if (referredWallet) {
      const nextReferred = Math.min(INT32_MAX, referredWallet.balanceCredits + REFERRED_BONUS_CREDITS);
      await tx.update(wallets).set({ balanceCredits: nextReferred }).where(eq(wallets.userId, referred.id));
    }
    await tx.insert(transactions).values({
      userId: referred.id,
      kind: "credit",
      amountCredits: REFERRED_BONUS_CREDITS,
      idempotencyKey: `referral_welcome:${referred.id}`,
      referenceId: parsed.code,
      metadata: JSON.stringify({ type: "referral_welcome", referrerUserId: referrer.id, code: parsed.code }),
    }).onConflictDoNothing({ target: transactions.idempotencyKey });

    return {
      claimed: true,
      referrerCredits: REFERRER_REWARD_CREDITS,
      referredCredits: REFERRED_BONUS_CREDITS,
    };
  });

  if (outcome.claimed) {
    // Send real out-of-app push notifications with sound to both referrer and friend (non-blocking).
    void sendPushToUser(parsed.referrerUserId, {
      title: `+${REFERRER_REWARD_CREDITS} crédits gagnés !`,
      body: "Votre ami a rejoint Kam Focus grâce à votre lien. Partagez encore pour gagner plus de crédits !",
      url: "/?action=invite",
      tag: `kf-referral-${input.referredUserId}`,
      actions: [
        { action: "invite", title: "Partager mon lien" },
        { action: "download-app", title: "Télécharger l’app" },
      ],
      data: { type: "referral_reward", credits: REFERRER_REWARD_CREDITS, route: "/(tabs)" },
    }).catch(() => undefined);

    void sendPushToUser(input.referredUserId, {
      title: `+${REFERRED_BONUS_CREDITS} crédits de bienvenue !`,
      body: "Votre bonus d’invitation a été ajouté à votre solde Kam Focus. Invitez vos amis pour gagner encore plus !",
      url: "/?action=invite",
      tag: `kf-referral-welcome-${input.referredUserId}`,
      actions: [
        { action: "invite", title: "Inviter des amis" },
        { action: "download-app", title: "Télécharger l’app" },
      ],
      data: { type: "referral_welcome", credits: REFERRED_BONUS_CREDITS, route: "/(tabs)" },
    }).catch(() => undefined);
  }

  return outcome;
}
