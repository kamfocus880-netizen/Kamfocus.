# Suggestion « Créez des photos gratuitement » (10 déc. 2026)

Demande du propriétaire : « à chaque fois qu’un utilisateur ouvre [l’application], suggère la création de photos gratuit[e], essayez ».

## Ce que voit l’utilisateur
- À chaque ouverture de l’application (nouveau lancement sur mobile, nouvelle session d’onglet sur le web), une feuille en bas de l’écran (mobile) ou une fenêtre centrée (ordinateur, ≥ 768 px) apparaît après environ 0,7 s.
- Contenu : un exemple de photo créée avec Kam Focus (badge « Gratuit »), le titre **« Créez des photos gratuitement »**, le texte « Transformez vos idées en images ou retouchez vos photos, sans utiliser de crédits. », une deuxième ligne « Les vidéos et la musique utilisent des crédits, qui servent à faire fonctionner nos serveurs. », un bouton principal **« Essayer »** et **« Plus tard »**.

Ajout du 10 déc. 2026 (~23:30) : la deuxième ligne précise que les vidéos et la musique utilisent des crédits, qui servent à faire fonctionner les serveurs. Vérifié dans le code : vidéo = 300 crédits pour 8 s (`VIDEO_CREDITS_PER_8_SECONDS`, proportionnel à la durée), musique = 150 crédits (`MUSIC_PRICE_CREDITS`), tous deux réservés à la création du travail (`server/routers.ts`). Traduite en anglais, arabe et bengali.
- « Essayer » ouvre le générateur de photos (`/(tabs)/photos`). « Plus tard », le fond sombre, la poignée ou le bouton retour ferment la suggestion.
- Traduite en anglais, arabe (droite à gauche, badge et flèche inversés) et bengali.

## Une fois par ouverture
- Web : indicateur dans `sessionStorage` (`kam-focus.photo-suggestion.shown.v1`). Un rechargement de page dans le même onglet ne la remontre pas ; un nouvel onglet / une nouvelle visite la remontre.
- Mobile : indicateur en mémoire. Il est remis à zéro quand l’application est relancée.
- L’indicateur est posé dès que la suggestion s’affiche : changer d’onglet ne la remontre pas.

## Où elle n’apparaît pas
- Connexion / inscription (`/login`), Admin (`/admin`), retour d’authentification (`/auth/*`), pages légales (`/privacy`, `/terms`, `/data-deletion`).
- Tant que la fenêtre « Quelques règles simples » (acceptation) est affichée ou pas encore lue. Elle apparaît juste après « J’ai compris et j’accepte ».
- Tant que la vérification de la session n’est pas terminée.
- Visiteurs non connectés : l’application les renvoie vers la connexion, donc ils ne voient pas la suggestion. S’ils touchaient « Essayer » sans être connectés, ils iraient à `/login?mode=signup` (inscription) puis, une fois connectés, au générateur de photos (intention gardée en session).

## Gratuité
Les photos sont gratuites pour les membres connectés : `media.createImage` et `media.editPhoto` créent le travail sans `creditCost` (0 crédit réservé) ; `docs/pricing.md` : « Photos : gratuites ». Un compte est nécessaire pour générer (pas de session invitée). Seule limite : 30 demandes de génération par 10 minutes (anti-abus).

## Fichiers
- `shared/photo-suggestion.ts` : règles d’affichage (code pur, testé).
- `components/photo-suggestion.tsx` : la feuille / fenêtre, montée une fois dans `app/_layout.tsx`.
- `lib/photo-suggestion-session.ts` : « déjà montrée pendant cette ouverture » et intention « générateur après connexion ».
- `lib/home-rules-acceptance.ts` + `components/home-rules-modal.tsx` : état partagé de l’acceptation des règles.
- `app/login.tsx` : `?mode=signup` ouvre directement l’inscription.
- Image d’exemple : `binary-assets/assets/suggestions/photo-example.jpg.b64` (restaurée dans `assets/suggestions/`).
- Tests : `tests/photo-suggestion.test.ts`.
