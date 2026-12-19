import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  REFERRED_BONUS_CREDITS,
  REFERRER_REWARD_CREDITS,
  parseReferralCode,
  referralCodeForUserId,
  referralLinkForCode,
} from "../shared/referral";
import { claimReferral } from "../server/services/referrals";

describe("Système de parrainage Kam Focus", () => {
  it("génère un code déterministe, vérifie la somme de contrôle et construit le lien canonique", () => {
    const code = referralCodeForUserId(42);
    expect(code).toMatch(/^KF[0-9A-Z]+$/);
    expect(parseReferralCode(code)).toEqual({ code, referrerUserId: 42 });
    expect(parseReferralCode(code.toLowerCase())).toEqual({ code, referrerUserId: 42 });
    // Tampered code must be rejected
    const tampered = code.slice(0, -1) + (code.endsWith("A") ? "B" : "A");
    expect(parseReferralCode(tampered)).toBeNull();
    expect(parseReferralCode("INVALID")).toBeNull();
    expect(referralLinkForCode(code)).toBe(`https://kamfocus.com/?ref=${code}`);
    expect(REFERRER_REWARD_CREDITS).toBe(50);
    expect(REFERRED_BONUS_CREDITS).toBe(25);
  });

  it("refuse l’auto-parrainage et les codes invalides sans toucher à la base", async () => {
    const ownCode = referralCodeForUserId(77);
    await expect(claimReferral({ referredUserId: 77, code: ownCode })).resolves.toEqual({
      claimed: false,
      reason: "self_referral",
    });
    await expect(claimReferral({ referredUserId: 77, code: "NOT_A_CODE" })).resolves.toEqual({
      claimed: false,
      reason: "invalid_code",
    });
  });
});

describe("Service Worker Web Push (son réel, actions app & parrainage, persistance)", () => {
  it("configure silent:false, vibrate, renotify, pushsubscriptionchange et les actions download-app / invite", () => {
    const sw = readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8");
    expect(sw).toContain("silent: false");
    expect(sw).toContain("vibrate: [200, 100, 200]");
    expect(sw).toContain("renotify: true");
    expect(sw).toContain("pushsubscriptionchange");
    expect(sw).toContain('event.action === "download-app"');
    expect(sw).toContain("/?action=download-app");
    expect(sw).toContain('event.action === "invite"');
    expect(sw).toContain("/?action=invite");
    expect(sw).toContain("kamfocus:push-received");
  });
});
