import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  EMAIL_REMINDER_DELAY_DAYS,
  SIMPLE_SIGNUP_LOGIN_METHOD,
  normalizeFullName,
  normalizePhoneNumber,
  shouldShowEmailReminderBanner,
  simpleSignupSchema,
} from "../shared/simple-signup";
import { accountEmailFor } from "../server/services/session-auth";

describe("Inscription simple sans email ni Passkey", () => {
  it("normalise le nom complet et le numéro de téléphone et rejette les valeurs invalides", () => {
    expect(normalizeFullName("  Abdoulaye   Habib  ")).toBe("Abdoulaye Habib");
    expect(normalizePhoneNumber("+235 66-00 12 34")).toBe("+23566001234");
    expect(normalizePhoneNumber("66 00 12 34")).toBe("66001234");
    expect(normalizePhoneNumber("123")).toBeNull();
    expect(normalizePhoneNumber("abc123456")).toBeNull();
    expect(simpleSignupSchema.safeParse({ fullName: "Amina", phone: "+235 66 11 22 33" }).success).toBe(true);
    expect(simpleSignupSchema.safeParse({ fullName: "A", phone: "+235 66 11 22 33" }).success).toBe(false);
  });

  it("autorise une session pour un compte phone-simple sans email confirmé", () => {
    expect(accountEmailFor({ loginMethod: SIMPLE_SIGNUP_LOGIN_METHOD }, null)).toEqual({ email: null });
    expect(accountEmailFor({ loginMethod: SIMPLE_SIGNUP_LOGIN_METHOD }, { verifiedEmail: "user@example.com" })).toEqual({ email: "user@example.com" });
  });

  it("déclenche le rappel de confirmation d’email après 3 jours si aucun email n’est confirmé", () => {
    expect(EMAIL_REMINDER_DELAY_DAYS).toBe(3);
    const now = Date.parse("2026-12-20T12:00:00Z");
    expect(shouldShowEmailReminderBanner("2026-12-19T12:00:00Z", false, now)).toBe(false);
    expect(shouldShowEmailReminderBanner("2026-12-16T12:00:00Z", false, now)).toBe(true);
    expect(shouldShowEmailReminderBanner("2026-12-16T12:00:00Z", true, now)).toBe(false);
  });

  it("désactive Passkey dans les écrans login et settings", () => {
    const loginSrc = readFileSync(path.join(process.cwd(), "components/auth-panel.tsx"), "utf8");
    const settingsSrc = readFileSync(path.join(process.cwd(), "app/settings.tsx"), "utf8");
    expect(loginSrc).toContain("const passkeysUsable = false;");
    expect(loginSrc).not.toContain("<PasskeySignupSheet");
    expect(settingsSrc).not.toContain("Ajouter une Passkey");
  });
});

describe("Rapidité mobile, cache SW et sécurité", () => {
  it("met en cache les assets statiques et l’enveloppe HTML avec secours rapide dans /sw.js", () => {
    const sw = readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8");
    expect(sw).toContain("kamfocus-static-v1");
    expect(sw).toContain("kamfocus-shell-v1");
    expect(sw).toContain("/_expo/static/");
    expect(sw).toContain("NAV_TIMEOUT_MS");
    expect(sw).toContain('event.action === "verify-email"');
    expect(sw).toContain("/?action=verify-email");
  });

  it("protège auth.simpleSignup par limite de débit et active stale-while-revalidate sur les assets statiques", () => {
    const sec = readFileSync(path.join(process.cwd(), "server/_core/security.ts"), "utf8");
    const wa = readFileSync(path.join(process.cwd(), "server/_core/web-assets.ts"), "utf8");
    expect(sec).toContain("simpleSignup");
    expect(wa).toContain("stale-while-revalidate=604800");
  });
});
