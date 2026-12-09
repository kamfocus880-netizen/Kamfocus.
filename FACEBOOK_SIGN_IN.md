# Continuer avec Facebook (Supabase Auth)

Le bouton « Continuer avec Facebook » (connexion) et « S’inscrire avec Facebook » (création de compte) reprend le
fonctionnement de « Continuer avec Google » : `supabase.auth.signInWithOAuth({ provider: "facebook" })`, PKCE,
scopes `email,public_profile`.

- **Visibilité** : le bouton n’apparaît que si Supabase indique `external.facebook = true`
  (`GET <projet>.supabase.co/auth/v1/settings`, clé publishable). Tant que le fournisseur Facebook est désactivé,
  rien ne change sur la page de connexion. Une erreur réseau masque aussi le bouton.
- Web : redirection vers Facebook, retour sur `/auth/callback` (même écran que Google et le lien courriel).
- Android/iOS : `expo-web-browser` avec `redirectTo = kamfocus://auth/callback` (APK à reconstruire pour voir le bouton).
- Fichiers : `lib/facebook-auth.ts`, `components/facebook-sign-in-button.tsx` (logo bleu Facebook #1877F2, même style
  que le bouton Google), `app/login.tsx`, `lib/supabase-auth.ts`, `server/services/supabase-auth.ts`,
  `server/services/session-auth.ts`, `server/services/account-deletion.ts`, `server/services/webauthn.ts`.
- Traductions fr/en/ar/bn des textes du bouton et des messages d’erreur.

## Facebook sans email (sécurité)
Facebook ne renvoie pas toujours d’adresse (compte créé avec un numéro de téléphone, email refusé…).
Supabase refuse alors la connexion (« Error getting user email from external provider ») sauf si l’option
**« Allow users without an email »** du fournisseur Facebook est activée.

- Côté serveur, une preuve Supabase sans email confirmé n’est acceptée que si elle vient d’un fournisseur social
  (Facebook, Google). Le compte Kam Focus est retrouvé ou créé **par le sujet Supabase**
  (`users.openId = supabase_<sujet>`, `loginMethod = supabase-oauth`, email null). Aucun rapprochement par email.
- Un email non confirmé renvoyé par le fournisseur est ignoré : il ne sert jamais à retrouver ou fusionner un compte.
- Un nouveau sujet Supabase dont l’email confirmé appartient déjà à un autre compte est refusé
  (`identity_conflict`), sauf si ce compte a été créé par **ce même sujet** (cas d’un email ajouté ensuite dans Profil).
- La liaison d’email depuis Profil (`account.linkEmail`) refuse aussi un sujet déjà propriétaire d’un compte social.
- Le compte sans email peut ajouter un email plus tard dans Profil (« Ajouter un email », code de confirmation),
  et ajouter une Passkey. La suppression du compte supprime aussi l’identité Supabase du sujet social.
- Rôle : un compte sans email confirmé est toujours « user », jamais administrateur.

## Activer Facebook (une seule fois)

### Côté Meta (developers.facebook.com)
1. Créer une app Meta for Developers de type **Consumer** (cas d’usage « Authenticate and request data from users
   with Facebook Login »). Ajouter le produit **Facebook Login**.
2. Facebook Login → Paramètres :
   - **Valid OAuth Redirect URIs** : `https://uobhydbjafycccreplkr.supabase.co/auth/v1/callback`
   - Client OAuth Login et Web OAuth Login : activés. Enforce HTTPS : activé.
3. Paramètres de l’app → Général :
   - **App Domains** : `kamfocus.com`
   - **Privacy Policy URL** : `https://kamfocus.com/privacy`
   - **Terms of Service URL** : `https://kamfocus.com/terms`
   - **User data deletion** : choisir « Data deletion instructions URL » → `https://kamfocus.com/data-deletion`
   - Icône de l’app (1024 × 1024), catégorie (ex. Divertissement), email de contact.
4. Cas d’usage → Authentification → vérifier que `public_profile` et `email` sont « Ready for testing ».
5. Passer l’app en mode **Live** (interrupteur en haut du tableau de bord) pour que tout le monde puisse se connecter.

### Côté Supabase (projet uobhydbjafycccreplkr)
1. Authentication → Sign In / Providers → **Facebook** : activer, coller **App ID** et **App Secret** (copiés depuis
   Meta → Paramètres de l’app → Général).
2. Activer **Allow users without an email** pour ce fournisseur, afin qu’un compte Facebook sans email puisse entrer.
3. Authentication → URL Configuration : vérifier `https://kamfocus.com/auth/callback` et `kamfocus://auth/callback`.

Facebook Login est gratuit (pas de frais Meta ni Supabase pour ce fournisseur).
