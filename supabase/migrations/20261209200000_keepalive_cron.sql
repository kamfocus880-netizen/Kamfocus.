-- Second pinger indépendant (gratuit) : pg_cron + pg_net appellent /api/health toutes les 5 minutes.
-- Garde aussi le projet Supabase actif (activité dans la base).
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Ping toutes les 5 minutes (délai 30 s pour tolérer un démarrage à froid de Render).
select cron.schedule(
  'kam-focus-keepalive-ping',
  '*/5 * * * *',
  $$select net.http_get(url := 'https://kam-focus.onrender.com/api/health', timeout_milliseconds := 30000)$$
);

-- Nettoyage quotidien (03:17 UTC) : réponses HTTP de plus de 2 jours et historique cron de plus de 7 jours.
select cron.schedule(
  'kam-focus-keepalive-cleanup',
  '17 3 * * *',
  $$
    delete from net._http_response where created < now() - interval '2 days';
    delete from cron.job_run_details where end_time < now() - interval '7 days';
  $$
);
