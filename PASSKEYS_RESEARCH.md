# Notes vérifiées — Passkeys Kam Focus

Date de vérification : 1 novembre 2026.

## Module natif client

Le dépôt `peterferguson/react-native-passkeys` décrit un module Expo iOS/Android/Web exposant `isSupported()`, `create()` et `get()`. La version publiée du manifeste consulté est `0.4.2`; ses peer dependencies déclarent Expo `>=53.0.0` et React Native `>=0.71.0`. Ces plages sont compatibles sur le papier avec Expo SDK 57 / React Native 0.86, mais elles ne certifient pas un build natif réel pour cette combinaison. Il faut donc vérifier le paquet par un build Android natif avant de déclarer la fonction prête pour les utilisateurs.

`create()` retourne un `CreationResponse` (ou `null`); l’objet expose `response.getPublicKey()` pour lire la clé publique DER SPKI en Base64URL. `get()` retourne une assertion WebAuthn JSON (ou `null`). Le module natif exige un binaire custom/dev/release, pas Expo Go.

## Association Android et iOS

Pour Android, le site RP doit servir `https://<domaine>/.well-known/assetlinks.json` en HTTP 200 avec le type `application/json`, le package Android réel, et le SHA-256 du certificat de signature. Le tableau `relation` doit inclure `delegate_permission/common.get_login_creds`; la documentation du module recommande aussi `delegate_permission/common.handle_all_urls`. Les empreintes de build debug et release peuvent différer. L’empreinte de signature release de Kam Focus n’est pas encore connue; aucun fichier `assetlinks.json` valide ne peut être finalisé sans elle.

Pour iOS, le site doit servir un fichier AASA à `/.well-known/apple-app-site-association`, le binaire doit déclarer `webcredentials:<domaine>`, et le document doit associer le Team ID Apple au bundle ID réel. Le Team ID et le profil de provisioning ne sont pas présents dans les fichiers actuels.

La biométrie locale via `expo-local-authentication` ne crée pas de credential WebAuthn; elle sert uniquement à déverrouiller l’application localement.

## Serveur WebAuthn

`@simplewebauthn/server` documente `generateRegistrationOptions` / `verifyRegistrationResponse` et `generateAuthenticationOptions` / `verifyAuthenticationResponse`. Le serveur doit lier un challenge aléatoire à une seule cérémonie, une identité/session, une origine attendue et un RP ID, puis consommer le challenge, valider la réponse et sauvegarder credential ID, clé publique, compteur, transports et métadonnées de l’authenticator. La documentation prend en charge plusieurs origines et plusieurs RP IDs attendus.

La réponse du module natif est sérialisée au format JSON WebAuthn; son origine native exacte et l’association de signature doivent être validées sur le build Android du paquet. L’implémentation ne doit annoncer Passkey disponible que si la vérification serveur est configurée et que la cérémonie native a réellement été complétée.

## Sources

- [Module React Native Passkeys — README](https://github.com/peterferguson/react-native-passkeys)
- [Manifeste du paquet](https://raw.githubusercontent.com/peterferguson/react-native-passkeys/main/package.json)
- [API TypeScript du module](https://raw.githubusercontent.com/peterferguson/react-native-passkeys/main/src/index.ts)
- [Types des credentials sérialisés](https://raw.githubusercontent.com/peterferguson/react-native-passkeys/main/src/ReactNativePasskeys.types.ts)
- [Documentation SimpleWebAuthn Server](https://simplewebauthn.dev/docs/packages/server)
- [Prérequis Android Credential Manager](https://developer.android.com/identity/credential-manager/prerequisites)
- [Authentification Expo / React Native](https://docs.expo.dev/develop/authentication/)
