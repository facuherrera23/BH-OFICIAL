-- ============================================================
-- RELA — el polling de contactos vuelve a IMPORTAR leads (1/12/2026)
--
-- CONTEXTO: el 30/11 el cron `rela-contacts-poll` pasó a `preview: true`
-- para que la importación no disparara el email `notify_new_lead`
-- (decisión del dueño: "no quiero mandar mas correos si no es nicesario").
-- El polling quedó leyendo y clasificando, pero sin escribir nada.
--
-- QUÉ CAMBIA AHORA: el dueño autorizó la importación automática de los
-- leads de ZonaProp, SIN correo. Para que eso sea cierto, la edge function
-- `notify-new-lead` ahora omite el email cuando el lead viene de ZonaProp:
--
--     const SIN_EMAIL_SOURCES = ['rela_zonaprop'];
--     if (SIN_EMAIL_SOURCES.includes(leadSource)) {
--       await registrarEnvio(..., estado: 'omitido', ...);
--       return jsonResponse(200, { skipped: 'sin email por origen' }, req);
--     }
--
-- La omisión deja TRAZA en `crm_envios` (estado 'omitido'), así el silencio
-- es auditable y no parece que el envío se rompió.
--
-- La ventana sigue en 2 días: el cron corre cada 10 min, así que cualquier
-- consulta nueva entra en la próxima corrida. (Los contactos que ya
-- estaban fuera de la ventana se importaron a mano el 1/12 con days=30.)
--
-- Idempotente: si el cron ya trae preview:false, no lo toca.
-- ============================================================

DO $$
DECLARE
  v_job record;
  v_new text;
BEGIN
  FOR v_job IN
    SELECT jobid, command FROM cron.job WHERE jobname = 'rela-contacts-poll'
  LOOP
    IF v_job.command LIKE '%"preview": false%' OR v_job.command LIKE '%"preview":false%' THEN
      CONTINUE;
    END IF;

    v_new := replace(
      v_job.command,
      '''{"days": 2, "preview": true}''::jsonb',
      '''{"days": 2, "preview": false}''::jsonb'
    );

    IF v_new = v_job.command THEN
      -- El body no tenía la forma esperada: se reescribe completo para no
      -- dejar el cron en un estado ambiguo (importando o no importando).
      v_new := format($cmd$
        SELECT net.http_post(
          url := 'https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/rela-sync',
          headers := jsonb_build_object('Content-Type','application/json','x-sync-secret',(SELECT value->>'secret' FROM public.zernio_config WHERE key='sync_secret' LIMIT 1)),
          body := '{"days": 2, "preview": false}'::jsonb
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
