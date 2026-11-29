-- ---------------------------------------------------------------------------
-- Vencimientos de contratos de alquiler → tareas del CRM (P2, 2026-11-29).
--
-- Arranca en dry_run: el cron llama cada día a las 08:00 ART (11:00 UTC) y la
-- edge function calcula contra producción SIN crear owner_tasks ni auditar.
-- Se habilita con la migración 20261129000003 (cron.alter_job) recién después
-- de revisar el dry-run y con OK explícito del dueño.
--
-- Patrón exacto de los crons que funcionan (AGENTS.md): URL hardcodeada +
-- x-sync-secret leído de zernio_config en runtime. Las current_setting
-- ('app.settings.*') devuelven NULL en este proyecto (3.999 corridas rotas).
-- verify_jwt OFF → 'alquileres-contract-reminder' en NO_VERIFY de deploy.yml
-- y en CALLED_WITHOUT_JWT de tests/functions-deploy.spec.js.
-- ---------------------------------------------------------------------------

-- Guard anti-carreras y anti-duplicados: una tarea por (propietario, contrato,
-- fecha de vencimiento). Parcial para no tocar el resto de las owner_tasks.
-- Idempotente: no falla si la migración se re-aplica.
CREATE UNIQUE INDEX IF NOT EXISTS owner_tasks_alq_renovacion_unique
  ON public.owner_tasks (owner_id, description)
  WHERE description LIKE 'Renovación contrato %';

SELECT cron.unschedule('alquileres-contract-reminder')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'alquileres-contract-reminder');

SELECT cron.schedule(
  'alquileres-contract-reminder',
  '0 11 * * *',
  $$
  SELECT net.http_post(
    url := 'https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/alquileres-contract-reminder',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (SELECT value->>'secret' FROM public.zernio_config WHERE key = 'sync_secret' LIMIT 1)
    ),
    -- Primer etapa: calcular sin escribir. Se habilita con alter_job.
    body := '{"dry_run":true}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);
