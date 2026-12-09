# Sécurité de Kam Focus

Dernière revue : 10 décembre 2026.

## Serveur (Express + tRPC, `server/_core/`)

| Protection | Où |
| --- | --- |
| En-têtes : HSTS (1 an), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `Referrer-Policy`, `Permissions-Policy`, COOP, `x-powered-by` retiré | `security.ts` → `createSecurityHeaders` |
| CSP : scripts limités à `'self'` + empreintes sha256 des scripts inline de l’export Expo (calculées au démarrage depuis `web-dist`), pas de `unsafe-eval`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'` | `buildContentSecurityPolicy`, `collectInlineScriptHashes` |
| CORS : seulement l’origine publiée (`KAM_FOCUS_PUBLIC_ORIGIN`, https://kamfocus.com), la même origine (kamfocus.com, kam-focus.onrender.com) et l’app native (sans en-tête Origin, jeton Bearer). Origine étrangère → 403 | `cors.ts` |
| Limites de débit par IP réelle (`CF-Connecting-IP` posé par Cloudflare devant Render ; `X-Forwarded-For` est falsifiable) : global 900 req / 5 min ; auth (refresh, passkeys, échange Supabase, liaison email) 60 / 10 min ; générations 30 / 10 min ; paiements et envois 40 / 10 min ; commentaires 120 / 10 min ; `/media` 300 / 5 min ; lots tRPC ≤ 20 procédures | `createApiRateLimit` |
| Taille des corps : 1 Mo par défaut ; 20 Mo seulement pour les procédures d’envoi de fichiers (`media.*`, preuves de paiement, avatar) ; formulaires 100 ko | `index.ts` |
| Erreurs : pas de pile d’appels ; message des erreurs internes masqué s’il est technique (SQL, réseau, secrets) ; journaux expurgés (URL Postgres, JWT, clés, Bearer) | `trpc.ts` (`errorFormatter`), `publicInternalMessage`, `redactForLog` |
| Médias : bucket Supabase `media` privé. Le lien public `/media/*` ne sert que les photos de profil (`avatars/<id>/<fichier>`) ; tout le reste (preuves de paiement, références, créations) uniquement par lien signé délivré après contrôle du propriétaire | `storageProxy.ts` |
| Délais : en-têtes 60 s, requête 5 min, keep-alive 65 s ; appels externes (Gemini, Hugging Face, Supabase, explorateurs crypto, Expo push) avec `AbortSignal.timeout` ; santé : requête Postgres plafonnée à 5 s | `index.ts`, services |
| Stabilité : `unhandledRejection` journalisé ; `uncaughtException` → arrêt propre puis redémarrage par Render ; `SIGTERM` → fin des requêtes en cours, fermeture du pool Postgres (forcé à 10 s) | `index.ts`, `db.ts` (`closeDb`) |

## Autorisations tRPC

- `publicProcedure` : configuration publique, connexion (échange Supabase, refresh, passkeys), disponibilité.
- `viewerProcedure` / `verifiedProcedure` : session vérifiée (email confirmé ou compte Passkey). Toutes les lectures d’un projet, job, demande de paiement ou preuve filtrent sur `ctx.user.id` (pas d’IDOR).
- `adminProcedure` : rôle `admin` + email vérifié.
- Entrées validées par zod (UUID, tailles maximales, types MIME des preuves et photos).

## Paiements et crédits

- Réservation de crédits dans une transaction avec `SELECT … FOR UPDATE` ; remboursements et crédits idempotents (index unique `transactions.idempotencyKey`).
- Contrainte base `wallets_balance_non_negative` : un solde ne peut jamais devenir négatif.
- Montants bornés par zod ; références de paiement réclamées une seule fois ; preuves limitées à 6 Mo et 3 essais.

## Base Supabase (`uobhydbjafycccreplkr`)

- RLS activé sur toutes les tables `public`, aucune politique : `anon`/`authenticated` n’ont aucun accès (droits révoqués aussi). Le serveur utilise le rôle `kam_focus_app`.
- Fonctions : `search_path` figé sur `kam_focus_touch_updated_at` ; `rls_auto_enable` non exécutable par `anon`/`authenticated`.
- Migrations : `supabase/migrations/20261210000000_security_hardening.sql`, `20261210000100_wallet_balance_check.sql`.

## Client

- Écran de secours en français si un écran plante (`ErrorBoundary` du layout racine, `components/app-error-boundary.tsx`).
- Requêtes : 2 nouvelles tentatives au plus en cas d’erreur réseau/serveur, jamais sur un refus (401, 403, 404, 429…) ; les actions (paiement, génération) ne sont jamais rejouées automatiquement (`lib/query-retry.ts`).

## Reste à faire (tableau de bord, propriétaire)

- Supabase Auth : activer « Leaked password protection » (Auth → Providers → Email / Password security).
- Render : renseigner `SUPABASE_SERVICE_ROLE_KEY` et `GEMINI_API_KEY` s’ils manquent encore (Environment).
- `pg_net` installé dans `public` (extension non déplaçable, avertissement accepté).

## Signaler une faille

Écrire à kamfocus880@gmail.com. Ne publiez pas le détail avant correction.
