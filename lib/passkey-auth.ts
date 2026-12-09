import { Platform } from "react-native";
import * as Passkeys from "react-native-passkeys";
import { getTRPCProxyClient } from "@/lib/trpc";
import { acceptServerSession } from "@/lib/server-auth";
import { isPasskeyReady, PASSKEY_NATIVE_ASSOCIATIONS_VERIFIED } from "@/lib/passkey-readiness";

export function isNativePasskeyAssociationVerified(): boolean {
  return PASSKEY_NATIVE_ASSOCIATIONS_VERIFIED;
}

export function isPasskeySupported(): boolean {
  try {
    return Passkeys.isSupported();
  } catch {
    return false;
  }
}

export function isPasskeyAvailable(serverEnabled = true): boolean {
  return isPasskeyReady(Platform.OS, isNativePasskeyAssociationVerified(), isPasskeySupported(), serverEnabled);
}

function assertPasskeyReady(): void {
  // Sur le Web, aucune association de fichiers native n’est requise.
  if (Platform.OS !== "web" && !isNativePasskeyAssociationVerified()) {
    throw new Error("L’association native des Passkeys n’est pas vérifiée pour cette application.");
  }
  if (!isPasskeySupported()) {
    throw new Error("Les Passkeys ne sont pas prises en charge par cette version installée de l’application.");
  }
}

export async function registerPasskey(): Promise<void> {
  assertPasskeyReady();
  const client = getTRPCProxyClient();
  const challenge = await client.auth.passkeyRegistrationOptions.mutate();
  const credential = await Passkeys.create(challenge.options);
  if (!credential) throw new Error("L’enregistrement de la Passkey a été annulé.");

  const response = JSON.parse(JSON.stringify(credential)) as Record<string, unknown>;
  const responseBody = response.response as Record<string, unknown> | undefined;
  const publicKey = credential.response.getPublicKey();
  if (responseBody && publicKey) responseBody.publicKey = publicKey;

  await client.auth.verifyPasskeyRegistration.mutate({
    challengeId: challenge.challengeId,
    response: response as never,
  });
}

export async function authenticateWithPasskey(): Promise<void> {
  assertPasskeyReady();
  const client = getTRPCProxyClient();
  const challenge = await client.auth.passkeyAuthenticationOptions.mutate();
  const credential = await Passkeys.get(challenge.options);
  if (!credential) throw new Error("La connexion Passkey a été annulée.");
  const result = await client.auth.verifyPasskeyAuthentication.mutate({
    challengeId: challenge.challengeId,
    response: credential as never,
  });
  await acceptServerSession(result);
}

/**
 * Création de compte par Passkey (sans mot de passe). Le serveur ne crée le compte qu’après
 * vérification de la Passkey, puis ouvre directement une session. Voir PASSKEY_SIGNUP.md.
 */
export async function signUpWithPasskey(input: { displayName: string; email?: string | null }): Promise<void> {
  assertPasskeyReady();
  const client = getTRPCProxyClient();
  const challenge = await client.auth.passkeySignupOptions.mutate({
    displayName: input.displayName.trim(),
    email: input.email?.trim() ? input.email.trim() : null,
  });
  const credential = await Passkeys.create(challenge.options);
  if (!credential) throw new Error("La création de la Passkey a été annulée.");

  const response = JSON.parse(JSON.stringify(credential)) as Record<string, unknown>;
  const responseBody = response.response as Record<string, unknown> | undefined;
  const publicKey = credential.response.getPublicKey();
  if (responseBody && publicKey) responseBody.publicKey = publicKey;

  const result = await client.auth.verifyPasskeySignup.mutate({
    challengeId: challenge.challengeId,
    response: response as never,
  });
  await acceptServerSession(result);
}
