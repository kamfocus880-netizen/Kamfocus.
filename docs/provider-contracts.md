# Contrats API vérifiés pour Kam Focus

Vérification réalisée le 18 octobre 2026 à partir des documentations publiques des fournisseurs. Les appels facturables restent désactivés tant que leurs clés et leurs paramètres de compte ne sont pas configurés.

## Hugging Face — photos (remplace Free.ai)

Voir `PHOTO_EDIT_PROVIDER_NOTES.md`. Les paragraphes Free.ai ci-dessous sont historiques et ne sont plus utilisés par le code.

## (Historique) Free.ai — FLUX.2 Klein

La génération texte-vers-image documentée utilise `POST https://api.free.ai/v1/image/generate/`, un en-tête `Authorization: Bearer …`, et un JSON comprenant `prompt` et `model: "premium/flux-2/klein"`. Le résultat attendu par l’exemple API est `image_url`; la réponse inclut également un bloc `free_ai_usage` dans l’API générale. Le modèle présente les rapports 1:1, 16:9, 9:16, 4:3 et 3:4. Une image générée doit être copiée dans le stockage durable Kam Focus avant d’être marquée terminée.

La page API annonce 5 000 tokens par image FLUX.2 Klein, tandis que la fiche modèle affiche d’abord environ 500 puis indique 5 000 tokens dans sa FAQ. Les crédits ne doivent donc pas reprendre un coût image supposé : enregistrer l’usage réel renvoyé par l’API et faire confirmer le tarif avant la vente aux utilisateurs.

Free.ai répertorie `POST /v1/image/edit/` pour l’inpainting, l’outpainting et le transfert de style, mais la référence consultée ne donne pas son payload. Kam Focus ne doit donc pas activer « Depuis Image » ou « Depuis Dessin » comme fusion tant que le schéma d’entrée officiel n’est pas vérifié.

Sources : [API Free.ai](https://free.ai/api/), [fiche modèle FLUX.2 Klein](https://free.ai/models/flux-2-klein/).

## Google — Gemini Omni Flash et Lyria

La génération vidéo utilise Gemini Omni Flash (`gemini-omni-1.2-flash`) par l’API Interactions : `POST https://generativelanguage.googleapis.com/v1beta/interactions` avec `x-goog-api-key`, `Api-Revision: 2026-05-20`, `background: true`, `store: true` et `response_format: { type: "video", resolution: "720p", duration: "<n>s", delivery: "uri" }`. La réponse renvoie un identifiant `v1_…` à interroger par `GET /v1beta/interactions/{id}` : `in_progress`/`queued` = attendre; `completed` = lire `steps[].content[]` (données base64 d’abord, sinon l’URI `files/{id}`, `…/v1beta/files/{id}:download?alt=media`, téléchargée après état `ACTIVE`); `failed` = lire `errors` (`RESOURCE_EXHAUSTED`, `UNAVAILABLE`, `DEADLINE_EXCEEDED`, `INTERNAL` ⇒ nouvelle interaction avec attente progressive, sinon échec et remboursement); `incomplete` n’est accepté que s’il contient une vidéo; `cancelled` échoue. La durée de `response_format` l’emporte sur celle du prompt (3 à 15 s) : une retouche d’un clip source doit donc durer au moins autant que le clip (validé avant la réservation des crédits). La retouche d’une vidéo importée n’est pas disponible dans l’EEE, en Suisse et au Royaume-Uni. Les anciens identifiants d’opérations de l’API vidéo retirée le 22 octobre 2026 ne sont pas reprenables. **Mise à jour 4 déc. 2026 : les clips sont demandés en `360p` (la plus basse résolution acceptée, ≈ 0,023 $/s contre ≈ 0,07 $/s en 720p) ; voir docs/pricing.md.**

La génération musicale Google est distincte de la génération vidéo. La page Gemini documente Lyria 3 Clip (`lyria-3-clip-preview`, 30 secondes) et Lyria 3.5 (`lyria-3.5`, morceaux plus longs) via `POST https://generativelanguage.googleapis.com/v1beta/interactions`; la réponse expose l’audio encodé dans `output_audio.data`. Aucun son ou rendu musical ne doit être simulé si l’accès Google n’est pas configuré.

**Lyria 4 (`lyria-4`, vérifié le 27 déc. 2026)** : `POST /v1beta/interactions` avec `model: "lyria-4"`, délai client 300 s, sortie 48 kHz stéréo (~45 s à 5 min), 0,10 $ / requête sur l’offre payante uniquement. Les références audio doivent être **purement instrumentales** (WAV ou MP3, 3 s à ~307 s). Un fichier avec chant, parole ou fredonnement est refusé en HTTP 400 `prohibited_content`. Le mode **Direct arrangement** se déclenche par le prompt (« keep … intact on its exact timeline and add vocals ») et verrouille la sortie sur la timeline envoyée. Comme la plupart des utilisateurs envoient une chanson complète, Kam Focus extrait d’abord l’instrumental exact avec Mureka `POST /v1/song/stem` (`audio-separation-3`, voix + instrumental), convertit le stem en MP3 sans étirement rythmique, puis appelle Lyria 4. Si `GEMINI_API_KEY` manque, si Lyria 4 échoue, ou si la séparation échoue, le pipeline revient au remix Mureka `/v1/song/remix`.

Sources : [Gemini API — vidéo](https://ai.google.dev/gemini-api/docs/video), [Gemini Omni Flash](https://aistudio.google.com/docs/omni), [Gemini API — musique](https://ai.google.dev/gemini-api/docs/music-generation), [Lyria 4](https://aistudio.google.com/docs/models/lyria-4), [Gemini API — Interactions](https://ai.google.dev/gemini-api/docs/interactions-overview), [Mureka — stem](https://platform.mureka.ai/docs/api/operations/post-v1-song-stem.html).

## Gemini Omni Flash — accès et diagnostic (vérifié le 3 décembre 2026)

- Source : https://ai.google.dev/gemini-api/docs/models/gemini-omni-flash et /docs/rate-limits.
- **Offre gratuite : « Not available »** (RPM/RPD « Not supported »). Une clé AI Studio sans facturation active est acceptée à la création (`HTTP 200`, `in_progress`) puis l’interaction passe en `failed` avec `RESOURCE_EXHAUSTED`. Un `GET /v1beta/models` en `200` ne prouve donc pas l’accès à Omni.
- Palier 1 payant : 8 requêtes/minute et 40/jour pour `gemini-omni-1.2-flash`.
- `gemini-omni-1.1-flash` est routé automatiquement vers `1.2` depuis le 3 décembre 2026.
- Les motifs d’échec réels sont journalisés côté serveur (`[MediaService] job … FAILED …`) et résumés pour l’utilisateur via `shared/job-failure.ts`.
