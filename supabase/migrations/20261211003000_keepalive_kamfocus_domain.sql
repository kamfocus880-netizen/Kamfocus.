-- 2026-12-11 (Wren) Keep-alive : le ping pg_cron/pg_net vise désormais le domaine public https://kamfocus.com.
-- (/api/health n'est pas redirigé sur kam-focus.onrender.com, mais kamfocus.com répond 200 directement.)
-- Nettoyage quotidien : réponses pg_net et historique cron de plus d'1 jour (pg_net purge déjà ses réponses après 6 h).
select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'kam-focus-keepalive-ping'),
  command := $cmd$select net.http_get(url := 'https://kamfocus.com/api/health', timeout_milliseconds := 30000)$cmd$
);

select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'kam-focus-keepalive-cleanup'),
  command := $cmd$
    delete from net._http_response where created < now() - interval '1 day';
    delete from cron.job_run_details where end_time < now() - interval '1 day';
  $cmd$
);
