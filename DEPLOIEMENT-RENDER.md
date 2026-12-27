# Mettre Kam Focus en ligne avec un téléphone Android

Ce guide sert à faire tourner Kam Focus pour vos utilisateurs **même quand votre téléphone est éteint**. Le site et le serveur restent chez [Render](https://render.com). La base et les fichiers restent chez [Supabase](https://supabase.com).

Vous n’avez pas besoin d’un ordinateur. Vous utilisez **Chrome** et **Termux**.

Le site web ouvert dans Chrome suffit pour vos utilisateurs. Une application APK n’est pas obligatoire. La fin du guide dit comment une APK, plus tard, pointe vers cette adresse.

## Ce que vous allez obtenir

- Une adresse du type `https://kam-focus.onrender.com`.
- Les comptes, les crédits, les photos, les vidéos et les reçus Moov/Airtel.
- ffmpeg déjà dans l’image, pour assembler les longues vidéos.
- Le contrôle de santé : `https://votre-adresse.onrender.com/api/health`.

L’offre **gratuite** de Render **s’endort** quand personne ne l’utilise. Le premier visiteur attend alors une minute. Pour que le service reste éveillé en permanence, prenez une instance payante. Les prix changent : regardez la page officielle [https://render.com/pricing](https://render.com/pricing). Ce guide n’invente pas de tarif.

## 1. Supabase

Suivez `README-FR.md` jusqu’à la base et les clés.

Dans l’éditeur SQL, lancez **dans l’ordre** tous les fichiers du dossier `supabase/migrations` :

1. `20261206120000_init.sql`
2. `20261207180000_crypto_usdt.sql`
3. `20261207200000_receipt_auto_approve.sql`
4. `20261207220000_crypto_auto_approve.sql`

Notez :

- l’URL du projet (`https://xxxx.supabase.co`)
- la clé publishable ou anon
- la clé **service_role** (elle reste sur le serveur)
- l’URI Postgres (`postgresql://…`)

## 2. Un compte GitHub

1. Dans Chrome, ouvrez [https://github.com](https://github.com) et créez un compte.
2. Bouton **+** → **New repository**.
3. Nom : `kam-focus`. Cochez **Private**. Ne cochez pas « Add a README ».
4. Créez le dépôt. Gardez la page ouverte : vous verrez une adresse `https://github.com/VOTRE-NOM/kam-focus.git`.

## 3. Envoyer le code depuis Termux

Le zip `kam-focus-sans-manus.zip` est déjà sur le téléphone, ou vous le copiez dans le dossier Téléchargements.

```bash
pkg update
pkg install git unzip
cd ~
unzip -o /sdcard/Download/kam-focus-sans-manus.zip -d kam-focus
cd kam-focus
git init
git add .
git commit -m "Kam Focus"
```

Git demande un nom la première fois :

```bash
git config --global user.email "vous@example.com"
git config --global user.name "Votre nom"
```

Reliez le dépôt GitHub (remplacez l’adresse par la vôtre) :

```bash
git branch -M main
git remote add origin https://github.com/VOTRE-NOM/kam-focus.git
git push -u origin main
```

GitHub ne veut pas votre mot de passe de compte. Il veut un **jeton** :

1. Dans Chrome : GitHub → photo de profil → **Settings** → tout en bas **Developer settings** → **Personal access tokens** → **Tokens (classic)** → **Generate new token**.
2. Cochez la case **repo**. Générez. **Copiez le jeton** tout de suite.
3. Revenez dans Termux. Quand `git push` demande le mot de passe, **collez le jeton**.

Le code est alors sur GitHub. Render pourra le lire.

## 4. Render

1. Ouvrez [https://render.com](https://render.com) et inscrivez-vous **avec GitHub** (bouton GitHub). Autorisez l’accès au dépôt `kam-focus`.
2. **New** → **Blueprint**.
3. Choisissez le dépôt `kam-focus`. Render lit le fichier `render.yaml`.
4. Il crée un service Docker nommé `kam-focus`. L’image installe ffmpeg, construit les pages et le serveur, et vérifie `/api/health`.
5. Render affiche une liste de variables secrètes. Remplissez-les avec les valeurs de votre fichier `.env` (voir la liste plus bas). Vous pouvez laisser vides celles que vous n’utilisez pas.
6. Lancez le déploiement. La première fois dure plusieurs minutes. Termux peut être fermé : Render travaille chez lui.

Quand c’est vert, Render montre une adresse, par exemple `https://kam-focus.onrender.com`.

## 5. Dire au site quelle est son adresse

Dans Render → le service → **Environment**, mettez exactement l’adresse affichée, **sans slash à la fin** :

- `EXPO_PUBLIC_APP_URL` = `https://kam-focus.onrender.com`
- `KAM_FOCUS_PUBLIC_ORIGIN` = `https://kam-focus.onrender.com`
- `EXPO_PUBLIC_API_BASE_URL` = la même adresse (utile plus tard pour une APK)

Puis **Manual Deploy** → **Deploy latest commit**, pour que l’image soit reconstruite avec ces adresses.

Dans Supabase → **Authentication** → **URL Configuration** :

- Site URL : `https://kam-focus.onrender.com`
- Redirect URLs : `https://kam-focus.onrender.com/auth/callback` et `kamfocus://auth/callback`

## 6. Vérifier

Dans Chrome, ouvrez :

`https://kam-focus.onrender.com/api/health`

Vous devez voir `"ok": true` et la liste `features`. Chaque ligne dit ce qui est activé. Par exemple, sans numéro Moov, Moov est désactivé et le texte cite `KAM_FOCUS_MOOV_RECIPIENT`.

Ensuite ouvrez `https://kam-focus.onrender.com`. C’est l’application. Vos utilisateurs peuvent l’utiliser dans Chrome, même si votre téléphone est éteint.

Le traitement des vidéos tourne **dans le même service** (ne mettez pas `KAM_FOCUS_MEDIA_WORKER_ENABLED` à `false`). ffmpeg est déjà installé dans l’image.

## 7. Variables à remplir

| Variable | Où la prendre |
| --- | --- |
| `DATABASE_URL` | Supabase → Database → URI Postgres |
| `EXPO_PUBLIC_SUPABASE_URL` | Supabase → API → URL du projet |
| `EXPO_PUBLIC_SUPABASE_KEY` | clé publishable ou anon |
| `SUPABASE_SERVICE_ROLE_KEY` | clé service_role, serveur seulement |
| `KAM_FOCUS_SESSION_JWT_SECRET` | un long secret, différent du suivant |
| `KAM_FOCUS_PHONE_INDEX_SECRET` | un autre long secret |
| `JWT_SECRET` | un troisième secret |
| `GEMINI_API_KEY` | Google AI Studio. Sans elle, pas de vidéo ni de lecture de reçu. Pour la musique, Lyria 4 (`lyria-4`) exige l’offre **payante** Gemini (0,10 $ par requête). Sans clé, l’arabe et les références restent sur Mureka |
| `MUREKA_API_KEY` | Plateforme Mureka. Sert au remix de secours et à extraire l’instrumental exact d’une chanson complète (`/v1/song/stem`) avant Lyria 4 |
| `HF_TOKEN` | photos (Hugging Face). Vide = photos désactivées. Facultatifs : `HF_IMAGE_MODEL`, `HF_IMAGE_EDIT_MODEL`, `HF_IMAGE_PROVIDER` |
| `KAM_FOCUS_ADMIN_EMAILS` | votre e-mail admin |
| `KAM_FOCUS_MOOV_RECIPIENT` | **votre** numéro Moov |
| `KAM_FOCUS_AIRTEL_RECIPIENT` | votre numéro Airtel, ou vide pour `66698848` |
| `KAM_FOCUS_AIRTEL_AUTO_APPROVE` | vide = oui si Gemini est rempli. `false` = file Admin |
| `KAM_FOCUS_MOOV_AUTO_APPROVE` | pareil pour Moov |
| `KAM_FOCUS_AUTO_APPROVE_DAILY_CAP` | vide = 5 crédits automatiques par compte et par jour (reçus et USDT ensemble) |
| `KAM_FOCUS_USDT_TRC20_ADDRESS` | adresse USDT TRON, si vous voulez la crypto |
| `KAM_FOCUS_USDT_BEP20_ADDRESS` | adresse USDT BNB Smart Chain |
| `KAM_FOCUS_BINANCE_PAY_ID` | optionnel |
| `KAM_FOCUS_USDT_FCFA_RATE` | vide = 606 FCFA pour 1 USDT |
| `KAM_FOCUS_CRYPTO_AUTO_APPROVE` | vide = crédit immédiat TRC20/BEP20. `false` = file Admin. Binance Pay reste manuel |
| `KAM_FOCUS_CRYPTO_AUTO_VERIFY` | `true` seulement si l’approbation auto est sur `false` et que vous voulez quand même le contrôle public du TxID |
| `EXPO_PUBLIC_APP_URL` | l’adresse Render |
| `KAM_FOCUS_PUBLIC_ORIGIN` | la même |
| `EXPO_PUBLIC_API_BASE_URL` | la même |

Ne mettez **jamais** une clé privée crypto ni une phrase de récupération.

## 8. Crédits automatiques

Si `GEMINI_API_KEY` est rempli et que vous n’avez pas écrit `false` dans les variables d’approbation :

- Airtel : l’utilisateur envoie la capture du reçu, comme aujourd’hui.
- Moov : l’utilisateur peut aussi envoyer la capture du reçu.
- Si le numéro marchand, le montant (au moins celui demandé), la référence et la date sont nets, et que cette référence n’a jamais servi, les crédits sont ajoutés tout de suite.
- Sinon la demande reste pour vous dans l’écran Admin, avec la raison.
- Vous pouvez **Annuler le crédit automatique** si le reçu était faux, tant que le solde du compte le permet.
- Au-delà de la limite du jour, le reçu va dans la file Admin.

USDT sur TRC20 ou BEP20 se crédite tout seul si l’adresse est remplie et que vous n’avez pas écrit `KAM_FOCUS_CRYPTO_AUTO_APPROVE=false` :

- Le TxID doit être l’USDT officiel, vers votre adresse, pour au moins le montant demandé (un tout petit écart est accepté), avec assez de confirmations, et il ne doit pas dater de plus de 2 heures avant la demande.
- Un TxID déjà utilisé ne crédite pas une seconde fois.
- Ce crédit compte dans la même limite du jour que les reçus Airtel et Moov.
- Si les confirmations manquent encore, l’utilisateur voit « confirmations en cours » et le serveur réessaie pendant 2 heures, puis la demande passe dans votre file.
- Si l’explorateur ne répond pas, ou si un contrôle échoue, la demande reste pour vous avec la raison.
- Vous pouvez **Annuler le crédit automatique**.
- Binance Pay ne se vérifie pas sur une chaîne publique. Il reste manuel, et l’écran le dit.

## 9. L’offre gratuite s’endort

Sans visite, Render éteint le service gratuit. La visite suivante le rallume, avec une attente. Une vidéo en cours peut devoir réessayer après le réveil.

Pour un service qui ne dort pas, changez le plan du service vers une offre payante. Comparez les offres ici : [https://render.com/pricing](https://render.com/pricing).

## 10. Et l’application Android (APK) ?

Le site dans Chrome parle déjà au serveur Render : pas besoin d’APK pour commencer.

Une APK est un fichier installé. Elle ne devine pas l’adresse Render. Il faut la **fabriquer** avec `EXPO_PUBLIC_API_BASE_URL` égal à `https://kam-focus.onrender.com`. Cette fabrication se fait avec un compte Expo (ordinateur ou service de build), pas dans le navigateur du téléphone. Tant que vous n’avez qu’un téléphone, donnez à vos utilisateurs le lien du site.
