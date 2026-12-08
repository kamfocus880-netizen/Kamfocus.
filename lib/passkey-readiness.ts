/**
 * À passer à true seulement après vérification des associations de domaine sur
 * les plateformes visées : assetlinks.json + empreinte de signature Android,
 * et association webcredentials + équipe Apple sur iOS.
 */
export const PASSKEY_NATIVE_ASSOCIATIONS_VERIFIED = false;

export function isPasskeyReady(
  platform: string,
  nativeAssociationsVerified: boolean,
  deviceSupported: boolean,
): boolean {
  return platform !== "web" && nativeAssociationsVerified && deviceSupported;
}
