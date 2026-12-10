import { Platform } from "react-native";
import { getTRPCProxyClient } from "@/lib/trpc";
import type { ServerAuthUser } from "@/lib/server-auth";
import { completeExistingEmailSession, getSupabaseAuthClient } from "@/lib/supabase-auth";
import { GoogleSignInError } from "@/lib/google-auth";

type ConfigApi = { auth: { publicConfig: { query(): Promise<unknown> } } };

const CLIENT_ID_PATTERN = /^[0-9]{6,}-[a-z0-9]{8,}\.apps\.googleusercontent\.com$/;
let clientIdPromise: Promise<string | null> | null = null;

/**
 * ID client Google public, fourni par le serveur seulement quand https://kamfocus.com est une origine autorisée.
 * Web uniquement : sur mobile (application), la connexion Google reste la redirection Supabase.
 */
export function loadGoogleIdentityClientId(): Promise<string | null> {
  if (Platform.OS !== "web") return Promise.resolve(null);
  if (!clientIdPromise) {
    clientIdPromise = (async () => {
      try {
        const response = await (getTRPCProxyClient() as unknown as ConfigApi).auth.publicConfig.query();
        const value = response && typeof response === "object" ? (response as { googleClientId?: unknown }).googleClientId : null;
        return typeof value === "string" && CLIENT_ID_PATTERN.test(value) ? value : null;
      } catch {
        clientIdPromise = null;
        return null;
      }
    })();
  }
  return clientIdPromise;
}

/** Échange le jeton d’identité Google contre une session Supabase, puis contre la session Kam Focus. */
export async function signInWithGoogleCredential(credential: string, rawNonce: string): Promise<ServerAuthUser> {
  if (!credential || !rawNonce) throw new GoogleSignInError("failed");
  try {
    const client = await getSupabaseAuthClient();
    const { data, error } = await client.auth.signInWithIdToken({ provider: "google", token: credential, nonce: rawNonce });
    if (error || !data?.session?.access_token) throw new GoogleSignInError("failed");
    return await completeExistingEmailSession();
  } catch (error) {
    if (error instanceof GoogleSignInError) throw error;
    if (error instanceof TypeError || (error instanceof Error && error.name === "AbortError")) throw new GoogleSignInError("network");
    throw new GoogleSignInError("failed");
  }
}
