import { Platform } from "react-native";
import * as WebBrowser from "expo-web-browser";
import { NATIVE_EMAIL_REDIRECT_URL, parseEmailCallbackUrl, webEmailRedirectUrl } from "@/shared/email-auth";
import type { ServerAuthUser } from "@/lib/server-auth";
import { completeEmailCallback, getSupabaseAuthClient, loadPublicConfig } from "@/lib/supabase-auth";

export type FacebookSignInErrorKind = "unavailable" | "network" | "failed";

/** Safe, translatable failure: never carries provider details, codes or tokens. */
export class FacebookSignInError extends Error {
  constructor(readonly kind: FacebookSignInErrorKind) {
    super(`facebook_sign_in_${kind}`);
    this.name = "FacebookSignInError";
  }
}

export function facebookSignInErrorMessage(error: unknown): string {
  const kind = error instanceof FacebookSignInError ? error.kind : "failed";
  if (kind === "unavailable") return "La connexion avec Facebook n’est pas encore activée. Utilisez votre adresse courriel pour le moment.";
  if (kind === "network") return "Impossible de joindre Facebook pour le moment. Vérifiez votre connexion et réessayez.";
  return "La connexion avec Facebook n’a pas abouti. Réessayez ou utilisez votre adresse courriel.";
}

const SETTINGS_TIMEOUT_MS = 6_000;

/**
 * Reads the public Auth settings (/auth/v1/settings → external.facebook).
 * The Facebook button is only shown when the provider is enabled; any failure hides it.
 */
export async function isFacebookProviderEnabled(): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SETTINGS_TIMEOUT_MS);
  try {
    const config = await loadPublicConfig();
    const response = await fetch(`${config.url}/auth/v1/settings`, {
      headers: { apikey: config.publishableKey },
      signal: controller.signal,
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { external?: { facebook?: unknown } } | null;
    return body?.external?.facebook === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Starts "Continuer avec Facebook" through Supabase Auth (PKCE), scopes email,public_profile.
 * Web: leaves the page for Facebook and returns to /auth/callback (resolves null).
 * Native: opens the system browser session, then exchanges the returned code; resolves null if cancelled.
 */
export async function signInWithFacebook(): Promise<ServerAuthUser | null> {
  try {
    if (!(await isFacebookProviderEnabled())) throw new FacebookSignInError("unavailable");
    const client = await getSupabaseAuthClient();
    const native = Platform.OS !== "web";
    const redirectTo = native ? NATIVE_EMAIL_REDIRECT_URL : webEmailRedirectUrl();
    const { data, error } = await client.auth.signInWithOAuth({
      provider: "facebook",
      options: { redirectTo, skipBrowserRedirect: true, scopes: "email,public_profile" },
    });
    if (error || !data?.url) throw new FacebookSignInError("failed");

    if (!native) {
      window.location.assign(data.url);
      return null;
    }

    const result = await WebBrowser.openAuthSessionAsync(data.url, NATIVE_EMAIL_REDIRECT_URL);
    if (result.type !== "success") return null;
    const payload = parseEmailCallbackUrl(result.url);
    if (!payload || payload.kind !== "code") throw new FacebookSignInError("failed");
    return await completeEmailCallback(payload.code);
  } catch (error) {
    if (error instanceof FacebookSignInError) throw error;
    if (error instanceof TypeError || (error instanceof Error && error.name === "AbortError")) throw new FacebookSignInError("network");
    throw new FacebookSignInError("failed");
  }
}
