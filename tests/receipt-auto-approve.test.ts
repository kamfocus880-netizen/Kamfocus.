import { describe, expect, it } from "vitest";
import { decideReceiptAutoApproval, sameMerchant } from "../shared/receipt-auto-approve";

const now = new Date("2026-12-07T12:00:00Z");
const started = new Date("2026-12-07T11:40:00Z");
const good = {
  legible: true,
  confidence: 0.92,
  source: "screenshot",
  direction: "sent",
  recipient: "+235 63 12 34 56",
  amountXaf: 1200,
  reference: "MOOV-20261207-ABC123",
  paidAt: new Date("2026-12-07T11:50:00Z"),
  expectedAmountXaf: 1000,
  merchantNumber: "63123456",
  requestStartedAt: started,
  now,
};

describe("crédit immédiat d’après le reçu", () => {
  it("accepte un reçu net, un montant suffisant et un numéro marchand équivalent", () => {
    expect(sameMerchant("23563123456", "63123456")).toBe(true);
    expect(decideReceiptAutoApproval(good)).toMatchObject({ ok: true, reference: "MOOV-20261207-ABC123", amountXaf: 1200 });
  });

  it("laisse à l’Admin un reçu flou, trop ancien, trop faible ou déjà hors délai", () => {
    expect(decideReceiptAutoApproval({ ...good, confidence: 0.4 }).ok).toBe(false);
    expect(decideReceiptAutoApproval({ ...good, amountXaf: 500 }).ok).toBe(false);
    expect(decideReceiptAutoApproval({ ...good, recipient: "69999999" }).ok).toBe(false);
    expect(decideReceiptAutoApproval({ ...good, paidAt: new Date("2026-12-01T11:50:00Z") }).ok).toBe(false);
    expect(decideReceiptAutoApproval({ ...good, reference: "12" }).ok).toBe(false);
  });
});
