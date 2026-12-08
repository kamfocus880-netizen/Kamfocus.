import { beforeEach, describe, expect, it } from "vitest";
import {
  NATIVE_EMAIL_REDIRECT_URL,
  cleanEmailCallbackUrl,
  createChunkedSecureStorage,
  createWebAuthStorage,
  emailRedirectUrl,
  parseEmailCallbackUrl,
  webEmailRedirectUrl,
} from "../shared/email-auth";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    async getItem(key: string) { return values.get(key) ?? null; },
    async setItem(key: string, value: string) { values.set(key, value); },
    async removeItem(key: string) { values.delete(key); },
  };
}

function browserStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem(key: string) { return values.get(key) ?? null; },
    setItem(key: string, value: string) { values.set(key, value); },
    removeItem(key: string) { values.delete(key); },
  };
}

describe("email auth callback contracts", () => {
  beforeEach(() => {
    process.env.EXPO_PUBLIC_APP_URL = "https://kamfocus.example.test";
  });

  it("uses only the configured public-web and native callback destinations", () => {
    expect(emailRedirectUrl("web")).toBe("https://kamfocus.example.test/auth/callback");
    expect(webEmailRedirectUrl()).toBe("https://kamfocus.example.test/auth/callback");
    expect(emailRedirectUrl("native")).toBe("kamfocus://auth/callback");
    expect(NATIVE_EMAIL_REDIRECT_URL).not.toContain("localhost");
    delete process.env.EXPO_PUBLIC_APP_URL;
    expect(() => emailRedirectUrl("web")).toThrow(/EXPO_PUBLIC_APP_URL/);
    process.env.EXPO_PUBLIC_APP_URL = "https://kamfocus.example.test";
  });

  it("accepts a single code only on the exact stable callback origins", () => {
    expect(parseEmailCallbackUrl(`${webEmailRedirectUrl()}?code=pkce_code-123`)).toEqual({
      kind: "code",
      code: "pkce_code-123",
    });
    expect(parseEmailCallbackUrl(`${NATIVE_EMAIL_REDIRECT_URL}?code=native_code-123`)).toEqual({
      kind: "code",
      code: "native_code-123",
    });
    expect(parseEmailCallbackUrl(`${webEmailRedirectUrl()}?code=a&code=b`)).toEqual({ kind: "error" });
    expect(parseEmailCallbackUrl("https://evil.example/auth/callback?code=copied")).toBeNull();
    process.env.EXPO_PUBLIC_APP_URL = "https://kamfocus.example.test";
    expect(parseEmailCallbackUrl("https://kamfocus.example.test/other?code=copied")).toBeNull();
  });

  it("does not expose provider errors and retargets only to the fixed callback route", () => {
    expect(parseEmailCallbackUrl(`${webEmailRedirectUrl()}?error=access_denied&error_description=secret`)).toEqual({ kind: "error" });
    expect(cleanEmailCallbackUrl(`${webEmailRedirectUrl()}?code=secret&next=https://evil.example`)).toBe("/auth/callback");
    expect(cleanEmailCallbackUrl("https://evil.example/auth/callback?code=secret")).toBeNull();
  });

  it("persists PKCE verifier and session across browser tabs and restarts", async () => {
    const local = browserStorage();
    const session = browserStorage();
    const storage = createWebAuthStorage(local, session);
    await storage.setItem("sb-project-auth-token-code-verifier", "verifier");
    await storage.setItem("sb-project-auth-token", "session");
    expect(local.values.get("sb-project-auth-token-code-verifier")).toBe("verifier");
    expect(local.values.get("sb-project-auth-token")).toBe("session");
    expect(await storage.getItem("sb-project-auth-token-code-verifier")).toBe("verifier");
    expect(await storage.getItem("sb-project-auth-token")).toBe("session");
    const reopened = createWebAuthStorage(local, browserStorage());
    expect(await reopened.getItem("sb-project-auth-token")).toBe("session");
  });

  it("migrates the old tab session and removes both stores on logout", async () => {
    const local = browserStorage();
    const session = browserStorage();
    session.setItem("kam_focus_refresh_token", "existing-session");
    const storage = createWebAuthStorage(local, session);
    expect(await storage.getItem("kam_focus_refresh_token")).toBe("existing-session");
    expect(local.getItem("kam_focus_refresh_token")).toBe("existing-session");
    expect(session.getItem("kam_focus_refresh_token")).toBeNull();
    session.setItem("kam_focus_refresh_token", "old-copy");
    await storage.removeItem("kam_focus_refresh_token");
    expect(await storage.getItem("kam_focus_refresh_token")).toBeNull();
    expect(session.getItem("kam_focus_refresh_token")).toBeNull();
  });

  it("round-trips UTF-8 values through SecureStore-sized chunks and removes all chunks", async () => {
    const backing = memoryStorage();
    const storage = createChunkedSecureStorage(backing, 12);
    const value = "Bearer-token-🙂-avec-des-segments-répétés".repeat(5);
    await storage.setItem("auth-token", value);
    expect(await storage.getItem("auth-token")).toBe(value);
    for (const [key, chunk] of backing.values) {
      if (key.startsWith("auth-token.kamfocus-") && !key.endsWith(".kamfocus-manifest")) {
        expect(new TextEncoder().encode(chunk).length).toBeLessThanOrEqual(12);
      }
    }
    await storage.removeItem("auth-token");
    expect(await storage.getItem("auth-token")).toBeNull();
    expect([...backing.values.keys()].filter((key) => key.startsWith("auth-token.kamfocus-")).length).toBe(0);
  });
});
