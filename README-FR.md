# Kam Focus — installation pas à pas

Kam Focus est une application de création (photos, vidéos, musique) avec des crédits : **1 crédit = 1 FCFA**. Ce guide suffit pour la faire tourner chez vous, sans compte chez l’ancien hébergeur.

Vous aurez besoin de trois choses extérieures, toutes gratuites au départ :

1. Un projet **Supabase** (comptes, base Postgres, fichiers).
2. Une clé **Google Gemini** (vidéos, transcription, texte).
3. Pour encaisser avec Moov Money, **votre numéro marchand**. Sans ce numéro, le reste de l’application fonctionne ; Moov utilise alors le numéro déjà prévu dans le code, ou vous pouvez le couper.

Les photos (création et retouche) passent par **Hugging Face** (Inference Providers). Sans le jeton `HF_TOKEN`, les photos sont simplement désactivées. Le serveur ne plante pas.

## 0. Ce que vous installez sur le téléphone (Termux)

Ouvrez Termux, puis :

```bash
pkg update
pkg install nodejs-lts git ffmpeg
node -v
```

Il faut **Node 20 ou plus**. `node -v` doit afficher `v20` ou `v22`.

Installez pnpm :

```bash
corepack enable
corepack prepare pnpm@9.12.0 --activate
```

Si `corepack` n’existe pas :

```bash
npm install -g pnpm@9.12.0
```

## 1. Récupérer le code

```bash
git clone <adresse-du-dépôt> kam-focus
cd kam-focus
pnpm install
```

Sur Termux, l’outil de compilation `esbuild` n’a pas de binaire pour Android. Si `pnpm install` s’arrête à cause de ça, recommencez sans les scripts natifs, puis construisez avec le repli WebAssembly (déjà prévu) :

```bash
pnpm install --ignore-scripts
pnpm build
```

Sur un ordinateur ou sur Render, `pnpm install` puis `pnpm build` utilisent le binaire normal. Le même script choisit tout seul.

## 2. Créer le projet Supabase

1. Allez sur [https://supabase.com](https://supabase.com) et créez un compte.
2. **New project**. Choisissez un mot de passe de base de données et **notez-le**. La région la plus proche convient.
3. Attendez que le projet soit prêt (une minute ou deux).
4. Ouvrez **SQL Editor** → **New query**.
5. Ouvrez le fichier `supabase/migrations/20261206120000_init.sql` de ce dépôt, copiez **tout** le texte, collez-le dans l’éditeur, puis **Run**.
6. Vous devez voir un succès. Les tables (comptes, crédits, vidéos, paiements) sont créées, les réglages par défaut sont posés, et un dossier privé `media` est prêt pour les fichiers. Personne ne peut lire ces tables depuis le navigateur : seul le serveur, avec le mot de passe de la base, y accède.
7. Ouvrez aussi `supabase/migrations/20261207180000_crypto_usdt.sql`, collez-le et lancez-le. Il ajoute les colonnes USDT (réseau, adresse, contrôle du TxID). Puis `20261207200000_receipt_auto_approve.sql` et `20261207220000_crypto_auto_approve.sql`. Si vous venez d’installer, lancez les fichiers du dossier `supabase/migrations` dans l’ordre des noms.

### Où prendre les clés

Toujours dans le projet Supabase :

- **Project Settings → API** (ou **API Keys**)
  - **Project URL** : elle ressemble à `https://abcdefghijklmnop.supabase.co`. C’est `EXPO_PUBLIC_SUPABASE_URL`.
  - **publishable** ou **anon** : c’est `EXPO_PUBLIC_SUPABASE_KEY`. Elle peut aller dans l’application.
  - **service_role** : c’est `SUPABASE_SERVICE_ROLE_KEY`. Elle reste **uniquement** sur le serveur. Ne la mettez pas dans l’application mobile et ne la commitez pas.
- **Project Settings → Database → Connection string → URI**
  - Choisissez le **pooler** (Session ou Transaction). L’adresse commence par `postgresql://`.
  - C’est `DATABASE_URL`. Remplacez `[YOUR-PASSWORD]` par le mot de passe noté à la création.

### Adresses de retour pour la connexion par e-mail

**Authentication → URL Configuration** :

- **Site URL** : l’adresse où les gens ouvrent le site, par exemple `https://kam-focus.onrender.com` ou, en local, `http://127.0.0.1:3000`.
- **Redirect URLs**, ajoutez :
  - `https://votre-domaine/auth/callback`
  - `http://127.0.0.1:3000/auth/callback` (si vous essayez en local)
  - `kamfocus://auth/callback` (application Android)

Le premier administrateur est l’adresse que vous mettrez dans `KAM_FOCUS_ADMIN_EMAILS`. Après une connexion Supabase confirmée, cette adresse reçoit le rôle admin. Il n’y a pas de mot de passe admin dans la base.

## 3. Remplir le fichier `.env`

Dans le dossier du projet :

```bash
cp .env.example .env
nano .env
```

Dans nano : les flèches se déplacent, vous tapez après le `=`, puis **Ctrl+O**, Entrée, **Ctrl+X**.

Remplissez au minimum :

| Variable | Où la trouver |
| --- | --- |
| `DATABASE_URL` | Supabase → Database → URI |
| `EXPO_PUBLIC_SUPABASE_URL` | Supabase → API → Project URL |
| `EXPO_PUBLIC_SUPABASE_KEY` | clé publishable ou anon |
| `SUPABASE_SERVICE_ROLE_KEY` | clé service_role (serveur seulement) |
| `KAM_FOCUS_SESSION_JWT_SECRET` | un secret long, voir plus bas |
| `KAM_FOCUS_PHONE_INDEX_SECRET` | un **autre** secret long |
| `JWT_SECRET` | un troisième secret |
| `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) |
| `EXPO_PUBLIC_APP_URL` | l’adresse publique du site, sans chemin à la fin |
| `KAM_FOCUS_PUBLIC_ORIGIN` | la même adresse |
| `KAM_FOCUS_ADMIN_EMAILS` | votre e-mail admin |

Pour fabriquer un secret (répétez trois fois, gardez trois résultats différents) :

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Chaque secret de session doit faire **au moins 32 caractères**. Les deux premiers ne doivent pas être identiques.

Optionnel :

- `HF_TOKEN` — photos (jeton Hugging Face avec la permission « Inference Providers »; `HUGGINGFACE_API_KEY` est accepté comme alias). Facultatifs : `HF_IMAGE_MODEL` (défaut `black-forest-labs/FLUX.1-schnell`), `HF_IMAGE_EDIT_MODEL` (défaut `black-forest-labs/FLUX.1-Kontext-dev`), `HF_IMAGE_PROVIDER` (`hf-inference` ou `fal-ai`). Sans jeton, les photos affichent que le service est désactivé.
- `KAM_FOCUS_MOOV_RECIPIENT` — **votre** numéro Moov marchand. Obligatoire. Sans lui, Moov est masqué. Ne laissez pas le numéro de quelqu’un d’autre : l’argent irait chez cette personne. `KAM_FOCUS_MOOV_ENABLED=false` coupe Moov.
- `KAM_FOCUS_USDT_TRC20_ADDRESS` et `KAM_FOCUS_USDT_BEP20_ADDRESS` — adresses de réception USDT (Binance ou OKX, réseau TRON ou BNB Smart Chain). `KAM_FOCUS_BINANCE_PAY_ID` est optionnel. Sans aucune de ces trois valeurs, le paiement crypto est masqué.
- `KAM_FOCUS_USDT_FCFA_RATE` — combien de FCFA (donc de crédits) pour 1 USDT. Vide = 606.
- `KAM_FOCUS_CRYPTO_AUTO_APPROVE` — vide = un TxID USDT TRC20 ou BEP20 confirmé (bon contrat, bon destinataire, montant suffisant, assez de confirmations, pas trop ancien, jamais déjà utilisé) ajoute les crédits tout de suite, dans la même limite quotidienne que les reçus. `false` laisse le TxID dans la file Admin. Binance Pay reste toujours manuel. Si les confirmations manquent, le serveur réessaie pendant 2 heures, puis la demande passe à l’Admin. Si l’explorateur est injoignable, la demande reste pour l’Admin avec la raison. L’Admin peut annuler un crédit automatique.
- `KAM_FOCUS_CRYPTO_AUTO_VERIFY=true` — utile seulement si l’approbation automatique est sur `false` : le TxID est quand même lu sur Tronscan ou un nœud public BSC, et le résultat est montré à l’Admin, sans crédit. Ne mettez jamais une clé privée ni une phrase de récupération dans ce fichier.
- `KAM_FOCUS_VIDEO_RESOLUTION=720p` — force le 720p. Par défaut la vidéo est en **360p** ; si Google refuse le 360p, elle est retentée une fois en 360p (ou en 720p seulement si `KAM_FOCUS_ALLOW_720P_FALLBACK=true`). Les clips durent **8 à 15 secondes**.
- `NOTIFICATION_WEBHOOK_URL` — une adresse qui reçoit un JSON `{ "title", "content" }` quand un quota IA est atteint. Sans elle, la même alerte est écrite dans le journal du serveur.
- `EXPO_PUBLIC_API_BASE_URL` — l’adresse de l’API pour une application Android compilée. Le site web utilise automatiquement son propre domaine.

Le fichier `.env.example` explique chaque ligne. Ne commitez jamais `.env`.

## 4. Lancer en local (Termux ou ordinateur)

```bash
pnpm build
PORT=3000 NODE_ENV=development node dist/index.mjs
```

Le terminal affiche le port, puis **une ligne par fonction** : activée, ou désactivée avec le nom exact de la variable qui manque. Ouvrez dans le navigateur :

`http://127.0.0.1:3000/api/health`

Vous obtenez un JSON. `ok: true` veut dire que le processus tourne. `features` dit ce qui est vraiment utilisable. Exemple si Gemini n’est pas rempli : `gemini.enabled` est `false` et `reason` contient `GEMINI_API_KEY`.

Pour voir aussi les pages web, dans un second terminal :

```bash
pnpm web:build
NODE_ENV=production node dist/index.mjs
```

En développement, l’interface peut aussi être lancée avec `pnpm dev` (Metro + serveur). Sur Termux, préférez `pnpm build` puis `node dist/index.mjs` : le mode développement utilise `tsx`, qui dépend du binaire esbuild et échoue souvent sur Android.

ffmpeg doit être installé pour assembler les longues vidéos (`pkg install ffmpeg`). Sinon la génération vidéo s’arrête avec une erreur claire au moment de l’assemblage.

## 5. Docker

À la racine du projet, avec le fichier `.env` déjà rempli :

```bash
docker build -t kam-focus .
docker run --env-file .env -p 3000:3000 kam-focus
```

L’image contient Node et ffmpeg. Elle ne copie pas votre `.env` dans l’image : les secrets arrivent au `docker run`.

Le détail pour un téléphone Android, y compris GitHub et le sommeil de l’offre gratuite, est dans [DEPLOIEMENT-RENDER.md](DEPLOIEMENT-RENDER.md).

## 6. Render (offre gratuite)

1. Poussez ce dépôt sur GitHub ou Origin.
2. Sur [https://render.com](https://render.com), **New → Blueprint** et choisissez le dépôt. Le fichier `render.yaml` décrit le service Docker.
3. Render demande les variables marquées secrètes. Copiez les mêmes valeurs que dans `.env`.
4. `EXPO_PUBLIC_APP_URL` et `KAM_FOCUS_PUBLIC_ORIGIN` doivent être l’adresse Render, par exemple `https://kam-focus.onrender.com` (sans slash à la fin).
5. Ajoutez cette adresse dans Supabase → Authentication → URL Configuration, avec `/auth/callback`.
6. Le contrôle de santé est `/api/health`. Le premier démarrage peut prendre plusieurs minutes (compilation des pages).

L’offre gratuite s’endort après un moment d’inactivité. Le premier appel suivant est lent, puis le service répond.

## 7. Vérifier que tout est branché

| Besoin | Variable | Si elle manque |
| --- | --- | --- |
| Comptes, crédits, projets | `DATABASE_URL` | le serveur tourne, ces écrans expliquent que Postgres n’est pas joignable |
| Connexion e-mail | `EXPO_PUBLIC_SUPABASE_URL` et `EXPO_PUBLIC_SUPABASE_KEY` | message qui cite ces noms |
| Fichiers (vidéos, photos, reçus) | `SUPABASE_SERVICE_ROLE_KEY` | l’enregistrement des médias est refusé, le reste répond |
| Sessions | `KAM_FOCUS_SESSION_JWT_SECRET` et `KAM_FOCUS_PHONE_INDEX_SECRET` | la connexion indique que les deux secrets manquent ou sont trop courts |
| Vidéo, texte, transcription | `GEMINI_API_KEY` | erreur explicite, pas une page blanche |
| Photos | `HF_TOKEN` | photos désactivées |
| Moov | `KAM_FOCUS_MOOV_RECIPIENT` | masqué tant que votre numéro Moov n’est pas écrit ici |
| Crypto USDT | `KAM_FOCUS_USDT_TRC20_ADDRESS` ou `KAM_FOCUS_USDT_BEP20_ADDRESS` ou `KAM_FOCUS_BINANCE_PAY_ID` | masqué, et `/api/health` explique pourquoi |
| Crédit USDT automatique | une adresse TRC20 ou BEP20, et pas `KAM_FOCUS_CRYPTO_AUTO_APPROVE=false` | file Admin ; Binance Pay reste manuel même si l’adresse existe |
| Alertes hors journaux | `NOTIFICATION_WEBHOOK_URL` | les alertes restent dans les logs |

Une ancienne erreur du type « server failed to start » sans raison, ou « service de connexion temporairement indisponible » sans dire quoi, est remplacée par le nom de la variable.

## 8. Commandes utiles

```bash
pnpm check          # TypeScript
pnpm test           # tests (aucune génération Gemini payante)
pnpm build          # serveur → dist/index.mjs
pnpm web:build      # pages → web-dist
pnpm start          # production, après les deux builds
```

Le schéma Drizzle est dans `drizzle/schema.ts` (Postgres). Le SQL à coller dans Supabase est `supabase/migrations/20261206120000_init.sql`. `pnpm db:push` peut aussi pousser le schéma si `DATABASE_URL` est défini ; le fichier SQL reste le chemin le plus simple.

## Fonctionnalité : suggestion « Créez des photos gratuitement »
À chaque ouverture de l’application, les membres connectés voient une suggestion « Créez des photos gratuitement » avec un bouton « Essayer » (générateur de photos) et « Plus tard ». Une deuxième ligne précise : « Les vidéos et la musique utilisent des crédits, qui servent à faire fonctionner nos serveurs. » Elle s’affiche une seule fois par ouverture, jamais sur la connexion, l’Admin ou par-dessus les règles d’accueil. Détails : [docs/suggestion-photos.md](docs/suggestion-photos.md).
