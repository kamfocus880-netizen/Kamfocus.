import { describe, expect, it } from "vitest";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import { TRPCError } from "@trpc/server";

describe("auth.logout", () => {
  it("rejects a request without a verified server session", async () => {
    const ctx: TrpcContext = {
      user: null,
      authSessionId: null,
      isVerified: false,
      email: null,
      phoneVerified: false,
      req: { protocol: "https", headers: {} } as TrpcContext["req"],
      res: {} as TrpcContext["res"],
    };
    const caller = appRouter.createCaller(ctx);

    await expect(caller.auth.logout()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    } satisfies Partial<TRPCError>);
  });
});
