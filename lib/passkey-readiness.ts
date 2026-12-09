/**
 * À passer à true seulement après vérification des associations de domaine sur
 * les plateformes visées : assetlinks.json + empreinte de signature Android,
 * et association webcredentials + équipe Apple sur iOS.
 */
export const PASSKEY_NATIVE_ASSOCIATIONS_VERIFIED = false;

/**
 * Web : autorisé dès que le serveur est configuré (le navigateur vérifie lui-même
 * l’origine et le RP ID ; aucune association de fichiers n’est requise).
 * Natif (Android/iOS) : reste bloqué tant que les associations ne sont pas vérifiées.
 * `deviceSupported` = navigator.credentials / PublicKeyCredential disponible.
 */
export function isPasskeyReady(
  platform: string,
  nativeAssociationsVerified: boolean,
  deviceSupported: boolean,
  serverEnabled = true,
): boolean {
  if (!deviceSupported || !serverEnabled) return false;
  return platform === "web" || nativeAssociationsVerified;
}
