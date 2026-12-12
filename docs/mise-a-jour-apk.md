# Mise à jour de l’APK Android dans l’application

- **Écran « Mise à jour disponible »** (`components/apk-update-modal.tsx`, monté dans `app/_layout.tsx`) : uniquement dans l’APK Android. Au démarrage puis à chaque retour dans l’application (au plus toutes les 5 min), l’app lit `https://kamfocus.com/api/app-version` et compare avec la version installée (`versionCode` d’abord, sinon `1.0.x`). Icône HD, badge `v1.0.24 → v1.0.25`, nouveautés, bouton **Mettre à jour maintenant** (ouvre `/kamfocus.apk`) et **Plus tard** (6 h) seulement si la mise à jour n’est pas obligatoire.
- **API publique** `GET /api/app-version` (`Cache-Control: no-store`) : ligne `app_settings.android_app_release` (JSON `AppUpdateInfo`), sinon la version embarquée dans le serveur (`shared/app-update.ts`, actuellement 1.0.24 / 10024). La valeur la plus récente gagne.
- **Admin › Outils › « Mise à jour APK & notification globale »** (`components/admin-dashboard/app-update.tsx`) : version, build (`versionCode`), nouveautés, interrupteur « Obligatoire », puis **Publier et notifier tous les utilisateurs** → `admin.publishAppUpdate` enregistre la version et appelle `sendPushToAllUsers` (Web Push + jetons Expo de l’APK, lots parallèles, abonnements expirés supprimés). Le résultat affiche envoyés / échecs / expirés.

## Publier une nouvelle version
1. Augmenter `version` et `android.versionCode` dans `app.config.ts` (et `CURRENT_APP_VERSION*` dans `shared/app-update.ts`).
2. Construire l’APK (EAS, profil `preview`) et remplacer `kamfocus.apk.part1` / `kamfocus.apk.part2` dans le bucket public `downloads` (Supabase uobhydbjafycccreplkr).
3. Seulement ensuite : Admin › Outils › Publier et notifier.

Les APK antérieurs à 1.0.24 n’ont pas cet écran : leurs utilisateurs reçoivent la notification push et doivent installer 1.0.24 une fois.
