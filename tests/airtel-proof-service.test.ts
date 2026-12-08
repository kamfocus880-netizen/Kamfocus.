import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../server/db", () => ({ getDb: vi.fn() }));
vi.mock("../server/_core/env", () => ({ ENV: { phoneIndexSecret: "test-only-index-key-not-production-01234567890123456789" } }));
vi.mock("../server/services/auth-security", () => ({ hasPhoneIndexSecret: () => true }));
vi.mock("../server/storage", () => ({ storagePut: vi.fn(), storageGetSignedUrl: vi.fn() }));
vi.mock("../server/services/airtel-receipt-vision", () => ({ readReceiptWithVision: vi.fn() }));
import { getDb } from "../server/db";
import { storagePut, storageGetSignedUrl } from "../server/storage";
import { readReceiptWithVision } from "../server/services/airtel-receipt-vision";
import { decodeReceipt, getAirtelProof, submitAirtelProof } from "../server/services/airtel-receipts";
import { airtelPaymentRequests, airtelPaymentProofs, wallets, transactions } from "../drizzle/schema";
import { createHash } from "node:crypto";
import { RECEIPT_MAX_BYTES } from "../shared/airtel-receipt";

const id = "12345678-1234-4123-8123-123456789012";
const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]);
const hash = createHash("sha256").update(bytes).digest("hex");
const input = { userId: 7, requestId: id, contentType: "image/jpeg", dataBase64: bytes.toString("base64") };
const request = { id, userId: 7, amountXaf: 580, quotedCredits: 500, status: "quoted", acceptedAt: new Date("2026-11-16T08:00:00Z"), requiresReceipt: true };
const proof = { requestId: id, imageHash: hash, state: "review", issues: "[]", attempts: 1, mediaKey: "private-key", lockedUntil: null, extractedReference: null, extractedAmountXaf: null, transactionAt: null, recipientMatches: false, amountMatches: false, dateMatches: false };
function mockDb(selects: unknown[][]) {
  const writes: { table: unknown; value: Record<string, unknown> }[] = [];
  let token: unknown;
  const db = {
    select: () => {
      const value = selects.shift() ?? [];
      const chain = { from: () => chain, where: () => chain, limit: () => chain, for: () => chain,
        then: (resolve: (v: unknown[]) => unknown) => Promise.resolve(value.map(row => typeof row === "object" && row !== null && (row as { analysisToken?: unknown }).analysisToken === "CURRENT" ? { ...row, analysisToken: token } : row)).then(resolve) };
      return chain;
    },
    update: (table: unknown) => ({ set: (value: Record<string, unknown>) => { writes.push({ table, value }); if (value.analysisToken) token = value.analysisToken; return { where: () => Promise.resolve() }; } }),
    insert: (table: unknown) => ({ values: (value: Record<string, unknown>) => { writes.push({ table, value }); if (value.analysisToken) token = value.analysisToken; return Promise.resolve(); } }),
    transaction: async (fn: (tx: unknown) => unknown) => fn(db),
  };
  vi.mocked(getDb).mockResolvedValue(db as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>);
  return { writes };
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(storagePut).mockResolvedValue({ key: "private-stored-key", url: "/media/not-returned" });
  vi.mocked(storageGetSignedUrl).mockResolvedValue("https://example.test/temporary-receipt");
});
describe("bounded authenticated payment proof service (memory only)", () => {
  it("rejects plain text, wrong signatures and actual oversized bytes before storage or AI", () => {
    expect(() => decodeReceipt(Buffer.from("payment sent 580").toString("base64"), "image/jpeg")).toThrow();
    expect(() => decodeReceipt(input.dataBase64, "image/png")).toThrow();
    const oversized = Buffer.alloc(RECEIPT_MAX_BYTES + 1, 255);
    expect(() => decodeReceipt(oversized.toString("base64"), "image/jpeg")).toThrow();
    expect(storagePut).not.toHaveBeenCalled(); expect(readReceiptWithVision).not.toHaveBeenCalled();
  });
  it("does not issue any storage URL for an inaccessible request", async () => {
    mockDb([[]]);
    await expect(getAirtelProof({ userId: 8, requestId: id })).rejects.toMatchObject({ kind: "not_found" });
    expect(storageGetSignedUrl).not.toHaveBeenCalled();
  });
  it("reads a proof without analysis or ledger writes", async () => {
    const db = mockDb([[request], [proof]]);
    await expect(getAirtelProof({ userId: 7, requestId: id })).resolves.toMatchObject({ state: "review", hash, mediaUrl: "https://example.test/temporary-receipt" });
    expect(readReceiptWithVision).not.toHaveBeenCalled(); expect(db.writes).toHaveLength(0);
  });
  it("returns a cached duplicate submission without new storage, AI or writes", async () => {
    const db = mockDb([[request], [request], [proof]]);
    await expect(submitAirtelProof(input)).resolves.toMatchObject({ state: "review", hash });
    expect(storagePut).not.toHaveBeenCalled(); expect(readReceiptWithVision).not.toHaveBeenCalled(); expect(db.writes).toHaveLength(0);
  });
  it.each([
    { previous: { ...proof, imageHash: "b".repeat(64), attempts: 3 }, oldHash: [], kind: "rate_limit" },
    { previous: { ...proof, state: "analysing", lockedUntil: new Date(Date.now() + 60_000) }, oldHash: [], kind: "conflict" },
    { previous: null, oldHash: [{ imageHash: hash, requestId: "other-request" }], kind: "conflict" },
  ])("rejects concurrent/exhausted/reused proof before storage and AI %#", async ({ previous, oldHash, kind }) => {
    const db = mockDb([[request], [request], previous ? [previous] : [], oldHash]);
    await expect(submitAirtelProof(input)).rejects.toMatchObject({ kind });
    expect(storagePut).not.toHaveBeenCalled(); expect(readReceiptWithVision).not.toHaveBeenCalled(); expect(db.writes).toHaveLength(0);
  });
  it("stores a validated image and preserves it for manual review when AI fails, without credits", async () => {
    vi.mocked(readReceiptWithVision).mockRejectedValue(new Error("private provider failure"));
    const db = mockDb([[request], [request], [], [], [{ ...request, status: "submitted" }], [{ ...proof, state: "analysing", analysisToken: "CURRENT" }], [{ ...proof, state: "unavailable", issues: '["provider_unavailable"]' }]]);
    await expect(submitAirtelProof(input)).resolves.toMatchObject({ state: "unavailable" });
    expect(storagePut).toHaveBeenCalledTimes(1); expect(readReceiptWithVision).toHaveBeenCalledTimes(1);
    expect(db.writes.some(write => write.table === wallets || write.table === transactions)).toBe(false);
    expect(db.writes.some(write => write.table === airtelPaymentRequests && write.value.status === "submitted")).toBe(true);
    expect(db.writes.some(write => write.table === airtelPaymentProofs && write.value.state === "unavailable")).toBe(true);
    expect(JSON.stringify(db.writes.map(write => write.value))).not.toContain("private provider failure");
  });
});
