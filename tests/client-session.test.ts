import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  access: null as string | null,
  refresh: null as string | null,
  readError: false,
  me: vi.fn(), rotate: vi.fn(), logout: vi.fn(), save: vi.fn(), remove: vi.fn(),
}));
vi.mock("@/lib/_core/auth", () => ({
  getSessionToken: async () => { if (mocks.readError) throw new Error("storage unavailable"); return mocks.access; },
  getRefreshToken: async () => mocks.refresh,
  setSessionTokens: async (access: string, refresh: string) => {
    mocks.save(access, refresh); mocks.access = access; mocks.refresh = refresh;
  },
  removeSessionToken: async () => { mocks.remove(); mocks.access = null; mocks.refresh = null; },
}));
vi.mock("@/lib/trpc", () => ({ getTRPCProxyClient: () => ({ auth: {
  me: { query: mocks.me }, refresh: { mutate: mocks.rotate }, logout: { mutate: mocks.logout },
} }) }));

const user = { id: 41, role: "user", email: "member@example.com", isVerified: true, phoneVerified: false };
function token(exp: number) { return `h.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.s`; }

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.access = null; mocks.refresh = null; mocks.readError = false;
  mocks.me.mockResolvedValue(user);
  mocks.rotate.mockResolvedValue({ accessToken: token(Date.now() / 1000 + 600), refreshToken: "new-refresh", user });
  mocks.logout.mockResolvedValue({ success: true });
});

describe("persistent Kam Focus client session", () => {
  it("restores the same verified user after module restart using saved tokens", async () => {
    mocks.access = token(Date.now() / 1000 + 600); mocks.refresh = "saved-refresh";
    const auth = await import("../lib/server-auth");
    expect(await auth.refreshServerAuth()).toEqual(user);
    expect(mocks.me).toHaveBeenCalledOnce();
    expect(mocks.rotate).not.toHaveBeenCalled();
  });
  it("rotates an expiring token before a protected operation, with a single concurrent refresh", async () => {
    mocks.access = token(Date.now() / 1000 + 5); mocks.refresh = "saved-refresh";
    const auth = await import("../lib/server-auth");
    const results = await Promise.all([auth.refreshServerAuth(), auth.refreshServerAuth()]);
    expect(results).toEqual([user, user]);
    expect(mocks.rotate).toHaveBeenCalledOnce();
    expect(mocks.rotate).toHaveBeenCalledWith({ refreshToken: "saved-refresh" });
    expect(mocks.me).not.toHaveBeenCalled();
  });
  it("does not erase a previously verified account on transient storage failure", async () => {
    const auth = await import("../lib/server-auth");
    await auth.acceptServerSession({ accessToken: token(Date.now() / 1000 + 600), refreshToken: "saved-refresh", user: user as any });
    mocks.readError = true;
    await expect(auth.refreshServerAuth()).rejects.toThrow("storage unavailable");
    expect(auth.getCachedServerAuthUser()).toEqual(user);
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it("clears a revoked refresh token instead of inventing a new account", async () => {
    mocks.access = token(1); mocks.refresh = "revoked-refresh";
    mocks.rotate.mockRejectedValue({ data: { code: "UNAUTHORIZED" } });
    const auth = await import("../lib/server-auth");
    expect(await auth.refreshServerAuth()).toBeNull();
    expect(mocks.access).toBeNull(); expect(mocks.refresh).toBeNull();
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("revokes the server session even if logout happens after access token expiry", async () => {
    mocks.access = token(1); mocks.refresh = "saved-refresh";
    const auth = await import("../lib/server-auth");
    await auth.logoutServerAuth();
    expect(mocks.rotate).toHaveBeenCalledOnce();
    expect(mocks.logout).toHaveBeenCalledOnce();
    expect(mocks.access).toBeNull(); expect(mocks.refresh).toBeNull();
    expect(auth.getCachedServerAuthUser()).toBeNull();
  });
});
