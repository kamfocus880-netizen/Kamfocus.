import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("../server/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/db")>();
  return { ...actual, getDb: mocks.getDb };
});

import { SignJWT } from "jose";
import { authSessions } from "../drizzle/schema";
import { ENV } from "../server/_core/env";
import { InvalidSessionError, resolveAccessToken, rotateRefreshToken } from "../server/services/session-auth";

afterEach(() => {
  vi.restoreAllMocks();
  mocks.getDb.mockReset();
});

describe("legacy session rejection", () => {
  it("rejects a valid, previously signed access JWT whose stored session source is legacy", async () => {
    const previous = {
      sessionJwtSecret: ENV.sessionJwtSecret,
      phoneIndexSecret: ENV.phoneIndexSecret,
    };
    ENV.sessionJwtSecret = "session-secret-test-abcdefghijklmnopqrstuvwxyz-123456";
    ENV.phoneIndexSecret = "phone-secret-test-abcdefghijklmnopqrstuvwxyz-123456";
    const now = new Date();
    const session = {
      id: "legacy-session-id",
      userId: 91,
      source: "legacy",
      refreshTokenHash: "0".repeat(64),
      refreshExpiresAt: new Date(now.getTime() + 60_000),
      revokedAt: null,
      createdAt: now,
      lastUsedAt: now,
    };
    const builder = {
      from: (table: unknown) => ({
        where: () => ({ limit: async () => table === authSessions ? [session] : [] }),
      }),
    };
    mocks.getDb.mockResolvedValue({ select: () => builder } as never);
    try {
      const token = await new SignJWT({ sid: session.id })
        .setProtectedHeader({ alg: "HS256", typ: "JWT" })
        .setSubject(String(session.userId))
        .setIssuer("kam-focus")
        .setAudience("kam-focus-mobile")
        .setIssuedAt()
        .setExpirationTime("10m")
        .sign(Buffer.from(ENV.sessionJwtSecret, "utf8"));
      await expect(resolveAccessToken(token)).resolves.toBeNull();
    } finally {
      ENV.sessionJwtSecret = previous.sessionJwtSecret;
      ENV.phoneIndexSecret = previous.phoneIndexSecret;
    }
  });

  it("rejects refresh rotation of a legacy session before touching identity or issuing tokens", async () => {
    const previous = {
      sessionJwtSecret: ENV.sessionJwtSecret,
      phoneIndexSecret: ENV.phoneIndexSecret,
    };
    ENV.sessionJwtSecret = "session-secret-test-abcdefghijklmnopqrstuvwxyz-123456";
    ENV.phoneIndexSecret = "phone-secret-test-abcdefghijklmnopqrstuvwxyz-123456";
    const now = new Date();
    const legacySession = {
      id: "legacy-session-id",
      userId: 91,
      source: "legacy",
      refreshTokenHash: "0".repeat(64),
      refreshExpiresAt: new Date(now.getTime() + 60_000),
      revokedAt: null,
      createdAt: now,
      lastUsedAt: now,
    };
    const result = [legacySession];
    const builder = {
      from: () => ({
        where: () => ({
          limit: () => ({
            for: async () => result,
            then: (resolve: (value: typeof result) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject),
          }),
        }),
      }),
    };
    const tx = { select: () => builder };
    mocks.getDb.mockResolvedValue({ transaction: (operation: (transaction: typeof tx) => unknown) => operation(tx) } as never);
    try {
      await expect(rotateRefreshToken("x".repeat(43))).rejects.toBeInstanceOf(InvalidSessionError);
    } finally {
      ENV.sessionJwtSecret = previous.sessionJwtSecret;
      ENV.phoneIndexSecret = previous.phoneIndexSecret;
    }
  });
});
