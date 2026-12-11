# Idées vidéo avec image de référence (11 déc. 2026)

Écran **Vidéos** → carte « Idées vidéo » (`components/video-inspiration.tsx`). Toucher une idée remplit la description de la scène et ajoute son image comme référence (jusqu’à 6 références).

Ajout du 11 déc. 2026, en tête de liste :
- **Publicité de produit** (`publicite-produit`) : flacon doré élégant sur pierre chaude, sans marque ni texte.
- **Faire un film** (`faire-un-film`) : héros souriant au coucher du soleil, visage net (compatible avec le verrou de visage de la vidéo).

Les deux images ont été générées avec le vrai générateur de photos de Kam Focus (`generateImageWithFallback`, secours Gemini car les crédits Hugging Face sont épuisés), puis réduites à 960×960 px (JPEG ≈ 150 Ko).

## Fichiers
- Image : `assets/video-characters/<id>.jpg` ; copie GitHub : `binary-assets/assets/video-characters/<id>.jpg.b64` (restaurée par `scripts/restore-binary-assets.mjs`).
- `assets/video-characters/catalog.ts` (image), `shared/video-inspiration.ts` (identifiants autorisés + suggestion), `server/services/video-references.ts` (lecture côté serveur de l’image de référence).
- Traductions : `locales/{en,ar,bn}.json` (la clé est le texte français).
- Tests : `tests/video-references.test.ts`.

## Ajouter une autre idée
1. Ajouter le JPEG (≤ 250 Ko) dans `assets/video-characters/` et son `.b64` dans `binary-assets/assets/video-characters/`.
2. Ajouter l’identifiant dans `VIDEO_SUGGESTED_IDS`, une entrée dans `VIDEO_SUGGESTIONS`, le catalogue et `suggestedAssets` côté serveur.
3. Traduire le titre et la description dans en/ar/bn.
