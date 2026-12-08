import { describe, expect, it } from "vitest";
import { accountAuthErrorMessage, classifyAccountAuthError, isEmailOtp, validateNewPassword } from "../shared/account-auth";
import { EmailSignInError } from "../shared/email-sign-in";

describe("account email code and password setup", () => {
  it("accepts a 6 to 10 digit code (Supabase default is 6)", () => {
    expect(isEmailOtp("123456")).toBe(true);
    expect(isEmailOtp("12345678")).toBe(true);
    expect(isEmailOtp("12345")).toBe(false);
    expect(isEmailOtp("12345678901")).toBe(false);
    expect(isEmailOtp("12a456")).toBe(false);
  });

  it("requires a long matching password without storing it", () => {
    expect(validateNewPassword("short", "short")).toContain("10 caractères");
    expect(validateNewPassword("          ", "          ")).toContain("espaces");
    expect(validateNewPassword("safe-password-123", "different-password")).toContain("pas identiques");
    expect(validateNewPassword("safe-password-123", "safe-password-123")).toBeNull();
    expect(validateNewPassword("x".repeat(129), "x".repeat(129))).toContain("128 caractères");
  });

  it("maps OTP and sending errors to safe user-facing text", () => {
    expect(classifyAccountAuthError({ code: "validation_failed" }).kind).toBe("invalid_code");
    expect(accountAuthErrorMessage({ code: "otp_expired", message: "private SMTP detail" })).toContain("courriel le plus récent");
    expect(accountAuthErrorMessage({ status: 429, message: "sensitive provider message" })).toContain("Patientez");
    expect(accountAuthErrorMessage(new EmailSignInError("network"))).toContain("accès Internet");
    expect(accountAuthErrorMessage(new Error("email_unverified"))).toContain("adresse e-mail doit être confirmée");
    expect(accountAuthErrorMessage({ status: 503, message: "SMTP password" })).not.toContain("SMTP password");
  });

  it("maps server session-exchange codes to safe actionable messages", () => {
    expect(classifyAccountAuthError({ data: { code: "CONFLICT" }, message: "private provider detail" }).kind)
      .toBe("identity_conflict");
    expect(accountAuthErrorMessage({ data: { code: "CONFLICT" }, message: "private provider detail" }))
      .toContain("Ne créez pas un nouveau compte");
    expect(classifyAccountAuthError({ data: { code: "UNAUTHORIZED" } }).kind).toBe("session_exchange");
    expect(classifyAccountAuthError({ data: { code: "PRECONDITION_FAILED" } }).kind).toBe("configuration");
    expect(accountAuthErrorMessage({ data: { code: "SERVICE_UNAVAILABLE" }, message: "database detail" }))
      .toContain("temporairement indisponible");
    expect(accountAuthErrorMessage({ data: { code: "CONFLICT" }, message: "private provider detail" }))
      .not.toContain("private provider detail");
  });
});
