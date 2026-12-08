-- Kam Focus — USDT TRC20 / BEP20 / Binance Pay
-- À coller dans Supabase → SQL Editor si le premier script a déjà été exécuté.
-- Sans effet dangereux si les colonnes existent déjà.

alter table public.crypto_payment_requests
  alter column "transactionHash" type varchar(128);

alter table public.crypto_payment_requests
  add column if not exists "network" varchar(16) not null default 'bep20',
  add column if not exists "receiveAddress" varchar(128) not null default '',
  add column if not exists "rateFcfaPerUsdt" integer not null default 606,
  add column if not exists "chainStatus" varchar(16) not null default 'unchecked',
  add column if not exists "chainDetail" text;

insert into public.app_settings (key, value) values
  ('usdt_fcfa_rate', '606')
on conflict (key) do nothing;
