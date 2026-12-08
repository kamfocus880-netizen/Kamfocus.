import { afterEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../server/_core/env";
import { roleForVerifiedEmail } from "../server/services/email-identity";
import {
  getSupabasePublicConfig,
  selectUniqueLegacyAdminCandidate,
  SupabaseAuthError,
  validateSupabaseUserProof,
  verifySupabaseAccessToken,
} from "../server/services/supabase-auth";

const validUser = {
  id: "efb0df50-446c-4b59-9171-7df9d61d8a08",
  email: "Admin@Example.com",
  email_confirmed_at: "2026-10-01T12:00:00.000Z",
  is_anonymous: false,
  user_metadata: { role: "admin", email: "kamfocus880@gmail.com" },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Supabase email proof validation", () => {
  it("validates the bearer through the trusted Supabase user endpoint without returning provider credentials", async () => {
    const originalUrl = ENV.supabaseUrl;
    const originalKey = ENV.supabasePublishableKey;
    ENV.supabaseUrl = "https://uobhydbjafycccreplkr.supabase.co";
    ENV.supabasePublishableKey = "sb_publishable_testPublicKey_1234567890";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(validUser), {
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const proof = await verifySupabaseAccessToken("fake-supabase-access-token-123456");
      expect(proof).toMatchObject({ subject: validUser.id, email: "admin@example.com" });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("https://uobhydbjafycccreplkr.supabase.co/auth/v1/user");
      expect(init.method).toBe("GET");
      expect((init.headers as Record<string, string>).apikey).toBe(ENV.supabasePublishableKey);
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer fake-supabase-access-token-123456");
      expect(JSON.stringify(proof)).not.toContain("accessToken");
    } finally {
      ENV.supabaseUrl = originalUrl;
      ENV.supabasePublishableKey = originalKey;
    }
  });

  it("maps provider failures and unconfirmed identities to generic errors without echoing provider text", async () => {
    const originalUrl = ENV.supabaseUrl;
    const originalKey = ENV.supabasePublishableKey;
    ENV.supabaseUrl = "https://uobhydbjafycccreplkr.supabase.co";
    ENV.supabasePublishableKey = "sb_publishable_testPublicKey_1234567890";
    try {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "private provider detail" }), { status: 401 })));
      await expect(verifySupabaseAccessToken("fake-supabase-access-token-123456"))
        .rejects.toMatchObject({ kind: "invalid_token" });
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ...validUser, email_confirmed_at: null }), { status: 200 })));
      await expect(verifySupabaseAccessToken("fake-supabase-access-token-123456"))
        .rejects.toMatchObject({ kind: "invalid_token" });
      vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("private network detail"); }));
      await expect(verifySupabaseAccessToken("fake-supabase-access-token-123456"))
        .rejects.toMatchObject({ kind: "unavailable", message: expect.not.stringContaining("private network detail") });
    } finally {
      ENV.supabaseUrl = originalUrl;
      ENV.supabasePublishableKey = originalKey;
    }
  });

  it("requires a UUID subject, valid confirmed email, and non-anonymous user", () => {
    expect(validateSupabaseUserProof(validUser).email).toBe("admin@example.com");
    expect(validateSupabaseUserProof(validUser).subject).toBe(validUser.id);
    expect(() => validateSupabaseUserProof({ ...validUser, id: "not-a-uuid" })).toThrow(SupabaseAuthError);
    expect(() => validateSupabaseUserProof({ ...validUser, email: "not-an-email" })).toThrow(SupabaseAuthError);
    expect(() => validateSupabaseUserProof({ ...validUser, email_confirmed_at: null })).toThrow(SupabaseAuthError);
    expect(() => validateSupabaseUserProof({ ...validUser, is_anonymous: true })).toThrow(SupabaseAuthError);
  });

  it("never derives Admin from submitted or provider user_metadata", () => {
    const originalAdminEmails = ENV.adminEmails;
    ENV.adminEmails = "kamfocus880@gmail.com";
    try {
      const proof = validateSupabaseUserProof(validUser);
      expect(roleForVerifiedEmail(proof.email)).toBe("user");
      expect(roleForVerifiedEmail(" KamFocus880@gmail.com ")).toBe("user");
      expect(roleForVerifiedEmail("KAMFOCUS880@GMAIL.COM")).toBe("admin");
    } finally {
      ENV.adminEmails = originalAdminEmails;
    }
  });

  it("accepts any configured Supabase HTTPS project and rejects secrets or other hosts", () => {
    const originalUrl = ENV.supabaseUrl;
    const originalKey = ENV.supabasePublishableKey;
    const anonJwt = (ref: string) => {
      const payload = Buffer.from(JSON.stringify({ role: "anon", ref })).toString("base64url");
      return `eyJhbGciOiJIUzI1NiJ9.${payload}.sig`;
    };
    try {
      ENV.supabaseUrl = "https://uobhydbjafycccreplkr.supabase.co";
      ENV.supabasePublishableKey = "sb_publishable_testPublicKey_1234567890";
      expect(getSupabasePublicConfig()).toEqual({
        url: "https://uobhydbjafycccreplkr.supabase.co",
        publishableKey: "sb_publishable_testPublicKey_1234567890",
      });
      ENV.supabaseUrl = "https://otherproject.supabase.co";
      expect(getSupabasePublicConfig()?.url).toBe("https://otherproject.supabase.co");
      ENV.supabasePublishableKey = anonJwt("otherproject");
      expect(getSupabasePublicConfig()?.publishableKey).toBe(anonJwt("otherproject"));
      ENV.supabasePublishableKey = anonJwt("differentproject");
      expect(getSupabasePublicConfig()).toBeNull();
      ENV.supabasePublishableKey = "sb_secret_should-never-be-exposed";
      expect(getSupabasePublicConfig()).toBeNull();
      ENV.supabasePublishableKey = "sb_publishable_testPublicKey_1234567890";
      ENV.supabaseUrl = "https://evil.example.com";
      expect(getSupabasePublicConfig()).toBeNull();
      ENV.supabaseUrl = "http://otherproject.supabase.co";
      expect(getSupabasePublicConfig()).toBeNull();
    } finally {
      ENV.supabaseUrl = originalUrl;
      ENV.supabasePublishableKey = originalKey;
    }
  });

  it("fails closed when legacy Admin identity candidates are ambiguous", () => {
    expect(selectUniqueLegacyAdminCandidate([])).toBeNull();
    expect(selectUniqueLegacyAdminCandidate([41])).toBe(41);
    expect(() => selectUniqueLegacyAdminCandidate([41, 42])).toThrow(SupabaseAuthError);
  });
});
