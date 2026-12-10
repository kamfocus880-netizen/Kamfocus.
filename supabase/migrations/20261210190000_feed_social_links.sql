-- Liens de réseaux sociaux dans le fil (YouTube, TikTok, Instagram, Facebook, Snapchat) :
-- plateforme reconnue, adresse du lecteur intégré et aperçu (titre, auteur, miniature) gardé dans la publication.
-- Les publications existantes ne changent pas (colonnes facultatives).
alter table public.community_posts
  add column if not exists "platform" varchar(16),
  add column if not exists "sourceUrl" varchar(2048),
  add column if not exists "embedUrl" varchar(2048),
  add column if not exists "previewTitle" varchar(300),
  add column if not exists "previewAuthor" varchar(200),
  add column if not exists "previewImageKey" varchar(512),
  add column if not exists "previewImageUrl" varchar(2048);
