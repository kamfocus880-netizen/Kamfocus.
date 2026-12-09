import { beforeEach, describe, expect, it, vi } from "vitest";
import { FacebookSignInError, facebookSignInErrorMessage, isFacebookProviderEnabled, signInWithFacebook } from "../lib/facebook-auth";
import { callbackErrorIsOAuthFailure } from "../shared/email-auth";

const mocks = vi.hoisted(() => ({
  platform: { OS: "web" as string },
  signInWithOAuth: vi.fn(),
  openAuthSession: vi.fn(),
  complete: vi.fn(),
  fetch: vi.fn(),
  assign: vi.fn(),
}));

vi.mock("react-native", () => ({ get Platform() { return mocks.platform; } }));
vi.mock("expo-web-browser", () => ({ openAuthSessionAsync: mocks.openAuthSession }));
vi.mock("@/lib/server-auth", () => ({}));
vi.mock("@/lib/supabase-auth", () => ({
  loadPublicConfig: async () => ({ url: "https://uobhydbjafycccreplkr.supabase.co", publishableKey: "sb_publishable_dummy_for_unit_tests_only" }),
  getSupabaseAuthClient: async () => ({ auth: { signInWithOAuth: mocks.signInWithOAuth } }),
  completeEmailCallback: mocks.complete,
}));

function settings(facebook: boolean) {
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ external: { facebook } }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.platform.OS = "web";
  vi.stubGlobal("fetch", mocks.fetch);
  vi.stubGlobal("window", { location: { origin: "https://kam-focus.onrender.com", assign: mocks.assign } });
  mocks.signInWithOAuth.mockResolvedValue({ data: { url: "https://accounts.example/oauth" }, error: null });
});

describe("Continuer avec Facebook", () => {
  it("shows a friendly error and never starts OAuth while the provider is disabled", async () => {
    settings(false);
    const failure = await signInWithFacebook().catch((error) => error);
    expect(failure).toBeInstanceOf(FacebookSignInError);
    expect(failure.kind).toBe("unavailable");
    expect(facebookSignInErrorMessage(failure)).toContain("pas encore activée");
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
  });

  it("redirects the browser to Facebook with the web callback on web", async () => {
    settings(true);
    await expect(signInWithFacebook()).resolves.toBeNull();
    const options = mocks.signInWithOAuth.mock.calls[0][0];
    expect(options.provider).toBe("facebook");
    expect(options.options.redirectTo).toBe("https://kam-focus.onrender.com/auth/callback");
    expect(options.options.skipBrowserRedirect).toBe(true);
    expect(mocks.assign).toHaveBeenCalledWith("https://accounts.example/oauth");
  });

  it("opens an auth session with the native scheme and exchanges the returned code", async () => {
    mocks.platform.OS = "android";
    settings(true);
    mocks.openAuthSession.mockResolvedValue({ type: "success", url: "kamfocus://auth/callback?code=abc123" });
    mocks.complete.mockResolvedValue({ id: 7 });
    await expect(signInWithFacebook()).resolves.toEqual({ id: 7 });
    expect(mocks.signInWithOAuth.mock.calls[0][0].options.redirectTo).toBe("kamfocus://auth/callback");
    expect(mocks.openAuthSession).toHaveBeenCalledWith("https://accounts.example/oauth", "kamfocus://auth/callback");
    expect(mocks.complete).toHaveBeenCalledWith("abc123");
  });

  it("returns null when the user closes the native browser", async () => {
    mocks.platform.OS = "android";
    settings(true);
    mocks.openAuthSession.mockResolvedValue({ type: "cancel" });
    await expect(signInWithFacebook()).resolves.toBeNull();
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it("rejects a native return without a valid code and classifies network errors", async () => {
    mocks.platform.OS = "android";
    settings(true);
    mocks.openAuthSession.mockResolvedValue({ type: "success", url: "kamfocus://auth/callback?error=access_denied" });
    await expect(signInWithFacebook()).rejects.toMatchObject({ kind: "failed" });
    mocks.fetch.mockRejectedValue(new TypeError("Network request failed"));
    // Lecture des réglages impossible : le fournisseur est traité comme désactivé (bouton masqué).
    await expect(signInWithFacebook()).rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("Facebook provider visibility", () => {
  it("shows the button only when Supabase reports external.facebook = true", async () => {
    settings(true);
    await expect(isFacebookProviderEnabled()).resolves.toBe(true);
    settings(false);
    await expect(isFacebookProviderEnabled()).resolves.toBe(false);
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ external: {} }) });
    await expect(isFacebookProviderEnabled()).resolves.toBe(false);
    mocks.fetch.mockRejectedValue(new TypeError("offline"));
    await expect(isFacebookProviderEnabled()).resolves.toBe(false);
  });

  it("requests the email and public_profile scopes", async () => {
    settings(true);
    await signInWithFacebook();
    expect(mocks.signInWithOAuth.mock.calls[0][0].options.scopes).toBe("email,public_profile");
  });
});

describe("provider callback errors", () => {
  it("separates a cancelled provider sign-in from an expired email link", () => {
    vi.stubGlobal("window", { location: { origin: "https://kam-focus.onrender.com" } });
    expect(callbackErrorIsOAuthFailure("https://kam-focus.onrender.com/auth/callback?error=access_denied&error_description=x")).toBe(true);
    expect(callbackErrorIsOAuthFailure("https://kam-focus.onrender.com/auth/callback#error=access_denied&error_code=otp_expired")).toBe(false);
    expect(callbackErrorIsOAuthFailure("https://kam-focus.onrender.com/auth/callback?code=abc")).toBe(false);
    expect(callbackErrorIsOAuthFailure("https://evil.example/auth/callback?error=access_denied")).toBe(false);
  });
});
