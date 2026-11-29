-- ---------------------------------------------------------------------------
-- Habilitación de los vencimientos de alquiler (P2, 2026-11-29).
-- Aplicar SOLO después de revisar el dry_run en producción y con OK del dueño.
--
-- Usa cron.alter_job (NO unschedule+schedule) para conservar el jobid y el
-- historial de corridas. El comando es el MISMO del arranque, sin dry_run.
-- ---------------------------------------------------------------------------

DO $do$
DECLARE
  v_jobid bigint;
BEGIN
  SELECT jobid INTO v_jobid
    FROM cron.job
   WHERE jobname = 'alquileres-contract-reminder';

  IF v_jobid IS NULL THEN
    RAISE EXCEPTION 'Falta el cron alquileres-contract-reminder: aplicar primero 20261129000002';
  END IF;

  PERFORM cron.alter_job(
    job_id => v_jobid,
    schedule => '0 11 * * *',
    command => $cmd$
  SELECT net.http_post(
    url := 'https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/alquileres-contract-reminder',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (SELECT value->>'secret' FROM public.zernio_config WHERE key = 'sync_secret' LIMIT 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $cmd$
  );
END
$do$;
