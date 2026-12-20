-- ============================================
-- 20261220000002 — crons 21 y 24 pasan a x-sync-secret + timeout 30s
-- ============================================
-- MOTIVO (auditoría 20/12/2026, C1): los jobs 21 (visits-reminders →
-- visits-process-reminders) y 24 (ml-questions-sweep) llamaban a sus edge
-- functions SIN x-sync-secret (headers solo Content-Type). Esas funciones
-- ahora exigen el secret (gate estricto `if (!secret || header !== secret) →
-- 401`): sin el header, los recordatorios de visitas y el barrido de
-- preguntas de ML morirían con 401 EN SILENCIO (net.http_post siempre
-- devuelve "1 row" y pg_cron marca succeeded — el mismo bug de los 4 crons
-- del 2026-10-15).
--
-- Fix: cron.alter_job (conserva jobid e historial) re-declarando el comando
-- COMPLETO con el header x-sync-secret leído en runtime de
-- public.zernio_config(key='sync_secret') y timeout_milliseconds := 30000
-- (el default de 5 s de pg_net ya dio timeouts en este proyecto). Mismo
-- patrón que 20261128000005 (zernio-sync / backup-snapshot).
--
-- ⚠️ Regla dura de AGENTS.md: cron.alter_job REEMPLAZA el command ENTERO →
--    acá se re-declara completo (no basta con agregar el header).
--
-- ⚠️ ORDEN DE DESPLIEGUE: aplicar esta migración ANTES del push de las dos
--    edge functions gateadas. Entre la migración y el deploy, las funciones
--    viejas (sin gate) aceptan el request con o sin secret; al deployar la
--    versión gateada, los crons ya mandan el secret.
-- ============================================

DO $mig$
DECLARE
  v_jobid bigint;
  v_cmd text;
BEGIN
  -- Job 21: visits-reminders → visits-process-reminders
  SELECT jobid INTO v_jobid FROM cron.job WHERE jobname = 'visits-reminders';
  IF v_jobid IS NULL THEN
    RAISE WARNING '[20261220000002] no existe el job visits-reminders (¿renombre?)';
  ELSE
    PERFORM cron.alter_job(
      job_id => v_jobid,
      command => $cmd$
  SELECT net.http_post(
    url := 'https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/visits-process-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (SELECT value->>'secret' FROM public.zernio_config WHERE key = 'sync_secret' LIMIT 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  ) AS request_id;
  $cmd$
    );
  END IF;

  -- Job 24: ml-questions-sweep → ml-questions-sweep
  SELECT jobid INTO v_jobid FROM cron.job WHERE jobname = 'ml-questions-sweep';
  IF v_jobid IS NULL THEN
    RAISE WARNING '[20261220000002] no existe el job ml-questions-sweep (¿renombre?)';
  ELSE
    PERFORM cron.alter_job(
      job_id => v_jobid,
      command => $cmd$
  SELECT net.http_post(
    url := 'https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/ml-questions-sweep',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (SELECT value->>'secret' FROM public.zernio_config WHERE key = 'sync_secret' LIMIT 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  ) AS request_id;
  $cmd$
    );
  END IF;

  -- VERIFICACIÓN (falla ruidoso si algún command quedó sin el header o sin
  -- el timeout): mejor un error de migración que un cron mudo en producción.
  SELECT command INTO v_cmd FROM cron.job WHERE jobname = 'visits-reminders';
  IF v_cmd IS NULL OR v_cmd NOT LIKE '%x-sync-secret%' OR v_cmd NOT LIKE '%timeout_milliseconds := 30000%' THEN
    RAISE EXCEPTION '[20261220000002] el command de visits-reminders no quedó con x-sync-secret + timeout';
  END IF;
  SELECT command INTO v_cmd FROM cron.job WHERE jobname = 'ml-questions-sweep';
  IF v_cmd IS NULL OR v_cmd NOT LIKE '%x-sync-secret%' OR v_cmd NOT LIKE '%timeout_milliseconds := 30000%' THEN
    RAISE EXCEPTION '[20261220000002] el command de ml-questions-sweep no quedó con x-sync-secret + timeout';
  END IF;
END
$mig$;