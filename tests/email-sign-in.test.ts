import { describe, expect, it } from "vitest";
import { accessTokenNeedsRefresh, classifyEmailSendError, emailResendSeconds, emailSendErrorMessage } from "../shared/email-sign-in";

function token(exp: number) {
  return `header.${Buffer.from(JSON.stringify({ exp, role: "untrusted" })).toString("base64url")}.signature`;
}

describe("email request errors and cooldown", () => {
  it("maps the observed Supabase 429 to an accurate delay rather than a connection error", () => {
    const error = classifyEmailSendError({ status: 429, code: "over_email_send_rate_limit", message: "For security purposes, you can only request this after 53 seconds." });
    expect(error.kind).toBe("rate_limited");
    expect(error.retryAfterSeconds).toBe(53);
    expect(emailSendErrorMessage(error)).toContain("compte à rebours");
    expect(emailSendErrorMessage(error)).not.toContain("Vérifiez votre connexion");
  });
  it("does not expose private SMTP/provider details", () => {
    const error = classifyEmailSendError({ status: 500, code: "unexpected_failure", message: "SMTP password private-detail" });
    expect(error.kind).toBe("unavailable");
    expect(error.message).not.toContain("private-detail");
    expect(emailSendErrorMessage(error)).not.toContain("SMTP");
    expect(classifyEmailSendError(new TypeError("Network failed")).kind).toBe("network");
  });
  it("restores a bounded delay without restarting it on render", () => {
    const now = 1_000_000;
    const stored = String(now + 60_000);
    expect(emailResendSeconds(stored, now)).toBe(60);
    expect(emailResendSeconds(stored, now + 49_000)).toBe(11);
    expect(emailResendSeconds(stored, now + 61_000)).toBe(0);
    expect(emailResendSeconds(null, now)).toBe(0);
    expect(emailResendSeconds("invalid", now)).toBe(0);
    expect(emailResendSeconds(String(now + 99_999_999), now)).toBe(3600);
  });
});

describe("access token refresh scheduling, not authorization", () => {
  it("requests refresh before expiry and leaves identity validation to the server", () => {
    expect(accessTokenNeedsRefresh(token(2000), 1_000_000)).toBe(false);
    expect(accessTokenNeedsRefresh(token(1029), 1_000_000)).toBe(true);
    expect(accessTokenNeedsRefresh(token(999), 1_000_000)).toBe(true);
    expect(accessTokenNeedsRefresh("not-a-token", 1_000_000)).toBe(true);
  });
});
