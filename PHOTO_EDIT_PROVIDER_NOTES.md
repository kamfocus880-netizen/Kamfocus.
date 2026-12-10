# Photos : fournisseur Hugging Face

Depuis décembre 2026, la création et la retouche de photos passent par **Hugging Face Inference Providers** (le routeur `https://router.huggingface.co`). Free.ai n’est plus utilisé. Gemini n’est appelé pour les photos qu’en secours, quand Hugging Face échoue (voir ci-dessous).

## Variables d’environnement

- `HF_TOKEN` (obligatoire; `HUGGINGFACE_API_KEY` accepté comme alias) : jeton d’accès Hugging Face avec la permission « Make calls to Inference Providers ». Sans lui, `/api/health` indique `huggingFaceImages` désactivé et les photos sont refusées.
- `HF_IMAGE_MODEL` (facultatif) : texte vers image. Défaut `black-forest-labs/FLUX.1-schnell`.
- `HF_IMAGE_EDIT_MODEL` (facultatif) : retouche (image vers image). Défaut `black-forest-labs/FLUX.1-Kontext-dev`.
- `HF_IMAGE_PROVIDER` (facultatif) : `hf-inference` ou `fal-ai` quand le modèle est servi par les deux.

## Fonctionnement

1. Le serveur interroge le Hub (`/api/models/<modèle>?expand[]=inferenceProviderMapping`, mis en cache 1 h) pour savoir quel fournisseur sert le modèle.
2. `hf-inference` : `POST /hf-inference/models/<modèle>` avec `{inputs, parameters}`, réponse en octets d’image. Un 503 (modèle en chargement) est retenté jusqu’à 6 fois avec attente.
3. `fal-ai` : `POST /fal-ai/<providerId>?_subdomain=queue`, puis suivi `/status`, puis récupération du résultat `{images:[{url}]}` et téléchargement de l’image (même protocole que la bibliothèque officielle `@huggingface/inference`).
4. Le résultat est copié dans le stockage durable (bucket `media`) comme avant.

## Limites

- Fin 2026, `black-forest-labs/FLUX.1-schnell` et les modèles de retouche (FLUX.1-Kontext, FLUX.2, Qwen-Image-Edit) sont servis via `fal-ai`, facturés sur les crédits Hugging Face du compte (un petit crédit mensuel gratuit est inclus; au-delà, il faut un abonnement ou des crédits). Erreur affichée : « Les crédits gratuits Hugging Face de ce mois sont épuisés. »
- Aucun modèle image-vers-image n’est servi par `hf-inference` : la retouche exige un fournisseur tiers via le routeur.
- La fusion de 2 à 6 photos avec Hugging Face reste une planche de référence assemblée localement puis retouchée avec une seule image; les visages peuvent ne pas être préservés à l’identique. Avec Gemini (secours), chaque photo est envoyée en plus comme image séparée (2048 px max, métadonnées retirées), ce qui conserve bien mieux les visages.
- Les identifiants de modèles sont vérifiés à l’exécution; si un modèle n’est plus servi, l’erreur nomme `HF_IMAGE_MODEL` / `HF_IMAGE_EDIT_MODEL`.
- Aucun test live n’a été fait pendant le développement (pas de jeton disponible).

Sources : https://huggingface.co/docs/inference-providers/tasks/text-to-image, https://huggingface.co/docs/inference-providers/tasks/image-to-image

## Secours Gemini (9 décembre 2026)

Si Hugging Face échoue (crédits épuisés 402, jeton refusé, quota 429, modèle indisponible, délai dépassé), le worker essaie ensuite `gemini-3.1-flash-lite-image`, puis `gemini-2.5-flash-image`, avec `GEMINI_API_KEY` (création et retouche). Aucun secours après un refus de sécurité.

- Coût Gemini (payant, pas de palier gratuit pour l’image) : environ 0,034 USD par image 1K (Flash Lite Image) ; 0,039 USD pour 2.5 Flash Image. Hugging Face reste le premier choix.
- Plafond quotidien du secours : `GEMINI_IMAGE_FALLBACK_DAILY_CAP` (défaut 100 images par jour et par instance ; `0` désactive le secours).
- Les journaux affichent `[Photos] … Hugging Face indisponible (HTTP xxx) : bascule sur Gemini.`

## Conservation des visages (10 décembre 2026)

- Amélioration et fusion envoient un « verrou d’identité » en anglais (`PHOTO_FACE_LOCK_INSTRUCTION`, shared/photo-edit.ts) : mêmes traits, teint, peau, grains de beauté, barbe, coiffure, âge, expression ; pas d’embellissement ; visages grands, nets et visibles. La demande de l’utilisateur ne s’applique qu’à la scène, jamais aux visages.
- Vidéos avec photo(s) (shared/video-inspiration.ts) : verrou d’identité + cadrage centré sur le visage (plan rapproché, visage de face, jamais minuscule) ; avec une vidéo source, seul le verrou est ajouté (le cadrage vient du clip).
- Aucun nouveau modèle ni service payant. Garanties impossibles : le résultat reste une génération IA.
