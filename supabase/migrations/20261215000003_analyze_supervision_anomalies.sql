-- ============================================================
-- ANALYZE semanal: tabla `supervision_anomalies` + horario definitivo
-- ============================================================
-- El cron `bh-db-analyze-weekly` (creado el 15/12/2026 en la migración
-- 20261215000001) ya quedó VERIFICADO corriendo contra producción: 5
-- corridas `succeeded` con el schedule de prueba `* * * * *` (~8 s cada
-- una) y `last_analyze` actualizado en las tablas grandes.
--
-- Esta migración:
--   1. Agrega `supervision_anomalies` a la lista (la tabla de anomalías
--      del motor de supervisión: la última tabla grande con estadísticas
--      viejas — `last_analyze` del 07/12/2026).
--   2. Deja el horario DEFINITIVO: domingos 09:30 UTC.
--
-- REGLA DURA: `cron.alter_job` REEMPLAZA el command ENTERO (05/12/2026:
-- al "endurecer" la retención se dejó un command con una sola llamada y
-- las otras dos dejaron de correr en silencio). Por eso el command
-- COMPLETO se re-declara acá.
-- ============================================================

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
    ANALYZE public.supervision_anomalies;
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

-- Las tablas que nunca fueron analizadas quedan con estadísticas al día
-- desde el mismo momento del deploy (no hace falta esperar al domingo).
ANALYZE public.supervision_anomalies;
