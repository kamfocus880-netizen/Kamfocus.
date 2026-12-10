/**
 * « Se connecter avec Google » (Google Identity Services) depuis kamfocus.com.
 * L’écran Google affiche alors kamfocus.com (l’origine du site) au lieu de <projet>.supabase.co,
 * qui n’apparaît que dans la redirection OAuth classique (redirect_uri du fournisseur Supabase).
 */
export const GOOGLE_IDENTITY_SCRIPT_URL = "https://accounts.google.com/gsi/client";

/** Langues de l’application → paramètre « locale » du bouton Google. */
export function googleButtonLocale(appLocale: string): string {
  const base = appLocale.toLowerCase().split("-")[0];
  return base === "ar" || base === "bn" || base === "en" || base === "fr" ? base : "fr";
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export type GoogleNonce = { raw: string; hashed: string };

/**
 * Nonce anti-rejeu : Google reçoit le SHA-256 (hex) et le jeton d’identité le contient ;
 * Supabase reçoit la valeur brute et la compare au jeton (signInWithIdToken).
 */
export async function createGoogleNonce(cryptoImpl: Pick<Crypto, "getRandomValues" | "subtle"> = globalThis.crypto): Promise<GoogleNonce> {
  const raw = toHex(cryptoImpl.getRandomValues(new Uint8Array(32)));
  const digest = await cryptoImpl.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return { raw, hashed: toHex(new Uint8Array(digest)) };
}
