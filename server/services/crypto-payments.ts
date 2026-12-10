import { createHash, randomUUID } from "node:crypto";
import QRCode from "qrcode";
import { and, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import { auditLogs, cryptoPaymentProofs, cryptoPaymentRequests, transactions, users, wallets } from "../../drizzle/schema";
import { cryptoAmountMicroUnitsSchema, cryptoContentTypeSchema, cryptoCreditsForAmount, cryptoQuotedCreditsSchema, cryptoTxHashSchema, configuredCryptoNetworks, normalizeUsdtFcfaRate, parseCryptoTxId, CRYPTO_CREDITS_PER_TOKEN, CRYPTO_PROOF_CONTENT_TYPES, CRYPTO_PROOF_MAX_BYTES, type CryptoNetworkId, type CryptoRequestStatus } from "../../shared/crypto-payments";
import { CRYPTO_CONFIRMATION_WAIT_MS, cryptoPaidAtIsAcceptable, inspectUsdtTransfer } from "./crypto-chain";
import { tryAutoCreditCrypto } from "./payment-auto-approve";
import { ENV } from "../_core/env";
import { getDb } from "../db";
import { storageGetClientUrl, storagePut } from "../storage";

const MAX_DAILY_REQUESTS = 10;
const INT32_MAX = 2_147_483_647;
const REQUEST_FIELDS = {
  id: cryptoPaymentRequests.id,
  userId: cryptoPaymentRequests.userId,
  amountMicroUnits: cryptoPaymentRequests.amountMicroUnits,
  quotedCredits: cryptoPaymentRequests.quotedCredits,
  status: cryptoPaymentRequests.status,
  transactionHash: cryptoPaymentRequests.transactionHash,
  network: cryptoPaymentRequests.network,
  receiveAddress: cryptoPaymentRequests.receiveAddress,
  rateFcfaPerUsdt: cryptoPaymentRequests.rateFcfaPerUsdt,
  chainStatus: cryptoPaymentRequests.chainStatus,
  chainDetail: cryptoPaymentRequests.chainDetail,
  autoApproved: cryptoPaymentRequests.autoApproved,
  autoApproveReason: cryptoPaymentRequests.autoApproveReason,
  createdAt: cryptoPaymentRequests.createdAt,
  submittedAt: cryptoPaymentRequests.submittedAt,
  reviewedAt: cryptoPaymentRequests.reviewedAt,
};

export type CryptoPaymentErrorKind = "invalid" | "not_found" | "conflict" | "rate_limit" | "configuration";
export class CryptoPaymentError extends Error {
  constructor(readonly kind: CryptoPaymentErrorKind) {
    super(kind);
    this.name = "CryptoPaymentError";
  }
}

async function requireDb() {
  const db = await getDb();
  if (!db) throw new CryptoPaymentError("configuration");
  return db;
}
function parseAmount(value: number): number {
  try { return cryptoAmountMicroUnitsSchema.parse(value); } catch { throw new CryptoPaymentError("invalid"); }
}
function parseCredits(value: number): number {
  try { return cryptoQuotedCreditsSchema.parse(value); } catch { throw new CryptoPaymentError("invalid"); }
}
function parseTxHash(value: string, network: CryptoNetworkId = "bep20"): string {
  try { return network === "bep20" && /^0x/i.test(value.trim()) ? cryptoTxHashSchema.parse(value) : parseCryptoTxId(network, value); }
  catch { throw new CryptoPaymentError("invalid"); }
}
function isDuplicateEntry(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    const candidate = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (candidate.code === "ER_DUP_ENTRY" || candidate.code === "23505" || candidate.errno === 1062) return true;
    current = candidate.cause;
  }
  return false;
}

export function getCryptoOptions() {
  const rateFcfaPerUsdt = normalizeUsdtFcfaRate(ENV.usdtFcfaRate, CRYPTO_CREDITS_PER_TOKEN);
  const networks = configuredCryptoNetworks({
    trc20: ENV.usdtTrc20Address,
    bep20: ENV.usdtBep20Address,
    binancePayId: ENV.binancePayId,
  });
  return { enabled: networks.length > 0, rateFcfaPerUsdt, networks, autoVerify: ENV.cryptoAutoVerify === true, autoApprove: cryptoAutoApproveEnabled() };
}

/** On when a TRC20 or BEP20 address exists, unless KAM_FOCUS_CRYPTO_AUTO_APPROVE=false. Binance Pay alone never turns this on. */
export function cryptoAutoApproveEnabled(): boolean {
  const chain = configuredCryptoNetworks({
    trc20: ENV.usdtTrc20Address,
    bep20: ENV.usdtBep20Address,
    binancePayId: ENV.binancePayId,
  }).some((item) => item.id === "trc20" || item.id === "bep20");
  if (!chain) return false;
  return String(ENV.cryptoAutoApprove ?? "").trim().toLowerCase() !== "false";
}

function wantsChainLookup(): boolean {
  return cryptoAutoApproveEnabled() || ENV.cryptoAutoVerify === true;
}

export async function cryptoDepositOptions() {
  const options = getCryptoOptions();
  const networks = await Promise.all(options.networks.map(async (network) => ({
    ...network,
    qrDataUrl: await QRCode.toDataURL(network.address, { margin: 1, width: 280, errorCorrectionLevel: "M" }),
  })));
  return { enabled: options.enabled, rateFcfaPerUsdt: options.rateFcfaPerUsdt, networks, autoApprove: options.autoApprove };
}

function requireNetwork(network: CryptoNetworkId) {
  const options = getCryptoOptions();
  const selected = options.networks.find((item) => item.id === network);
  if (!selected) throw new CryptoPaymentError("configuration");
  return { ...options, selected };
}
function auditMetadata(input: { userId: number; amountMicroUnits: number; credits?: number; transactionHash?: string }) {
  return JSON.stringify({
    userId: input.userId,
    amountMicroUnits: input.amountMicroUnits,
    ...(input.credits === undefined ? {} : { credits: input.credits }),
    ...(input.transactionHash ? { transactionHash: input.transactionHash } : {}),
    asset: "binance_peg_bsc_usd",
    network: "bsc",
  });
}

export async function listUserCryptoRequests(userId: number) {
  const db = await requireDb();
  return db.select(REQUEST_FIELDS).from(cryptoPaymentRequests)
    .where(eq(cryptoPaymentRequests.userId, userId))
    .orderBy(desc(cryptoPaymentRequests.createdAt)).limit(100);
}

export async function startCryptoPayment(input: {
  userId: number;
  amountMicroUnits: number;
  expectedCredits: number;
  requestKey: string;
  network?: CryptoNetworkId;
}) {
  const network = input.network ?? "bep20";
  const options = requireNetwork(network);
  const amountMicroUnits = parseAmount(input.amountMicroUnits);
  const quotedCredits = parseCredits(input.expectedCredits);
  if (cryptoCreditsForAmount(amountMicroUnits, options.rateFcfaPerUsdt) !== quotedCredits) throw new CryptoPaymentError("conflict");
  const db = await requireDb();
  try {
    return await db.transaction(async tx => {
      const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).limit(1).for("update");
      if (!user) throw new CryptoPaymentError("not_found");
      const [existing] = await tx.select(REQUEST_FIELDS).from(cryptoPaymentRequests)
        .where(eq(cryptoPaymentRequests.requestKey, input.requestKey)).limit(1).for("update");
      if (existing) {
        if (existing.userId !== input.userId || existing.amountMicroUnits !== amountMicroUnits || existing.quotedCredits !== quotedCredits
          || existing.network !== network) {
          throw new CryptoPaymentError("conflict");
        }
        return existing;
      }
      const now = new Date();
      const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
      const [dailyCount] = await tx.select({ value: sql<number>`count(*)` }).from(cryptoPaymentRequests).where(and(
        eq(cryptoPaymentRequests.userId, input.userId), gte(cryptoPaymentRequests.createdAt, dayStart), lt(cryptoPaymentRequests.createdAt, dayEnd),
      ));
      if (Number(dailyCount?.value ?? 0) >= MAX_DAILY_REQUESTS) throw new CryptoPaymentError("rate_limit");
      const id = randomUUID();
      await tx.insert(cryptoPaymentRequests).values({
        id, requestKey: input.requestKey, userId: input.userId, amountMicroUnits, quotedCredits,
        status: "initiated", createdAt: now, network, receiveAddress: options.selected.address,
        rateFcfaPerUsdt: options.rateFcfaPerUsdt,
      });
      await tx.insert(auditLogs).values({
        actorUserId: input.userId, action: "crypto.payment_initiated", targetType: "crypto_payment_request", targetId: id,
        metadata: auditMetadata({ userId: input.userId, amountMicroUnits, credits: quotedCredits }),
      });
      return {
        id, amountMicroUnits, quotedCredits, status: "initiated", transactionHash: null, createdAt: now, submittedAt: null,
        network, receiveAddress: options.selected.address, rateFcfaPerUsdt: options.rateFcfaPerUsdt,
      };
    });
  } catch (error) {
    if (isDuplicateEntry(error)) throw new CryptoPaymentError("conflict");
    throw error;
  }
}

export function hasCryptoProofSignature(data: Buffer, contentType: string): boolean {
  if (contentType === "image/jpeg") return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (contentType === "image/png") return data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (contentType === "image/webp") return data.length >= 12 && data.subarray(0, 4).toString() === "RIFF" && data.subarray(8, 12).toString() === "WEBP";
  return false;
}
function decodeProof(dataBase64: string, contentType: string): Buffer {
  if (!(CRYPTO_PROOF_CONTENT_TYPES as readonly string[]).includes(contentType)
    || dataBase64.length > Math.ceil(CRYPTO_PROOF_MAX_BYTES / 3) * 4
    || dataBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(dataBase64)) throw new CryptoPaymentError("invalid");
  const bytes = Buffer.from(dataBase64, "base64");
  if (!bytes.length || bytes.length > CRYPTO_PROOF_MAX_BYTES || bytes.toString("base64") !== dataBase64 || !hasCryptoProofSignature(bytes, contentType)) {
    throw new CryptoPaymentError("invalid");
  }
  return bytes;
}

const BINANCE_MANUAL = "Binance Pay ne peut pas être vérifié sur la blockchain. L’Admin confirme ce paiement.";
const TOO_OLD = "Le transfert est plus ancien que la demande (plus de 2 heures avant). L’Admin doit confirmer.";
const NO_DATE = "La date du transfert n’a pas pu être lue. L’Admin doit confirmer.";
const GAVE_UP = "Les confirmations n’ont pas été obtenues en 2 heures. L’Admin doit confirmer.";
const VERIFY_ONLY = "Contrôle de chaîne enregistré. L’ajout automatique est désactivé : l’Admin crédite.";

async function writeChain(id: string, value: { chainStatus: string; chainDetail: string; autoApproveReason: string | null }) {
  const db = await getDb();
  if (!db) return;
  await db.update(cryptoPaymentRequests).set({
    chainStatus: value.chainStatus,
    chainDetail: value.chainDetail.slice(0, 240),
    autoApproveReason: value.autoApproveReason ? value.autoApproveReason.slice(0, 240) : null,
  }).where(eq(cryptoPaymentRequests.id, id));
}

/** Checks a submitted TRC20/BEP20 TxID and credits when every on-chain rule passes. */
export async function settleSubmittedCrypto(request: {
  id: string;
  userId: number;
  network: string;
  receiveAddress: string;
  amountMicroUnits: number;
  quotedCredits: number;
  transactionHash: string | null;
  createdAt: Date;
  submittedAt: Date | null;
  status: string;
}) {
  if (!request.transactionHash || request.status === "approved" || request.status === "rejected") return;
  const network = request.network === "trc20" || request.network === "bep20" || request.network === "binance_pay"
    ? request.network : "bep20";
  if (network === "binance_pay") {
    await writeChain(request.id, { chainStatus: "unavailable", chainDetail: BINANCE_MANUAL, autoApproveReason: BINANCE_MANUAL });
    return;
  }
  if (!wantsChainLookup()) return;
  const submittedAt = request.submittedAt instanceof Date ? request.submittedAt : request.submittedAt ? new Date(request.submittedAt) : new Date();
  const verdict = await inspectUsdtTransfer({
    network, txId: request.transactionHash, expectedAddress: request.receiveAddress, expectedMicro: request.amountMicroUnits,
  });
  const detail = verdict.detail.slice(0, 240);
  if (verdict.status === "pending") {
    if (Date.now() - submittedAt.getTime() > CRYPTO_CONFIRMATION_WAIT_MS) {
      await writeChain(request.id, { chainStatus: "unavailable", chainDetail: GAVE_UP, autoApproveReason: GAVE_UP });
      return;
    }
    await writeChain(request.id, { chainStatus: "pending", chainDetail: detail, autoApproveReason: null });
    return;
  }
  if (verdict.status !== "matched") {
    await writeChain(request.id, { chainStatus: verdict.status, chainDetail: detail, autoApproveReason: detail });
    return;
  }
  if (!cryptoAutoApproveEnabled()) {
    await writeChain(request.id, { chainStatus: "matched", chainDetail: detail, autoApproveReason: VERIFY_ONLY });
    return;
  }
  const createdAt = request.createdAt instanceof Date ? request.createdAt : new Date(request.createdAt);
  if (verdict.paidAtMs == null) {
    await writeChain(request.id, { chainStatus: "unavailable", chainDetail: NO_DATE, autoApproveReason: NO_DATE });
    return;
  }
  if (!cryptoPaidAtIsAcceptable(verdict.paidAtMs, createdAt)) {
    await writeChain(request.id, { chainStatus: "unavailable", chainDetail: TOO_OLD, autoApproveReason: TOO_OLD });
    return;
  }
  const result = await tryAutoCreditCrypto({
    requestId: request.id, userId: request.userId, credits: request.quotedCredits, transactionHash: request.transactionHash,
  });
  if (!result.credited) {
    await writeChain(request.id, { chainStatus: "matched", chainDetail: detail, autoApproveReason: result.reason });
    return;
  }
  await writeChain(request.id, { chainStatus: "matched", chainDetail: detail, autoApproveReason: null });
}

export async function pollPendingCryptoConfirmations() {
  if (!wantsChainLookup()) return;
  const db = await getDb();
  if (!db) return;
  const rows = await db.select().from(cryptoPaymentRequests).where(and(
    eq(cryptoPaymentRequests.status, "submitted"),
    eq(cryptoPaymentRequests.chainStatus, "pending"),
    inArray(cryptoPaymentRequests.network, ["trc20", "bep20"]),
  )).limit(25);
  for (const row of rows) {
    await settleSubmittedCrypto(row);
  }
}

/** Records a TxID. A confirmed TRC20 or BEP20 transfer can credit the wallet immediately. */
export async function submitCryptoTransaction(input: {
  userId: number; requestId: string; transactionHash: string;
}): Promise<{ success: true }> {
  const raw = input.transactionHash.trim();
  if (raw.length < 6 || raw.length > 128) throw new CryptoPaymentError("invalid");
  const db = await requireDb();
  const [request] = await db.select().from(cryptoPaymentRequests).where(and(
    eq(cryptoPaymentRequests.id, input.requestId), eq(cryptoPaymentRequests.userId, input.userId),
  )).limit(1);
  if (!request) throw new CryptoPaymentError("not_found");
  const network = (request.network || "bep20") as CryptoNetworkId;
  const transactionHash = parseTxHash(raw, network);
  if (request.status === "submitted" && request.transactionHash === transactionHash) return { success: true };
  if (request.status !== "initiated") throw new CryptoPaymentError("conflict");
  try {
    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(cryptoPaymentRequests).where(and(
        eq(cryptoPaymentRequests.id, input.requestId), eq(cryptoPaymentRequests.userId, input.userId),
      )).limit(1).for("update");
      if (!current) throw new CryptoPaymentError("not_found");
      if (current.status === "submitted" && current.transactionHash === transactionHash) return;
      if (current.status !== "initiated") throw new CryptoPaymentError("conflict");
      await tx.update(cryptoPaymentRequests).set({ status: "submitted", transactionHash, submittedAt: new Date(), chainStatus: "unchecked", chainDetail: null })
        .where(eq(cryptoPaymentRequests.id, current.id));
      await tx.insert(auditLogs).values({
        actorUserId: input.userId, action: "crypto.payment_submitted", targetType: "crypto_payment_request", targetId: current.id,
        metadata: auditMetadata({ userId: input.userId, amountMicroUnits: current.amountMicroUnits, credits: current.quotedCredits, transactionHash }),
      });
    });
  } catch (error) {
    if (error instanceof CryptoPaymentError) throw error;
    if (isDuplicateEntry(error)) throw new CryptoPaymentError("conflict");
    throw error;
  }
  await settleSubmittedCrypto({ ...request, transactionHash, status: "submitted", submittedAt: new Date() });
  return { success: true };
}

/** Saves an original image privately and records the TxID. A confirmed TRC20 or BEP20 transfer can credit the wallet immediately. */
export async function submitCryptoPaymentProof(input: {
  userId: number; requestId: string; transactionHash: string; contentType: string; dataBase64: string;
}): Promise<{ success: true }> {
  if (input.transactionHash.trim().length < 6) throw new CryptoPaymentError("invalid");
  const transactionHashPreview = input.transactionHash;
  let contentType: string;
  try { contentType = cryptoContentTypeSchema.parse(input.contentType); } catch { throw new CryptoPaymentError("invalid"); }
  const bytes = decodeProof(input.dataBase64, contentType);
  const imageHash = createHash("sha256").update(bytes).digest("hex");
  const db = await requireDb();
  const [request] = await db.select().from(cryptoPaymentRequests).where(and(
    eq(cryptoPaymentRequests.id, input.requestId), eq(cryptoPaymentRequests.userId, input.userId),
  )).limit(1);
  if (!request) throw new CryptoPaymentError("not_found");
  const transactionHash = parseTxHash(transactionHashPreview, (request.network || "bep20") as CryptoNetworkId);
  if (request.status === "submitted" && request.transactionHash === transactionHash) {
    const [proof] = await db.select({ imageHash: cryptoPaymentProofs.imageHash }).from(cryptoPaymentProofs)
      .where(eq(cryptoPaymentProofs.requestId, input.requestId)).limit(1);
    if (proof?.imageHash === imageHash) return { success: true };
    throw new CryptoPaymentError("conflict");
  }
  if (request.status !== "initiated") throw new CryptoPaymentError("conflict");
  const extension = contentType === "image/jpeg" ? "jpg" : contentType === "image/png" ? "png" : "webp";
  const objectKey = `kam-focus/payment-proofs/crypto/${input.userId}/${input.requestId}/${imageHash}.${extension}`;
  const stored = await storagePut(objectKey, bytes, contentType);
  try {
    await db.transaction(async tx => {
      const [current] = await tx.select().from(cryptoPaymentRequests).where(and(
        eq(cryptoPaymentRequests.id, input.requestId), eq(cryptoPaymentRequests.userId, input.userId),
      )).limit(1).for("update");
      if (!current) throw new CryptoPaymentError("not_found");
      if (current.status === "submitted" && current.transactionHash === transactionHash) {
        const [existingProof] = await tx.select({ imageHash: cryptoPaymentProofs.imageHash }).from(cryptoPaymentProofs)
          .where(eq(cryptoPaymentProofs.requestId, input.requestId)).limit(1);
        if (existingProof?.imageHash === imageHash) return;
        throw new CryptoPaymentError("conflict");
      }
      if (current.status !== "initiated") throw new CryptoPaymentError("conflict");
      await tx.insert(cryptoPaymentProofs).values({
        requestId: current.id, mediaKey: stored.key, contentType, sizeBytes: bytes.length, imageHash, createdAt: new Date(),
      });
      const submittedAt = new Date();
      await tx.update(cryptoPaymentRequests).set({ status: "submitted", transactionHash, submittedAt })
        .where(eq(cryptoPaymentRequests.id, current.id));
      await tx.insert(auditLogs).values({
        actorUserId: input.userId, action: "crypto.payment_submitted", targetType: "crypto_payment_request", targetId: current.id,
        metadata: auditMetadata({ userId: input.userId, amountMicroUnits: current.amountMicroUnits, credits: current.quotedCredits, transactionHash }),
      });
    });
  } catch (error) {
    if (error instanceof CryptoPaymentError) throw error;
    if (isDuplicateEntry(error)) throw new CryptoPaymentError("conflict");
    throw error;
  }
  await settleSubmittedCrypto({ ...request, transactionHash, status: "submitted", submittedAt: new Date() });
  return { success: true };
}

export async function getCryptoPaymentProof(input: { requestId: string; userId: number | null }) {
  const db = await requireDb();
  const [request] = await db.select({ id: cryptoPaymentRequests.id }).from(cryptoPaymentRequests).where(and(
    eq(cryptoPaymentRequests.id, input.requestId), input.userId === null ? undefined : eq(cryptoPaymentRequests.userId, input.userId),
  )).limit(1);
  if (!request) throw new CryptoPaymentError("not_found");
  const [proof] = await db.select().from(cryptoPaymentProofs).where(eq(cryptoPaymentProofs.requestId, input.requestId)).limit(1);
  if (!proof) return null;
  let mediaUrl: string | null = null;
  try { mediaUrl = await storageGetClientUrl(proof.mediaKey); } catch { mediaUrl = null; }
  return { imageHash: proof.imageHash, contentType: proof.contentType, sizeBytes: proof.sizeBytes, mediaUrl };
}

export async function listAdminCryptoRequests(input: {
  filter?: "pending" | "history" | "all";
  cursor?: { createdAt: Date; id: string };
} = {}) {
  const db = await requireDb();
  const filter = input.filter ?? "pending";
  const statusFilter = filter === "pending" ? eq(cryptoPaymentRequests.status, "submitted")
    : filter === "history" ? inArray(cryptoPaymentRequests.status, ["approved", "rejected"])
      : undefined;
  const cursorFilter = input.cursor ? or(
    lt(cryptoPaymentRequests.createdAt, input.cursor.createdAt),
    and(eq(cryptoPaymentRequests.createdAt, input.cursor.createdAt), lt(cryptoPaymentRequests.id, input.cursor.id)),
  ) : undefined;
  const rows = await db.select({ ...REQUEST_FIELDS, userName: users.name, userEmail: users.email })
    .from(cryptoPaymentRequests).leftJoin(users, eq(users.id, cryptoPaymentRequests.userId))
    .where(and(statusFilter, cursorFilter)).orderBy(desc(cryptoPaymentRequests.createdAt), desc(cryptoPaymentRequests.id)).limit(26);
  const items = rows.slice(0, 25);
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > 25 && last ? { createdAt: last.createdAt, id: last.id } : null };
}

export async function reviewCryptoPayment(input: {
  requestId: string; decision: "approved" | "rejected"; verifiedTransactionHash?: string;
  verifiedAmountMicroUnits?: number; verifiedOnChain?: boolean; adminUserId: number;
}): Promise<{ success: true; credited: number }> {
  const verifiedTransactionHash = input.verifiedTransactionHash === undefined ? undefined : parseTxHash(input.verifiedTransactionHash);
  const verifiedAmount = input.verifiedAmountMicroUnits === undefined ? undefined : parseAmount(input.verifiedAmountMicroUnits);
  const db = await requireDb();
  return db.transaction(async tx => {
    const [request] = await tx.select().from(cryptoPaymentRequests).where(eq(cryptoPaymentRequests.id, input.requestId)).limit(1).for("update");
    if (!request) throw new CryptoPaymentError("not_found");
    if (input.decision === "rejected" && request.status === "rejected") return { success: true, credited: 0 };
    const expectedCredits = cryptoCreditsForAmount(request.amountMicroUnits, request.rateFcfaPerUsdt || CRYPTO_CREDITS_PER_TOKEN);
    if (input.decision === "approved" && request.chainStatus === "mismatch") throw new CryptoPaymentError("invalid");
    const approvalMatches = input.verifiedOnChain === true
      && verifiedTransactionHash !== undefined && verifiedAmount !== undefined
      && request.transactionHash === verifiedTransactionHash
      && request.amountMicroUnits === verifiedAmount
      && request.quotedCredits === expectedCredits;
    if (input.decision === "approved" && request.status === "approved") {
      if (!approvalMatches) throw new CryptoPaymentError("conflict");
      return { success: true, credited: 0 };
    }
    if (request.status !== "submitted") throw new CryptoPaymentError("conflict");
    if (input.decision === "rejected") {
      const now = new Date();
      await tx.update(cryptoPaymentRequests).set({ status: "rejected", reviewedByUserId: input.adminUserId, reviewedAt: now })
        .where(eq(cryptoPaymentRequests.id, request.id));
      await tx.insert(auditLogs).values({
        actorUserId: input.adminUserId, action: "crypto.payment_rejected", targetType: "crypto_payment_request", targetId: request.id,
        metadata: auditMetadata({ userId: request.userId, amountMicroUnits: request.amountMicroUnits, credits: request.quotedCredits, transactionHash: request.transactionHash ?? undefined }),
      });
      return { success: true, credited: 0 };
    }
    if (!approvalMatches || !verifiedTransactionHash) throw new CryptoPaymentError("invalid");
    const [duplicate] = await tx.select({ id: cryptoPaymentRequests.id }).from(cryptoPaymentRequests)
      .where(eq(cryptoPaymentRequests.transactionHash, verifiedTransactionHash)).limit(1);
    if (!duplicate || duplicate.id !== request.id) throw new CryptoPaymentError("conflict");
    const credits = expectedCredits;
    const idempotencyKey = `crypto:${request.id}`;
    await tx.insert(wallets).values({ userId: request.userId, balanceCredits: 0 }).onConflictDoNothing({ target: wallets.userId });
    const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, request.userId)).limit(1).for("update");
    if (!wallet) throw new CryptoPaymentError("configuration");
    const [existingLedger] = await tx.select().from(transactions).where(eq(transactions.idempotencyKey, idempotencyKey)).limit(1);
    let credited = 0;
    if (existingLedger) {
      if (existingLedger.userId !== request.userId || existingLedger.kind !== "credit"
        || existingLedger.amountCredits !== credits || existingLedger.referenceId !== request.id) throw new CryptoPaymentError("conflict");
    } else {
      const nextBalance = wallet.balanceCredits + credits;
      if (!Number.isSafeInteger(nextBalance) || nextBalance > INT32_MAX) throw new CryptoPaymentError("invalid");
      await tx.update(wallets).set({ balanceCredits: nextBalance }).where(eq(wallets.userId, request.userId));
      await tx.insert(transactions).values({
        userId: request.userId, kind: "credit", amountCredits: credits, idempotencyKey,
        referenceId: request.id,
        metadata: JSON.stringify({ provider: "crypto_usdt", network: request.network, asset: "USDT", receiveAddress: request.receiveAddress, transactionHash: verifiedTransactionHash, paymentRequestId: request.id }),
      });
      credited = credits;
    }
    const now = new Date();
    await tx.update(cryptoPaymentRequests).set({ status: "approved", reviewedByUserId: input.adminUserId, reviewedAt: now })
      .where(eq(cryptoPaymentRequests.id, request.id));
    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId, action: "crypto.payment_approved", targetType: "crypto_payment_request", targetId: request.id,
      metadata: auditMetadata({ userId: request.userId, amountMicroUnits: request.amountMicroUnits, credits, transactionHash: verifiedTransactionHash }),
    });
    return { success: true, credited };
  });
}
