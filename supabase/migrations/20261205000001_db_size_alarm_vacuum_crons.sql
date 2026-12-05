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
--   2. bh_vacuum_full_mantenimiento(): PROCEDURE semanal que ejecuta
--      VACUUM (FULL, ANALYZE) sobre las tablas que purgan filas (los
--      crons de retención borran filas pero pg_database_size no baja sin
--      VACUUM FULL — la causa silenciosa de este incidente) + todas las
--      particiones de audit_log.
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
        format('La base ocupa %s MB (umbral aviso %s MB, crítico %s MB; límite free: 500 MB). Incidente 05/12/2026: al llenarse el disco Postgres entra en crash-loop y el sistema cae completo. Acción: ejecutar las purgas de retención + VACUUM FULL (bh_vacuum_full_mantenimiento) y revisar crecimiento de auditoría.',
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
-- silenciosa del incidente). Es un PROCEDURE (no función) porque VACUUM
-- exige correr fuera de transacción: COMMIT entre tablas + EXECUTE.
-- Cada tabla va en su propio bloque para que un error no corte el resto.
CREATE OR REPLACE PROCEDURE public.bh_vacuum_full_mantenimiento()
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $proc$
DECLARE
  v_tabla  record;
  v_part   record;
  v_ok     integer := 0;
  v_fallo  integer := 0;
  v_detalle jsonb := '[]'::jsonb;
BEGIN
  -- Tablas fijas que purgan filas (retención) o acumularon bloat.
  FOR v_tabla IN
    SELECT * FROM (VALUES
      ('cron'::text, 'job_run_details'::text),
      ('public', 'supervision_baselines'),
      ('public', 'ml_webhook_events'),
      ('public', 'ml_sync_queue'),
      ('public', 'ml_sync_history'),
      ('public', 'ml_webhook_events_archive'),
      ('public', 'audit_log_archive'),
      ('public', 'supervision_baselines_archive'),
      ('public', 'rate_limit_logs')
    ) AS t(esquema, tabla)
  LOOP
    BEGIN
      COMMIT;
      EXECUTE format('VACUUM (FULL, ANALYZE) %I.%I', v_tabla.esquema, v_tabla.tabla);
      v_ok := v_ok + 1;
    EXCEPTION WHEN OTHERS THEN
      v_fallo := v_fallo + 1;
      v_detalle := v_detalle || jsonb_build_object('tabla', v_tabla.esquema || '.' || v_tabla.tabla,
                                                   'error', SQLERRM);
    END;
  END LOOP;

  -- Particiones de audit_log (viven o purgadas: VACUUM FULL compacta y,
  -- si quedaron vacías tras la purga >60d, devuelve todo el espacio).
  FOR v_part IN
    SELECT n.nspname AS esquema, c.relname AS tabla
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE i.inhparent = 'public.audit_log'::regclass
  LOOP
    BEGIN
      COMMIT;
      EXECUTE format('VACUUM (FULL, ANALYZE) %I.%I', v_part.esquema, v_part.tabla);
      v_ok := v_ok + 1;
    EXCEPTION WHEN OTHERS THEN
      v_fallo := v_fallo + 1;
      v_detalle := v_detalle || jsonb_build_object('tabla', v_part.esquema || '.' || v_part.tabla,
                                                   'error', SQLERRM);
    END;
  END LOOP;

  COMMIT;
  RAISE NOTICE 'bh_vacuum_full_mantenimiento: % ok, % fallos %', v_ok, v_fallo, v_detalle;
END $proc$;

REVOKE ALL ON PROCEDURE public.bh_vacuum_full_mantenimiento() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON PROCEDURE public.bh_vacuum_full_mantenimiento() TO service_role;

-- ------------------------------------------------------------
-- 3. Crons
-- ------------------------------------------------------------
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

  -- VACUUM (FULL, ANALYZE) semanal — domingos 09:00 UTC (06:00 ART, mínimo tráfico).
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'bh-vacuum-full-weekly') THEN
    PERFORM cron.schedule(
      'bh-vacuum-full-weekly',
      '0 9 * * 0',
      'CALL public.bh_vacuum_full_mantenimiento();'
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
