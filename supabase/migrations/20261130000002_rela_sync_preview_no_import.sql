-- ============================================================
-- RELA — el polling de contactos deja de IMPORTAR leads (30/11/2026)
--
-- CONTEXTO: con las credenciales de PRODUCCIÓN activadas, el cron
-- `rela-contacts-poll` (cada 10 min) empezó a llamar a `rela-sync` contra
-- https://api-zp-open.navent.com. `rela-sync` hace DOS cosas:
--   1) reconcilia los avisos de `rela_listings` (gratis, no gasta créditos)
--   2) importa los contactos de RELA como leads en el CRM
-- La importación (2) dispara el trigger `notify_new_lead` → un email por
-- consulta nueva. El dueño pidió explícitamente NO recibir más correos de la
-- integración ("no quiero mandar mas correos si no es nicesario").
--
-- QUÉ HACE ESTA MIGRACIÓN: pasa `preview: true` al body del cron. Con
-- preview el polling sigue leyendo y clasificando los contactos, pero NO
-- escribe en `leads` ni en `rela_webhook_events` (ver `_shared/rela-leads.ts`:
-- `if (preview) { ...; continue; }`). La reconciliación de avisos sigue
-- corriendo igual.
--
-- CÓMO REACTIVAR LA IMPORTACIÓN (cuando el dueño lo pida): volver a correr
-- esta migración con `"preview": false` en el body del cron.
--
-- Es idempotente: si el cron ya trae preview, no lo toca.
-- ============================================================

DO $$
DECLARE
  v_job record;
  v_new text;
BEGIN
  FOR v_job IN
    SELECT jobid, command FROM cron.job WHERE jobname = 'rela-contacts-poll'
  LOOP
    IF v_job.command LIKE '%"preview"%' THEN
      CONTINUE;
    END IF;

    v_new := replace(
      v_job.command,
      '''{"days": 2}''::jsonb',
      '''{"days": 2, "preview": true}''::jsonb'
    );

    IF v_new = v_job.command THEN
      -- El body no tenía la forma esperada: se reescribe completo para no
      -- dejar el cron importando leads sin que nadie lo note.
      v_new := format($cmd$
        SELECT net.http_post(
          url := 'https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/rela-sync',
          headers := jsonb_build_object('Content-Type','application/json','x-sync-secret',(SELECT value->>'secret' FROM public.zernio_config WHERE key='sync_secret' LIMIT 1)),
          body := '{"days": 2, "preview": true}'::jsonb
        );
      $cmd$);
    END IF;

    -- OJO: cron.alter_job tiene la firma
    --   (job_id, schedule DEFAULT NULL, command DEFAULT NULL, ...)
    -- Posicional, el segundo argumento cae en `schedule` y pg_cron lo
    -- rechaza ("invalid schedule"). Por eso se usan argumentos con nombre.
    PERFORM cron.alter_job(job_id => v_job.jobid, command => v_new);
  END LOOP;
END $$;
