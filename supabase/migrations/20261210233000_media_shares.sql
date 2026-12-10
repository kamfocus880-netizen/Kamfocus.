-- Liens de partage permanents kamfocus.com/s/<id> (photos, vidéos, musiques, publications du fil).
-- Seul l’identifiant aléatoire est gardé : le fichier est relu depuis la création ou la publication d’origine.
-- Sans danger si relancé.

create table if not exists public.media_shares (
  "id" varchar(16) primary key,
  "source" varchar(8) not null,
  "projectId" varchar(36),
  "postId" varchar(36),
  "userId" integer not null,
  "createdAt" timestamp with time zone default now() not null,
  "revokedAt" timestamp with time zone
);

create unique index if not exists media_shares_project_uq on public.media_shares ("projectId");
create unique index if not exists media_shares_post_uq on public.media_shares ("postId");
create index if not exists media_shares_user_idx on public.media_shares ("userId");

-- Même politique que les autres tables : RLS actif sans policy, aucun accès anon/authenticated.
alter table public.media_shares enable row level security;
do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated']
  loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on table public.media_shares from %I', role_name);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'kam_focus_app') then
    grant select, insert, update, delete on table public.media_shares to kam_focus_app;
  end if;
end $$;
