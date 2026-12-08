-- Crédit immédiat USDT (TRC20 / BEP20) après contrôle public du TxID.
-- À coller dans Supabase → SQL Editor après les scripts précédents.
-- Binance Pay n’utilise pas ces colonnes pour un crédit automatique.

alter table public.crypto_payment_requests
  add column if not exists "autoApproved" boolean not null default false,
  add column if not exists "autoApproveReason" varchar(240);
