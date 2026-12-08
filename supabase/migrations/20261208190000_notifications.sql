-- Notifications in-app + jetons push Expo.
-- À appliquer après les scripts précédents. Sans danger si relancé.

create table if not exists public.notifications (
  "id" integer generated always as identity primary key,
  "userId" integer not null,
  "type" varchar(40) not null,
  "title" varchar(200) not null,
  "body" text not null,
  "data" text,
  "dedupeKey" varchar(160),
  "readAt" timestamp with time zone,
  "createdAt" timestamp with time zone default now() not null
);
create index if not exists notifications_user_created_idx on public.notifications ("userId", "createdAt");
create index if not exists notifications_user_type_created_idx on public.notifications ("userId", "type", "createdAt");
create unique index if not exists notifications_user_dedupe_uq on public.notifications ("userId", "dedupeKey");

create table if not exists public.push_tokens (
  "token" varchar(255) primary key,
  "userId" integer not null,
  "platform" varchar(16) not null,
  "createdAt" timestamp with time zone default now() not null,
  "updatedAt" timestamp with time zone default now() not null
);
create index if not exists push_tokens_user_idx on public.push_tokens ("userId");

-- Même politique que les autres tables : RLS actif sans policy, aucun accès anon/authenticated.
alter table public.notifications enable row level security;
alter table public.push_tokens enable row level security;
do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated']
  loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on table public.notifications from %I', role_name);
      execute format('revoke all on table public.push_tokens from %I', role_name);
    end if;
  end loop;
  -- Rôle de connexion du serveur (BYPASSRLS), s’il existe.
  if exists (select 1 from pg_roles where rolname = 'kam_focus_app') then
    grant select, insert, update, delete on table public.notifications, public.push_tokens to kam_focus_app;
    grant usage, select on sequence public.notifications_id_seq to kam_focus_app;
  end if;
end $$;
