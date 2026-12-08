import { describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import { airtelAmountSchema, paymentReferenceSchema, quotedCreditsSchema } from "../shared/payments";
import { createAirtelReferenceDigest } from "../server/services/airtel-payments";

const requestId = "08b3e51f-d968-4ec9-902f-12b943e3e0a7";
const requestKey = "77a2fd88-5c46-4806-bda9-ef08a78889e6";

function makeContext(options: {
  role?: "user" | "admin";
  verified?: boolean;
} = {}): TrpcContext {
  const user = options.role ? {
    id: 37,
    openId: "opaque-test-user",
    name: null,
    email: null,
    phone: null,
    loginMethod: "manual",
    role: options.role,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    lastSignedIn: new Date(0),
  } as TrpcContext["user"] : null;
  return {
    user,
    authSessionId: null,
    isVerified: options.verified ?? false,
    email: options.verified ? (options.role === "admin" ? "kamfocus880@gmail.com" : "member@example.com") : null,
    phoneVerified: false,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

describe("Airtel payment contracts", () => {
  it("constrains amounts and quoted credit snapshots", () => {
    expect(airtelAmountSchema.parse(350)).toBe(350);
    expect(airtelAmountSchema.parse(500_000)).toBe(500_000);
    expect(airtelAmountSchema.safeParse(349).success).toBe(false);
    expect(airtelAmountSchema.safeParse(500_001).success).toBe(false);
    expect(quotedCreditsSchema.parse(1)).toBe(1);
    expect(quotedCreditsSchema.parse(1_000_000)).toBe(1_000_000);
    expect(quotedCreditsSchema.safeParse(1_000_001).success).toBe(false);
  });

  it("normalizes transaction references and rejects a phone-like 8-digit value", () => {
    expect(paymentReferenceSchema.parse("  abC-123x  ")).toBe("ABC-123X");
    expect(paymentReferenceSchema.safeParse("66698848").success).toBe(false);
    expect(paymentReferenceSchema.safeParse("abc 123").success).toBe(false);
  });

  it("uses a keyed, domain-separated digest over the canonical reference", () => {
    const key = "a".repeat(48);
    expect(createAirtelReferenceDigest(" abC-123x ", key)).toBe(createAirtelReferenceDigest("ABC-123X", key));
    expect(createAirtelReferenceDigest("ABC-123X", key)).not.toBe(createAirtelReferenceDigest("ABC-123Y", key));
    expect(() => createAirtelReferenceDigest("ABC-123X", "short")).toThrow();
  });
});

describe("Airtel payment router access guards", () => {
  it("rejects anonymous users from verified Airtel request APIs", async () => {
    await expect(appRouter.createCaller(makeContext()).wallet.airtelRequests()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    } satisfies Partial<TRPCError>);
  });

  it("rejects non-admin users from quoting and reviewing requests before DB access", async () => {
    const caller = appRouter.createCaller(makeContext({ role: "user", verified: true }));
    await expect(caller.admin.airtelRequests())
      .rejects.toMatchObject({ code: "FORBIDDEN" } satisfies Partial<TRPCError>);
    await expect(caller.admin.quoteAirtel({ requestId, credits: 100, expectedAmountXaf: 500 }))
      .rejects.toMatchObject({ code: "FORBIDDEN" } satisfies Partial<TRPCError>);
    await expect(caller.admin.reviewAirtel({ requestId, decision: "rejected" }))
      .rejects.toMatchObject({ code: "FORBIDDEN" } satisfies Partial<TRPCError>);
  });

  it("validates quote amount and phone-like references before calling persistence", async () => {
    const caller = appRouter.createCaller(makeContext({ role: "user", verified: true }));
    await expect(caller.wallet.requestAirtelQuote({ amountXaf: 349, requestKey }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" } satisfies Partial<TRPCError>);
    await expect(caller.wallet.submitAirtelPayment({ requestId, transactionReference: "66698848", acceptedQuotedCredits: 50 }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" } satisfies Partial<TRPCError>);
  });
});
