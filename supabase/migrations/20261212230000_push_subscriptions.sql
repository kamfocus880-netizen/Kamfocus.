-- Notifications push hors de l’application : abonnements Web Push (VAPID) et jetons Expo.
-- Sans danger si relancé. Même politique que les autres tables : RLS actif, aucun accès anon/authenticated.

create table if not exists public.push_subscriptions (
  "id" integer generated always as identity primary key,
  "userId" integer not null references public.users ("id") on delete cascade,
  "kind" varchar(8) not null,
  "endpoint" text,
  "p256dh" varchar(140),
  "auth" varchar(64),
  "expoPushToken" varchar(255),
  "platform" varchar(16),
  "userAgent" varchar(300),
  "locale" varchar(8),
  "failureCount" integer default 0 not null,
  "lastError" varchar(300),
  "lastSuccessAt" timestamp with time zone,
  "disabledAt" timestamp with time zone,
  "createdAt" timestamp with time zone default now() not null,
  "updatedAt" timestamp with time zone default now() not null,
  constraint push_subscriptions_kind_check check ("kind" in ('web', 'expo')),
  constraint push_subscriptions_web_fields_check check (
    "kind" <> 'web' or ("endpoint" is not null and "p256dh" is not null and "auth" is not null)
  ),
  constraint push_subscriptions_expo_fields_check check ("kind" <> 'expo' or "expoPushToken" is not null)
);
create unique index if not exists push_subscriptions_endpoint_uq on public.push_subscriptions ("endpoint");
create unique index if not exists push_subscriptions_expo_token_uq on public.push_subscriptions ("expoPushToken");
create index if not exists push_subscriptions_user_active_idx on public.push_subscriptions ("userId") where "disabledAt" is null;

alter table public.push_subscriptions enable row level security;
do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated']
  loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on table public.push_subscriptions from %I', role_name);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'kam_focus_app') then
    grant select, insert, update, delete on table public.push_subscriptions to kam_focus_app;
    grant usage, select on sequence public.push_subscriptions_id_seq to kam_focus_app;
  end if;
end $$;
