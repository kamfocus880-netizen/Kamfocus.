-- Tables applicatives de monétisation, parrainage et rappels d'email.
-- Sans danger si relancé. Même politique que les autres tables : RLS actif, aucun accès anon/authenticated, droits pour kam_focus_app.

create table if not exists public.creator_subscriptions (
  id serial primary key,
  user_id integer not null references public.users ("id") on delete cascade,
  status varchar(16) not null default 'requested',
  payment_method varchar(16) not null,
  payment_reference varchar(80),
  price_xaf integer not null,
  credits integer not null,
  days integer not null,
  renewal boolean not null default false,
  periods integer not null default 0,
  starts_at timestamp,
  expires_at timestamp,
  reviewed_by_user_id integer,
  reviewed_at timestamp,
  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);
create index if not exists creator_subscriptions_user_idx on public.creator_subscriptions (user_id, status);
create index if not exists creator_subscriptions_status_idx on public.creator_subscriptions (status, created_at);

create table if not exists public.pro_orders (
  id serial primary key,
  name varchar(80) not null,
  contact varchar(60) not null,
  service varchar(32) not null,
  budget varchar(32) not null,
  brief text not null,
  status varchar(16) not null default 'nouveau',
  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);
create index if not exists pro_orders_status_idx on public.pro_orders (status, created_at);

create table if not exists public.referrals (
  id serial primary key,
  referrer_user_id integer not null references public.users ("id") on delete cascade,
  referred_user_id integer not null unique references public.users ("id") on delete cascade,
  referral_code varchar(32) not null,
  referrer_credits integer not null default 50,
  referred_credits integer not null default 25,
  created_at timestamp not null default now()
);
create index if not exists referrals_referrer_idx on public.referrals (referrer_user_id);

create table if not exists public.email_verification_reminders (
  user_id integer primary key references public.users ("id") on delete cascade,
  day3_sent_at timestamp,
  day7_sent_at timestamp,
  updated_at timestamp not null default now()
);

alter table public.creator_subscriptions enable row level security;
alter table public.pro_orders enable row level security;
alter table public.referrals enable row level security;
alter table public.email_verification_reminders enable row level security;

do $$
declare
  tbl text;
  seq text;
  role_name text;
begin
  foreach tbl in array array['creator_subscriptions', 'pro_orders', 'referrals', 'email_verification_reminders']
  loop
    foreach role_name in array array['anon', 'authenticated']
    loop
      if exists (select 1 from pg_roles where rolname = role_name) then
        execute format('revoke all on table public.%I from %I', tbl, role_name);
      end if;
    end loop;
    if exists (select 1 from pg_roles where rolname = 'kam_focus_app') then
      execute format('grant select, insert, update, delete on table public.%I to kam_focus_app', tbl);
    end if;
  end loop;

  if exists (select 1 from pg_roles where rolname = 'kam_focus_app') then
    foreach seq in array array['creator_subscriptions_id_seq', 'pro_orders_id_seq', 'referrals_id_seq']
    loop
      execute format('grant usage, select on sequence public.%I to kam_focus_app', seq);
    end loop;
  end if;
end $$;
