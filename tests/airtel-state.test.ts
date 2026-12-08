import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../server/db", () => ({ getDb: vi.fn() }));
vi.mock("../server/_core/env", () => ({ ENV: { phoneIndexSecret: "test-only-index-key-not-production-01234567890123456789" } }));
vi.mock("../server/services/auth-security", () => ({ hasPhoneIndexSecret: () => true }));
import { getDb } from "../server/db";
import { auditLogs, wallets, transactions, airtelPaymentRequests } from "../drizzle/schema";
import {
  acceptAirtelQuote,
  cancelAirtelRequest,
  quoteAirtel,
  requestAirtelQuote,
  reviewAirtel,
  submitAirtelPayment,
  startAirtelPayment,
} from "../server/services/airtel-payments";
import { PRICING_VERSION, creditsForXaf } from "../shared/pricing";

const id = "12345678-1234-4123-8123-123456789012";
const quote = { id, userId: 7, amountXaf: 1000, quotedCredits: 500, status: "quoted", acceptedAt: null, quoteExpiresAt: new Date(Date.now() + 60000), transactionReference: null, transactionReferenceHash: null };
function mockDb(selects: unknown[][]) {
  const updates: { table: unknown; value: Record<string, unknown> }[] = [];
  const inserts: { table: unknown; value: Record<string, unknown> }[] = [];
  const tx = {
    select: () => {
      const value = selects.shift() ?? [];
      const chain = { from: () => chain, where: () => chain, limit: () => chain, for: () => chain, then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(value).then(resolve) };
      return chain;
    },
    update: (table: unknown) => ({ set: (value: Record<string, unknown>) => { updates.push({ table, value }); return { where: () => Promise.resolve() }; } }),
    insert: (table: unknown) => ({ values: (value: Record<string, unknown>) => { inserts.push({ table, value }); return { onConflictDoNothing: () => Promise.resolve(), onConflictDoUpdate: () => Promise.resolve() }; } }),
  };
  vi.mocked(getDb).mockResolvedValue({ transaction: async (operation: (input: unknown) => unknown) => operation(tx) } as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>);
  return { updates, inserts };
}

beforeEach(() => vi.clearAllMocks());
describe("Airtel durable consent and credit state (memory only)", () => {
  it("creates an immediate quoted snapshot and audit without consent or wallet credits", async () => {
    const db = mockDb([[{ id: 7 }], [], [{ value: 0 }], [{ value: 0 }]]);
    const result = await requestAirtelQuote({ userId: 7, amountXaf: 580, requestKey: "22345678-1234-4123-8123-123456789012" });
    expect(result.id).toMatch(/^[0-9a-f-]{36}$/i);

    const insertedRequest = db.inserts.find(x => x.table === airtelPaymentRequests)?.value;
    expect(insertedRequest).toMatchObject({
      userId: 7,
      amountXaf: 580,
      quotedCredits: 580,
      status: "quoted",
      quotedByUserId: null,
    });
    expect(insertedRequest?.quotedAt).toBeInstanceOf(Date);
    expect(insertedRequest?.quoteExpiresAt).toBeInstanceOf(Date);
    expect((insertedRequest?.quoteExpiresAt as Date).getTime() - (insertedRequest?.quotedAt as Date).getTime()).toBe(24 * 60 * 60 * 1000);
    expect(insertedRequest).not.toHaveProperty("acceptedAt");
    expect(db.inserts.some(x => x.table === wallets || x.table === transactions)).toBe(false);

    const audit = db.inserts.find(x => x.table === auditLogs)?.value;
    expect(audit).toMatchObject({ actorUserId: 7, action: "airtel.quote_calculated", targetType: "airtel_payment_request" });
    expect(audit?.targetId).toBe(result.id);
    const metadata = JSON.parse(String(audit?.metadata));
    expect(metadata).toEqual({ userId: 7, amountXaf: 580, credits: 580, pricingVersion: PRICING_VERSION });
    expect(JSON.stringify(metadata)).not.toMatch(/phone|reference/i);
  });

  it("returns an idempotent legacy request without recalculating or writing an audit", async () => {
    const legacy = { id, userId: 7, amountXaf: 1000, quotedCredits: null, status: "awaiting_quote" };
    const db = mockDb([[{ id: 7 }], [legacy]]);
    await expect(requestAirtelQuote({ userId: 7, amountXaf: 1000, requestKey: "32345678-1234-4123-8123-123456789012" })).resolves.toEqual({ id });
    expect(db.updates).toHaveLength(0);
    expect(db.inserts).toHaveLength(0);
  });

  it.each<["awaiting_quote" | "quoted", Date | null]>([
    ["awaiting_quote", null],
    ["quoted", new Date(0)],
  ])("recalculates a nonaccepted legacy %s quote from the approved rate", async (status, quoteExpiresAt) => {
    const legacy = { ...quote, status, quotedCredits: status === "quoted" ? 500 : null, quoteExpiresAt, acceptedAt: null };
    const db = mockDb([[legacy]]);
    const credits = creditsForXaf(legacy.amountXaf);
    await expect(quoteAirtel({ requestId: id, credits, expectedAmountXaf: legacy.amountXaf, adminUserId: 9 })).resolves.toEqual({ success: true });

    expect(db.updates.find(x => x.table === airtelPaymentRequests)?.value).toMatchObject({
      status: "quoted",
      quotedCredits: credits,
      quotedByUserId: 9,
    });
    const audit = db.inserts.find(x => x.table === auditLogs)?.value;
    expect(audit).toMatchObject({ actorUserId: 9, action: "airtel.quote_calculated" });
    expect(JSON.parse(String(audit?.metadata))).toEqual({
      userId: 7,
      amountXaf: 1000,
      credits,
      pricingVersion: PRICING_VERSION,
    });
  });

  it("rejects an admin-submitted price that differs from the approved calculation", async () => {
    const db = mockDb([[{ ...quote, status: "awaiting_quote", quotedCredits: null }]]);
    await expect(quoteAirtel({ requestId: id, credits: 500, expectedAmountXaf: 1000, adminUserId: 9 }))
      .rejects.toMatchObject({ kind: "invalid" });
    expect(db.updates).toHaveLength(0);
    expect(db.inserts).toHaveLength(0);
  });

  it("does not recalculate a legacy quote after durable consent", async () => {
    const db = mockDb([[{ ...quote, acceptedAt: new Date(1), quoteExpiresAt: new Date(0) }]]);
    await expect(quoteAirtel({ requestId: id, credits: creditsForXaf(1000), expectedAmountXaf: 1000, adminUserId: 9 }))
      .rejects.toMatchObject({ kind: "conflict" });
    expect(db.updates).toHaveLength(0);
    expect(db.inserts).toHaveLength(0);
  });

  it("persists consent before any transfer and never credits the wallet (1000 FCFA / 500 credits quoted under the previous rate stay honoured)", async () => {
    const db = mockDb([[quote]]);
    await expect(acceptAirtelQuote({ userId: 7, requestId: id, expectedCredits: 500 })).resolves.toEqual({ success: true });
    expect(db.updates.find(x => x.table === airtelPaymentRequests)?.value.acceptedAt).toBeInstanceOf(Date);
    expect(db.updates.some(x => x.table === wallets)).toBe(false);
    expect(db.inserts.some(x => x.table === transactions)).toBe(false);
  });

  it("rejects an expired unaccepted quote and a stale number of credits", async () => {
    const db = mockDb([[{ ...quote, quoteExpiresAt: new Date(0) }]]);
    await expect(acceptAirtelQuote({ userId: 7, requestId: id, expectedCredits: 500 })).rejects.toMatchObject({ kind: "conflict" });
    expect(db.updates).toHaveLength(0);
    mockDb([[quote]]);
    await expect(acceptAirtelQuote({ userId: 7, requestId: id, expectedCredits: 501 })).rejects.toMatchObject({ kind: "conflict" });
  });

  it("prevents cancellation after durable consent, even after reopening", async () => {
    const db = mockDb([[{ ...quote, acceptedAt: new Date(1) }]]);
    await expect(cancelAirtelRequest({ userId: 7, requestId: id })).rejects.toMatchObject({ kind: "conflict" });
    expect(db.updates).toHaveLength(0);
  });

  it("requires consent to submit a reference and never credits on submission", async () => {
    mockDb([[quote]]);
    await expect(submitAirtelPayment({ userId: 7, requestId: id, acceptedQuotedCredits: 500, transactionReference: "TX-ABC123" })).rejects.toMatchObject({ kind: "conflict" });
    const db = mockDb([[{ ...quote, acceptedAt: new Date(1), quoteExpiresAt: new Date(0) }]]);
    await expect(submitAirtelPayment({ userId: 7, requestId: id, acceptedQuotedCredits: 500, transactionReference: "TX-ABC123" })).resolves.toEqual({ success: true });
    expect(db.updates.find(x => x.table === airtelPaymentRequests)?.value.status).toBe("submitted");
    expect(db.updates.some(x => x.table === wallets)).toBe(false);
  });

  it("requires matching amount, reference and accepted credits before crediting", async () => {
    const request = { ...quote, status: "submitted", acceptedAt: new Date(1), transactionReference: "PP261116.0903.B12345", transactionReferenceHash: "digest" };
    const denied = mockDb([[request]]);
    await expect(reviewAirtel({ requestId: id, decision: "approved", confirmedAmountXaf: 900, expectedCredits: 500, expectedReference: "PP261116.0903.B12345", adminUserId: 9, receivedInAirtel: true })).rejects.toMatchObject({ kind: "invalid" });
    expect(denied.updates.some(x => x.table === wallets)).toBe(false);
    const approved = mockDb([[request], [], [{ userId: 7, balanceCredits: 20 }], []]);
    await expect(reviewAirtel({ requestId: id, decision: "approved", confirmedAmountXaf: 1000, expectedCredits: 500, expectedReference: "PP261116.0903.B12345", adminUserId: 9, receivedInAirtel: true })).resolves.toEqual({ success: true, credited: 500 });
    expect(approved.updates.find(x => x.table === wallets)?.value.balanceCredits).toBe(520);
    expect(approved.inserts.find(x => x.table === transactions)?.value.idempotencyKey).toBe(`airtel:${id}`);
  });

  it("does not credit an identical approval twice and rejection never credits", async () => {
    const request = { ...quote, acceptedAt: new Date(1), transactionReference: "PP261116.0903.B12345", transactionReferenceHash: "digest" };
    const replay = mockDb([[{ ...request, status: "approved" }]]);
    await expect(reviewAirtel({ requestId: id, decision: "approved", confirmedAmountXaf: 1000, expectedCredits: 500, expectedReference: "PP261116.0903.B12345", adminUserId: 9, receivedInAirtel: true })).resolves.toEqual({ success: true, credited: 0 });
    expect(replay.updates).toHaveLength(0);
    const rejection = mockDb([[{ ...request, status: "submitted" }]]);
    await expect(reviewAirtel({ requestId: id, decision: "rejected", adminUserId: 9 })).resolves.toEqual({ success: true, credited: 0 });
    expect(rejection.updates.some(x => x.table === wallets)).toBe(false);
  });

  it("starts with durable consent and an idempotent request without crediting on dial", async () => {
    const current = { ...quote, amountXaf: 580, quotedCredits: 580 };
    const db = mockDb([[{ id: 7 }], [current], [current]]);
    await expect(startAirtelPayment({ userId: 7, amountXaf: 580, expectedCredits: 580, requestKey: id })).resolves.toEqual({ id, amountXaf: 580, quotedCredits: 580 });
    expect(db.updates.some(x => x.table === wallets)).toBe(false);
    expect(db.updates.find(x => x.table === airtelPaymentRequests)?.value.acceptedAt).toBeInstanceOf(Date);
    await expect(startAirtelPayment({ userId: 7, amountXaf: 580, expectedCredits: 581, requestKey: id })).rejects.toMatchObject({ kind: "conflict" });
  });

  it("does not let a favorable AI assessment approve credits without independent Admin confirmation", async () => {
    const request = { ...quote, status: "submitted", acceptedAt: new Date(), transactionReference: "PP261116.0903.B12345", transactionReferenceHash: "digest" };
    const proof = { imageHash: "a".repeat(64), state: "review" };
    for (const guard of [{}, { proofHash: proof.imageHash }, { proofHash: "b".repeat(64) }]) {
      const db = mockDb([[request], [proof]]);
      await expect(reviewAirtel({ requestId: id, decision: "approved", confirmedAmountXaf: 1000, expectedCredits: 500, expectedReference: request.transactionReference, adminUserId: 9, ...guard })).rejects.toMatchObject({ kind: "conflict" });
      expect(db.updates.some(x => x.table === wallets)).toBe(false);
    }
  });

  it("credits a proof only after matching snapshot and confirmed merchant receipt, with the same ledger idempotency", async () => {
    const request = { ...quote, status: "submitted", acceptedAt: new Date(), transactionReference: null, transactionReferenceHash: null };
    const proof = { imageHash: "a".repeat(64), state: "review" };
    const input = { requestId: id, decision: "approved" as const, confirmedAmountXaf: 1000, expectedCredits: 500, expectedReference: "PP261116.0903.B12345", adminUserId: 9, proofHash: proof.imageHash, receivedInAirtel: true };
    const db = mockDb([[request], [proof], [], [{ userId: 7, balanceCredits: 20 }], []]);
    await expect(reviewAirtel(input)).resolves.toEqual({ success: true, credited: 500 });
    expect(db.updates.find(x => x.table === wallets)?.value.balanceCredits).toBe(520);
    const replay = mockDb([[{ ...request, status: "approved", transactionReference: input.expectedReference, transactionReferenceHash: "digest" }], [proof]]);
    await expect(reviewAirtel(input)).resolves.toEqual({ success: true, credited: 0 });
    expect(replay.updates).toHaveLength(0);
  });

  it("does not allow a new receipt-required purchase to use the legacy reference-only path", async () => {
    const db = mockDb([[{ ...quote, acceptedAt: new Date(), requiresReceipt: true }]]);
    await expect(submitAirtelPayment({ userId: 7, requestId: id, acceptedQuotedCredits: 500, transactionReference: "PP261116.0903.B12345" })).rejects.toMatchObject({ kind: "invalid" });
    expect(db.updates).toHaveLength(0);
  });

  it("requires valid Airtel TID, image hash, and an explicit verified-receipt decision", async () => {
    const request = { ...quote, status: "submitted", acceptedAt: new Date(), transactionReference: null, transactionReferenceHash: null };
    const proof = { imageHash: "a".repeat(64), state: "mismatch" };
    const base = { requestId: id, decision: "approved" as const, confirmedAmountXaf: 1000, expectedCredits: 500, expectedReference: "PP261116.0903.B12345", adminUserId: 9, proofHash: proof.imageHash, receivedInAirtel: true };
    for (const [bad, expectedKind] of [
      [{ ...base, expectedReference: "TX-ABC123" }, "invalid"],
      [{ ...base, proofHash: undefined }, "conflict"],
      [{ ...base, receivedInAirtel: false }, "conflict"],
    ] as const) {
      const db = mockDb([[request], [proof]]);
      await expect(reviewAirtel(bad)).rejects.toMatchObject({ kind: expectedKind });
      expect(db.updates.some(x => x.table === wallets)).toBe(false);
    }
  });

  it("allows the explicit Admin fallback when a submitted proof cannot be read, and audits it", async () => {
    const request = { ...quote, requiresReceipt: true, status: "submitted", acceptedAt: new Date(), transactionReference: null, transactionReferenceHash: null };
    const proof = { imageHash: "a".repeat(64), state: "unavailable" };
    const db = mockDb([[request], [proof], [], [{ userId: 7, balanceCredits: 20 }], []]);
    await expect(reviewAirtel({
      requestId: id, decision: "approved", confirmedAmountXaf: 1000, expectedCredits: 500,
      expectedReference: "PP261116.0903.B12345", adminUserId: 9, receivedInAirtel: true, adminManualOverride: true,
    })).resolves.toEqual({ success: true, credited: 500 });
    expect(db.updates.find(x => x.table === wallets)?.value.balanceCredits).toBe(520);
    expect(db.inserts.find(x => x.table === auditLogs)?.value.metadata).toContain('"manualProofFallback":true');
  });

  it("does not bypass a missing required receipt with a manual override", async () => {
    const request = { ...quote, requiresReceipt: true, status: "submitted", acceptedAt: new Date(), transactionReference: null, transactionReferenceHash: null };
    const db = mockDb([[request], []]);
    await expect(reviewAirtel({
      requestId: id, decision: "approved", confirmedAmountXaf: 1000, expectedCredits: 500,
      expectedReference: "PP261116.0903.B12345", adminUserId: 9, receivedInAirtel: true, adminManualOverride: true,
    })).rejects.toMatchObject({ kind: "conflict" });
    expect(db.updates.some(x => x.table === wallets)).toBe(false);
  });
});
