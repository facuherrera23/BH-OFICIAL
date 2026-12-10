-- ============================================================
-- 20261209000005 — Convergencia del sync de ML + corte del eco
-- ============================================================
-- Qué pasa (medido el 09/12/2026 contra producción):
--   El sync de ML empuja un PUT a Mercado Libre cada 5 minutos por propiedad.
--   ML responde con una notificación 'items' → ml-webhook la reencolaba como
--   un update → ml-sync volvía a empujar → otra notificación... El loop se
--   autoalimentaba: 2.880 PUTs/día (14.063 jobs en 28 días para 24
--   propiedades) y ~60k requests/día al API Gateway (35 MB/día de edge_logs
--   = el 80 % de la ingesta de logs del proyecto).
--
-- Qué hace esta migración:
--   1. La columna `last_push_at` en property_ml_meta: se escribe ANTES de
--      cada push nuestro a ML (ml-sync y ml-publish). Con ese timestamp el
--      webhook reconoce la notificación como ECO de nuestro propio push y
--      NO la reencola (la cola queda para cambios reales).
--   2. El cron `ml-status-refresh-30min`: el barrido que verifica el estado
--      REAL de cada publicación contra ML. Antes ese refresco sólo ocurría
--      cuando corría un job de la cola — y la cola estaba llena con nuestro
--      propio eco. Al cortar el eco, este barrido es lo que garantiza que el
--      badge "Pendiente ML"/"cerrado" no vuelva a congelarse (doctrina: el
--      estado guardado es una conjetura; sin verificación continua es una
--      conjetura).
--
-- Regla dura: nada destructivo — una columna aditiva y un cron.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Columna del instante del último push NUESTRO a ML
-- ------------------------------------------------------------
ALTER TABLE public.property_ml_meta
  ADD COLUMN IF NOT EXISTS last_push_at timestamptz;

COMMENT ON COLUMN public.property_ml_meta.last_push_at IS
  'Instante del último push nuestro a Mercado Libre (se escribe ANTES de llamar a ML). Lo usa ml-webhook para reconocer el eco de la notificación y no reencolar un update (FIX 2026-12-09).';

-- ------------------------------------------------------------
-- 2. Barrido de estado contra ML (cada 30 min)
-- ------------------------------------------------------------
-- Mismo patrón de auth que el cron ml-sync-every-5-min: URL hardcodeada +
-- x-sync-secret leído de vault en runtime (current_setting('app.settings.*')
-- devuelve NULL en este proyecto).
DO $cron$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ml-status-refresh-30min') THEN
    PERFORM cron.schedule(
      'ml-status-refresh-30min',
      '*/30 * * * *',
      $cmd$
        select net.http_post(
          url := 'https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/ml-sync',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ml_sync_secret' limit 1)
          ),
          body := '{"action":"refresh"}'::jsonb
        ) as request_id
        where exists (
          select 1 from vault.decrypted_secrets where name = 'ml_sync_secret'
        );
      $cmd$
    );
  END IF;
END $cron$;
