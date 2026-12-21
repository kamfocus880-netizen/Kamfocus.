import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getWalletSummary: vi.fn(async () => ({ balanceCredits: 125 })) }));
vi.mock("../server/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/db")>();
  return { ...actual, getWalletSummary: mocks.getWalletSummary };
});

import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import { isAcceptedSessionSource } from "../server/services/session-auth";

function context(input: { role: "user" | "admin"; email: string; verified?: boolean; phoneVerified?: boolean }): TrpcContext {
  return {
    user: {
      id: 13,
      openId: "email-linked-test-user",
      name: null,
      email: input.email,
      phone: null,
      loginMethod: "supabase-email",
      role: input.role,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      lastSignedIn: new Date(0),
    },
    authSessionId: null,
    isVerified: input.verified ?? true,
    email: input.email,
    phoneVerified: input.phoneVerified ?? false,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

describe("email-auth authorization", () => {
  it("rejects legacy session sources even if their owner is now email-linked", () => {
    expect(isAcceptedSessionSource("legacy")).toBe(false);
    expect(isAcceptedSessionSource("supabase-email")).toBe(true);
    expect(isAcceptedSessionSource("passkey")).toBe(true);
    expect(isAcceptedSessionSource(undefined)).toBe(false);
  });

  it("allows confirmed-email users with no phone proof into verified operations", async () => {
    const caller = appRouter.createCaller(context({ role: "user", email: "member@example.com", phoneVerified: false }));
    const result = await caller.auth.me();
    expect(result).toMatchObject({ id: 13, role: "user", isVerified: true, email: "member@example.com", phoneVerified: false });
    await expect(caller.auth.logout()).resolves.toEqual({ success: true });
  });

  it("does not make phone verification a condition for wallet access or credit balance", async () => {
    const withoutPhone = appRouter.createCaller(context({ role: "user", email: "member@example.com", phoneVerified: false }));
    const withPhone = appRouter.createCaller(context({ role: "user", email: "member@example.com", phoneVerified: true }));
    expect(await withoutPhone.wallet.summary()).toEqual({ balanceCredits: 125 });
    expect(await withPhone.wallet.summary()).toEqual({ balanceCredits: 125 });
    expect((await withoutPhone.auth.me())?.role).toBe((await withPhone.auth.me())?.role);
    expect(mocks.getWalletSummary).toHaveBeenCalledTimes(2);
  });

  it("blocks non-admins from Admin-only procedures", async () => {
    const userCaller = appRouter.createCaller(context({ role: "user", email: "member@example.com" }));
    await expect(userCaller.admin.auditProjects({ limit: 10 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("requires verified email for viewer and generation routes", async () => {
    const unverified = appRouter.createCaller(context({ role: "user", email: "member@example.com", verified: false }));
    await expect(unverified.projects.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(unverified.media.createImage({ prompt: "Une demande protégée" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    // Le fil est lisible publiquement (visiteurs) ; réagir et commenter exigent toujours un compte vérifié.
    await expect(unverified.community.react({ postId: "08b3e51f-d968-4ec9-902f-12b943e3e0a7", emoji: "👍" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(unverified.community.addComment({ postId: "08b3e51f-d968-4ec9-902f-12b943e3e0a7", content: "Bonjour" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
