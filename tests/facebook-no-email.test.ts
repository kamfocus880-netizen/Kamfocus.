import { describe, expect, it } from "vitest";
import { SupabaseAuthError, validateSupabaseSessionProof, validateSupabaseUserProof } from "../server/services/supabase-auth";
import { accountEmailFor, OAUTH_NO_EMAIL_LOGIN_METHOD } from "../server/services/session-auth";

const SUBJECT = "efb0df50-446c-4b59-9171-7df9d61d8a08";

describe("Facebook / social sign-in without a confirmed email", () => {
  it("accepts a Facebook user with no email and identifies it by the Supabase subject only", () => {
    const proof = validateSupabaseSessionProof({ id: SUBJECT, email: null, app_metadata: { provider: "facebook", providers: ["facebook"] } });
    expect(proof).toEqual({ subject: SUBJECT, email: null, emailConfirmedAt: null, provider: "facebook" });
  });

  it("treats an unconfirmed email from Facebook as absent (never used to match accounts)", () => {
    const proof = validateSupabaseSessionProof({
      id: SUBJECT, email: "victim@example.com", email_confirmed_at: null, identities: [{ provider: "facebook" }],
    });
    expect(proof.email).toBeNull();
    expect(proof.provider).toBe("facebook");
  });

  it("keeps the normal path for a confirmed email", () => {
    const proof = validateSupabaseSessionProof({ id: SUBJECT, email: "Member@Example.com", email_confirmed_at: "2026-10-01T00:00:00Z" });
    expect(proof.email).toBe("member@example.com");
  });

  it("still rejects email accounts without confirmation and anonymous users", () => {
    expect(() => validateSupabaseSessionProof({ id: SUBJECT, email: "a@example.com", email_confirmed_at: null, app_metadata: { provider: "email" } }))
      .toThrow(SupabaseAuthError);
    expect(() => validateSupabaseSessionProof({ id: SUBJECT, email: null, is_anonymous: true, app_metadata: { provider: "facebook" } }))
      .toThrow(SupabaseAuthError);
    expect(() => validateSupabaseSessionProof({ id: "nope", app_metadata: { provider: "facebook" } })).toThrow(SupabaseAuthError);
  });

  it("keeps email linking strict: an unconfirmed or missing email cannot be linked", () => {
    expect(() => validateSupabaseUserProof({ id: SUBJECT, email: null, app_metadata: { provider: "facebook" } })).toThrow(SupabaseAuthError);
  });

  it("lets a social account without email keep a session", () => {
    expect(accountEmailFor({ loginMethod: OAUTH_NO_EMAIL_LOGIN_METHOD }, null)).toEqual({ email: null });
    expect(accountEmailFor({ loginMethod: "deleted" }, null)).toBeNull();
  });
});
