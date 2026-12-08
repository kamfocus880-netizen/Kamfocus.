# Retouche et fusion photo — contrat fournisseur

Kam Focus doit utiliser Free.ai pour ces deux fonctions; la génération d’images ne doit pas appeler Gemini ni le service d’images l’hébergeur.

Free.ai documente `POST https://api.free.ai/v1/image/edit/` en `multipart/form-data`, champs `image`, `prompt` et `model` facultatif. Formats admis : JPG, PNG, WebP, maximum 10 MB. La page FAQ indique explicitement « One image per request ». La valeur de modèle API par défaut n’est pas fournie; ne pas envoyer un identifiant modèle deviné et ne pas réutiliser `flux2-klein` comme modèle d’édition. L’éditeur standard affiche environ 4 000 tokens par retouche selon la page Free.ai.

Pour améliorer une image, l’API Free.ai et son OpenAPI public listent `POST /v1/image/enhance/`, décrit par l’OpenAPI comme une route Real-ESRGAN auto-hébergée. La page Enhancer indique toutefois que l’API utilise `POST /v1/image/upscale/` avec le champ image et un model optionnel, alors que son propre OpenAPI liste `/v1/image/enhance/`. Les documents sont donc incohérents sur ce point. Le code choisit `/v1/image/enhance/`, qui est explicitement exposé dans l’API Free.ai et l’OpenAPI; si cette route ne fonctionne pas sur le compte, il faut corriger à partir d’un schéma fournisseur actualisé, pas basculer silencieusement vers un autre service.

La fusion multi-photos n’est pas une entrée multi-image prise en charge dans un seul appel Free.ai. Pour apporter réellement les éléments de chaque photo sans inventer des champs fournisseur, Kam Focus assemble localement une planche de référence raster ordonnée à partir de 2–6 photos, puis transmet ce seul fichier à `image/edit` avec le prompt de fusion. Il s’agit d’un traitement déterministe côté serveur, avant l’unique appel d’IA; le modèle n’a pas 2–6 images séparées et le résultat peut ne pas préserver les visages à l’identique. Afficher cette limite et ne jamais confondre ce plan de référence avec un collage final.

Les tokens fournisseur consommés par Free.ai ne sont pas des crédits Kam Focus. La taille maximale annoncée par Free.ai est 10 MB par requête; Kam Focus accepte au plus 10 MiB par photo et 12 MiB de photos cumulées, puis envoie une image board unique de 10 MiB max. Les chiffres de consommation des pages publiques sont des estimations, pas un devis fiable pour la configuration courante. Pas de requête d’inférence, de paiement, de crédit, ou de test live effectué pendant le développement.

Références consultées le 17 novembre 2026 :
- [Free.ai Image Editor](https://free.ai/image/edit/)
- [Free.ai Image Enhancer](https://free.ai/image/enhance/)
- [Free.ai API](https://free.ai/api/)
- [Free.ai OpenAPI](https://api.free.ai/openapi.json)
- [Gemini Image Generation docs](https://aistudio.google.com/docs/image-generation) — consultées pour distinguer les capacités Gemini, mais non utilisées, sur demande utilisateur.
