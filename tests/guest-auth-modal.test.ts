import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  GUEST_AUTH_PROMPT_DELAY_MS,
  isGuestAuthPromptExcludedPath,
  shouldAutoOpenGuestAuthPrompt,
} from "../lib/guest-auth-prompt";
import { closeAuthModal, getAuthModalState, openAuthModal, subscribeAuthModal } from "../lib/auth-modal-store";

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const base = {
  pathname: "/",
  authReady: true,
  signedIn: false,
  elapsedMs: GUEST_AUTH_PROMPT_DELAY_MS,
  shownThisSession: false,
  blockedByOtherModal: false,
  authModalOpen: false,
};

describe("accès visiteur et fenêtre Connexion / Créer un compte", () => {
  it("opens automatically once after 60 seconds for a visitor", () => {
    expect(GUEST_AUTH_PROMPT_DELAY_MS).toBe(60_000);
    expect(shouldAutoOpenGuestAuthPrompt(base)).toBe(true);
    expect(shouldAutoOpenGuestAuthPrompt({ ...base, pathname: "/videos" })).toBe(true);
  });

  it("waits 60 seconds and never repeats within the same session", () => {
    expect(shouldAutoOpenGuestAuthPrompt({ ...base, elapsedMs: 59_999 })).toBe(false);
    expect(shouldAutoOpenGuestAuthPrompt({ ...base, shownThisSession: true })).toBe(false);
  });

  it("never opens for members, while the session is being checked, or over another window", () => {
    expect(shouldAutoOpenGuestAuthPrompt({ ...base, signedIn: true })).toBe(false);
    expect(shouldAutoOpenGuestAuthPrompt({ ...base, authReady: false })).toBe(false);
    expect(shouldAutoOpenGuestAuthPrompt({ ...base, blockedByOtherModal: true })).toBe(false);
    expect(shouldAutoOpenGuestAuthPrompt({ ...base, authModalOpen: true })).toBe(false);
  });

  it("never opens on login, OAuth callback, auth, admin or legal pages", () => {
    for (const path of ["/login", "/login?mode=signup", "/oauth/callback", "/auth/callback", "/admin", "/profile", "/privacy", "/terms", "/data-deletion", null]) {
      expect(isGuestAuthPromptExcludedPath(path)).toBe(true);
      expect(shouldAutoOpenGuestAuthPrompt({ ...base, pathname: path })).toBe(false);
    }
    for (const path of ["/", "/photos", "/videos", "/projects"]) {
      expect(isGuestAuthPromptExcludedPath(path)).toBe(false);
    }
  });

  it("shares one open/close state with an optional initial mode", () => {
    let notified = 0;
    const unsubscribe = subscribeAuthModal(() => { notified += 1; });
    openAuthModal("signup");
    expect(getAuthModalState()).toMatchObject({ open: true, mode: "signup" });
    const nonce = getAuthModalState().nonce;
    closeAuthModal();
    expect(getAuthModalState().open).toBe(false);
    openAuthModal();
    expect(getAuthModalState()).toMatchObject({ open: true, mode: "signin" });
    expect(getAuthModalState().nonce).toBe(nonce + 1);
    closeAuthModal();
    unsubscribe();
    expect(notified).toBe(4);
  });

  it("lets visitors browse the tabs and sends them to the app instead of /login", () => {
    const entry = read("app/index.tsx");
    expect(entry).toContain('router.replace("/(tabs)")');
    expect(entry).not.toContain('"/login"');
    const tabs = read("app/(tabs)/_layout.tsx");
    expect(tabs).not.toContain("/login");
    expect(tabs).not.toContain("serverAuthenticated");
  });

  it("keeps credits, notifications and admin protected", () => {
    expect(read("app/credits.tsx")).toContain('<Redirect href="/login" />');
    expect(read("app/notifications.tsx")).toContain('Redirect href={"/login" as never}');
    expect(read("app/admin.tsx")).toContain('<Redirect href="/login" />');
  });

  it("opens the unified modal instead of leaving the studio when a visitor taps create", () => {
    for (const rel of ["app/(tabs)/index.tsx", "app/(tabs)/photos.tsx", "components/creation-studio.tsx", "app/(tabs)/projects.tsx", "components/invite-friends-modal.tsx"]) {
      const source = read(rel);
      expect(source, rel).toContain("openAuthModal(");
      expect(source, rel).not.toContain('"/login"');
    }
    expect(read("app/_layout.tsx")).toContain("<AuthModal />");
    expect(read("app/(tabs)/profile.tsx")).toContain("<AuthPanel embedded");
    expect(read("app/login.tsx")).toContain("<AuthPanel");
  });

  it("shows Connexion and Créer un compte as an inline switch in one panel", () => {
    const panel = read("components/auth-panel.tsx");
    expect(panel).toContain('accessibilityRole="tablist"');
    expect(panel).toContain('"Connexion" : "Créer un compte"');
    expect(panel).toContain("simpleSignup");
    const modal = read("components/auth-modal.tsx");
    expect(modal).toContain("Plus tard");
    expect(modal).toContain('accessibilityLabel="Fermer"');
  });
});
