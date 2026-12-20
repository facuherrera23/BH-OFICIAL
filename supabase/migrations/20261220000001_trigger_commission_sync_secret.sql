-- ============================================
-- 20261220000001 — trigger_commission_on_property_closed: x-sync-secret + índice único
-- ============================================
-- MOTIVO (auditoría 20/12/2026, C1): el trigger de properties que dispara la
-- generación de comisiones llamaba a la edge function
-- `trigger_commission_on_close` con:
--     'Authorization', 'Bearer ' || current_setting('app.settings.service_role_key', true)
-- `app.settings.service_role_key` NO existe en este proyecto (mismo pisón de
-- los 4 crons del 2026-10-15): current_setting(..., true) devuelve NULL y el
-- header salía muerto. La función no valida auth (está en NO_VERIFY), así que
-- no rompía el flujo — pero la traza era inválida y, sobre todo, la función
-- quedaba SIN puerta: cualquiera en internet podía hacer POST y generar
-- comisiones. La fix es de dupla:
--   (1) acá: el trigger manda x-sync-secret (zernio_config key='sync_secret'),
--       el mismo patrón que usan los crons que sí funcionan
--       (owner-tasks-reminder / lead-tasks-reminder / agent-daily-digest).
--   (2) en la edge function: gate estricto `if (!secret || header !== secret)
--       → 401` (se aplica en el MISMO commit, deploy por CI).
-- ⚠️ ORDEN DE DESPLIEGUE: esta migración se aplica ANTES del push de la
--    función. Entre la migración y el deploy, la función vieja (sin gate)
--    sigue aceptando el request (el header x-sync-secret simplemente se
--    ignora); cuando el CI deploye la función con gate, el trigger ya manda
--    el secret. Sin este orden, la función gateada rechazaría al trigger
--    (que todavía mandaría Authorization NULL) y las comisiones se caen.
--
-- Además se agrega el índice ÚNICO sobre commissions(property_id): la
-- edge function deduplica "una comisión por propiedad" con un SELECT antes
-- del INSERT (race window). Con el índice, el dedup pasa a ser atómico en la
-- DB y el INSERT en conflicto responde 23505 (la función lo traduce a
-- skipped). Verificado 20/12: commissions tiene 0 filas y 0 property_id
-- duplicados → el índice único se crea sin conflicto (0 filas, instantáneo).
--
-- La función conserva: RETURNS trigger, SECURITY DEFINER, search_path='' y
-- los grants actuales (CREATE OR REPLACE no los toca). El trigger corre como
-- postgres (dueño de la función) → puede leer zernio_config aunque tenga RLS
-- (mismo mecanismo que los crons: el owner de la tabla no está sujeto a RLS).
-- ============================================

CREATE OR REPLACE FUNCTION public.trigger_commission_on_property_closed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  -- Solo disparar si el status cambió A 'vendido' o 'alquilado'
  IF NEW.status IN ('vendido', 'alquilado')
     AND (OLD.status IS DISTINCT FROM NEW.status) THEN

    -- Llamar a la edge function via net.http_post (async, fire-and-forget).
    -- Auth: x-sync-secret leído en runtime de zernio_config (patrón de los
    -- crons). El header ANTERIOR (Authorization Bearer con
    -- app.settings.service_role_key) era NULL en este proyecto.
    PERFORM net.http_post(
      url := 'https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/trigger_commission_on_close',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-sync-secret', (SELECT value->>'secret' FROM public.zernio_config WHERE key = 'sync_secret' LIMIT 1)
      ),
      body := jsonb_build_object(
        'record', to_jsonb(NEW),
        'old_record', to_jsonb(OLD)
      )
    );
  END IF;

  RETURN NEW;
END;
$function$;

-- Una comisión por propiedad (regla que ya implementa la edge function con su
-- SELECT previos). El índice la hace atómica: el INSERT en duplicado devuelve
-- 23505 y la función lo traduce a { skipped: "already exists" }.
CREATE UNIQUE INDEX IF NOT EXISTS commissions_property_id_key
  ON public.commissions (property_id);