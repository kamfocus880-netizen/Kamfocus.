CREATE TYPE "public"."airtel_payment_status" AS ENUM('awaiting_quote', 'quoted', 'submitted', 'approved', 'rejected', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."community_kind" AS ENUM('text', 'photo', 'video', 'link');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('queued', 'processing', 'retry_wait', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."manual_code_purpose" AS ENUM('verification', 'admin_bootstrap');--> statement-breakpoint
CREATE TYPE "public"."project_kind" AS ENUM('image', 'video', 'music');--> statement-breakpoint
CREATE TYPE "public"."project_status" AS ENUM('queued', 'processing', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."receipt_state" AS ENUM('analysing', 'review', 'mismatch', 'unavailable');--> statement-breakpoint
CREATE TYPE "public"."session_source" AS ENUM('legacy', 'supabase-email', 'passkey');--> statement-breakpoint
CREATE TYPE "public"."settlement_status" AS ENUM('initiated', 'submitted', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."transaction_kind" AS ENUM('credit', 'debit', 'refund', 'reserve', 'capture');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('user', 'admin');--> statement-breakpoint
CREATE TYPE "public"."webauthn_ceremony" AS ENUM('registration', 'authentication');--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "airtel_receipt_hashes" (
	"imageHash" varchar(64) PRIMARY KEY NOT NULL,
	"requestId" varchar(36) NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_settings" (
	"key" varchar(64) PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"actorUserId" integer,
	"action" varchar(128) NOT NULL,
	"targetType" varchar(64),
	"targetId" varchar(64),
	"metadata" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_email_identities" (
	"subject" varchar(36) PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"verifiedEmail" varchar(320) NOT NULL,
	"verifiedAt" timestamp with time zone NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "auth_user_security" (
	"userId" integer PRIMARY KEY NOT NULL,
	"phoneHash" varchar(64) NOT NULL,
	"isVerified" boolean DEFAULT false NOT NULL,
	"verifiedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_webauthn_challenges" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"userId" integer,
	"challenge" varchar(255) NOT NULL,
	"ceremony" "webauthn_ceremony" NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"consumedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "community_comments" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"postId" varchar(36) NOT NULL,
	"userId" integer NOT NULL,
	"content" varchar(1000) NOT NULL,
	"hiddenAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "community_reactions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "community_reactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"postId" varchar(36) NOT NULL,
	"userId" integer NOT NULL,
	"emoji" varchar(16) NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crypto_payment_proofs" (
	"requestId" varchar(36) PRIMARY KEY NOT NULL,
	"mediaKey" varchar(512) NOT NULL,
	"contentType" varchar(32) NOT NULL,
	"sizeBytes" integer NOT NULL,
	"imageHash" varchar(64) NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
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
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"submittedAt" timestamp with time zone,
	"reviewedByUserId" integer,
	"reviewedAt" timestamp with time zone
);
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "guest_generation_usage" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "guest_generation_usage_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"userId" integer NOT NULL,
	"usageDate" date NOT NULL,
	"generationCount" integer DEFAULT 0 NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "wallets" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "wallets_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"userId" integer NOT NULL,
	"balanceCredits" integer DEFAULT 0 NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "airtel_payment_proofs_image_hash_uq" ON "airtel_payment_proofs" USING btree ("imageHash");--> statement-breakpoint
CREATE UNIQUE INDEX "airtel_payment_requests_request_key_uq" ON "airtel_payment_requests" USING btree ("requestKey");--> statement-breakpoint
CREATE UNIQUE INDEX "airtel_payment_requests_reference_hash_uq" ON "airtel_payment_requests" USING btree ("transactionReferenceHash");--> statement-breakpoint
CREATE INDEX "airtel_payment_requests_user_created_idx" ON "airtel_payment_requests" USING btree ("userId","createdAt");--> statement-breakpoint
CREATE INDEX "airtel_payment_requests_status_created_idx" ON "airtel_payment_requests" USING btree ("status","createdAt");--> statement-breakpoint
CREATE INDEX "airtel_receipt_hashes_request_idx" ON "airtel_receipt_hashes" USING btree ("requestId");--> statement-breakpoint
CREATE INDEX "audit_actor_created_idx" ON "audit_logs" USING btree ("actorUserId","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_email_identities_user_id_uq" ON "auth_email_identities" USING btree ("userId");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_email_identities_email_uq" ON "auth_email_identities" USING btree ("verifiedEmail");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_guest_sessions_install_hash_uq" ON "auth_guest_sessions" USING btree ("installationHash");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_guest_sessions_token_hash_uq" ON "auth_guest_sessions" USING btree ("tokenHash");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_guest_sessions_user_uq" ON "auth_guest_sessions" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "auth_guest_sessions_expiry_idx" ON "auth_guest_sessions" USING btree ("expiresAt","revokedAt");--> statement-breakpoint
CREATE INDEX "auth_manual_codes_phone_created_idx" ON "auth_manual_codes" USING btree ("phoneHash","createdAt");--> statement-breakpoint
CREATE INDEX "auth_manual_codes_expiry_idx" ON "auth_manual_codes" USING btree ("expiresAt","consumedAt");--> statement-breakpoint
CREATE INDEX "auth_passkeys_user_created_idx" ON "auth_passkeys" USING btree ("userId","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_sessions_refreshTokenHash_unique" ON "auth_sessions" USING btree ("refreshTokenHash");--> statement-breakpoint
CREATE INDEX "auth_sessions_user_revoked_idx" ON "auth_sessions" USING btree ("userId","revokedAt");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_user_security_phone_hash_uq" ON "auth_user_security" USING btree ("phoneHash");--> statement-breakpoint
CREATE INDEX "auth_webauthn_challenges_user_ceremony_idx" ON "auth_webauthn_challenges" USING btree ("userId","ceremony");--> statement-breakpoint
CREATE INDEX "auth_webauthn_challenges_expiry_idx" ON "auth_webauthn_challenges" USING btree ("expiresAt","consumedAt");--> statement-breakpoint
CREATE INDEX "community_comments_post_created_idx" ON "community_comments" USING btree ("postId","createdAt");--> statement-breakpoint
CREATE INDEX "community_comments_user_created_idx" ON "community_comments" USING btree ("userId","createdAt");--> statement-breakpoint
CREATE INDEX "community_comments_hidden_idx" ON "community_comments" USING btree ("hiddenAt");--> statement-breakpoint
CREATE INDEX "community_posts_created_idx" ON "community_posts" USING btree ("createdAt");--> statement-breakpoint
CREATE INDEX "community_posts_hidden_created_idx" ON "community_posts" USING btree ("hiddenAt","createdAt");--> statement-breakpoint
CREATE INDEX "community_posts_author_created_idx" ON "community_posts" USING btree ("authorUserId","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "community_reactions_post_user_uq" ON "community_reactions" USING btree ("postId","userId");--> statement-breakpoint
CREATE INDEX "community_reactions_post_emoji_idx" ON "community_reactions" USING btree ("postId","emoji");--> statement-breakpoint
CREATE UNIQUE INDEX "crypto_payment_proofs_image_hash_uq" ON "crypto_payment_proofs" USING btree ("imageHash");--> statement-breakpoint
CREATE UNIQUE INDEX "crypto_payment_requests_request_key_uq" ON "crypto_payment_requests" USING btree ("requestKey");--> statement-breakpoint
CREATE UNIQUE INDEX "crypto_payment_requests_tx_hash_uq" ON "crypto_payment_requests" USING btree ("transactionHash");--> statement-breakpoint
CREATE INDEX "crypto_payment_requests_user_created_idx" ON "crypto_payment_requests" USING btree ("userId","createdAt");--> statement-breakpoint
CREATE INDEX "crypto_payment_requests_status_created_idx" ON "crypto_payment_requests" USING btree ("status","createdAt");--> statement-breakpoint
CREATE INDEX "generation_jobs_status_next_idx" ON "generation_jobs" USING btree ("status","nextAttemptAt");--> statement-breakpoint
CREATE INDEX "generation_jobs_user_created_idx" ON "generation_jobs" USING btree ("userId","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "guest_generation_usage_user_day_uq" ON "guest_generation_usage" USING btree ("userId","usageDate");--> statement-breakpoint
CREATE INDEX "guest_generation_usage_day_idx" ON "guest_generation_usage" USING btree ("usageDate");--> statement-breakpoint
CREATE UNIQUE INDEX "moov_payment_requests_request_key_uq" ON "moov_payment_requests" USING btree ("requestKey");--> statement-breakpoint
CREATE UNIQUE INDEX "moov_payment_requests_reference_hash_uq" ON "moov_payment_requests" USING btree ("transactionReferenceHash");--> statement-breakpoint
CREATE INDEX "moov_payment_requests_user_created_idx" ON "moov_payment_requests" USING btree ("userId","createdAt");--> statement-breakpoint
CREATE INDEX "moov_payment_requests_status_created_idx" ON "moov_payment_requests" USING btree ("status","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_fingerprint_uq" ON "projects" USING btree ("fingerprint");--> statement-breakpoint
CREATE INDEX "projects_user_created_idx" ON "projects" USING btree ("userId","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "transactions_idempotency_uq" ON "transactions" USING btree ("idempotencyKey");--> statement-breakpoint
CREATE INDEX "transactions_user_created_idx" ON "transactions" USING btree ("userId","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "users_phone_uq" ON "users" USING btree ("phone");--> statement-breakpoint
CREATE UNIQUE INDEX "wallets_user_id_uq" ON "wallets" USING btree ("userId");