-- Crédit immédiat Airtel et Moov d’après le reçu, avec annulation Admin possible.
-- À coller dans Supabase → SQL Editor après les scripts précédents.

alter table public.airtel_payment_requests
  add column if not exists "autoApproved" boolean not null default false,
  add column if not exists "autoApproveReason" varchar(240);

alter table public.moov_payment_requests
  add column if not exists "autoApproved" boolean not null default false,
  add column if not exists "autoApproveReason" varchar(240);

create table if not exists public.moov_payment_proofs (
  "requestId" varchar(36) primary key,
  "mediaKey" varchar(512) not null,
  "contentType" varchar(32) not null,
  "sizeBytes" integer not null,
  "imageHash" varchar(64) not null,
  "state" public.receipt_state not null,
  "issues" text,
  "extractedReference" varchar(64),
  "extractedAmountXaf" integer,
  "transactionAt" timestamptz,
  "recipientMatches" boolean not null default false,
  "amountMatches" boolean not null default false,
  "dateMatches" boolean not null default false,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);

create unique index if not exists moov_payment_proofs_image_hash_uq on public.moov_payment_proofs ("imageHash");

create table if not exists public.payment_reference_claims (
  "referenceKey" varchar(64) primary key,
  "operator" varchar(16) not null,
  "requestId" varchar(36) not null,
  "userId" integer not null,
  "createdAt" timestamptz not null default now()
);

alter table public.moov_payment_proofs enable row level security;
alter table public.payment_reference_claims enable row level security;

do $$
declare role_name text;
begin
  foreach role_name in array array['anon', 'authenticated']
  loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on table public.moov_payment_proofs from %I', role_name);
      execute format('revoke all on table public.payment_reference_claims from %I', role_name);
    end if;
  end loop;
end $$;
