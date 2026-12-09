-- Création de compte par Passkey (sans mot de passe, email facultatif).
-- 1) Nouvelle cérémonie WebAuthn « signup » : le challenge porte l'identifiant utilisateur réservé.
alter type public.webauthn_ceremony add value if not exists 'signup';

-- 2) Données temporaires de l'inscription, liées au challenge (effacées avec lui).
alter table public.auth_webauthn_challenges
  add column if not exists "signupDisplayName" varchar(80),
  add column if not exists "signupEmail" varchar(320),
  add column if not exists "clientHash" varchar(64);

create index if not exists auth_webauthn_challenges_client_created_idx
  on public.auth_webauthn_challenges ("clientHash", "createdAt");
create index if not exists auth_webauthn_challenges_ceremony_created_idx
  on public.auth_webauthn_challenges ("ceremony", "createdAt");

-- 3) Email de récupération saisi à l'inscription, NON vérifié (jamais utilisé pour se connecter
--    ni pour un rôle) ; il pré-remplit « Ajouter un email » dans le Profil.
alter table public.user_profiles
  add column if not exists "pendingEmail" varchar(320);
