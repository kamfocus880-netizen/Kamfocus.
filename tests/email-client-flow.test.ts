import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  values: new Map<string, string>(),
  otp: vi.fn(), verifyOtp: vi.fn(), updateUser: vi.fn(), signInWithPassword: vi.fn(), getSession: vi.fn(),
  exchange: vi.fn(), getUser: vi.fn(), signOut: vi.fn(), backend: vi.fn(), accept: vi.fn(),
}));
vi.mock("react-native-url-polyfill/auto", () => ({}));
vi.mock("react-native", () => ({ Platform: { OS: "web" }, AppState: { currentState: "active", addEventListener: vi.fn() } }));
vi.mock("expo-secure-store", () => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: {} }));
vi.mock("@/lib/server-auth", () => ({ acceptServerSession: mocks.accept }));
vi.mock("@/lib/trpc", () => ({ getTRPCProxyClient: () => ({ auth: {
  publicConfig: { query: async () => ({ url: "https://uobhydbjafycccreplkr.supabase.co", publishableKey: "sb_publishable_dummy_for_unit_tests_only" }) },
  exchangeSupabase: { mutate: mocks.backend },
} }) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: {
  signInWithOtp: mocks.otp, verifyOtp: mocks.verifyOtp, updateUser: mocks.updateUser,
  signInWithPassword: mocks.signInWithPassword, getSession: mocks.getSession, exchangeCodeForSession: mocks.exchange,
  getUser: mocks.getUser, signOut: mocks.signOut,
} }) }));

const user = { id: 41, role: "user", email: "member@example.com", isVerified: true, phoneVerified: false };
const session = { accessToken: "kam-test-token", refreshToken: "kam-test-refresh", user };
const verifiedUser = { email: "member@example.com", email_confirmed_at: "2026-10-01T00:00:00Z" };
const supabaseSession = { access_token: "test-supabase-token", user: verifiedUser };
const storage = {
  getItem: (key: string) => mocks.values.get(key) ?? null,
  setItem: (key: string, value: string) => { mocks.values.set(key, value); },
  removeItem: (key: string) => { mocks.values.delete(key); },
};

beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks(); mocks.values.clear();
  vi.stubGlobal("window", { localStorage: storage, sessionStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() } });
  mocks.otp.mockResolvedValue({ error: null });
  mocks.verifyOtp.mockResolvedValue({ error: null, data: { session: supabaseSession, user: verifiedUser } });
  mocks.updateUser.mockResolvedValue({ error: null, data: { user: verifiedUser } });
  mocks.signInWithPassword.mockResolvedValue({ error: null, data: { session: supabaseSession, user: verifiedUser } });
  mocks.getSession.mockResolvedValue({ error: null, data: { session: supabaseSession } });
  mocks.exchange.mockResolvedValue({ error: null, data: { session: supabaseSession } });
  mocks.getUser.mockResolvedValue({ error: null, data: { user: verifiedUser } });
  mocks.backend.mockResolvedValue(session); mocks.accept.mockResolvedValue(user); mocks.signOut.mockResolvedValue({ error: null });
});

describe("email client flow without real messages", () => {
  it("requests one signup code and remembers the cooldown without opening a Kam Focus session", async () => {
    let auth = await import("../lib/supabase-auth");
    await auth.requestAccountEmailCode("member@example.com", "signup");
    expect(mocks.otp).toHaveBeenCalledWith({ email: "member@example.com", options: { shouldCreateUser: true } });
    expect(await auth.getEmailResendSeconds()).toBeGreaterThan(55);
    vi.resetModules(); auth = await import("../lib/supabase-auth");
    await expect(auth.requestAccountEmailCode("member@example.com", "signup")).rejects.toMatchObject({ kind: "rate_limited" });
    expect(mocks.otp).toHaveBeenCalledOnce(); expect(mocks.accept).not.toHaveBeenCalled();
  });
  it("requests recovery only for an existing user and never creates one", async () => {
    const auth = await import("../lib/supabase-auth");
    await auth.requestAccountEmailCode("member@example.com", "recovery");
    expect(mocks.otp).toHaveBeenCalledWith({ email: "member@example.com", options: { shouldCreateUser: false } });
    expect(mocks.accept).not.toHaveBeenCalled();
  });
  it("verifies an eight-digit code then lets the user set a password before creating the Kam session", async () => {
    const auth = await import("../lib/supabase-auth");
    await auth.verifyAccountEmailCode("member@example.com", "12345678", "signup");
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ email: "member@example.com", token: "12345678", type: "email" });
    expect(JSON.parse(mocks.values.get("kam_focus_password_setup") ?? "null")).toEqual({ email: "member@example.com", purpose: "signup" });
    expect(mocks.accept).not.toHaveBeenCalled();
    expect([...mocks.values.values()].join(" ")).not.toContain("12345678");
    await expect(auth.saveConfirmedPassword("long-test-password")).resolves.toEqual(user);
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: "long-test-password" });
    expect(mocks.backend).toHaveBeenCalledOnce(); expect(mocks.accept).toHaveBeenCalledOnce();
    expect(mocks.values.has("kam_focus_password_setup")).toBe(false);
    expect([...mocks.values.values()].join(" ")).not.toContain("long-test-password");
  });
  it("restores only a pending confirmed password setup for the same email", async () => {
    mocks.values.set("kam_focus_password_setup", JSON.stringify({ email: "member@example.com", purpose: "recovery" }));
    const auth = await import("../lib/supabase-auth");
    await expect(auth.restorePasswordSetup()).resolves.toEqual({ email: "member@example.com", purpose: "recovery" });
    mocks.getUser.mockResolvedValue({ error: null, data: { user: { email: "other@example.com", email_confirmed_at: null } } });
    await expect(auth.restorePasswordSetup()).resolves.toBeNull();
    expect(mocks.values.has("kam_focus_password_setup")).toBe(false);
  });
  it("continues after a valid OTP even when optional setup storage is unavailable", async () => {
    vi.stubGlobal("window", { localStorage: {
      getItem: (key: string) => mocks.values.get(key) ?? null,
      setItem: () => { throw new Error("storage unavailable"); },
      removeItem: () => { throw new Error("storage unavailable"); },
    }, sessionStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() } });
    const auth = await import("../lib/supabase-auth");
    await auth.verifyAccountEmailCode("member@example.com", "12345678", "signup");
    await expect(auth.saveConfirmedPassword("long-test-password")).resolves.toEqual(user);
    expect(mocks.backend).toHaveBeenCalledOnce();
  });
  it("does not claim setup was verified when checking the Supabase session fails", async () => {
    mocks.values.set("kam_focus_password_setup", JSON.stringify({ email: "member@example.com", purpose: "signup" }));
    mocks.getUser.mockRejectedValue(new TypeError("network unavailable"));
    const auth = await import("../lib/supabase-auth");
    await expect(auth.restorePasswordSetup()).rejects.toMatchObject({ kind: "network" });
    expect(mocks.values.has("kam_focus_password_setup")).toBe(true);
  });
  it("signs in with a password and exchanges the confirmed Supabase session", async () => {
    const auth = await import("../lib/supabase-auth");
    await expect(auth.signInWithEmailPassword("member@example.com", "secret-test-password")).resolves.toEqual(user);
    expect(mocks.signInWithPassword).toHaveBeenCalledWith({ email: "member@example.com", password: "secret-test-password" });
    expect(mocks.backend).toHaveBeenCalledOnce(); expect(mocks.accept).toHaveBeenCalledOnce();
  });
  it("classifies a Supabase provider 429 without exposing its message", async () => {
    mocks.otp.mockResolvedValue({ error: { status: 429, code: "over_email_send_rate_limit", message: "retry after 11 seconds private-detail" } });
    const auth = await import("../lib/supabase-auth");
    await expect(auth.requestAccountEmailCode("member@example.com", "signup")).rejects.toMatchObject({ kind: "rate_limited", retryAfterSeconds: 11, message: "rate_limited" });
    expect(await auth.getEmailResendSeconds()).toBeGreaterThan(0);
  });
  it("does not consume a PKCE code twice when callback mounts concurrently", async () => {
    const auth = await import("../lib/supabase-auth");
    await Promise.all([auth.completeEmailCallback("code-test"), auth.completeEmailCallback("code-test")]);
    expect(mocks.exchange).toHaveBeenCalledOnce(); expect(mocks.accept).toHaveBeenCalledOnce();
  });
  it("retries only backend verification if it was unreachable after the PKCE exchange", async () => {
    mocks.backend.mockRejectedValueOnce(new Error("offline"));
    const auth = await import("../lib/supabase-auth");
    await expect(auth.completeEmailCallback("code-test")).rejects.toThrow("offline");
    await expect(auth.completeEmailCallback("code-test")).resolves.toEqual(user);
    expect(mocks.exchange).toHaveBeenCalledOnce(); expect(mocks.backend).toHaveBeenCalledTimes(2);
  });
  it("never accepts an unconfirmed email as a session", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { email: "member@example.com", email_confirmed_at: null } }, error: null });
    const auth = await import("../lib/supabase-auth");
    await expect(auth.completeEmailCallback("code-test")).rejects.toThrow("email_unverified");
    expect(mocks.backend).not.toHaveBeenCalled(); expect(mocks.accept).not.toHaveBeenCalled();
  });
  it("clears persisted Supabase credentials on logout before any client was initialized", async () => {
    mocks.values.set("sb-uobhydbjafycccreplkr-auth-token", "saved-session");
    mocks.values.set("sb-uobhydbjafycccreplkr-auth-token-code-verifier", "saved-verifier");
    const auth = await import("../lib/supabase-auth");
    await auth.logoutSupabaseSession();
    expect(mocks.signOut).toHaveBeenCalledOnce();
    expect(mocks.values.has("sb-uobhydbjafycccreplkr-auth-token")).toBe(false);
    expect(mocks.values.has("sb-uobhydbjafycccreplkr-auth-token-code-verifier")).toBe(false);
  });
});
