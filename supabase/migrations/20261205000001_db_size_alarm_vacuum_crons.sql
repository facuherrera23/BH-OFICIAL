-- ============================================================
-- PREVENCIÓN DEL INCIDENTE DEL 05/12/2026 (disco lleno → crash-loop)
-- ============================================================
-- Qué pasó: la base creció a 1.21 GB (límite free: 500 MB), el volumen
-- físico se llenó y Postgres entró en crash-loop ("could not write to
-- file pg_wal/xlogtemp: No space left on device") cada ~25 segundos.
-- Ni SQL, ni backups (free no tiene), ni expansión de disco (fixed en free).
--
-- Esta migración instala la defensa permanente:
--   1. bh_check_db_size(): alarma horaria de tamaño (400/460 MB) con el
--      mismo patrón open/resolve de bh_check_io_budget().
--   2. Cron bh-vacuum-full-weekly: multi-statement con 12 VACUUM
--      (FULL, ANALYZE) sobre las tablas que purgan filas y el PADRE
--      audit_log (cascada probada a todas sus particiones) — los crons
--      de retención borran filas pero pg_database_size no baja sin
--      VACUUM FULL (la causa silenciosa de este incidente).
--   3. Purga semanal de cron.job_run_details >30 días (telemetría de
--      pg_cron: 151k filas / 75 MB al momento del incidente, nunca
--      analizada ni purgada).
--
-- Regla dura: NADA destructivo aquí — solo alarmas, VACUUM (compacta, no
-- borra filas) y DELETE de telemetría >30 días. Cero datos de negocio.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Alarma horaria de tamaño de base
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bh_check_db_size(
  p_warn_mb numeric DEFAULT 400,
  p_crit_mb numeric DEFAULT 460
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_mb            numeric;
  v_open_alert    integer := 0;
  v_created       integer := 0;
  v_resolved      integer := 0;
  v_severity      text;
BEGIN
  SELECT round(pg_database_size('postgres') / 1024.0 / 1024, 1) INTO v_mb;

  IF v_mb IS NULL THEN
    RETURN jsonb_build_object('error', 'no pg_database_size');
  END IF;

  SELECT count(*) INTO v_open_alert
  FROM public.supervision_alerts
  WHERE alert_type = 'db_size' AND status IN ('open', 'assigned', 'investigating', 'acknowledged');

  IF v_mb >= p_crit_mb THEN
    v_severity := 'critical';
  ELSIF v_mb >= p_warn_mb THEN
    v_severity := 'high';
  END IF;

  IF v_severity IS NOT NULL THEN
    IF v_open_alert = 0 THEN
      INSERT INTO public.supervision_alerts
        (module, severity, alert_type, title, description, evidence, status)
      VALUES (
        'supervision',
        v_severity,
        'db_size',
        'Tamaño de base cerca del límite del plan',
        format('La base ocupa %s MB (umbral aviso %s MB, crítico %s MB; límite free: 500 MB). Incidente 05/12/2026: al llenarse el disco Postgres entra en crash-loop y el sistema cae completo. Acción: ejecutar las purgas de retención + el VACUUM FULL semanal (bh-vacuum-full-weekly) y revisar crecimiento de auditoría.',
               v_mb, p_warn_mb, p_crit_mb),
        jsonb_build_object('mb', v_mb, 'warn_mb', p_warn_mb, 'crit_mb', p_crit_mb,
                           'limite_free_mb', 500, 'incidente', '2026-12-05'),
        'open'
      );
      v_created := 1;
    END IF;
  ELSE
    UPDATE public.supervision_alerts
       SET status = 'resolved', resolved_at = now()
     WHERE alert_type = 'db_size' AND status IN ('open', 'assigned', 'investigating', 'acknowledged');
    IF FOUND THEN
      v_resolved := 1;
    END IF;
  END IF;

  RETURN jsonb_build_object('mb', v_mb, 'warn_mb', p_warn_mb, 'crit_mb', p_crit_mb,
                            'alerta_creada', v_created, 'alerta_resuelta', v_resolved);
END $fn$;

REVOKE ALL ON FUNCTION public.bh_check_db_size(numeric, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bh_check_db_size(numeric, numeric) TO service_role;

-- ------------------------------------------------------------
-- 2. Mantenimiento físico semanal: VACUUM (FULL, ANALYZE)
-- ------------------------------------------------------------
-- Los crons de retención borran filas, pero sin VACUUM FULL el archivo
-- físico conserva el espacio y pg_database_size nunca baja (causa
-- silenciosa del incidente).
--
-- VALIDADO EN POSTGRES 17 LOCAL (05/12/2026):
--   · El multi-statement corre en el protocolo simple que usa pg_cron y
--     VACUUM (FULL) ejecuta sin error (probado con 2 tablas encadenadas).
--   · VACUUM (FULL) sobre el PADRE audit_log COMPACTA TODAS sus
--     particiones (probado: partición con 6.9 MB de bloat → 16 kB).
-- Ordenado por impacto: job_run_details primero (75 MB), luego la
-- auditoría (cascada a particiones), luego el resto de telemetría.
-- Domingos 09:00 UTC = 06:00 ART (mínimo tráfico; VACUUM FULL pide
-- lock exclusivo de cada tabla mientras compacta).
DO $cron$
BEGIN
  -- Alarma horaria de tamaño (:40 — sin chocar con captación :20, IO :30, baselines :00).
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'bh-db-size-check-hourly') THEN
    PERFORM cron.schedule(
      'bh-db-size-check-hourly',
      '40 * * * *',
      'SELECT public.bh_check_db_size();'
    );
  END IF;

  -- VACUUM (FULL, ANALYZE) semanal.
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'bh-vacuum-full-weekly') THEN
    PERFORM cron.schedule(
      'bh-vacuum-full-weekly',
      '0 9 * * 0',
      $vacuum$
        VACUUM (FULL, ANALYZE) cron.job_run_details;
        VACUUM (FULL, ANALYZE) public.audit_log;
        VACUUM (FULL, ANALYZE) public.ml_webhook_events;
        VACUUM (FULL, ANALYZE) public.supervision_baselines;
        VACUUM (FULL, ANALYZE) public.ml_sync_queue;
        VACUUM (FULL, ANALYZE) public.ml_sync_history;
        VACUUM (FULL, ANALYZE) public.ml_webhook_events_archive;
        VACUUM (FULL, ANALYZE) public.audit_log_archive;
        VACUUM (FULL, ANALYZE) public.supervision_baselines_archive;
        VACUUM (FULL, ANALYZE) public.ml_sync_queue_success_archive;
        VACUUM (FULL, ANALYZE) public.ml_sync_history_success_archive;
        VACUUM (FULL, ANALYZE) public.ml_sync_queue_failed_archive;
      $vacuum$
    );
  END IF;

  -- Purga semanal de telemetría de pg_cron (>30 días — no es datos del sistema).
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'bh-job-run-details-purge-weekly') THEN
    PERFORM cron.schedule(
      'bh-job-run-details-purge-weekly',
      '30 9 * * 0',
      'DELETE FROM cron.job_run_details WHERE start_time < now() - interval ''30 days'';'
    );
  END IF;
END $cron$;
