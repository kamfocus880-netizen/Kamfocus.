# Icône HD et écran de chargement (web)

## Pourquoi l’icône était floue
- L’ancienne icône (assets/images/icon.png) était une image raster générée par IA : bords adoucis, compression visible.
- Le favicon n’était qu’un PNG 64×64, agrandi par les navigateurs et écrans HiDPI ; pas d’apple-touch-icon.

## Ce qui change
- Tracé vectoriel fidèle (vectorisation de l’icône d’origine, mêmes couleurs violet #8253FB → #C6A8FD, fond #110A1B) :
  public/kamfocus-icon.svg (icône carrée), public/favicon.svg (coins arrondis), public/kamfocus-mark.svg (emblème seul).
- PNG rendus depuis le SVG (base64 dans binary-assets/, restaurés au build) : icon.png et splash-icon.png 1024, favicon.png 256
  (favicon.ico généré par Expo), public/apple-touch-icon.png 180.
- app/+html.tsx : liens favicon.svg + apple-touch-icon, theme-color.

## Écran de chargement
- #kf-loader dans le HTML statique, hors de #root (React n’hydrate que #root) : visible dès les premiers octets, sans requête (SVG inline).
- Pendant le chargement : l’emblème tourne (rotate 0→360°, 0,9 s, linéaire).
- Page prête (événement load, au moins 650 ms après le début) : classe kf-out → l’emblème rétrécit (scale 1→0, 0,62 s) en continuant de tourner,
  le fond s’efface (opacité, 0,42 s), puis l’élément est retiré (760 ms).
- Sécurité : retrait forcé à 4,5 s. Sans JavaScript : masqué (noscript). prefers-reduced-motion : rotation lente. Mode sombre : fond #110A1B.
- CSP : le script inline est autorisé automatiquement par son empreinte sha256 (server/_core/security.ts lit les HTML exportés).
- Code : constants/brand-loader.ts ; tests : tests/brand-icon-loader.test.ts.
