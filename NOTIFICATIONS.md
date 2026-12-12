# Notifications Kam Focus

## Ce qui est envoyé

| Événement | Destinataire | Titre |
| --- | --- | --- |
| Paiement Airtel / Moov / USDT lancé | utilisateur + Admins | « Paiement lancé » / « Nouveau paiement lancé » |
| Preuve (reçu, référence, TxID) envoyée et pas encore créditée | Admins | « Preuve de paiement à vérifier » |
| Crédit accordé (automatique ou par l’Admin) ou bonus Admin | utilisateur + Admins | « Crédit reçu : X crédits » / « Crédit accordé » |
| Paiement refusé par l’Admin | utilisateur | « Paiement refusé » |
| Génération lancée (photo, vidéo, musique) | utilisateur | « Génération lancée » |
| Génération terminée | utilisateur | « Votre résultat est prêt » |
| Génération en échec (avec crédits remboursés) | utilisateur | « La génération a échoué » |
| Nouvelle publication sur le fil | tous les comptes sauf l’auteur, au plus 1 par `KAM_FOCUS_FEED_NOTIFY_MINUTES` (180 min par défaut) | « Nouvelle publication sur le fil » |
| Alertes système (quota IA, etc.) | Admins | titre de l’alerte |

Chaque événement est enregistré une seule fois par compte (clé de déduplication). Les envois ne bloquent jamais un paiement, une génération ou une publication.

Admins = comptes avec le rôle `admin` ou dont l’email est dans `KAM_FOCUS_ADMIN_EMAILS`. `NOTIFICATION_WEBHOOK_URL` reste facultatif (copie des alertes Admin vers un webhook).

## Stockage

Tables `notifications` et `push_tokens` (migration `supabase/migrations/20261208190000_notifications.sql`). RLS actif sans policy, comme les autres tables.

## Push sur téléphone (Expo)

- Le serveur envoie via `https://exp.host/--/api/v2/push/send`. Aucun secret requis. `EXPO_ACCESS_TOKEN` seulement si la « sécurité push renforcée » est activée dans Expo.
- L’app demande la permission après la connexion et envoie son jeton Expo au serveur.
- **Android (APK)** : il faut configurer Firebase Cloud Messaging dans EAS une fois :
  1. Créer un projet Firebase, ajouter l’app Android `app.kamfocus.mobile`, télécharger `google-services.json`.
  2. Dans Firebase → Paramètres → Comptes de service, générer une clé privée (JSON).
  3. `eas credentials` → Android → Google Service Account → « Push Notifications (FCM V1) » → importer ce JSON.
  4. Ajouter `google-services.json` au projet (`android.googleServicesFile` dans `app.config.ts`) et reconstruire l’APK (`eas build -p android --profile preview`).
- Sans FCM, ou dans le navigateur, la liste des notifications dans l’app (cloche en haut des écrans) fonctionne quand même.

## Push hors de l’application sur le site (Web Push)

- kamfocus.com envoie aussi chaque notification par **Web Push (VAPID)** : elle s’affiche sur le téléphone ou l’ordinateur même quand l’onglet ou le navigateur est fermé (Chrome, Edge, Firefox, Samsung Internet sur Android et ordinateur ; Safari iOS 16.4+ seulement quand le site est ajouté à l’écran d’accueil).
- Profil > Notifications : interrupteur « Activer sur ce navigateur » et bouton « Tester une notification » (1 test toutes les 20 s).
- Service worker : `public/sw.js` (servi sur /sw.js sans cache, portée /) ; manifeste PWA : `public/manifest.json`.
- Serveur : `server/services/web-push.ts` (chiffrement aes128gcm RFC 8291 + JWT VAPID RFC 8292, sans dépendance) et `server/services/push-notifications.ts`. Les abonnements expirés (HTTP 404/410) sont supprimés ; après 5 échecs de suite l’abonnement est désactivé.
- Table `push_subscriptions` (migration `supabase/migrations/20261212230000_push_subscriptions.sql`, RLS actif sans policy).
- Variables Render : `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (la clé privée ne doit jamais être publiée). Sans elles, le Web Push est simplement désactivé. Clé publique : GET /api/push/public-key.
