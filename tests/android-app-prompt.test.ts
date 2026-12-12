import { describe, expect, it } from "vitest";
import {
  ANDROID_PROMPT_COOLDOWN_MS,
  isAndroidUserAgent,
  isPromptSnoozed,
  parseDismissedAt,
  shouldShowAndroidPrompt,
} from "../shared/android-app-prompt";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const NOW = 1_800_000_000_000;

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

describe("délai après « Plus tard »", () => {
  it("lit l’horodatage enregistré et ignore les valeurs invalides", () => {
    expect(parseDismissedAt(String(NOW))).toBe(NOW);
    expect(parseDismissedAt(null)).toBeNull();
    expect(parseDismissedAt("")).toBeNull();
    expect(parseDismissedAt("abc")).toBeNull();
    expect(parseDismissedAt("-5")).toBeNull();
    expect(parseDismissedAt("0")).toBeNull();
    expect(parseDismissedAt("12.5")).toBeNull();
  });

  it("masque la fenêtre 24 h puis la remet", () => {
    expect(isPromptSnoozed(null, NOW)).toBe(false);
    expect(isPromptSnoozed(NOW - 1000, NOW)).toBe(true);
    expect(isPromptSnoozed(NOW - ANDROID_PROMPT_COOLDOWN_MS + 1, NOW)).toBe(true);
    expect(isPromptSnoozed(NOW - ANDROID_PROMPT_COOLDOWN_MS, NOW)).toBe(false);
    expect(isPromptSnoozed(NOW - 3 * ANDROID_PROMPT_COOLDOWN_MS, NOW)).toBe(false);
    // Horloge réglée en arrière : on considère le refus comme récent plutôt que de harceler.
    expect(isPromptSnoozed(NOW + 5000, NOW)).toBe(true);
  });
});

describe("affichage de la fenêtre", () => {
  const base = { standalone: false, dismissedAt: null, now: NOW };
  it("s’affiche automatiquement sur Android dans le navigateur", () => {
    expect(shouldShowAndroidPrompt({ ...base, userAgent: ANDROID })).toBe(true);
    expect(shouldShowAndroidPrompt({ ...base, userAgent: ANDROID_TABLET })).toBe(true);
  });
  it("ne s’affiche pas sur iPhone, ordinateur ni application installée", () => {
    expect(shouldShowAndroidPrompt({ ...base, userAgent: IPHONE })).toBe(false);
    expect(shouldShowAndroidPrompt({ ...base, userAgent: DESKTOP })).toBe(false);
    expect(shouldShowAndroidPrompt({ ...base, userAgent: ANDROID, standalone: true })).toBe(false);
  });
  it("respecte le refus des dernières 24 h", () => {
    expect(shouldShowAndroidPrompt({ ...base, userAgent: ANDROID, dismissedAt: NOW - 60_000 })).toBe(false);
    expect(shouldShowAndroidPrompt({ ...base, userAgent: ANDROID, dismissedAt: NOW - ANDROID_PROMPT_COOLDOWN_MS - 1 })).toBe(true);
  });
});
