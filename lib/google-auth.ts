import { Platform } from "react-native";
import * as WebBrowser from "expo-web-browser";
import { NATIVE_EMAIL_REDIRECT_URL, parseEmailCallbackUrl, webEmailRedirectUrl } from "@/shared/email-auth";
import type { ServerAuthUser } from "@/lib/server-auth";
import { completeEmailCallback, getSupabaseAuthClient, loadPublicConfig } from "@/lib/supabase-auth";

export type GoogleSignInErrorKind = "unavailable" | "network" | "failed";

/** Safe, translatable failure: never carries provider details, codes or tokens. */
export class GoogleSignInError extends Error {
  constructor(readonly kind: GoogleSignInErrorKind) {
    super(`google_sign_in_${kind}`);
    this.name = "GoogleSignInError";
  }
}

export function googleSignInErrorMessage(error: unknown): string {
  const kind = error instanceof GoogleSignInError ? error.kind : "failed";
  if (kind === "unavailable") return "La connexion avec Google n’est pas encore activée. Utilisez votre adresse courriel pour le moment.";
  if (kind === "network") return "Impossible de joindre Google pour le moment. Vérifiez votre connexion et réessayez.";
  return "La connexion avec Google n’a pas abouti. Réessayez ou utilisez votre adresse courriel.";
}

const SETTINGS_TIMEOUT_MS = 6_000;

/** Reads the public Auth settings so a disabled provider gives a friendly message instead of a raw JSON page. */
export async function isGoogleProviderEnabled(): Promise<boolean> {
  const config = await loadPublicConfig();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SETTINGS_TIMEOUT_MS);
  try {
    const response = await fetch(`${config.url}/auth/v1/settings`, {
      headers: { apikey: config.publishableKey },
      signal: controller.signal,
    });
    if (!response.ok) throw new GoogleSignInError("failed");
    const body = (await response.json()) as { external?: { google?: unknown } } | null;
    return body?.external?.google === true;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Starts "Continuer avec Google" through Supabase Auth (PKCE).
 * Web: leaves the page for Google and returns to /auth/callback (resolves null).
 * Native: opens the system browser session, then exchanges the returned code; resolves null if cancelled.
 */
export async function signInWithGoogle(): Promise<ServerAuthUser | null> {
  try {
    if (!(await isGoogleProviderEnabled())) throw new GoogleSignInError("unavailable");
    const client = await getSupabaseAuthClient();
    const native = Platform.OS !== "web";
    const redirectTo = native ? NATIVE_EMAIL_REDIRECT_URL : webEmailRedirectUrl();
    const { data, error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: "select_account" } },
    });
    if (error || !data?.url) throw new GoogleSignInError("failed");

    if (!native) {
      window.location.assign(data.url);
      return null;
    }

    const result = await WebBrowser.openAuthSessionAsync(data.url, NATIVE_EMAIL_REDIRECT_URL);
    if (result.type !== "success") return null;
    const payload = parseEmailCallbackUrl(result.url);
    if (!payload || payload.kind !== "code") throw new GoogleSignInError("failed");
    return await completeEmailCallback(payload.code);
  } catch (error) {
    if (error instanceof GoogleSignInError) throw error;
    if (error instanceof TypeError || (error instanceof Error && error.name === "AbortError")) throw new GoogleSignInError("network");
    throw new GoogleSignInError("failed");
  }
}
