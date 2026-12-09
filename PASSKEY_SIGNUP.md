# Création de compte par Passkey

Depuis le 9 décembre 2026, on peut créer un compte Kam Focus **sans mot de passe ni email**, avec une Passkey (Face ID, empreinte ou code de l’appareil).

## Parcours utilisateur

1. Page de connexion : **« Créer un compte avec une Passkey »** (visible seulement si le serveur annonce `passkeys: true` et que l’appareil sait créer une Passkey ; aujourd’hui le Web, le natif attend `PASSKEY_NATIVE_ASSOCIATIONS_VERIFIED`).
2. **Fiche d’explication** (`components/passkey-signup-sheet.tsx`), affichée AVANT toute création :
   - une Passkey remplace le mot de passe (Face ID / empreinte / code de l’appareil) ;
   - elle est enregistrée sur l’appareil ou dans le gestionnaire de mots de passe (Google, iCloud…) ;
   - **sans email, le compte ne peut pas être récupéré si l’appareil est perdu** ;
   - un email peut être ajouté plus tard dans Profil.
   Bouton **Continuer**.
3. Formulaire : **nom affiché** (obligatoire, 1–60 caractères) et **email** (facultatif, conseillé).
4. Le navigateur/téléphone crée la Passkey → le compte est créé et la session ouverte → accueil.
5. Profil : tant qu’aucun email n’est confirmé, une carte **« Ajouter un email »** (avertissement de récupération) envoie un code par email (Supabase OTP) puis lie l’adresse au compte. Ensuite on peut aussi se connecter par email et définir un mot de passe (Sécurité).

Textes en français, avec traductions en/ar/bn dans `locales/*.json`.

## Endpoints tRPC (`server/routers.ts`)

| Procédure | Accès | Rôle |
|---|---|---|
| `auth.passkeySignupOptions({ displayName, email? })` | public | Vérifie nom/email, limite le débit, réserve un id utilisateur, renvoie `{ challengeId, options }` (WebAuthn create). |
| `auth.verifyPasskeySignup({ challengeId, response })` | public | Vérifie l’attestation, crée compte + Passkey + profil, renvoie `{ accessToken, refreshToken, user }` (même session que la connexion Passkey). |
| `account.linkEmail({ accessToken })` | connecté | Lie un email confirmé (jeton Supabase obtenu par code) à un compte Passkey. |

Logique : `server/services/webauthn.ts` (`createSignupChallenge`, `completeSignup`), `server/services/supabase-auth.ts` (`linkVerifiedEmailToAccount`), `server/services/session-auth.ts` (`accountEmailFor`, `PASSKEY_LOGIN_METHOD`). Client : `lib/passkey-auth.ts` (`signUpWithPasskey`), `lib/supabase-auth.ts` (`verifyAndLinkEmail`), `components/add-email-card.tsx`.

## Choix de sécurité

- **Aucun compte avant preuve** : l’étape 1 ne crée qu’un challenge. Le compte n’est inséré qu’après `verifyRegistrationResponse` réussi (origine `KAM_FOCUS_WEBAUTHN_ORIGINS`, RP ID `KAM_FOCUS_WEBAUTHN_RP_ID`, vérification utilisateur obligatoire, clé résidente obligatoire).
- **Challenge lié** : cérémonie dédiée `signup`, usage unique (`consumedAt` posé sous `FOR UPDATE`), expiration 5 min. Il porte l’id réservé (`nextval(users_id_seq)`), le nom et l’email ; l’id est inscrit dans la Passkey (`userHandle = kam-focus:<id>`), donc la connexion Passkey existante le vérifie comme pour les autres comptes. Un id réservé mais jamais utilisé est simplement perdu (aucune ligne orpheline).
- **Pas de prise de contrôle par email** : l’email saisi à l’inscription n’est **jamais** lié ni vérifié. S’il appartient déjà à un compte (identité confirmée ou `users.email`) ou à l’administration, l’inscription est refusée avec « Un compte existe déjà avec cet email. Connectez-vous avec cet email… ». Revérifié juste avant la création. Il est seulement gardé dans `user_profiles.pendingEmail` pour pré-remplir « Ajouter un email ». `users.email` reste vide tant que l’email n’est pas confirmé (les alertes admin ciblent `users.email`).
- **Liaison d’email ultérieure** : uniquement avec une preuve Supabase (code OTP) ; refusée si l’email/sujet est déjà lié à un autre compte, si un email est déjà lié, ou si c’est un email administrateur. Jamais de fusion de comptes.
- **Rôle** : un compte sans email confirmé est toujours `user` ; `adminProcedure` exige toujours un email confirmé.
- **Limite de débit** (comme le reste du code : comptage en base) : 10 challenges d’inscription par heure et par client (empreinte SHA-256 de la dernière adresse de `X-Forwarded-For`, l’IP brute n’est pas stockée), 60 par tranche de 10 min au total → `TOO_MANY_REQUESTS`.
- **Dernière Passkey** : un compte sans email ne peut pas supprimer sa dernière Passkey (sinon il serait bloqué dehors).
- Sessions : `createSessionForUser(id, "passkey")`. `resolveAccessToken` / `rotateRefreshToken` acceptent un compte sans identité email seulement si `users.loginMethod = 'passkey'`.

## Base de données

Migration `supabase/migrations/20261209230000_passkey_signup.sql` (appliquée sur `uobhydbjafycccreplkr`) :
- valeur d’enum `webauthn_ceremony = 'signup'` ;
- `auth_webauthn_challenges` : `signupDisplayName`, `signupEmail`, `clientHash` (+ index) ;
- `user_profiles.pendingEmail`.

Compte Passkey : `users.openId = passkey_<uuid>`, `loginMethod = 'passkey'`, `email = null`, `name` = nom saisi.

## Reste de l’app

Crédits, paiements, créations, notifications et suppression de compte fonctionnent par `userId` ; `ctx.email` peut être `null` pour ces comptes (profil, support WhatsApp → « #id », admin → nom ou « Compte <id> »). La suppression de compte efface aussi les Passkeys ; aucune identité Supabase à supprimer s’il n’y a pas d’email.

## Limites

- Perte de l’appareil **sans email ni Passkey synchronisée** = compte irrécupérable (dit clairement à l’utilisateur).
- Le RP ID est `kamfocus.com` : les Passkeys ne marchent que sur https://kamfocus.com (pas sur kam-focus.onrender.com).
- Application Android/iOS : le bouton n’apparaît qu’après reconstruction de l’APK **et** vérification des associations natives (`PASSKEY_NATIVE_ASSOCIATIONS_VERIFIED`, assetlinks / apple-app-site-association). Aujourd’hui : Web uniquement.
- Le code de vérification email dépend des modèles d’email Supabase existants (même code que l’inscription par email).
- La vérification du téléphone (code manuel) reste réservée aux comptes avec email.

## Tests

`tests/passkey-signup.test.ts` (WebAuthn simulé) : liaison du challenge, refus d’email existant/admin, limite de débit, attestation refusée, challenge expiré, création + session, revérification de l’email, accès membres sans email, refus admin, dernière Passkey, liaison d’email.
