-- ============================================================
-- REDISEÑO DEL MANTENIMIENTO FÍSICO DE LA BASE (15/12/2026)
-- ============================================================
-- QUÉ PASÓ: el cron `bh-vacuum-full-weekly` (creado el 05/12/2026) NUNCA
-- pudo correr. pg_cron ejecuta cada job DENTRO de una transacción y
-- `VACUUM` está prohibido ahí:
--   · Error original: "VACUUM cannot run inside a transaction block"
--   · Se probó la receta habitual (PROCEDURE con COMMIT entre tablas): el
--     COMMIT SÍ lo acepta pg_cron, pero el VACUUM dentro del procedimiento se
--     rechaza igual → "VACUUM cannot be executed from a function" (Postgres
--     exige que el VACUUM sea el comando de primer nivel de una sesión).
--   · dblink no sirve: el rol `postgres` de Supabase NO es superuser y
--     dblink exige password para una conexión sin password
--     ("password or GSSAPI delegated credentials required").
-- CONCLUSIÓN (medida, no supuesta): el VACUUM FULL tiene que correr FUERA de
-- Postgres. Se mudó al CI (workflow .github/workflows/db-maintenance.yml +
-- scripts/db-vacuum-full.mjs), que usa las credenciales que YA están en el
-- repo (SUPABASE_ACCESS_TOKEN + SUPABASE_PROJECT_REF) contra el endpoint
-- /database/query, que corre en autocommit → ahí el VACUUM SÍ es legal
-- (verificado el 15/12/2026: VACUUM FULL sobre audit_log compactó sus
-- particiones y bajó la base de 913 MB a 775 MB).
--
-- ESTA MIGRACIÓN:
--   1. Da de baja el cron imposible (`bh-vacuum-full-weekly`).
--   2. Pone la purga de telemetría de pg_cron ANTES del mantenimiento
--      (09:00 UTC) para que el compactado del CI venusca el bloat que deja.
--   3. Deja un cron semanal de ANALYZE (09:30 UTC): ANALYZE SÍ puede correr
--      dentro de una transacción y mantiene las estadísticas del planner al
--      día en las tablas grandes (la causa real del gasto de IO: tablas con
--      `last_analyze IS NULL` ⇒ el planner no usaba los índices y todo era
--      seq scan).
--   4. Cierra las alertas `cron_failed` de los jobs dados de baja, con la
--      nota de por qué (una alarma que nunca se cierra enseña a ignorar las
--      alarmas).
--   5. Expone `bh_vacuum_full_targets()`: la lista de tablas que el CI debe
--      compactar (una sola fuente de verdad para el script y para el guard).
--
-- NADA destructivo: ANALYZE sólo recalcula estadísticas; la única escritura
-- es el estado de las alertas (resolved) y el esquema de cron.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Dar de baja el cron imposible
-- ------------------------------------------------------------
DO $cron$
DECLARE
  v_jobid bigint;
BEGIN
  SELECT jobid INTO v_jobid FROM cron.job WHERE jobname = 'bh-vacuum-full-weekly';
  IF v_jobid IS NOT NULL THEN
    PERFORM cron.unschedule(v_jobid);
    RAISE NOTICE 'bh-vacuum-full-weekly dado de baja (VACUUM no puede correr en pg_cron)';
  END IF;
END $cron$;

-- ------------------------------------------------------------
-- 2. Purga de telemetría de pg_cron: 09:00 UTC (antes del compactado)
-- ------------------------------------------------------------
-- REGLA DURA: `cron.alter_job` REEMPLAZA el command ENTERO (05/12/2026: al
-- "endurecer" la retención se dejó un command con una sola llamada y las
-- otras dos dejaron de correr en silencio). Por eso el command completo se
-- re-declara acá.
DO $cron$
DECLARE
  v_jobid bigint;
  v_cmd  text := 'DELETE FROM cron.job_run_details WHERE start_time < now() - interval ''30 days'';';
BEGIN
  SELECT jobid INTO v_jobid FROM cron.job WHERE jobname = 'bh-job-run-details-purge-weekly';
  IF v_jobid IS NOT NULL THEN
    PERFORM cron.alter_job(v_jobid, schedule => '0 9 * * 0', command => v_cmd);
  ELSE
    PERFORM cron.schedule('bh-job-run-details-purge-weekly', '0 9 * * 0', v_cmd);
  END IF;
END $cron$;

-- ------------------------------------------------------------
-- 3. ANALYZE semanal (09:30 UTC) — SÍ corre dentro de pg_cron
-- ------------------------------------------------------------
DO $cron$
DECLARE
  v_jobid bigint;
  v_cmd  text := $cmd$
    ANALYZE public.audit_log;
    ANALYZE public.audit_log_archive;
    ANALYZE public.ml_webhook_events;
    ANALYZE public.ml_webhook_events_archive;
    ANALYZE public.ml_sync_queue;
    ANALYZE public.ml_sync_queue_success_archive;
    ANALYZE public.ml_sync_queue_failed_archive;
    ANALYZE public.ml_sync_history;
    ANALYZE public.ml_sync_history_success_archive;
    ANALYZE public.supervision_baselines;
    ANALYZE public.supervision_baselines_archive;
    ANALYZE public.alquileres_snapshots_archive;
    ANALYZE cron.job_run_details;
  $cmd$;
BEGIN
  SELECT jobid INTO v_jobid FROM cron.job WHERE jobname = 'bh-db-analyze-weekly';
  IF v_jobid IS NOT NULL THEN
    PERFORM cron.alter_job(v_jobid, schedule => '30 9 * * 0', command => v_cmd);
  ELSE
    PERFORM cron.schedule('bh-db-analyze-weekly', '30 9 * * 0', v_cmd);
  END IF;
END $cron$;

-- ------------------------------------------------------------
-- 4. Cerrar las alertas de los jobs dados de baja
-- ------------------------------------------------------------
UPDATE public.supervision_alerts
   SET status = 'resolved',
       resolved_at = now(),
       notes = COALESCE(notes || ' | ', '') ||
         '15/12/2026: job dado de baja — VACUUM no puede ejecutarse dentro de pg_cron '
         '(probado: "VACUUM cannot run inside a transaction block" y "VACUUM cannot be executed '
         'from a function"; dblink no sirve porque el rol postgres no es superuser). El mantenimiento '
         'físico (VACUUM FULL) pasó al CI: workflow db-maintenance.yml + scripts/db-vacuum-full.mjs. '
         'En su lugar quedó el cron bh-db-analyze-weekly (ANALYZE, que sí corre en pg_cron).'
 WHERE alert_type = 'cron_failed'
   AND status IN ('open', 'assigned', 'investigating', 'acknowledged')
   AND evidence ->> 'jobname' IN ('bh-vacuum-full-weekly', 'bh-vacuum-probe');

-- ------------------------------------------------------------
-- 5. Lista de tablas para el VACUUM FULL del CI (fuente de verdad)
-- ------------------------------------------------------------
-- El script del CI la consulta y compacta una por una (cada VACUUM va en su
-- propia request al endpoint /database/query ⇒ autocommit ⇒ legal).
-- `audit_log` es particionada: VACUUM FULL sobre el PADRE compacta TODAS sus
-- particiones (verificado el 15/12/2026: la partición de Nov pasó de 208 MB a
-- 113 MB).
CREATE OR REPLACE FUNCTION public.bh_vacuum_full_targets()
RETURNS TABLE (tabla text, tamano text)
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
  SELECT c.relname::text,
         pg_size_pretty(pg_total_relation_size(c.oid))::text
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE (n.nspname = 'public'
          AND c.relname IN (
            'audit_log', 'audit_log_archive',
            'ml_webhook_events', 'ml_webhook_events_archive',
            'ml_sync_queue', 'ml_sync_queue_success_archive', 'ml_sync_queue_failed_archive',
            'ml_sync_history', 'ml_sync_history_success_archive',
            'supervision_baselines', 'supervision_baselines_archive',
            'alquileres_snapshots_archive'
          ))
      OR (n.nspname = 'cron' AND c.relname = 'job_run_details')
   ORDER BY pg_total_relation_size(c.oid) DESC;
$fn$;

REVOKE ALL ON FUNCTION public.bh_vacuum_full_targets() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bh_vacuum_full_targets() TO service_role;
