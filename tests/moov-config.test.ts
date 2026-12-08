import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../server/db", () => ({ getDb: vi.fn() }));
import type { TrpcContext } from "../server/_core/context";
import { ENV } from "../server/_core/env";
import { appRouter } from "../server/routers";
import { MoovPaymentError, getMoovConfig, startMoovPayment } from "../server/services/moov-payments";
import { MOOV_RECIPIENT, buildMoovDialUri, buildMoovUssd, normalizeMoovRecipient } from "../shared/payments";

const original = { enabled: ENV.moovEnabled, recipient: ENV.moovRecipient };
afterEach(() => {
  ENV.moovEnabled = original.enabled;
  ENV.moovRecipient = original.recipient;
});

const anonymous = { user: null, authSessionId: null, isVerified: false, email: null, phoneVerified: false,
  req: { protocol: "https", headers: {} }, res: {} } as unknown as TrpcContext;

describe("numéro marchand Moov configurable", () => {
  it("normalise les numéros et refuse tout caractère USSD", () => {
    expect(normalizeMoovRecipient("63 12 34 56")).toBe("63123456");
    expect(normalizeMoovRecipient("+235 63 12 34 56")).toBe("63123456");
    expect(normalizeMoovRecipient("0023563123456")).toBe("63123456");
    expect(normalizeMoovRecipient("123456")).toBe("123456");
    for (const bad of ["", "abc", "63*12#", "12", "1234567890123", null, undefined]) {
      expect(normalizeMoovRecipient(bad as string | null | undefined)).toBeNull();
    }
  });

  it("construit le code USSD avec le numéro fourni, et garde le défaut sinon", () => {
    expect(buildMoovUssd(580)).toBe(`*800*1*${MOOV_RECIPIENT}*580#`);
    expect(buildMoovUssd(580, "63123456")).toBe("*800*1*63123456*580#");
    expect(buildMoovDialUri(580, "63123456")).toBe(`tel:${encodeURIComponent("*800*1*63123456*580#")}`);
    expect(() => buildMoovUssd(580, "63*1#")).toThrow();
    expect(() => buildMoovUssd(100, "63123456")).toThrow();
  });

  it("getMoovConfig : numéro obligatoire, surcharge valide, surcharge invalide et interrupteur", () => {
    ENV.moovEnabled = true; ENV.moovRecipient = "";
    expect(getMoovConfig()).toMatchObject({ enabled: false, recipient: null });
    expect(getMoovConfig().reason).toContain("KAM_FOCUS_MOOV_RECIPIENT");
    ENV.moovRecipient = " +235 91 23 45 67 ";
    expect(getMoovConfig()).toMatchObject({ enabled: true, recipient: "91234567" });
    ENV.moovRecipient = "n’importe quoi";
    expect(getMoovConfig()).toMatchObject({ enabled: false, recipient: null });
    ENV.moovRecipient = "91234567"; ENV.moovEnabled = false;
    expect(getMoovConfig().enabled).toBe(false);
  });

  it("providers.availability expose l’état Moov et le numéro (null si désactivé)", async () => {
    const caller = appRouter.createCaller(anonymous);
    ENV.moovEnabled = true; ENV.moovRecipient = "91234567";
    expect(await caller.providers.availability()).toMatchObject({ moovMoney: true, moovRecipient: "91234567" });
    ENV.moovEnabled = false;
    expect(await caller.providers.availability()).toMatchObject({ moovMoney: false, moovRecipient: null });
  });

  it("startMoovPayment est refusé avant tout accès base quand Moov est désactivé", async () => {
    ENV.moovEnabled = false;
    await expect(startMoovPayment({ userId: 1, amountXaf: 580, expectedCredits: 500, requestKey: "77a2fd88-5c46-4806-bda9-ef08a78889e6" }))
      .rejects.toMatchObject({ name: "MoovPaymentError", kind: "configuration" } satisfies Partial<MoovPaymentError>);
  });
});
