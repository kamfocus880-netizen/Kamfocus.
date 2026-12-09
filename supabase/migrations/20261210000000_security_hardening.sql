-- Durcissement sécurité (2026-12-10) : avertissements du linter Supabase.
-- 1) Fonction trigger : search_path figé (lint 0011).
alter function public.kam_focus_touch_updated_at() set search_path = pg_catalog, public;
revoke execute on function public.kam_focus_touch_updated_at() from public, anon, authenticated;

-- 2) Fonction d'event trigger SECURITY DEFINER exposée via /rest/v1/rpc (lints 0028/0029).
--    Un event trigger s'exécute sans vérification du droit EXECUTE : le retirer ne change rien à son rôle.
do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname = 'rls_auto_enable') then
    execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end $$;

-- 3) Défense en profondeur : aucun accès direct anon/authenticated aux tables de l'app (le serveur utilise kam_focus_app).
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
