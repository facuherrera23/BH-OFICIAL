-- zernio-sync: sincronizador incremental contra Zernio (cron cada 2 min).
-- Puentea la falta de webhook push: la API de Zernio no permite gestionar
-- webhooks (solo el dashboard, que maneja el dueño). El pull incremental trae
-- solo conversaciones con actividad nueva; los INSERT en zernio_messages
-- disparan el realtime ya cableado del panel (latencia <= 2 min).
-- Aplicada a producción como zernio_sync_cron (job cron id 25).
-- URL HARDCODEADA: gotcha del proyecto — current_setting('app.settings.supabase_url') es NULL.

--
-- ⚠️ SCRUBBED (auditoría T1, 31/12/2026): la versión ORIGINAL de este archivo
-- contenía el `sync_secret` en TEXTO PLANO (en el INSERT de siembra y en el
-- header del cron). Ese valor quedó expuesto en el repo público, en su historial
-- de git y —hasta la migración a Cloudflare Pages— servido desde el dominio.
-- Esta edición NO cambia la producción ya aplicada (las migraciones no se
-- re-ejecutan): producción lee el secret en runtime desde 20261128000005.
-- El arreglo real es ROTAR el secret (acción del dueño): UPDATE en
-- zernio_config key='sync_secret' con un valor nuevo; todos los lectores son
-- runtime y lo recogen solos. Hasta rotar, el valor viejo se considera
-- comprometido. El literal viejo sigue en el historial de git.
-- Para bases nuevas: siembra aleatoria (pgcrypto) y ON CONFLICT DO NOTHING
-- (el original hacía DO UPDATE, que PISABA el secret en cada re-ejecución).

INSERT INTO public.zernio_config (key, value)
VALUES ('sync_secret', jsonb_build_object('secret', encode(extensions.gen_random_bytes(32), 'hex')))
ON CONFLICT (key) DO NOTHING;

SELECT cron.unschedule('zernio-sync-every-2-min')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'zernio-sync-every-2-min');

SELECT cron.schedule(
  'zernio-sync-every-2-min',
  '*/2 * * * *',
  $$
  SELECT net.http_post(
    url := 'https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/zernio-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (SELECT value->>'secret' FROM public.zernio_config WHERE key = 'sync_secret' LIMIT 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  ) AS request_id;
  $$
);
