# Liens de partage kamfocus.com

Quand une personne partage une photo, une vidéo ou une musique, le lien est **permanent et propre** :
`https://kamfocus.com/s/<id>` (12 caractères aléatoires, ≈ 71 bits, non devinables). Plus aucune adresse Supabase
ni lien signé qui expire au bout d’une heure n’est partagé.

## Ce que fait le lien
- `GET /s/<id>` : page de partage (HTML autonome) avec balises Open Graph et Twitter (`og:title`, `og:description`,
  `og:image`, `og:video` / `og:audio`, `og:type`, `twitter:card`), lecteur avec bouton ▶, bouton **Télécharger** et
  invitation **Créer le vôtre sur Kam Focus**. Texte selon la langue du navigateur (fr, en, ar, bn ; `?lang=` possible).
  `noindex` : les pages de partage ne sont pas indexées par Google.
- `GET|HEAD /s/<id>/media` : le fichier lui-même, relu depuis le stockage privé avec un lien signé neuf à chaque
  lecture et renvoyé tel quel (Range / 206 pris en charge pour la lecture et l’avance rapide). `?download=1` : pièce jointe.
- `GET /s/<id>/poster.jpg` : miniature de l’aperçu (JPEG ≤ 1200 px). Photo : image réduite ; vidéo : image à ~1 s extraite
  avec ffmpeg ; musique : visuel `assets/share/share-cover.jpg`. Gardée en mémoire (50 entrées).
- `GET /share-player.js` : petit script du bouton ▶ (aucun script en ligne, la CSP reste stricte).

## Confidentialité
- Le lien n’existe qu’après un appui sur **Partager** / **Copier le lien** (`shares.create`) : table `media_shares`
  (id, source `project` ou `post`, projectId / postId, userId, createdAt, revokedAt). Aucun lien de stockage n’y est gardé.
- Création : seulement par le propriétaire d’une création terminée, ou pour une publication visible du fil
  (jamais une publication masquée).
- Le lien cesse de fonctionner (404 « Ce lien de partage n’est plus disponible. ») si la création ou la publication
  disparaît, est masquée, ou si `revokedAt` est renseigné. La suppression de compte supprime ses liens.
- La demande (prompt) d’une création n’est jamais affichée sur la page.

## Boutons
`components/share-link-buttons.tsx` (Partager = menu du système ou copie du lien sur ordinateur ; Copier le lien) est
utilisé par les lecteurs vidéo/musique (`generated-media-actions.tsx`), la page Photos, Mes projets (photos) et les
publications photo/vidéo du fil.

## Redirection de l’adresse technique
`kam-focus.onrender.com` redirige en 301 vers kamfocus.com sauf `/api`, `/media`, `/auth` et `/.well-known`.
`/s/...` n’est pas dans cette liste : un lien ouvert sur l’adresse technique est donc aussi renvoyé vers kamfocus.com.
La route `/media/*` (photos de profil publiques `avatars/`) reste inchangée.

## Mise en service
Migration `supabase/migrations/20261210233000_media_shares.sql` (appliquée sur le projet Kam Focus).
Le Dockerfile copie `assets/share/` dans l’image d’exécution.
