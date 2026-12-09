-- ============================================================
-- FIX 09/12/2026: el cron de retención había PERDIDO 2 de sus 3 llamadas
-- ============================================================
-- SÍNTOMA (detectado por el guard tests/disk-io-retention.spec.js):
--   el comando FINAL del cron 'bh-archive-retention-daily' en producción era
--     SELECT public.bh_archive_audit_log(30, 5000, 20);
--   o sea, SÓLO archivaba la auditoría. Las otras dos funciones de la
--   retención (la cola de sync de ML y los webhook events) dejaron de
--   correr el 05/12/2026, cuando la migración
--   20261205000002_retention_tightening.sql "endureció" la retención con
--   `cron.alter_job(..., command => 'SELECT public.bh_archive_audit_log(...)')`
--   → alter_job REEMPLAZA el command ENTERO (no lo agrega): las 2 llamadas
--   se perdieron en silencio. El guard estático lo detectó (fallaba desde
--   el 05/12) y el CI quedó rojo → las edge functions dejaron de
--   desplegarse (5 días sin deploy).
--
-- POR QUÉ IMPORTA (es el incidente de disco lleno del 05/12/2026):
--   · ml_sync_queue: ~67k filas 'success' sin archivar ni borrar → la tabla
--     sigue creciendo y el disco no baja (borrar filas sin VACUUM no
--     libera espacio, pero archivar+vaciar sí).
--   · ml_webhook_events: los eventos viejos (>180 días) no se archivaban.
--
-- FIX: se re-declara el command COMPLETO con las 3 llamadas y firma
--   EXPLÍCITA (3 argumentos) — sin argumentos las sobrecargas dan
--   "function ... is not unique" y el cron no archiva nada (fix del 28/11).
--   NO se reprograma el job (cron.alter_job conserva el historial).
--
-- PARÁMETROS (los mismos que rigen en las 3 funciones):
--   · auditoría:      30 días  (decisión del 05/12: bajar de 60 a 30)
--   · cola ML:        7 días   (default de la función)
--   · webhook events: 180 días  (default de la función)
-- DOCTRINA: cada función archiva ANTES de borrar (nada se borra sin copia).
-- ============================================================

SELECT cron.alter_job(
  (SELECT jobid FROM cron.job WHERE jobname = 'bh-archive-retention-daily'),
  command => $cron$
    SELECT public.bh_archive_audit_log(30, 5000, 20);
    SELECT public.bh_archive_ml_sync_queue_success(7, 5000, 20);
    SELECT public.bh_archive_ml_webhook_events(180, 20000, 5);
  $cron$
);

-- Traza: el comando final tiene que traer las 3 llamadas con firma explícita.
DO $check$
DECLARE
  v_cmd text;
  v_ok  boolean := true;
BEGIN
  SELECT command INTO v_cmd FROM cron.job WHERE jobname = 'bh-archive-retention-daily';
  IF v_cmd IS NULL THEN
    RAISE EXCEPTION 'no se encontró el cron bh-archive-retention-daily';
  END IF;
  v_ok := v_cmd LIKE '%bh_archive_audit_log(%'
      AND v_cmd LIKE '%bh_archive_ml_sync_queue_success(%'
      AND v_cmd LIKE '%bh_archive_ml_webhook_events(%';
  IF NOT v_ok THEN
    RAISE EXCEPTION 'el cron de retención no tiene las 3 llamadas: %', v_cmd;
  END IF;
  RAISE NOTICE 'cron de retención OK: %', v_cmd;
END $check$;
