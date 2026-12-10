# Adresse supabase.co masquée : tout ce que l’utilisateur voit passe par kamfocus.com

Le domaine personnalisé Supabase est payant (offre Pro + module Custom Domain, ~35 $/mois) : **non activé**.
Méthodes gratuites utilisées :

| Endroit | Avant | Maintenant |
|---|---|---|
| Écran Google (web) | « continuer vers uobhydbjafycccreplkr.supabase.co » (redirect_uri OAuth) | Bouton officiel Google Identity Services : l’écran Google affiche **kamfocus.com**. Le jeton d’identité Google est échangé par `supabase.auth.signInWithIdToken({ provider: "google", token, nonce })`. |
| Lecture des vidéos/photos/musiques (Mes projets, fil, Admin, reçus) | lien signé `…supabase.co/storage/v1/object/sign/…` | `https://kamfocus.com/m/<jeton>` (HMAC 3 h) → 307 vers un lien signé neuf (`server/services/media-link.ts`, `GET /m/:token` dans `server/_core/storageProxy.ts`). |
| Photos de profil | déjà `/media/avatars/…` | inchangé |
| Téléchargements | déjà `/api/download/<jeton>` | inchangé |
| Partages | déjà `kamfocus.com/s/<id>` | inchangé |
| Passkey | RP ID `kamfocus.com` | inchangé |
| Courriels | modèles « code à 6 chiffres » sans lien (`{{ .Token }}`) | inchangé : aucun lien supabase.co |

## Activer le bouton Google « kamfocus.com » (une seule fois)
1. Google Cloud Console → API et services → Identifiants → le client OAuth « Application Web » de Kam Focus → **Origines JavaScript autorisées** → ajouter `https://kamfocus.com` (garder les autres). Les URI de redirection restent inchangées (l’application mobile et le repli en ont besoin).
2. Render → variable d’environnement `KAM_FOCUS_GOOGLE_CLIENT_ID` = l’ID client (public, `…apps.googleusercontent.com`), puis redéployer. Sans cette variable, le site garde la redirection Supabase (aucune régression).
3. Supabase → Authentication → Providers → Google : l’ID client doit être celui-là (déjà le cas). « Skip nonce checks » doit rester désactivé.

## Ce qui reste visible (sans offre payante)
- Application Android/iOS : la connexion Google passe par le navigateur et la redirection Supabase → l’écran Google y affiche encore supabase.co. Option gratuite : Google Auth Platform → Branding (nom « Kam Focus », domaine kamfocus.com, vérification de la marque) ; ou connexion Google native (ID client Android + nouvelle APK).
- Facebook (masqué) : redirection OAuth vers `…supabase.co/auth/v1/callback` (nom de l’appli Facebook affiché, pas le domaine).
- Trafic réseau interne (client Supabase → API, envoi de fichiers du fil par URL signée) : visible seulement dans les outils de développement.
