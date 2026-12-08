import { eq } from "drizzle-orm";
import { auditLogs, transactions, users, wallets } from "../../drizzle/schema";
import { getDb } from "../db";

const INT32_MAX = 2_147_483_647;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type AdminCreditBonusErrorKind = "invalid" | "not_found" | "conflict" | "configuration";

export class AdminCreditBonusError extends Error {
  constructor(readonly kind: AdminCreditBonusErrorKind) {
    super(kind);
    this.name = "AdminCreditBonusError";
  }
}

function validate(input: {
  adminUserId: number;
  targetUserId: number;
  credits: number;
  reason: string;
  requestKey: string;
}): string {
  if (!Number.isSafeInteger(input.adminUserId) || input.adminUserId <= 0
    || !Number.isSafeInteger(input.targetUserId) || input.targetUserId <= 0
    || !Number.isInteger(input.credits) || input.credits < 1 || input.credits > 100_000
    || typeof input.reason !== "string" || !input.reason.trim() || input.reason.trim().length > 120
    || typeof input.requestKey !== "string" || !UUID_PATTERN.test(input.requestKey)) {
    throw new AdminCreditBonusError("invalid");
  }
  return input.reason.trim();
}

export async function grantAdminCreditBonus(input: {
  adminUserId: number;
  targetUserId: number;
  credits: number;
  reason: string;
  requestKey: string;
}): Promise<{ credited: number; replayed: boolean; balanceCredits: number }> {
  const reason = validate(input);
  const db = await getDb();
  if (!db) throw new AdminCreditBonusError("configuration");
  const idempotencyKey = `admin_bonus:${input.requestKey}`;

  return db.transaction(async (tx) => {
    const [target] = await tx.select({ id: users.id }).from(users)
      .where(eq(users.id, input.targetUserId)).limit(1).for("update");
    if (!target) throw new AdminCreditBonusError("not_found");

    await tx.insert(wallets).values({ userId: input.targetUserId, balanceCredits: 0 })
      .onConflictDoNothing({ target: wallets.userId });
    const [wallet] = await tx.select().from(wallets)
      .where(eq(wallets.userId, input.targetUserId)).limit(1).for("update");
    if (!wallet) throw new AdminCreditBonusError("configuration");

    const [existing] = await tx.select().from(transactions)
      .where(eq(transactions.idempotencyKey, idempotencyKey)).limit(1).for("update");
    if (existing) {
      let storedMetadata: unknown;
      try { storedMetadata = JSON.parse(existing.metadata ?? ""); } catch { storedMetadata = null; }
      const metadata = storedMetadata as { type?: unknown; adminUserId?: unknown; reason?: unknown } | null;
      if (existing.userId !== input.targetUserId || existing.kind !== "credit"
        || existing.amountCredits !== input.credits || existing.referenceId !== input.requestKey
        || metadata?.type !== "admin_bonus" || metadata.adminUserId !== input.adminUserId || metadata.reason !== reason) {
        throw new AdminCreditBonusError("conflict");
      }
      return { credited: 0, replayed: true, balanceCredits: wallet.balanceCredits };
    }

    const nextBalance = wallet.balanceCredits + input.credits;
    if (!Number.isSafeInteger(nextBalance) || nextBalance > INT32_MAX) {
      throw new AdminCreditBonusError("invalid");
    }
    await tx.update(wallets).set({ balanceCredits: nextBalance })
      .where(eq(wallets.userId, input.targetUserId));
    await tx.insert(transactions).values({
      userId: input.targetUserId,
      kind: "credit",
      amountCredits: input.credits,
      idempotencyKey,
      referenceId: input.requestKey,
      metadata: JSON.stringify({ type: "admin_bonus", adminUserId: input.adminUserId, reason }),
    });
    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: "admin.credit_bonus",
      targetType: "user",
      targetId: String(input.targetUserId),
      metadata: JSON.stringify({ adminUserId: input.adminUserId, targetUserId: input.targetUserId, credits: input.credits, requestKey: input.requestKey }),
    });
    return { credited: input.credits, replayed: false, balanceCredits: nextBalance };
  });
}
