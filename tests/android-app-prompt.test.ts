import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ANDROID_APK_PATH,
  ANDROID_APK_VERSION,
  ANDROID_APK_VERSION_CODE,
  ANDROID_PROMPT_LEGACY_DISMISSED_KEY,
  isAndroidUserAgent,
  shouldShowAndroidPrompt,
} from "../shared/android-app-prompt";
import { CURRENT_APP_VERSION, CURRENT_APP_VERSION_CODE } from "../shared/app-update";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

describe("détection Android", () => {
  it("reconnaît les téléphones et tablettes Android, pas l’iPhone ni l’ordinateur", () => {
    expect(isAndroidUserAgent(ANDROID)).toBe(true);
    expect(isAndroidUserAgent(ANDROID_TABLET)).toBe(true);
    expect(isAndroidUserAgent(IPHONE)).toBe(false);
    expect(isAndroidUserAgent(DESKTOP)).toBe(false);
    expect(isAndroidUserAgent("")).toBe(false);
    expect(isAndroidUserAgent(null)).toBe(false);
    expect(isAndroidUserAgent(undefined)).toBe(false);
  });
});

describe("affichage de la fenêtre à chaque ouverture du site", () => {
  const base = { standalone: false };
  it("s’affiche automatiquement sur Android dans le navigateur", () => {
    expect(shouldShowAndroidPrompt({ ...base, userAgent: ANDROID })).toBe(true);
    expect(shouldShowAndroidPrompt({ ...base, userAgent: ANDROID_TABLET })).toBe(true);
  });
  it("ne s’affiche pas sur iPhone, ordinateur ni application installée", () => {
    expect(shouldShowAndroidPrompt({ ...base, userAgent: IPHONE })).toBe(false);
    expect(shouldShowAndroidPrompt({ ...base, userAgent: DESKTOP })).toBe(false);
    expect(shouldShowAndroidPrompt({ ...base, userAgent: ANDROID, standalone: true })).toBe(false);
  });
  it("« Plus tard » la ferme seulement pour la visite en cours", () => {
    expect(shouldShowAndroidPrompt({ ...base, userAgent: ANDROID, dismissedThisVisit: true })).toBe(false);
    expect(shouldShowAndroidPrompt({ ...base, userAgent: ANDROID, dismissedThisVisit: false })).toBe(true);
  });
  it("chaque nouvelle ouverture (nouvelle visite, état en mémoire réinitialisé) la remontre", () => {
    // Visite 1 : affichée, puis fermée.
    expect(shouldShowAndroidPrompt({ ...base, userAgent: ANDROID })).toBe(true);
    expect(shouldShowAndroidPrompt({ ...base, userAgent: ANDROID, dismissedThisVisit: true })).toBe(false);
    // Visite 2 et 3 (rechargement / réouverture du site) : l’état en mémoire repart à zéro.
    for (let visit = 0; visit < 3; visit += 1) {
      expect(shouldShowAndroidPrompt({ ...base, userAgent: ANDROID, dismissedThisVisit: false })).toBe(true);
    }
  });
});

describe("composant et version de l’APK proposé", () => {
  const component = readFileSync(join(__dirname, "../components/android-app-prompt.tsx"), "utf8");
  it("ne lit ni n’écrit plus de refus persistant (localStorage) : seulement l’état React de la visite", () => {
    expect(component).not.toMatch(/localStorage\.setItem/);
    expect(component).not.toMatch(/localStorage\.getItem/);
    expect(component).toMatch(/useState\(false\)/);
    expect(component).toMatch(/setDismissedThisVisit\(true\)/);
    expect(component).toMatch(/localStorage\.removeItem\(ANDROID_PROMPT_LEGACY_DISMISSED_KEY\)/);
    expect(ANDROID_PROMPT_LEGACY_DISMISSED_KEY).toBe("kamfocus_android_prompt_dismissed_at");
  });
  it("propose le dernier APK via /kamfocus.apk, même version que l’application publiée", () => {
    expect(ANDROID_APK_PATH).toBe("/kamfocus.apk");
    expect(ANDROID_APK_VERSION).toBe(CURRENT_APP_VERSION);
    expect(ANDROID_APK_VERSION_CODE).toBe(CURRENT_APP_VERSION_CODE);
    expect(component).toContain("ANDROID_APK_VERSION");
  });
  it("s’affiche aussi pour les visiteurs sans compte (aucune condition de connexion)", () => {
    expect(component).not.toMatch(/useAuth|serverAuthenticated/);
  });
});
