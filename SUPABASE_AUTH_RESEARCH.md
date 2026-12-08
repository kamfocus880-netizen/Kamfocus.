# Notes d’intégration Supabase Auth — Kam Focus

Date : 14 novembre 2026. Aucun credential n’est conservé dans ce document.

## Projet

Le connecteur Supabase activé à la demande de l’utilisateur liste un seul projet : « kamfocus880@gmail.com's Project », référence `uobhydbjafycccreplkr`, région `eu-west-1`, URL API publique `https://uobhydbjafycccreplkr.supabase.co`. La restauration a été explicitement approuvée par l’utilisateur; le 14 novembre, l’état `ACTIVE_HEALTHY` a été confirmé.

L’interface d’authentification a été réglée dans le Dashboard. Les URL autorisées et le modèle Magic Link sont consignés dans la section de vérifications ci-dessous; le SMTP personnalisé est maintenant activé et enregistré, mais aucun courriel n’a été testé.

## Documentation officielle consultée

- Passwordless email sign-in et Magic Links : https://supabase.com/docs/guides/auth/auth-email-passwordless
  - `supabase.auth.signInWithOtp({ email, options: { emailRedirectTo } })` envoie un Magic Link par défaut lorsque le modèle utilise `{{ .ConfirmationURL }}`.
  - Les redirections doivent être autorisées dans URL Configuration. Le flux PKCE est compatible avec le courriel; la documentation React Native utilise `makeRedirectUri()` et renvoie vers le guide de deep-linking natif.
  - Un utilisateur peut être créé à la première demande si `shouldCreateUser` n’est pas désactivé.
- Modèles de courriel : https://supabase.com/docs/guides/auth/auth-email-templates
  - `{{ .ConfirmationURL }}` contient l’URL de validation avec la destination autorisée; `{{ .Token }}` est un OTP à six chiffres si l’app choisit explicitement le mode OTP plutôt que le lien.
  - La configuration d’un modèle n’est pas nécessaire si le modèle Magic Link par défaut conserve `{{ .ConfirmationURL }}` et la destination du client.
- Référence JavaScript `signInWithOtp` : https://supabase.com/docs/reference/javascript/auth-signinwithotp
  - Le magic link est à usage unique; la redirection `emailRedirectTo` doit être permise par le projet.

## Décisions sécuritaires

- L’utilisateur a demandé le lien par courriel et a autorisé la restauration du projet. L’administration est l’adresse confirmée `kamfocus880@gmail.com`, décidée par le serveur après validation de l’utilisateur Supabase; ne pas se fier à `user_metadata` ou à une donnée client.
- Le téléphone WhatsApp est facultatif et, s’il est vérifié, doit être rattaché à l’utilisateur déjà connecté par courriel sans créer de compte ou changer de rôle.
- N’employer qu’une clé publique/publishable ou anon et l’URL du projet dans le client. Ne jamais demander ni exposer `service_role`.
- Les comptes, projets, soldes et historiques MySQL restent conservés. Ne pas supprimer les anciennes sessions/données avant une migration explicitement examinée; rejeter les modes local/invité/anciens jetons lors de la nouvelle publication.

## Vérifications du 14 novembre 2026

- Authentification Web et Android : la méthode courriel/magic link est activée; `mailer_autoconfirm` reste à `false` et l’inscription reste autorisée, de sorte que l’utilisateur doit ouvrir le lien pour entrer.
- URL Configuration enregistrée : Site URL `l’adresse publique de l’application`; redirections autorisées `l’adresse publique de l’application` et `kamfocus://auth/callback`.
- La page SMTP Supabase indique maintenant que « Enable custom SMTP » est activé; expéditeur et utilisateur `kamfocus880@gmail.com`, nom « Kam Focus », hôte `smtp.gmail.com`, port `587`, mot de passe déjà enregistré et masqué. La valeur n’a pas été lue ou modifiée. Voir la section d’état SMTP ci-dessous. Références officielles : https://supabase.com/docs/guides/auth/auth-smtp et https://supabase.com/docs/guides/auth/rate-limits.
- Le flux de lien magique et ses retours sont documentés ici : https://supabase.com/docs/guides/auth/auth-email-passwordless. Aucun courriel de connexion n’a été envoyé pendant cette configuration.
- Lors de la vérification finale, Google affiche la validation en deux étapes active et la page des mots de passe d’application est accessible. Deux entrées existaient; leurs valeurs n’ont pas été lues, modifiées ou révoquées. Aucun courriel de connexion n’a été envoyé pendant cette configuration.

## Gmail — état après configuration autorisée (14 novembre)

La validation en deux étapes, initialement désactivée, est maintenant active après autorisation du propriétaire. La documentation officielle confirme qu’elle est requise pour créer un mot de passe d’application : https://support.google.com/accounts/answer/185833?hl=fr. Ne jamais récupérer ou demander le mot de passe principal Google.

Les paramètres Gmail officiels sont `smtp.gmail.com`, port 587 avec STARTTLS ou 465 avec TLS implicite : https://developers.google.com/workspace/gmail/imap/imap-smtp. Supabase montre le nom et l’adresse d’expéditeur corrects, l’identifiant Gmail, le port 587 et un mot de passe enregistré/masqué. Il n’est pas possible de vérifier visuellement que le secret enregistré correspond à une entrée Google précise; aucun test de connexion ni envoi réel n’est déclaré réussi.

## Mise à jour après confirmation utilisateur

Après l’approbation, Google affiche la validation en deux étapes active et la page des mots de passe d’application accessible; deux entrées y existaient déjà. Leurs valeurs n’ont pas été récupérées, modifiées ou révoquées. Le formulaire Supabase a ensuite confirmé les paramètres SMTP actifs et un mot de passe enregistré/masqué. Aucune entrée supplémentaire n’a été créée pendant cette vérification.

Source de la règle préalable et des restrictions : https://support.google.com/accounts/answer/185833?hl=fr. Paramètres SMTP officiels : `smtp.gmail.com`, port 587 STARTTLS ou 465 TLS implicite : https://developers.google.com/workspace/gmail/imap/imap-smtp.

## État SMTP Supabase vérifié le 14 novembre

La page Supabase du projet Kam Focus a terminé son chargement. Le réglage « Enable custom SMTP » est activé. Les champs visibles sont l’expéditeur kamfocus880@gmail.com, le nom Kam Focus, l’hôte `smtp.gmail.com`, le port `587` et le nom d’utilisateur kamfocus880@gmail.com. Le formulaire indique qu’un mot de passe est déjà enregistré et masqué; sa valeur n’a pas été lue ni modifiée. Le bouton « Save changes » était désactivé, ce qui indique qu’aucune modification ne reste à enregistrer. Google affichait la validation en deux étapes active et au moins une entrée d’application « Kam focus »; les entrées existantes n’ont pas été révoquées.

Aucun courriel de test n’a été envoyé et la livraison effective d’un lien de connexion n’est pas vérifiée. Supabase signale que Gmail personnel peut avoir une délivrabilité moindre qu’un service transactionnel. Les sources officielles des paramètres et de la règle Google sont celles citées ci-dessus.


## Migration du lien vers code OTP et mot de passe — 15 novembre 2026

Documentation Supabase consultée : https://supabase.com/docs/guides/auth/auth-email-templates. `{{ .Token }}` représente un OTP de six chiffres utilisé à la place de `{{ .ConfirmationURL }}`; la validation côté client se fait par `supabase.auth.verifyOtp({ email, token, type: "email" })`. Le guide rappelle également que les systèmes de protection des boîtes peuvent pré-ouvrir les liens, ce qui peut consommer un lien unique; un code évite ce cas précis mais ne répare pas la délivrabilité SMTP.

Lecture du tableau de bord le 15 novembre, sans écriture : le modèle « Magic link or OTP » contient encore le sujet par défaut « Your sign-in link » et `{{ .ConfirmationURL }}`. Aucun changement de modèle n’a été sauvegardé, aucun courriel réel n’a été demandé ou consulté. Supabase Gmail SMTP reste enregistré, secret masqué; l’utilisateur signale un message tardif et un autre absent.

Le client 1.1.0 préparé comprend connexion e-mail/mot de passe, code pour création et récupération, définition du mot de passe après confirmation, délai de renvoi, session métier uniquement après vérification serveur et conservation du callback PKCE pour les anciens liens déjà émis. Ne pas remplacer le modèle par `{{ .Token }}` avant que le Web soit publié et qu’un APK compatible soit disponible : une ancienne app sans champ code ne pourrait pas terminer le nouveau parcours. L’envoi Gmail réel et la récupération des anciennes données de profils non liés restent non vérifiés; ces anciennes lignes sont préservées, sans fusion automatique sans preuve des deux comptes.


## État final après autorisation utilisateur — 15 novembre 2026

- Publication Web réussie : checkpoint `9852b847dcf1612a90039a21f54815408736e11f`, domaine `l’adresse publique de l’application`. Les routes `/`, `/login` et `/auth/callback` répondent HTTP 200 en lecture seule.
- APK Dashboard construit depuis la nouvelle source; le manifeste réel est package `app.kamfocus.mobile`, versionName `1.0.10`, versionCode `10010`. Le source `app.config.ts` reste `1.1.0`/15; le Dashboard a appliqué sa propre version. Le bundle APK contient les écrans code e-mail, création de mot de passe et récupération. Fichier local remis : `/home/ubuntu/Downloads/KamFocus-1.0.10.apk` (67 MiB), SHA-256 `01a67fb9a564b5607530a06cbb97c74906b07208b73ba9c9abd68cd84c2c4cb6`. L’installation sur un téléphone n’a pas été testée.
- Dans Supabase, le sujet/corps de « Magic link or OTP » puis de « Reset password » ont été remplacés par des modèles français contenant `{{ .Token }}` et aucun lien de confirmation; les deux modèles ont été rechargés après sauvegarde pour confirmer la persistance. Le client demande un OTP de six chiffres, utilise `verifyOtp` type `email`, puis laisse définir un mot de passe. Aucun courriel de test, aucun compte utilisateur réel et aucune connexion réelle n’ont été créés pendant ce déploiement.
- SMTP Gmail demeure configuré et masqué; aucune modification ni lecture du mot de passe SMTP. Les retards ou absences signalés ne sont pas résolus par l’OTP en soi. Les comptes/projets/crédits en base n’ont pas été supprimés; les anciens profils non liés ne sont pas fusionnés automatiquement sans preuve d’identité.
