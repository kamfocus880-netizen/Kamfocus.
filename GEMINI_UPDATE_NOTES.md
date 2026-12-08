# Mise à jour Gemini — 12 novembre 2026

La nouvelle clé a été enregistrée par carte sécurisée et synchronisée. Aucun secret ni corps de réponse privé n’est enregistré ici. Aucun appel de création facturable n’a été fait.

## Constats vérifiés

Le catalogue `GET /v1beta/models?pageSize=1000` avec la clé configurée répond HTTP 200. Aucun `veo-*` n’est listé; `lyria-3.5` et `gemini-omni-1.1-flash` sont listés. Les métadonnées `models/veo-3.1-generate-preview` et `models/veo-3.1-generate-001` répondent HTTP 404.

L’étude de la documentation officielle indique que les variantes Veo 3.1 dans Gemini API ont été arrêtées le 22 octobre 2026. Le successeur est la génération vidéo Gemini Omni Flash par l’API Interactions, avec contrat différent de l’ancien `predictLongRunning`. L’implémentation doit conserver l’identifiant de traitement pour les reprises et éviter une seconde facturation si le premier appel échoue de façon ambiguë.

Pour Lyria 3.5, la requête Interactions avec `model`, `input` et `store:false` est documentée. Les propriétés `output_audio` et `output_text` sont des raccourcis SDK; le résultat REST doit être lu dans les blocs `steps[].content[]`, selon les exemples officiels. Un accès au catalogue ne prouve pas les droits payants, les quotas ni la génération réelle.

## Sources officielles consultées par la revue

- https://ai.google.dev/gemini-api/docs/veo
- https://ai.google.dev/gemini-api/docs/deprecations
- https://ai.google.dev/gemini-api/docs/models
- https://ai.google.dev/gemini-api/docs/models/gemini-omni-flash
- https://ai.google.dev/gemini-api/docs/omni
- https://ai.google.dev/gemini-api/docs/music-generation
- https://ai.google.dev/gemini-api/docs/interactions-overview
- https://ai.google.dev/gemini-api/docs/models/lyria-3.5
- https://ai.google.dev/gemini-api/docs/pricing
- https://ai.google.dev/gemini-api/docs/billing
- https://ai.google.dev/gemini-api/docs/available-regions

La musique reste bloquée tant que son tarif n’est pas établi. Toute nouvelle activation vidéo doit tenir compte du coût réel du modèle actuel; les tests avec réponses simulées vérifient le contrat mais ne constituent pas une génération réelle.
