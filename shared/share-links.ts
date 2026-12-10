/**
 * Liens de partage permanents : https://kamfocus.com/s/<id>.
 * L’identifiant est aléatoire (12 caractères, alphabet de 62 signes ≈ 71 bits) et ne révèle rien du stockage.
 */
export const SHARE_ID_LENGTH = 12;
export const SHARE_ID_PATTERN = /^[A-Za-z0-9]{12}$/;
export const SHARE_PATH_PREFIX = "/s/";
export const DEFAULT_PUBLIC_ORIGIN = "https://kamfocus.com";

export type ShareKind = "image" | "video" | "music";

export function isShareId(value: unknown): value is string {
  return typeof value === "string" && SHARE_ID_PATTERN.test(value);
}

/** Adresse officielle du site : jamais une adresse technique *.onrender.com ni *.supabase.co. */
export function sharePublicOrigin(configured?: string | null): string {
  try {
    const url = new URL((configured ?? "").trim());
    if (url.protocol === "https:" && !/\.(onrender\.com|supabase\.co)$/i.test(url.hostname)) return url.origin;
  } catch {
    // Valeur absente ou invalide : adresse officielle.
  }
  return DEFAULT_PUBLIC_ORIGIN;
}

export function shareUrl(id: string, origin?: string | null): string {
  return `${sharePublicOrigin(origin)}${SHARE_PATH_PREFIX}${id}`;
}
