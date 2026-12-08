import { describe, expect, it } from "vitest";
import { assessAirtelReceipt, isOwnedReceiptKey, parseAirtelTid, receiptExtractionSchema } from "../shared/airtel-receipt";
import { paymentReferenceSchema } from "../shared/payments";

const expected = { amountXaf: 580, acceptedAt: new Date("2026-11-16T08:00:00Z"), now: new Date("2026-11-16T08:05:00Z") };
const good = { source: "screenshot", legible: true, tamperingSuspected: false, generatedTextSuspected: false,
  transfers: [{ reference: "PP261116.0903.B12345", amountXaf: 580, recipient: "66698848", direction: "sent" }] };

describe("conservative Airtel receipt comparison", () => {
  it("only recommends Admin review for a fully matching receipt, never approves credits", () => {
    expect(assessAirtelReceipt(good, expected)).toMatchObject({ status: "review", issues: [], recipientMatches: true, amountMatches: true, dateMatches: true });
    expect(assessAirtelReceipt(good, expected)).not.toHaveProperty("credited");
  });
  it("uses the actual transfer TID date, not the phone status-bar date", () => {
    expect(parseAirtelTid("PP261114.2011.B32174.")?.transactionAt.toISOString()).toBe("2026-11-14T19:11:00.000Z");
    expect(paymentReferenceSchema.parse("pp261114.2011.b32174.")).toBe("PP261114.2011.B32174");
  });
  it("rejects the user example for the wrong recipient and old transfer", () => {
    const result = assessAirtelReceipt({ ...good, transfers: [{ reference: "PP261114.2011.B32174.", amountXaf: 2000, recipient: "66038310", direction: "sent" }] }, { ...expected, amountXaf: 2000 });
    expect(result.status).toBe("mismatch");
    expect(result.issues).toEqual(expect.arrayContaining(["wrong_recipient", "date_before_request"]));
    expect(result.recipientMatches).toBe(false);
  });
  it("does not assemble a valid transfer from different SMS bubbles", () => {
    const result = assessAirtelReceipt({ ...good, transfers: [
      { ...good.transfers[0], amountXaf: 2000 }, { ...good.transfers[0], recipient: "66038310" },
    ] }, expected);
    expect(result.status).toBe("mismatch");
  });
  it("rejects ambiguous multiple matching transactions", () => {
    expect(assessAirtelReceipt({ ...good, transfers: [good.transfers[0], { ...good.transfers[0], reference: "PP261116.0904.B67890" }] }, expected).issues).toContain("ambiguous");
  });
  it.each([
    { ...good, legible: false }, { ...good, source: "other" }, { ...good, tamperingSuspected: true },
    { ...good, generatedTextSuspected: true }, { ...good, transfers: [{ ...good.transfers[0], direction: "received" }] },
    { ...good, transfers: [{ ...good.transfers[0], amountXaf: 1540 }] },
    { ...good, transfers: [{ ...good.transfers[0], reference: "PP261117.0903.B12345" }] },
    { ...good, transfers: [{ ...good.transfers[0], recipient: "666988" }] },
    { ...good, transfers: [{ ...good.transfers[0], recipient: "FORFAIT AIRTEL" }] },
  ])("does not recommend confirmation for unclear or inconsistent extraction %#", raw => {
    expect(assessAirtelReceipt(raw, expected).status).not.toBe("review");
  });
  it("rejects extra model fields or instructions instead of trusting model actions", () => {
    expect(receiptExtractionSchema.safeParse({ ...good, approveCredits: true }).success).toBe(false);
    expect(assessAirtelReceipt({ ...good, approveCredits: true }, expected).status).toBe("unavailable");
  });
  it("accepts a photo of the original screen and an international recipient without persisting it", () => {
    const result = assessAirtelReceipt({ ...good, source: "camera_photo", transfers: [{ ...good.transfers[0], recipient: "+235 66698848" }] }, expected);
    expect(result.status).toBe("review");
    expect(JSON.stringify(result)).not.toContain("66698848");
  });
  it("validates real dates and rejects bad TID formats", () => {
    for (const value of ["PP261332.2503.X12345", "PP260231.0903.B12345", "------", "66038310", "PP261116.9999.X12345"]) expect(parseAirtelTid(value)).toBeNull();
  });
  it("bounds proof keys to an owner, a request and an opaque image leaf", () => {
    const requestId = "11111111-1111-4111-8111-111111111111";
    const key = `kam-focus/payment-proofs/7/${requestId}/22222222-2222-4222-8222-222222222222_a1b2c3d4.jpg`;
    expect(isOwnedReceiptKey(7, requestId, key)).toBe(true);
    expect(isOwnedReceiptKey(8, requestId, key)).toBe(false);
    expect(isOwnedReceiptKey(7, "other", key)).toBe(false);
    expect(isOwnedReceiptKey(7, requestId, key.replace(/[^/]+$/, "../../private.jpg"))).toBe(false);
  });
});
