-- Profil utilisateur : photo (clé Supabase Storage) et préférences de notifications.
-- Sans danger si relancé. Le nom affiché reste dans users.name.

create table if not exists public.user_profiles (
  "userId" integer primary key,
  "avatarKey" varchar(512),
  "notifyPayments" boolean default true not null,
  "notifyGeneration" boolean default true not null,
  "notifyFeed" boolean default true not null,
  "createdAt" timestamp with time zone default now() not null,
  "updatedAt" timestamp with time zone default now() not null
);

-- Même politique que les autres tables : RLS actif sans policy, aucun accès anon/authenticated.
alter table public.user_profiles enable row level security;
do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated']
  loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on table public.user_profiles from %I', role_name);
    end if;
  end loop;
  -- Rôle de connexion du serveur (BYPASSRLS), s’il existe.
  if exists (select 1 from pg_roles where rolname = 'kam_focus_app') then
    grant select, insert, update, delete on table public.user_profiles to kam_focus_app;
  end if;
end $$;
