# Continuer avec Google (Supabase Auth)

Le bouton « Continuer avec Google » (connexion) et « S’inscrire avec Google » (création de compte) utilise
`supabase.auth.signInWithOAuth({ provider: "google" })` avec PKCE.

- Web : redirection vers Google, retour sur `/auth/callback` (même écran que le lien courriel).
- Android/iOS : `expo-web-browser` (`openAuthSessionAsync`) avec `redirectTo = kamfocus://auth/callback`, puis échange du `code`.
- Serveur : inchangé. `auth.exchangeSupabase` crée/relie l’utilisateur Kam Focus (`users` + `auth_email_identities`) à partir de
  l’identité Supabase vérifiée; le portefeuille (`wallets`) est créé au premier crédit/paiement, exactement comme pour un compte courriel.
  Un compte courriel existant avec la même adresse est relié automatiquement par Supabase (même `sub`), donc même utilisateur et même solde.
- Si le fournisseur Google n’est pas activé (`/auth/v1/settings` → `external.google=false`), l’app affiche un message clair au lieu de planter.

## Activer Google (une seule fois)
1. Google Cloud Console → projet → API et services → Écran de consentement OAuth (External; nom Kam Focus; e-mail support;
   domaine autorisé `supabase.co` et `onrender.com`; scopes `openid`, `email`, `profile`).
2. Identifiants → Créer des identifiants → ID client OAuth → type **Application Web**.
   - Origines JavaScript autorisées : `https://kam-focus.onrender.com`
   - URI de redirection autorisés : `https://uobhydbjafycccreplkr.supabase.co/auth/v1/callback`
3. Supabase (projet uobhydbjafycccreplkr) → Authentication → Sign In / Providers → Google : activer, coller Client ID et Client Secret.
4. Authentication → URL Configuration : Site URL `https://kam-focus.onrender.com`; Redirect URLs `https://kam-focus.onrender.com/auth/callback` et `kamfocus://auth/callback` (déjà en place).
5. Publier l’écran de consentement (« In production ») pour que tout utilisateur puisse se connecter.

## Écran Google « kamfocus.com » (web)
Voir `docs/domaine-kamfocus.md`. Avec `KAM_FOCUS_GOOGLE_CLIENT_ID` défini (et l’origine `https://kamfocus.com` autorisée dans Google Cloud), la page de connexion web affiche le bouton officiel Google Identity Services ; le jeton d’identité est échangé par `signInWithIdToken` (nonce SHA-256 côté Google, valeur brute côté Supabase). Sinon, redirection Supabase comme avant. Mobile : inchangé.
