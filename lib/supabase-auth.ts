import "react-native-url-polyfill/auto";
import { AppState, Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  cleanEmailCallbackUrl,
  createChunkedSecureStorage,
  createWebAuthStorage,
  isEmailAddress,
  isValidEmailCallbackCode,
  parseEmailCallbackUrl,
} from "@/shared/email-auth";
import { getTRPCProxyClient } from "@/lib/trpc";
import { acceptServerSession, refreshServerAuth, type ServerAuthUser } from "@/lib/server-auth";
import {
  EMAIL_RESEND_DELAY_SECONDS,
  EMAIL_RESEND_STORAGE_KEY,
  EmailSignInError,
  classifyEmailSendError,
  emailResendSeconds,
} from "@/shared/email-sign-in";
import {
  AccountAuthError,
  PASSWORD_SETUP_STORAGE_KEY,
  classifyAccountAuthError,
  isEmailOtp,
  type AccountCodePurpose,
  type PasswordSetup,
} from "@/shared/account-auth";

export type RuntimePublicConfig = { url: string; publishableKey: string };
type KamSessionResult = {
  accessToken: string;
  refreshToken: string;
  user: ServerAuthUser;
};
type AuthApi = {
  auth: {
    publicConfig: { query(): Promise<unknown> };
    exchangeSupabase: { mutate(input: { accessToken: string }): Promise<unknown> };
  };
};
type ConfirmedEmailUser = {
  email?: string | null;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  is_anonymous?: boolean;
};

type SupabaseRuntimeClient = SupabaseClient;

let clientPromise: Promise<SupabaseRuntimeClient> | null = null;
let nativeRefreshListener: { remove(): void } | null = null;
let cachedCallback: { code: string; result: Promise<ServerAuthUser> } | null = null;
let pendingCallbackToken: { code: string; accessToken: string } | null = null;
let resendDeadline = 0;
let sendingEmail = false;
let pendingPasswordSetup: PasswordSetup | null = null;

function readRuntimeConfig(value: unknown): RuntimePublicConfig {
  if (!value || typeof value !== "object") throw new Error("Invalid authentication configuration.");
  const config = value as Record<string, unknown>;
  if (typeof config.url !== "string" || typeof config.publishableKey !== "string") {
    throw new Error("Invalid authentication configuration.");
  }
  if (config.publishableKey.length < 20 || config.publishableKey.length > 2048) {
    throw new Error("Invalid authentication configuration.");
  }
  let url: URL;
  try {
    url = new URL(config.url);
  } catch {
    throw new Error("Invalid authentication configuration.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("Invalid authentication configuration.");
  }
  return { url: url.toString().replace(/\/$/, ""), publishableKey: config.publishableKey };
}

export async function loadPublicConfig(): Promise<RuntimePublicConfig> {
  const client = getTRPCProxyClient() as unknown as AuthApi;
  const response = await client.auth.publicConfig.query();
  return readRuntimeConfig(response);
}

function createNativeStorage() {
  return createChunkedSecureStorage({
    getItem: (key) => SecureStore.getItemAsync(key),
    setItem: (key, value) => SecureStore.setItemAsync(key, value),
    removeItem: (key) => SecureStore.deleteItemAsync(key),
  });
}

function createWebStorage() {
  if (typeof window === "undefined") throw new Error("Session storage is unavailable.");
  return createWebAuthStorage(window.localStorage, window.sessionStorage);
}

async function createRuntimeClient(): Promise<SupabaseRuntimeClient> {
  const config = await loadPublicConfig();
  const storage = Platform.OS === "web" ? createWebStorage() : createNativeStorage();
  const client = createClient(config.url, config.publishableKey, {
    auth: {
      storage,
      flowType: "pkce",
      detectSessionInUrl: false,
      persistSession: true,
      autoRefreshToken: true,
    },
  });

  if (Platform.OS !== "web" && !nativeRefreshListener) {
    if (AppState.currentState === "active") void client.auth.startAutoRefresh();
    nativeRefreshListener = AppState.addEventListener("change", (state) => {
      if (state === "active") void client.auth.startAutoRefresh();
      else void client.auth.stopAutoRefresh();
    });
  }
  return client;
}

export async function getSupabaseAuthClient(): Promise<SupabaseRuntimeClient> {
  if (!clientPromise) clientPromise = createRuntimeClient();
  try {
    return await clientPromise;
  } catch (error) {
    clientPromise = null;
    throw error;
  }
}

export async function getEmailResendSeconds(): Promise<number> {
  try {
    const value = Platform.OS === "web"
      ? window.localStorage.getItem(EMAIL_RESEND_STORAGE_KEY)
      : await AsyncStorage.getItem(EMAIL_RESEND_STORAGE_KEY);
    resendDeadline = Math.max(resendDeadline, Number(value) || 0);
  } catch {
    // The in-memory delay still works when optional UI storage is unavailable.
  }
  return emailResendSeconds(String(resendDeadline));
}

async function rememberResendDelay(seconds: number): Promise<void> {
  resendDeadline = Date.now() + Math.max(1, seconds) * 1000;
  try {
    if (Platform.OS === "web") window.localStorage.setItem(EMAIL_RESEND_STORAGE_KEY, String(resendDeadline));
    else await AsyncStorage.setItem(EMAIL_RESEND_STORAGE_KEY, String(resendDeadline));
  } catch {
    // Never turn an accepted request into a failed request over UI-only storage.
  }
}

async function writePasswordSetup(value: PasswordSetup | null): Promise<void> {
  pendingPasswordSetup = value;
  try {
    if (Platform.OS === "web") {
      if (value) window.localStorage.setItem(PASSWORD_SETUP_STORAGE_KEY, JSON.stringify(value));
      else window.localStorage.removeItem(PASSWORD_SETUP_STORAGE_KEY);
    } else if (value) {
      await SecureStore.setItemAsync(PASSWORD_SETUP_STORAGE_KEY, JSON.stringify(value));
    } else {
      await SecureStore.deleteItemAsync(PASSWORD_SETUP_STORAGE_KEY);
    }
  } catch {
    // Keep the current screen usable if optional resume storage is unavailable.
  }
}

async function readPasswordSetup(): Promise<PasswordSetup | null> {
  try {
    const raw = Platform.OS === "web"
      ? window.localStorage.getItem(PASSWORD_SETUP_STORAGE_KEY)
      : await SecureStore.getItemAsync(PASSWORD_SETUP_STORAGE_KEY);
    if (!raw) return pendingPasswordSetup;
    const parsed = JSON.parse(raw) as Partial<PasswordSetup>;
    if (typeof parsed.email !== "string" || !isEmailAddress(parsed.email) ||
      (parsed.purpose !== "signup" && parsed.purpose !== "recovery")) return null;
    pendingPasswordSetup = { email: parsed.email.trim().toLowerCase(), purpose: parsed.purpose };
    return pendingPasswordSetup;
  } catch {
    return pendingPasswordSetup;
  }
}

export async function requestAccountEmailCode(email: string, purpose: AccountCodePurpose): Promise<void> {
  const address = email.trim();
  if (!isEmailAddress(address)) throw new Error("email_invalid");
  if (sendingEmail) throw new EmailSignInError("rate_limited", EMAIL_RESEND_DELAY_SECONDS);
  sendingEmail = true;
  try {
    const remaining = await getEmailResendSeconds();
    if (remaining > 0) throw new EmailSignInError("rate_limited", remaining);
    const client = await getSupabaseAuthClient();
    const { error } = await client.auth.signInWithOtp({
      email: address,
      options: { shouldCreateUser: purpose === "signup" },
    });
    if (error) throw classifyEmailSendError(error);
    await rememberResendDelay(EMAIL_RESEND_DELAY_SECONDS);
    // Sending a code never authenticates the app; verifyOtp must succeed first.
  } catch (error) {
    const safeError = error instanceof EmailSignInError ? error : classifyEmailSendError(error);
    if (safeError.kind === "rate_limited") await rememberResendDelay(safeError.retryAfterSeconds);
    throw safeError;
  } finally {
    sendingEmail = false;
  }
}

export async function verifyAccountEmailCode(email: string, code: string, purpose: AccountCodePurpose): Promise<void> {
  const address = email.trim().toLowerCase();
  const token = code.replace(/\s/g, "");
  if (!isEmailAddress(address) || !isEmailOtp(token)) throw new AccountAuthError("invalid_code");
  try {
    const client = await getSupabaseAuthClient();
    const { data, error } = await client.auth.verifyOtp({ email: address, token, type: "email" });
    if (error) throw error;
    const user = data.user as ConfirmedEmailUser | null;
    const confirmedEmail = user?.email?.trim().toLowerCase();
    if (!data.session?.access_token || confirmedEmail !== address || !(user?.email_confirmed_at || user?.confirmed_at)) {
      throw new AccountAuthError("email_unverified");
    }
    await writePasswordSetup({ email: address, purpose });
  } catch (error) {
    throw classifyAccountAuthError(error);
  }
}

export async function restorePasswordSetup(): Promise<PasswordSetup | null> {
  const setup = await readPasswordSetup();
  if (!setup) return null;
  try {
    const client = await getSupabaseAuthClient();
    const { data, error } = await client.auth.getUser();
    const user = data.user as ConfirmedEmailUser | null;
    const userEmail = user?.email?.trim().toLowerCase();
    if (error) throw classifyAccountAuthError(error);
    if (userEmail !== setup.email || !(user?.email_confirmed_at || user?.confirmed_at)) {
      await writePasswordSetup(null);
      return null;
    }
    return setup;
  } catch (error) {
    throw classifyAccountAuthError(error);
  }
}

export async function cancelPasswordSetup(): Promise<void> {
  try {
    const client = await getSupabaseAuthClient();
    await client.auth.signOut({ scope: "local" });
  } catch {
    // Clear the local pending state even while offline.
  } finally {
    await writePasswordSetup(null);
  }
}

export async function saveConfirmedPassword(password: string): Promise<ServerAuthUser> {
  try {
    const setup = await readPasswordSetup();
    if (!setup) throw new AccountAuthError("setup_expired");
    const client = await getSupabaseAuthClient();
    const { data, error } = await client.auth.getUser();
    const user = data.user as ConfirmedEmailUser | null;
    if (error || user?.email?.trim().toLowerCase() !== setup.email || !(user.email_confirmed_at || user.confirmed_at)) {
      throw new AccountAuthError("setup_expired");
    }
    const { error: updateError } = await client.auth.updateUser({ password });
    if (updateError) throw updateError;
    const signedInUser = await completeExistingEmailSession();
    await writePasswordSetup(null);
    return signedInUser;
  } catch (error) {
    throw classifyAccountAuthError(error);
  }
}

/**
 * Termine l’inscription (ou la connexion par code) sans choisir de mot de passe : l’adresse est déjà
 * confirmée par le code, la session est ouverte comme avec un mot de passe. Le mot de passe pourra être
 * défini plus tard dans Paramètres (changeSignedInPassword) ou via « Mot de passe oublié ».
 */
export async function finishWithoutPassword(): Promise<ServerAuthUser> {
  try {
    const setup = await readPasswordSetup();
    if (!setup) throw new AccountAuthError("setup_expired");
    const client = await getSupabaseAuthClient();
    const { data, error } = await client.auth.getUser();
    const user = data.user as ConfirmedEmailUser | null;
    if (error || user?.email?.trim().toLowerCase() !== setup.email || !(user.email_confirmed_at || user.confirmed_at)) {
      throw new AccountAuthError("setup_expired");
    }
    const signedInUser = await completeExistingEmailSession();
    await writePasswordSetup(null);
    return signedInUser;
  } catch (error) {
    throw classifyAccountAuthError(error);
  }
}

export async function signInWithEmailPassword(email: string, password: string): Promise<ServerAuthUser> {
  try {
    const address = email.trim();
    if (!isEmailAddress(address)) throw new AccountAuthError("invalid_credentials");
    const client = await getSupabaseAuthClient();
    const { error } = await client.auth.signInWithPassword({ email: address, password });
    if (error) throw error;
    return await completeExistingEmailSession();
  } catch (error) {
    throw classifyAccountAuthError(error);
  }
}

function readKamSession(value: unknown): KamSessionResult {
  if (!value || typeof value !== "object") throw new Error("session_exchange_failed");
  const result = value as Record<string, unknown>;
  if (typeof result.accessToken !== "string" || typeof result.refreshToken !== "string" || !result.user) {
    throw new Error("session_exchange_failed");
  }
  return {
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    user: result.user as ServerAuthUser,
  };
}

const SOCIAL_PROVIDERS = new Set(["facebook", "google"]);

function hasSocialProvider(user: { app_metadata?: Record<string, unknown> | null; identities?: { provider?: string }[] | null }): boolean {
  const meta = user.app_metadata ?? {};
  const names = [
    typeof meta.provider === "string" ? meta.provider : "",
    ...(Array.isArray(meta.providers) ? meta.providers.filter((value): value is string => typeof value === "string") : []),
    ...(user.identities ?? []).map((identity) => identity.provider ?? ""),
  ];
  return names.some((name) => SOCIAL_PROVIDERS.has(name.toLowerCase()));
}

async function exchangeProvenSupabaseSession(client: SupabaseRuntimeClient, accessToken: string): Promise<ServerAuthUser> {
  const { data, error } = await client.auth.getUser(accessToken);
  const user = data.user as (typeof data.user & {
    email_confirmed_at?: string | null;
    is_anonymous?: boolean;
  }) | null;
  if (error || !user || user.is_anonymous === true) {
    throw new Error("email_unverified");
  }
  const confirmedEmail = Boolean(user.email) && Boolean(user.email_confirmed_at || user.confirmed_at);
  // Compte social (Facebook, Google) sans email : le serveur l’accepte et l’identifie par son sujet Supabase.
  if (!confirmedEmail && !hasSocialProvider(user)) {
    throw new Error("email_unverified");
  }

  const authApi = getTRPCProxyClient() as unknown as AuthApi;
  const result = await authApi.auth.exchangeSupabase.mutate({ accessToken });
  return acceptServerSession(readKamSession(result));
}

async function exchangeAuthorizationCode(code: string): Promise<ServerAuthUser> {
  if (!isValidEmailCallbackCode(code)) throw new Error("email_callback_invalid");
  const client = await getSupabaseAuthClient();
  if (pendingCallbackToken?.code === code) {
    return exchangeProvenSupabaseSession(client, pendingCallbackToken.accessToken);
  }
  const { data, error } = await client.auth.exchangeCodeForSession(code);
  if (error || !data.session?.access_token) throw new Error("email_callback_invalid");
  // If the backend is briefly unreachable, retry its exchange without consuming the PKCE code again.
  pendingCallbackToken = { code, accessToken: data.session.access_token };
  return exchangeProvenSupabaseSession(client, data.session.access_token);
}

/** Reuses one in-flight/result promise so React Strict Mode cannot consume a PKCE code twice. */
export function completeEmailCallback(code: string): Promise<ServerAuthUser> {
  if (cachedCallback?.code === code) return cachedCallback.result;
  const result = exchangeAuthorizationCode(code).catch((error) => {
    if (cachedCallback?.code === code) cachedCallback = null;
    throw error;
  });
  cachedCallback = { code, result };
  return cachedCallback.result;
}

export async function completeExistingEmailSession(): Promise<ServerAuthUser> {
  const client = await getSupabaseAuthClient();
  const { data, error } = await client.auth.getSession();
  if (error || !data.session?.access_token) throw new Error("email_session_missing");
  return exchangeProvenSupabaseSession(client, data.session.access_token);
}

export async function changeSignedInPassword(password: string): Promise<void> {
  try {
    const client = await getSupabaseAuthClient();
    const { data, error } = await client.auth.getUser();
    const user = data.user as ConfirmedEmailUser | null;
    if (error || !user?.email || !(user.email_confirmed_at || user.confirmed_at)) {
      throw new AccountAuthError("setup_expired");
    }
    const { error: updateError } = await client.auth.updateUser({ password });
    if (updateError) throw updateError;
  } catch (error) {
    throw classifyAccountAuthError(error);
  }
}

export async function logoutSupabaseSession(): Promise<void> {
  cachedCallback = null;
  pendingCallbackToken = null;
  try {
    const client = await getSupabaseAuthClient();
    await client.auth.signOut({ scope: "local" });
  } catch {
    // Local Kam tokens are revoked/cleared independently if this device is offline.
  } finally {
    const storage = Platform.OS === "web" ? createWebStorage() : createNativeStorage();
    const storageKey = "sb-uobhydbjafycccreplkr-auth-token";
    await storage.removeItem(storageKey);
    await storage.removeItem(`${storageKey}-code-verifier`);
    await writePasswordSetup(null);
  }
}

export function removeCallbackSecretsFromBrowserUrl(): void {
  if (Platform.OS !== "web" || typeof window === "undefined") return;
  const cleanPath = cleanEmailCallbackUrl(window.location.href);
  if (cleanPath) window.history.replaceState(null, "", cleanPath);
}

export { parseEmailCallbackUrl };

/**
 * Compte créé par Passkey : confirme un email par code puis le lie au compte côté serveur.
 * Le code est demandé avec requestAccountEmailCode(email, "signup").
 */
export async function verifyAndLinkEmail(email: string, code: string): Promise<ServerAuthUser> {
  const address = email.trim().toLowerCase();
  const token = code.replace(/\s/g, "");
  if (!isEmailAddress(address) || !isEmailOtp(token)) throw new AccountAuthError("invalid_code");
  let accessToken: string;
  try {
    const client = await getSupabaseAuthClient();
    const { data, error } = await client.auth.verifyOtp({ email: address, token, type: "email" });
    if (error) throw error;
    const user = data.user as ConfirmedEmailUser | null;
    const confirmedEmail = user?.email?.trim().toLowerCase();
    if (!data.session?.access_token || confirmedEmail !== address || !(user?.email_confirmed_at || user?.confirmed_at)) {
      throw new AccountAuthError("email_unverified");
    }
    accessToken = data.session.access_token;
  } catch (error) {
    throw classifyAccountAuthError(error);
  }
  const api = getTRPCProxyClient();
  const linked = await api.account.linkEmail.mutate({ accessToken });
  // Le jeton d’accès Kam Focus porte l’email au prochain renouvellement ; on rafraîchit tout de suite.
  const refreshed = await refreshServerAuth().catch(() => null);
  return refreshed ?? (linked as ServerAuthUser);
}
