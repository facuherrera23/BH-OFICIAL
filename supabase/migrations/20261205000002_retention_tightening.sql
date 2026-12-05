-- ============================================================
-- ENDURECIMIENTO DE RETENCIONES (05/12/2026, post incidente de disco lleno)
-- ============================================================
-- Objetivo: que en el plan free (500 MB) el tamaño de la base sea ESTABLE.
-- La auditoría escribía ~500 MB/mes con retención a 60 días; este lote
-- reduce el crecimiento a la mitad y pone fin de vida a los archives.
--
-- DOCTRINA (sin cambios): NADA se borra sin copia previa.
--   · audit_log        → 30 días en la tabla, ARCHIVADO antes (bh_archive_audit_log)
--   · webhook events   → ruido 7 días / valiosos 90 días, ARCHIVADO antes
--   · archives viejos  → >90 días se purgan (ya cumplieron su rol de copia;
--                        el borrado queda trazado con conteos y rangos)
-- Datos de negocio (leads, properties, visits, owners, tasaciones,
-- alquileres): NO se tocan en ninguna sentencia de este archivo.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Auditoría: retención 60 → 30 días
--    (el cron bh-archive-retention-daily llamaba con 60 explícito;
--     se re-programa con 30 — sigue archivando antes de borrar)
-- ------------------------------------------------------------
SELECT cron.alter_job(
  (SELECT jobid FROM cron.job WHERE jobname = 'bh-archive-retention-daily'),
  command => 'SELECT public.bh_archive_audit_log(30, 5000, 20);'
);

-- ------------------------------------------------------------
-- 2. ml_webhook_events: ruido 21 → 7 días, valiosos 180 → 90 días
--    (misma función, mismo archivado previo; solo cambian las ventanas)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purge_ml_webhook_events(p_max_rows integer DEFAULT 50000)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_noise integer := 0;
  v_old   integer := 0;
  v_ids   uuid[];
BEGIN
  SELECT array_agg(id) INTO v_ids
  FROM (
    SELECT id FROM public.ml_webhook_events
    WHERE status = 'processed'
      AND topic NOT IN ('vis_leads', 'questions')
      AND received_at < now() - interval '7 days'
    ORDER BY received_at
    LIMIT GREATEST(p_max_rows, 1)
  ) s;

  IF v_ids IS NOT NULL AND cardinality(v_ids) > 0 THEN
    INSERT INTO public.ml_webhook_events_archive
      (id, user_id, resource, topic, application_id, attempts, sent_at, received_at,
       status, error, payload, processed_at)
    SELECT e.id, e.user_id, e.resource, e.topic, e.application_id, e.attempts, e.sent_at, e.received_at,
           e.status, e.error, e.payload, e.processed_at
    FROM public.ml_webhook_events e
    WHERE e.id = ANY(v_ids)
    ON CONFLICT (id) DO NOTHING;

    DELETE FROM public.ml_webhook_events WHERE id = ANY(v_ids);
    GET DIAGNOSTICS v_noise = ROW_COUNT;
  END IF;

  SELECT array_agg(id) INTO v_ids
  FROM (
    SELECT id FROM public.ml_webhook_events
    WHERE received_at < now() - interval '90 days'
    ORDER BY received_at
    LIMIT GREATEST(p_max_rows, 1)
  ) s;

  IF v_ids IS NOT NULL AND cardinality(v_ids) > 0 THEN
    INSERT INTO public.ml_webhook_events_archive
      (id, user_id, resource, topic, application_id, attempts, sent_at, received_at,
       status, error, payload, processed_at)
    SELECT e.id, e.user_id, e.resource, e.topic, e.application_id, e.attempts, e.sent_at, e.received_at,
           e.status, e.error, e.payload, e.processed_at
    FROM public.ml_webhook_events e
    WHERE e.id = ANY(v_ids)
    ON CONFLICT (id) DO NOTHING;

    DELETE FROM public.ml_webhook_events WHERE id = ANY(v_ids);
    GET DIAGNOSTICS v_old = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object('noise_deleted', v_noise, 'old_deleted', v_old);
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.purge_ml_webhook_events(integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.purge_ml_webhook_events(integer) FROM anon;
REVOKE EXECUTE ON FUNCTION public.purge_ml_webhook_events(integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.purge_ml_webhook_events(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.purge_ml_webhook_events(integer) TO postgres;

-- ------------------------------------------------------------
-- 3. Fin de vida de los ARCHIVES (>90 días)
--    Los archives son la COPIA que la doctrina exige antes de purgar;
--    pasados 90 días cumplieron su rol. El borrado queda trazado
--    (conteos + rango de fechas) en el resultado del cron.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bh_purge_old_archives(p_days integer DEFAULT 90)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_cutoff  timestamptz := now() - make_interval(days => GREATEST(p_days, 1));
  v_webhook integer := 0;
  v_audit   integer := 0;
  v_base    integer := 0;
  v_qok     integer := 0;
  v_hist    integer := 0;
  v_qfail   integer := 0;
  v_min_web timestamptz;
  v_min_aud timestamptz;
BEGIN
  DELETE FROM public.ml_webhook_events_archive
  WHERE received_at < v_cutoff;
  GET DIAGNOSTICS v_webhook = ROW_COUNT;
  SELECT min(received_at) INTO v_min_web FROM public.ml_webhook_events_archive;

  DELETE FROM public.audit_log_archive
  WHERE created_at < v_cutoff;
  GET DIAGNOSTICS v_audit = ROW_COUNT;
  SELECT min(created_at) INTO v_min_aud FROM public.audit_log_archive;

  DELETE FROM public.supervision_baselines_archive
  WHERE baseline_end < v_cutoff;
  GET DIAGNOSTICS v_base = ROW_COUNT;

  DELETE FROM public.ml_sync_queue_success_archive
  WHERE created_at < v_cutoff;
  GET DIAGNOSTICS v_qok = ROW_COUNT;

  DELETE FROM public.ml_sync_history_success_archive
  WHERE created_at < v_cutoff;
  GET DIAGNOSTICS v_hist = ROW_COUNT;

  DELETE FROM public.ml_sync_queue_failed_archive
  WHERE created_at < v_cutoff;
  GET DIAGNOSTICS v_qfail = ROW_COUNT;

  RETURN jsonb_build_object(
    'cutoff', v_cutoff,
    'webhook_events', v_webhook, 'webhook_mas_antiguo', v_min_web,
    'audit_log', v_audit, 'audit_mas_antiguo', v_min_aud,
    'baselines', v_base,
    'ml_sync_queue_ok', v_qok, 'ml_sync_history_ok', v_hist,
    'ml_sync_queue_failed', v_qfail
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.bh_purge_old_archives(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bh_purge_old_archives(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.bh_purge_old_archives(integer) TO postgres;

-- Cron semanal (domingos 10:00 UTC = 07:00 ART, después del vacuum del 09:00:
-- así el espacio liberado por los archives es el que el VACUUM compacta primero).
DO $cron$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'bh-archives-purge-weekly') THEN
    PERFORM cron.schedule(
      'bh-archives-purge-weekly',
      '0 10 * * 0',
      'SELECT public.bh_purge_old_archives(90);'
    );
  END IF;
END $cron$;
