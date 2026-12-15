-- ============================================================
-- Tamaño real de las tablas particionadas en la lista del VACUUM (15/12/2026)
-- ============================================================
-- `bh_vacuum_full_targets()` mostraba "0 bytes" para `audit_log` porque el
-- PADRE de una tabla particionada no tiene storage propio (el dato vive en
-- las particiones). En el log del CI eso se lee como "la tabla más grande no
-- se compacta" cuando en realidad el VACUUM FULL sobre el padre SÍ cascada
-- a todas las particiones (verificado el 15/12/2026: la partición de Nov
-- pasó de 208 MB a 113 MB).
--
-- Acá el tamaño se calcula con la SUMA de las particiones para que el log
-- diga la verdad. No cambia la lista de tablas ni el comportamiento.
-- ============================================================

CREATE OR REPLACE FUNCTION public.bh_vacuum_full_targets()
RETURNS TABLE (tabla text, tamano text)
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
  SELECT c.relname::text,
         CASE WHEN c.relkind = 'p' THEN
           pg_size_pretty(COALESCE((
             SELECT sum(pg_total_relation_size(pc.oid))
               FROM pg_inherits i
               JOIN pg_class pc ON pc.oid = i.inhrelid
              WHERE i.inhparent = c.oid
           ), 0))::text
         ELSE
           pg_size_pretty(pg_total_relation_size(c.oid))::text
         END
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
