import { describe, expect, it } from "vitest";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

describe("retired guest authorization", () => {
  const anonymousContext: TrpcContext = {
    user: null,
    authSessionId: null,
    isVerified: false,
    email: null,
    phoneVerified: false,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };

  it("removes guest session and bootstrap procedures instead of leaving live compatibility endpoints", () => {
    const auth = appRouter.createCaller(anonymousContext).auth as unknown as Record<string, unknown>;
    expect(auth).not.toHaveProperty("createGuestSession");
    expect(auth).not.toHaveProperty("guestQuota");
    expect(auth).not.toHaveProperty("logoutGuest");
    expect(auth).not.toHaveProperty("bootstrapAdminCode");
  });

  it("does not issue guest tokens and rejects anonymous application operations before database access", async () => {
    const caller = appRouter.createCaller(anonymousContext);
    expect(await caller.auth.me()).toBeNull();
    await expect(caller.media.createImage({ prompt: "Une maison au bord du fleuve" }))
      .rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.auth.verifyManualCode({ phone: "+23560000000", code: "1234" }))
      .rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("lets visitors read the community feed and comments, but never react, comment or publish without an account", async () => {
    const caller = appRouter.createCaller(anonymousContext);
    const postId = "08b3e51f-d968-4ec9-902f-12b943e3e0a7";
    // Lecture publique : l’appel atteint la base (indisponible en test) au lieu d’être refusé pour absence de compte.
    for (const read of [() => caller.community.feed(), () => caller.community.comments({ postId })]) {
      const outcome = await read().then(() => null, (error: { code?: string }) => error.code ?? "UNKNOWN");
      expect(outcome).not.toBe("UNAUTHORIZED");
    }
    await expect(caller.community.react({ postId, emoji: "👍" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.community.addComment({ postId, content: "Bonjour" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.community.publish({ kind: "text", content: "Annonce" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.community.hidePost({ postId, hidden: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.projects.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.wallet.summary()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
