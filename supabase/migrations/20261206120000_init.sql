-- Kam Focus — schéma Postgres pour Supabase
-- Collez ce fichier entier dans Supabase → SQL Editor → Run.
-- Le serveur s’y connecte avec DATABASE_URL (rôle postgres, qui ignore le RLS).
-- Les rôles anon et authenticated n’ont aucun accès : l’application ne parle pas
-- à ces tables par l’API Data, seulement par le serveur Node.
-- Relancer le script est sans danger pour les réglages déjà présents (ON CONFLICT DO NOTHING).

CREATE TYPE "public"."airtel_payment_status" AS ENUM('awaiting_quote', 'quoted', 'submitted', 'approved', 'rejected', 'cancelled');
CREATE TYPE "public"."community_kind" AS ENUM('text', 'photo', 'video', 'link');
CREATE TYPE "public"."job_status" AS ENUM('queued', 'processing', 'retry_wait', 'completed', 'failed');
CREATE TYPE "public"."manual_code_purpose" AS ENUM('verification', 'admin_bootstrap');
CREATE TYPE "public"."project_kind" AS ENUM('image', 'video', 'music');
CREATE TYPE "public"."project_status" AS ENUM('queued', 'processing', 'completed', 'failed');
CREATE TYPE "public"."receipt_state" AS ENUM('analysing', 'review', 'mismatch', 'unavailable');
CREATE TYPE "public"."session_source" AS ENUM('legacy', 'supabase-email', 'passkey');
CREATE TYPE "public"."settlement_status" AS ENUM('initiated', 'submitted', 'approved', 'rejected');
CREATE TYPE "public"."transaction_kind" AS ENUM('credit', 'debit', 'refund', 'reserve', 'capture');
CREATE TYPE "public"."user_role" AS ENUM('user', 'admin');
CREATE TYPE "public"."webauthn_ceremony" AS ENUM('registration', 'authentication');
CREATE TABLE "airtel_payment_proofs" (
	"requestId" varchar(36) PRIMARY KEY NOT NULL,
	"mediaKey" varchar(512) NOT NULL,
	"contentType" varchar(32) NOT NULL,
	"sizeBytes" integer NOT NULL,
	"imageHash" varchar(64) NOT NULL,
	"state" "receipt_state" NOT NULL,
	"issues" text,
	"extractedReference" varchar(64),
	"extractedAmountXaf" integer,
	"transactionAt" timestamp with time zone,
	"recipientMatches" boolean DEFAULT false NOT NULL,
	"amountMatches" boolean DEFAULT false NOT NULL,
	"dateMatches" boolean DEFAULT false NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"analysisToken" varchar(36) NOT NULL,
	"lockedUntil" timestamp with time zone,
	"analysedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "airtel_payment_requests" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"requestKey" varchar(36) NOT NULL,
	"userId" integer NOT NULL,
	"amountXaf" integer NOT NULL,
	"quotedCredits" integer,
	"status" "airtel_payment_status" DEFAULT 'awaiting_quote' NOT NULL,
	"transactionReference" varchar(64),
	"transactionReferenceHash" varchar(64),
	"quotedByUserId" integer,
	"reviewedByUserId" integer,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"quotedAt" timestamp with time zone,
	"quoteExpiresAt" timestamp with time zone,
	"acceptedAt" timestamp with time zone,
	"requiresReceipt" boolean DEFAULT false NOT NULL,
	"submittedAt" timestamp with time zone,
	"reviewedAt" timestamp with time zone,
	"cancelledAt" timestamp with time zone
);
CREATE TABLE "airtel_receipt_hashes" (
	"imageHash" varchar(64) PRIMARY KEY NOT NULL,
	"requestId" varchar(36) NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "app_settings" (
	"key" varchar(64) PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "audit_logs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"actorUserId" integer,
	"action" varchar(128) NOT NULL,
	"targetType" varchar(64),
	"targetId" varchar(64),
	"metadata" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "auth_email_identities" (
	"subject" varchar(36) PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"verifiedEmail" varchar(320) NOT NULL,
	"verifiedAt" timestamp with time zone NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "auth_guest_sessions" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"installationHash" varchar(64) NOT NULL,
	"tokenHash" varchar(64) NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"revokedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"lastUsedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "auth_manual_codes" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"phoneHash" varchar(64) NOT NULL,
	"codeHash" varchar(64) NOT NULL,
	"purpose" "manual_code_purpose" NOT NULL,
	"grantAdmin" boolean DEFAULT false NOT NULL,
	"issuedByUserId" integer,
	"targetUserId" integer,
	"expiresAt" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"consumedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "auth_otp_limits" (
	"phoneHash" varchar(64) PRIMARY KEY NOT NULL,
	"sendWindowStartedAt" timestamp with time zone,
	"sendCount" integer DEFAULT 0 NOT NULL,
	"lastSentAt" timestamp with time zone,
	"verifyWindowStartedAt" timestamp with time zone,
	"verifyCount" integer DEFAULT 0 NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "auth_passkeys" (
	"credentialId" varchar(512) PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"publicKey" text NOT NULL,
	"counter" bigint DEFAULT 0 NOT NULL,
	"transports" text,
	"deviceType" varchar(32),
	"backedUp" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"lastUsedAt" timestamp with time zone
);
CREATE TABLE "auth_sessions" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"source" "session_source" DEFAULT 'legacy' NOT NULL,
	"refreshTokenHash" varchar(64) NOT NULL,
	"refreshExpiresAt" timestamp with time zone NOT NULL,
	"revokedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"lastUsedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "auth_user_security" (
	"userId" integer PRIMARY KEY NOT NULL,
	"phoneHash" varchar(64) NOT NULL,
	"isVerified" boolean DEFAULT false NOT NULL,
	"verifiedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "auth_webauthn_challenges" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"userId" integer,
	"challenge" varchar(255) NOT NULL,
	"ceremony" "webauthn_ceremony" NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"consumedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "community_comments" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"postId" varchar(36) NOT NULL,
	"userId" integer NOT NULL,
	"content" varchar(1000) NOT NULL,
	"hiddenAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "community_posts" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"authorUserId" integer NOT NULL,
	"kind" "community_kind" NOT NULL,
	"content" text NOT NULL,
	"mediaKey" varchar(512),
	"linkUrl" varchar(2048),
	"hiddenAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "community_reactions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "community_reactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"postId" varchar(36) NOT NULL,
	"userId" integer NOT NULL,
	"emoji" varchar(16) NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "crypto_payment_proofs" (
	"requestId" varchar(36) PRIMARY KEY NOT NULL,
	"mediaKey" varchar(512) NOT NULL,
	"contentType" varchar(32) NOT NULL,
	"sizeBytes" integer NOT NULL,
	"imageHash" varchar(64) NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "crypto_payment_requests" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"requestKey" varchar(36) NOT NULL,
	"userId" integer NOT NULL,
	"amountMicroUnits" integer NOT NULL,
	"quotedCredits" integer NOT NULL,
	"status" "settlement_status" DEFAULT 'initiated' NOT NULL,
	"transactionHash" varchar(128),
	"network" varchar(16) DEFAULT 'bep20' NOT NULL,
	"receiveAddress" varchar(128) DEFAULT '' NOT NULL,
	"rateFcfaPerUsdt" integer DEFAULT 606 NOT NULL,
	"chainStatus" varchar(16) DEFAULT 'unchecked' NOT NULL,
	"chainDetail" text,
	"autoApproved" boolean DEFAULT false NOT NULL,
	"autoApproveReason" varchar(240),
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"submittedAt" timestamp with time zone,
	"reviewedByUserId" integer,
	"reviewedAt" timestamp with time zone
);
CREATE TABLE "generation_jobs" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"projectId" varchar(36) NOT NULL,
	"userId" integer NOT NULL,
	"providerJobId" varchar(1024),
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"nextAttemptAt" timestamp with time zone DEFAULT now() NOT NULL,
	"lockedUntil" timestamp with time zone,
	"requestPayload" text NOT NULL,
	"lastError" text,
	"progressPercent" integer DEFAULT 0 NOT NULL,
	"progressLabel" varchar(120) DEFAULT 'Votre demande attend son tour' NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "guest_generation_usage" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "guest_generation_usage_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"userId" integer NOT NULL,
	"usageDate" date NOT NULL,
	"generationCount" integer DEFAULT 0 NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "moov_payment_requests" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"requestKey" varchar(36) NOT NULL,
	"userId" integer NOT NULL,
	"amountXaf" integer NOT NULL,
	"quotedCredits" integer NOT NULL,
	"status" "settlement_status" DEFAULT 'initiated' NOT NULL,
	"transactionReference" varchar(64),
	"transactionReferenceHash" varchar(64),
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"submittedAt" timestamp with time zone,
	"reviewedByUserId" integer,
	"reviewedAt" timestamp with time zone
);
CREATE TABLE "projects" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"kind" "project_kind" NOT NULL,
	"title" varchar(160),
	"prompt" text NOT NULL,
	"provider" varchar(64) NOT NULL,
	"model" varchar(128) NOT NULL,
	"status" "project_status" DEFAULT 'queued' NOT NULL,
	"mediaKey" varchar(512),
	"fingerprint" varchar(64) NOT NULL,
	"creditsSpent" integer DEFAULT 0 NOT NULL,
	"metadata" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "transactions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "transactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"userId" integer NOT NULL,
	"kind" "transaction_kind" NOT NULL,
	"amountCredits" integer NOT NULL,
	"idempotencyKey" varchar(128) NOT NULL,
	"referenceId" varchar(64),
	"metadata" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "users" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "users_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"openId" varchar(64) NOT NULL,
	"name" text,
	"email" varchar(320),
	"phone" varchar(32),
	"loginMethod" varchar(64),
	"role" "user_role" DEFAULT 'user' NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"lastSignedIn" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_openId_unique" UNIQUE("openId")
);
CREATE TABLE "wallets" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "wallets_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"userId" integer NOT NULL,
	"balanceCredits" integer DEFAULT 0 NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX "airtel_payment_proofs_image_hash_uq" ON "airtel_payment_proofs" USING btree ("imageHash");
CREATE UNIQUE INDEX "airtel_payment_requests_request_key_uq" ON "airtel_payment_requests" USING btree ("requestKey");
CREATE UNIQUE INDEX "airtel_payment_requests_reference_hash_uq" ON "airtel_payment_requests" USING btree ("transactionReferenceHash");
CREATE INDEX "airtel_payment_requests_user_created_idx" ON "airtel_payment_requests" USING btree ("userId","createdAt");
CREATE INDEX "airtel_payment_requests_status_created_idx" ON "airtel_payment_requests" USING btree ("status","createdAt");
CREATE INDEX "airtel_receipt_hashes_request_idx" ON "airtel_receipt_hashes" USING btree ("requestId");
CREATE INDEX "audit_actor_created_idx" ON "audit_logs" USING btree ("actorUserId","createdAt");
CREATE UNIQUE INDEX "auth_email_identities_user_id_uq" ON "auth_email_identities" USING btree ("userId");
CREATE UNIQUE INDEX "auth_email_identities_email_uq" ON "auth_email_identities" USING btree ("verifiedEmail");
CREATE UNIQUE INDEX "auth_guest_sessions_install_hash_uq" ON "auth_guest_sessions" USING btree ("installationHash");
CREATE UNIQUE INDEX "auth_guest_sessions_token_hash_uq" ON "auth_guest_sessions" USING btree ("tokenHash");
CREATE UNIQUE INDEX "auth_guest_sessions_user_uq" ON "auth_guest_sessions" USING btree ("userId");
CREATE INDEX "auth_guest_sessions_expiry_idx" ON "auth_guest_sessions" USING btree ("expiresAt","revokedAt");
CREATE INDEX "auth_manual_codes_phone_created_idx" ON "auth_manual_codes" USING btree ("phoneHash","createdAt");
CREATE INDEX "auth_manual_codes_expiry_idx" ON "auth_manual_codes" USING btree ("expiresAt","consumedAt");
CREATE INDEX "auth_passkeys_user_created_idx" ON "auth_passkeys" USING btree ("userId","createdAt");
CREATE UNIQUE INDEX "auth_sessions_refreshTokenHash_unique" ON "auth_sessions" USING btree ("refreshTokenHash");
CREATE INDEX "auth_sessions_user_revoked_idx" ON "auth_sessions" USING btree ("userId","revokedAt");
CREATE UNIQUE INDEX "auth_user_security_phone_hash_uq" ON "auth_user_security" USING btree ("phoneHash");
CREATE INDEX "auth_webauthn_challenges_user_ceremony_idx" ON "auth_webauthn_challenges" USING btree ("userId","ceremony");
CREATE INDEX "auth_webauthn_challenges_expiry_idx" ON "auth_webauthn_challenges" USING btree ("expiresAt","consumedAt");
CREATE INDEX "community_comments_post_created_idx" ON "community_comments" USING btree ("postId","createdAt");
CREATE INDEX "community_comments_user_created_idx" ON "community_comments" USING btree ("userId","createdAt");
CREATE INDEX "community_comments_hidden_idx" ON "community_comments" USING btree ("hiddenAt");
CREATE INDEX "community_posts_created_idx" ON "community_posts" USING btree ("createdAt");
CREATE INDEX "community_posts_hidden_created_idx" ON "community_posts" USING btree ("hiddenAt","createdAt");
CREATE INDEX "community_posts_author_created_idx" ON "community_posts" USING btree ("authorUserId","createdAt");
CREATE UNIQUE INDEX "community_reactions_post_user_uq" ON "community_reactions" USING btree ("postId","userId");
CREATE INDEX "community_reactions_post_emoji_idx" ON "community_reactions" USING btree ("postId","emoji");
CREATE UNIQUE INDEX "crypto_payment_proofs_image_hash_uq" ON "crypto_payment_proofs" USING btree ("imageHash");
CREATE UNIQUE INDEX "crypto_payment_requests_request_key_uq" ON "crypto_payment_requests" USING btree ("requestKey");
CREATE UNIQUE INDEX "crypto_payment_requests_tx_hash_uq" ON "crypto_payment_requests" USING btree ("transactionHash");
CREATE INDEX "crypto_payment_requests_user_created_idx" ON "crypto_payment_requests" USING btree ("userId","createdAt");
CREATE INDEX "crypto_payment_requests_status_created_idx" ON "crypto_payment_requests" USING btree ("status","createdAt");
CREATE INDEX "generation_jobs_status_next_idx" ON "generation_jobs" USING btree ("status","nextAttemptAt");
CREATE INDEX "generation_jobs_user_created_idx" ON "generation_jobs" USING btree ("userId","createdAt");
CREATE UNIQUE INDEX "guest_generation_usage_user_day_uq" ON "guest_generation_usage" USING btree ("userId","usageDate");
CREATE INDEX "guest_generation_usage_day_idx" ON "guest_generation_usage" USING btree ("usageDate");
CREATE UNIQUE INDEX "moov_payment_requests_request_key_uq" ON "moov_payment_requests" USING btree ("requestKey");
CREATE UNIQUE INDEX "moov_payment_requests_reference_hash_uq" ON "moov_payment_requests" USING btree ("transactionReferenceHash");
CREATE INDEX "moov_payment_requests_user_created_idx" ON "moov_payment_requests" USING btree ("userId","createdAt");
CREATE INDEX "moov_payment_requests_status_created_idx" ON "moov_payment_requests" USING btree ("status","createdAt");
CREATE UNIQUE INDEX "projects_fingerprint_uq" ON "projects" USING btree ("fingerprint");
CREATE INDEX "projects_user_created_idx" ON "projects" USING btree ("userId","createdAt");
CREATE UNIQUE INDEX "transactions_idempotency_uq" ON "transactions" USING btree ("idempotencyKey");
CREATE INDEX "transactions_user_created_idx" ON "transactions" USING btree ("userId","createdAt");
CREATE UNIQUE INDEX "users_phone_uq" ON "users" USING btree ("phone");
CREATE UNIQUE INDEX "wallets_user_id_uq" ON "wallets" USING btree ("userId");

-- Réglages d’administration. 1 crédit = 1 FCFA. La vidéo part en 360p, segments de 8 à 15 s.
insert into public.app_settings (key, value) values
  ('credit_unit_fcfa', '1'),
  ('default_video_resolution', '360p'),
  ('video_segment_min_seconds', '8'),
  ('video_segment_max_seconds', '15'),
  ('moov_default_enabled', 'true'),
  ('usdt_fcfa_rate', '606')
on conflict (key) do nothing;

-- updatedAt est tenu à jour par la base.
create or replace function public.kam_focus_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new."updatedAt" = now();
  return new;
end;
$$;

revoke all on function public.kam_focus_touch_updated_at() from public;

do $$
declare
  t text;
begin
  for t in
    select c.table_name
    from information_schema.columns c
    where c.table_schema = 'public' and c.column_name = 'updatedAt'
  loop
    execute format('drop trigger if exists kam_focus_touch_updated_at on public.%I', t);
    execute format(
      'create trigger kam_focus_touch_updated_at before update on public.%I for each row execute function public.kam_focus_touch_updated_at()',
      t
    );
  end loop;
end $$;

-- RLS activé, aucune policy : anon/authenticated ne voient aucune ligne.
-- Ne forcez pas le RLS : le rôle postgres du serveur doit continuer à lire et écrire.
do $$
declare
  t text;
  role_name text;
begin
  for t in
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
      and table_name in (
        'users','wallets','transactions','projects','generation_jobs','community_posts',
        'community_comments','community_reactions','audit_logs','auth_user_security',
        'auth_sessions','auth_email_identities','auth_guest_sessions','guest_generation_usage',
        'auth_otp_limits','auth_manual_codes','auth_passkeys','auth_webauthn_challenges',
        'airtel_payment_requests','moov_payment_requests','airtel_payment_proofs',
        'airtel_receipt_hashes','crypto_payment_requests','crypto_payment_proofs','app_settings'
      )
  loop
    execute format('alter table public.%I enable row level security', t);
    foreach role_name in array array['anon', 'authenticated']
    loop
      if exists (select 1 from pg_roles where rolname = role_name) then
        execute format('revoke all on table public.%I from %I', t, role_name);
      end if;
    end loop;
  end loop;
end $$;

-- Bucket privé pour vidéos, images et reçus. 100 Mio par fichier.
-- Seule la clé service_role (serveur) écrit dedans. Aucune policy publique.
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('media', 'media', false, 104857600)
    on conflict (id) do update
      set public = excluded.public,
          file_size_limit = excluded.file_size_limit;
  end if;
end $$;
