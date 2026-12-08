# Photos : fournisseur Hugging Face

Depuis décembre 2026, la création et la retouche de photos passent par **Hugging Face Inference Providers** (le routeur `https://router.huggingface.co`). Free.ai n’est plus utilisé. Gemini n’est jamais appelé pour les photos de l’application.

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
- La fusion de 2 à 6 photos reste une planche de référence assemblée localement puis retouchée avec une seule image; les visages peuvent ne pas être préservés à l’identique.
- Les identifiants de modèles sont vérifiés à l’exécution; si un modèle n’est plus servi, l’erreur nomme `HF_IMAGE_MODEL` / `HF_IMAGE_EDIT_MODEL`.
- Aucun test live n’a été fait pendant le développement (pas de jeton disponible).

Sources : https://huggingface.co/docs/inference-providers/tasks/text-to-image, https://huggingface.co/docs/inference-providers/tasks/image-to-image
