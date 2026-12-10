-- Statistiques de visites du site (tableau de bord Admin).
-- Aucune adresse IP n’est stockée : seulement une empreinte quotidienne (HMAC, change chaque jour),
-- le pays/la région/la ville déduits côté serveur, la page, le type d’appareil et le navigateur.
-- Sans danger si relancé.

create table if not exists public.page_visits (
  "id" bigint generated always as identity primary key,
  "createdAt" timestamp with time zone default now() not null,
  "path" varchar(160) not null,
  "referrerHost" varchar(120),
  "visitorHash" varchar(32) not null,
  "userId" integer,
  "country" varchar(2),
  "region" varchar(80),
  "city" varchar(80),
  "clientTimezone" varchar(64),
  "deviceType" varchar(12),
  "browser" varchar(32),
  "os" varchar(32),
  "language" varchar(16),
  "screenWidth" integer
);

create index if not exists page_visits_created_idx on public.page_visits ("createdAt");
create index if not exists page_visits_user_created_idx on public.page_visits ("userId", "createdAt");
create index if not exists page_visits_visitor_created_idx on public.page_visits ("visitorHash", "createdAt");

-- Même politique que les autres tables : RLS actif sans policy, aucun accès anon/authenticated.
alter table public.page_visits enable row level security;
do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated']
  loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on table public.page_visits from %I', role_name);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'kam_focus_app') then
    grant select, insert, delete on table public.page_visits to kam_focus_app;
  end if;
end $$;
