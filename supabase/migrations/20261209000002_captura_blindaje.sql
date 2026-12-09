-- ============================================
-- 20261209000002 — Blindaje de captación (heartbeats + reconciliación)
-- ============================================
-- MOTIVO (incidente real 08/12/2026): un lead de ZonaProp del día en curso NO
-- entró al CRM y nadie se enteró. La causa fue el rango [fromDate, toDate) de la
-- API de RELA (toDate EXCLUSIVO + día ART), ya corregida en el código. Pero el
-- hallazgo de fondo es más grave que el bug:
--
--   · `bh_check_cron_health` mira cron.job_run_details.status='failed', y
--     pg_cron marca "succeeded" porque lo que ejecutó fue el SELECT de
--     net.http_post — la ejecución real de la edge function puede fallar sin
--     que el cron lo note. Ese es el hueco EXACTO del blackout.
--   · Una alarma por SILENCIO no puede detectar la pérdida de UN solo día:
--     con la cadencia real (ML 15,3 leads/mes, RELA 13,3 leads/mes, gaps
--     reales de hasta 9 días) cualquier umbral corto es ruido y cualquier
--     umbral largo llega tarde.
--
-- QUÉ HACE ESTA MIGRACIÓN (el blindaje, en 3 capas):
--   1. HEARTBEAT (efecto, no ejecución): cada barrido deja una fila en
--      `captura_heartbeats` con el resultado REAL de su pasada. Si un canal
--      deja de dar señal de vida, se abre la alarma — en minutos, no en días.
--   2. RECONCILIACIÓN (contraste con el ledger local): un evento que el
--      webhook/procesó pero que NO dejó lead es una pérdida EN SILENCIO. Se
--      cuenta y se alarma.
--   3. SILENCIO RECALIBRADO: la alarma de silencio (que vive en
--      bh_check_captacion_health) se recalibra contra la cadencia REAL
--      (12 días, no 48 h) para que no grite por ruido — deja de ser la
--      defensa principal y pasa a ser el último filtro.
--
-- Por qué NO se edita una migración ya aplicada: esto va en archivo nuevo.
-- ============================================

-- ------------------------------------------------------------
-- 1. Tabla de heartbeats (1 fila por canal → crecimiento CERO)
-- ------------------------------------------------------------
-- `umbral_min` = minutos sin una pasada para considerar el canal MUERTO.
-- Vive en la fila (y no en el código) para poder ajustarlo sin redeploy.
CREATE TABLE IF NOT EXISTS public.captura_heartbeats (
  canal               text PRIMARY KEY,
  ultima_pasada_at    timestamptz NOT NULL DEFAULT now(),
  ultima_pasada_ok    boolean NOT NULL DEFAULT true,
  ultima_pasada_ok_at timestamptz,
  ventana_dias        integer,
  encontrados         integer NOT NULL DEFAULT 0,
  reingeridos         integer NOT NULL DEFAULT 0,
  errores             integer NOT NULL DEFAULT 0,
  detalle             jsonb NOT NULL DEFAULT '{}'::jsonb,
  umbral_min          integer NOT NULL DEFAULT 45,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.captura_heartbeats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.captura_heartbeats FROM anon, authenticated;
GRANT ALL ON TABLE public.captura_heartbeats TO service_role;

CREATE INDEX IF NOT EXISTS idx_captura_heartbeats_pasada
  ON public.captura_heartbeats (ultima_pasada_at DESC);

-- Canales esperados + su umbral. La semilla arranca "viva" para que el
-- despliegue de las edge functions (que pasa DESPUÉS de esta migración)
-- no dispare una alarma falsa en los primeros minutos.
--   rela          → poll cada 10 min  → 45 min de margen (4,5 vueltas)
--   ml            → sweep cada 30 min → 90 min de margen (3 vueltas)
--   ml_questions  → sweep cada 10 min → 45 min de margen
--   social        → sweep cada 60 min → 120 min de margen
INSERT INTO public.captura_heartbeats
  (canal, ultima_pasada_at, ultima_pasada_ok, ultima_pasada_ok_at, umbral_min, detalle)
VALUES
  ('rela',         now(), true, now(),  45, '{"nota":"sembrado al instalar el blindaje"}'::jsonb),
  ('ml',           now(), true, now(),  90, '{"nota":"sembrado al instalar el blindaje"}'::jsonb),
  ('ml_questions', now(), true, now(),  45, '{"nota":"sembrado al instalar el blindaje"}'::jsonb),
  ('social',       now(), true, now(), 120, '{"nota":"sembrado al instalar el blindaje"}'::jsonb)
ON CONFLICT (canal) DO UPDATE SET umbral_min = EXCLUDED.umbral_min;

-- ------------------------------------------------------------
-- 2. RPC de reconciliación (la alarma de EFECTO, cada 15 min)
-- ------------------------------------------------------------
-- Regla (a) DEAD-MAN: el canal no dejó heartbeat dentro de su umbral, o su
--                     última pasada falló y no tiene una pasada OK reciente.
-- Regla (b) LEAD SIN CREAR: el ledger local dice que el evento se procesó,
--                     pero no hay lead. ESO es una pérdida en silencio.
-- Regla (c) SILENCIO: se REPORTA (no se alarma acá) — la alarma de silencio
--                     vive en bh_check_captacion_health, recalibrada a la
--                     cadencia real en esta misma migración. Se reporta acá
--                     para que el panel muestre el estado sin duplicar
--                     alertas (dos alarmas para el mismo hecho = fatiga).
CREATE OR REPLACE FUNCTION public.bh_check_captacion_reconciliacion()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_created    integer := 0;
  v_resolved   integer := 0;
  v_rows       integer := 0;
  v_open       integer := 0;
  v_hb         record;
  v_stale      boolean;
  v_failing    boolean;
  v_rela_huerf integer := 0;
  v_ml_huerf   integer := 0;
  v_uv         text;
  v_ml_leads_30d integer := 0;
  v_rela_leads_30d integer := 0;
  v_ml_publicadas integer := 0;
  v_rela_publicados integer := 0;
  v_ml_ultimo  timestamptz;
  v_rela_ultimo timestamptz;
  v_intentos_error integer := 0;
  v_intentos_sin_lead integer := 0;
  v_intentos_validacion integer := 0;
  v_intentos_ok integer := 0;
  v_intentos_total integer := 0;
  v_intentos_por_canal jsonb;
BEGIN
  ------------------------------------------------------------------
  -- (a) DEAD-MAN: ¿el barrido del canal sigue pasando?
  ------------------------------------------------------------------
  FOR v_hb IN
    SELECT canal, umbral_min, ultima_pasada_at, ultima_pasada_ok,
           ultima_pasada_ok_at, ventana_dias, encontrados, reingeridos, errores
    FROM public.captura_heartbeats
    ORDER BY canal
  LOOP
    v_stale := v_hb.ultima_pasada_at IS NULL
      OR v_hb.ultima_pasada_at < now() - make_interval(mins => v_hb.umbral_min);
    v_failing := (NOT v_hb.ultima_pasada_ok)
      AND (v_hb.ultima_pasada_ok_at IS NULL
        OR v_hb.ultima_pasada_ok_at < now() - make_interval(mins => v_hb.umbral_min * 3));

    SELECT count(*) INTO v_open
    FROM public.supervision_alerts
    WHERE alert_type = 'captura_sweep_sin_heartbeat'
      AND status = 'open'
      AND evidence ->> 'canal' = v_hb.canal;

    IF v_stale OR v_failing THEN
      IF v_open = 0 THEN
        INSERT INTO public.supervision_alerts
          (module, severity, alert_type, title, description, evidence, status)
        VALUES (
          'portales',
          'high',
          'captura_sweep_sin_heartbeat',
          format('Captación %s: el barrido no está pasando', v_hb.canal),
          format('El barrido de %s no dejó señal de vida. Sin barrido NO hay red de seguridad: si el canal trae una consulta y el webhook falla, el lead se pierde en silencio (como pasó con RELA el 08/12/2026). %s',
                 v_hb.canal,
                 CASE
                   WHEN v_stale AND v_hb.ultima_pasada_at IS NULL THEN
                     'Nunca registró una pasada.'
                   WHEN v_stale THEN
                     format('La última pasada fue hace %s min (umbral: %s min).',
                            floor(extract(epoch FROM (now() - v_hb.ultima_pasada_at)) / 60)::int,
                            v_hb.umbral_min)
                   ELSE
                     format('La última pasada falló y no hay una pasada OK desde hace %s min (umbral × 3: %s min).',
                            floor(extract(epoch FROM (now() - COALESCE(v_hb.ultima_pasada_ok_at, v_hb.ultima_pasada_at))) / 60)::int,
                            v_hb.umbral_min * 3)
                 END),
          jsonb_build_object(
            'canal', v_hb.canal,
            'umbral_min', v_hb.umbral_min,
            'ultima_pasada_at', v_hb.ultima_pasada_at,
            'ultima_pasada_ok', v_hb.ultima_pasada_ok,
            'ultima_pasada_ok_at', v_hb.ultima_pasada_ok_at,
            'ventana_dias', v_hb.ventana_dias,
            'encontrados', v_hb.encontrados,
            'reingeridos', v_hb.reingeridos,
            'errores', v_hb.errores,
            'sin_pasada', v_stale,
            'fallando', v_failing
          ),
          'open'
        );
        v_created := v_created + 1;
      END IF;
    ELSIF v_open > 0 THEN
      UPDATE public.supervision_alerts
      SET status = 'resolved',
          resolved_at = now(),
          notes = COALESCE(notes || ' | ', '') || 'Auto-resuelto: el barrido volvió a pasar.'
      WHERE alert_type = 'captura_sweep_sin_heartbeat'
        AND status = 'open'
        AND evidence ->> 'canal' = v_hb.canal;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_resolved := v_resolved + v_rows;
    END IF;
  END LOOP;

  ------------------------------------------------------------------
  -- (b) LEAD SIN CREAR: el ledger local dice "procesado" pero no hay lead.
  ------------------------------------------------------------------
  -- RELA: la ingesta SIEMPRE deja lead_id (si falla, borra la fila del ledger
  -- para que el próximo poll reintente). Un evento processed sin lead es
  -- una pérdida real.
  SELECT count(*) INTO v_rela_huerf
  FROM public.rela_webhook_events
  WHERE processed = true
    AND lead_id IS NULL
    AND received_at > now() - interval '24 hours';

  -- ML: vis_leads procesados sin lead. Se aceptan dos formas de cobertura:
  --   · el lead tiene ml_lead_id = <uuid> (la vía normal), o
  --   · el lead tiene la traza 'Evento ML vinculado: <uuid>' (la consulta se
  --     consolidó en un lead que ya tenía otro ml_lead_id).
  FOR v_uv IN
    SELECT DISTINCT nullif(replace(e.resource, '/vis/leads/', ''), '')
    FROM public.ml_webhook_events e
    WHERE e.topic = 'vis_leads'
      AND e.status = 'processed'
      AND e.received_at > now() - interval '24 hours'
  LOOP
    CONTINUE WHEN v_uv IS NULL;
    IF NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.ml_lead_id = v_uv)
       AND NOT EXISTS (
         SELECT 1 FROM public.leads l
         WHERE l.notes ILIKE '%Evento ML vinculado: ' || v_uv || '%'
       )
    THEN
      v_ml_huerf := v_ml_huerf + 1;
    END IF;
  END LOOP;

  IF (v_rela_huerf + v_ml_huerf) > 0 THEN
    SELECT count(*) INTO v_open
    FROM public.supervision_alerts
    WHERE alert_type = 'captura_lead_sin_crear' AND status = 'open';

    IF v_open = 0 THEN
      INSERT INTO public.supervision_alerts
        (module, severity, alert_type, title, description, evidence, status)
      VALUES (
        'portales',
        'critical',
        'captura_lead_sin_crear',
        'Captación: hay consultas procesadas SIN lead en el CRM',
        format('Se detectaron %s consulta(s) que el sistema procesó pero que NO tienen lead: %s en RELA y %s en Mercado Libre (ventana: 24 h). Eso es una pérdida en silencio: la consulta entró al webhook, se respondió y no quedó nadie para atender. Hay que reinyectar el evento (el barrido lo hace en la próxima pasada) y revisar por qué se perdió.',
               (v_rela_huerf + v_ml_huerf)::text,
               v_rela_huerf::text,
               v_ml_huerf::text),
        jsonb_build_object(
          'rela_huerfanos', v_rela_huerf,
          'ml_huerfanos', v_ml_huerf,
          'ventana_horas', 24
        ),
        'open'
      );
      v_created := v_created + 1;
    END IF;
  ELSE
    SELECT count(*) INTO v_open
    FROM public.supervision_alerts
    WHERE alert_type = 'captura_lead_sin_crear' AND status = 'open';

    IF v_open > 0 THEN
      UPDATE public.supervision_alerts
      SET status = 'resolved',
          resolved_at = now(),
          notes = COALESCE(notes || ' | ', '') || 'Auto-resuelto: ya no hay consultas procesadas sin lead.'
      WHERE alert_type = 'captura_lead_sin_crear' AND status = 'open';
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_resolved := v_resolved + v_rows;
    END IF;
  END IF;

  ------------------------------------------------------------------
  -- (d) LEDGER DE INTENTOS (web / tasación): el visitante intentó y NO
  --     quedó lead. Estos canales NO tienen webhook: sin ledger, un insert
  --     fallido era una pérdida EN SILENCIO (el visitante veía un error y
  --     nadie más se enteraba nunca).
  --
  --   · 'error'  → el servidor NO pudo guardar el lead (pérdida real).
  --   · 'ok'/'duplicado' pero el lead NO existe → el ledger y la tabla
  --     `leads` se contradicen (pérdida real o borrado posterior).
  --   · validaciones en cadena sin NINGÚN ok → el formulario está roto
  --     (todo el mundo rebota: p.ej. el checkbox de consentimiento roto).
  ------------------------------------------------------------------
  SELECT count(*) FILTER (WHERE metadata->>'resultado' = 'error'),
         count(*) FILTER (WHERE metadata->>'resultado' = 'validacion'),
         count(*) FILTER (WHERE metadata->>'resultado' = 'ok'),
         count(*)
  INTO v_intentos_error, v_intentos_validacion, v_intentos_ok, v_intentos_total
  FROM public.audit_log
  WHERE action = 'captura_intento'
    AND created_at > now() - interval '24 hours';

  /* 'ok'/'duplicado' cuyo lead_id no está en `leads` = pérdida o borrado. */
  SELECT count(*) INTO v_intentos_sin_lead
  FROM public.audit_log a
  WHERE a.action = 'captura_intento'
    AND a.created_at > now() - interval '24 hours'
    AND a.metadata->>'resultado' IN ('ok', 'duplicado')
    AND a.record_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.id = a.record_id);

  SELECT COALESCE(jsonb_object_agg(t.canal, t.n), '{}'::jsonb) INTO v_intentos_por_canal
  FROM (
    SELECT COALESCE(metadata->>'canal', 'desconocido') AS canal, count(*) AS n
    FROM public.audit_log
    WHERE action = 'captura_intento'
      AND created_at > now() - interval '24 hours'
      AND metadata->>'resultado' = 'error'
    GROUP BY 1
  ) t;

  IF (v_intentos_error + v_intentos_sin_lead) > 0 THEN
    SELECT count(*) INTO v_open
    FROM public.supervision_alerts
    WHERE alert_type = 'captura_intento_fallido' AND status = 'open';

    IF v_open = 0 THEN
      INSERT INTO public.supervision_alerts
        (module, severity, alert_type, title, description, evidence, status)
      VALUES (
        'portales',
        'critical',
        'captura_intento_fallido',
        'Captación: intentos de formulario que NO dejaron lead',
        format('En las últimas 24 h hubo %s intento(s) que el servidor NO pudo guardar y %s intento(s) marcados como exitosos cuyo lead NO existe (ventana: 24 h). Eso son consultas de visitantes que se perdieron en silencio: el visitorio ve un error y nadie se entera. Canales con error: %s.',
               v_intentos_error::text,
               v_intentos_sin_lead::text,
               COALESCE(v_intentos_por_canal::text, '{}')),
        jsonb_build_object(
          'intentos_error', v_intentos_error,
          'intentos_sin_lead', v_intentos_sin_lead,
          'por_canal', v_intentos_por_canal,
          'ventana_horas', 24
        ),
        'open'
      );
      v_created := v_created + 1;
    END IF;
  ELSE
    SELECT count(*) INTO v_open
    FROM public.supervision_alerts
    WHERE alert_type = 'captura_intento_fallido' AND status = 'open';

    IF v_open > 0 THEN
      UPDATE public.supervision_alerts
      SET status = 'resolved',
          resolved_at = now(),
          notes = COALESCE(notes || ' | ', '') || 'Auto-resuelto: ya no hay intentos de formulario sin lead.'
      WHERE alert_type = 'captura_intento_fallido' AND status = 'open';
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_resolved := v_resolved + v_rows;
    END IF;
  END IF;

  IF v_intentos_validacion >= 5 AND v_intentos_ok = 0 THEN
    SELECT count(*) INTO v_open
    FROM public.supervision_alerts
    WHERE alert_type = 'captura_formulario_roto' AND status = 'open';

    IF v_open = 0 THEN
      INSERT INTO public.supervision_alerts
        (module, severity, alert_type, title, description, evidence, status)
      VALUES (
        'portales',
        'high',
        'captura_formulario_roto',
        'Captación: el formulario rechaza TODAS las consultas',
        format('En las últimas 24 h hubo %s intento(s) rechazado(s) por validación y NINGUNO exitoso. Eso huele a formulario roto (por ejemplo: el checkbox de consentimiento dejó de enviarse, o el navegador está mandando un campo vacío). Revisar el formulario del landing y el de tasación.',
               v_intentos_validacion::text),
        jsonb_build_object(
          'validaciones', v_intentos_validacion,
          'exitos', v_intentos_ok,
          'intentos_totales', v_intentos_total,
          'ventana_horas', 24
        ),
        'open'
      );
      v_created := v_created + 1;
    END IF;
  ELSE
    SELECT count(*) INTO v_open
    FROM public.supervision_alerts
    WHERE alert_type = 'captura_formulario_roto' AND status = 'open';

    IF v_open > 0 THEN
      UPDATE public.supervision_alerts
      SET status = 'resolved',
          resolved_at = now(),
          notes = COALESCE(notes || ' | ', '') || 'Auto-resuelto: el formulario volvió a aceptar consultas.'
      WHERE alert_type = 'captura_formulario_roto' AND status = 'open';
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_resolved := v_resolved + v_rows;
    END IF;
  END IF;

  ------------------------------------------------------------------
  -- (c) SILENCIO recalibrado: se REPORTA (la alarma vive en
  --     bh_check_captacion_health, recalibrada más abajo).
  ------------------------------------------------------------------
  SELECT count(*) FILTER (WHERE ml_status = 'active') INTO v_ml_publicadas
  FROM public.ml_listings;

  SELECT max(created_at), count(*) FILTER (WHERE created_at > now() - interval '30 days')
  INTO v_ml_ultimo, v_ml_leads_30d
  FROM public.leads WHERE source = 'ml' AND deleted_at IS NULL;

  SELECT count(*) FILTER (WHERE status = 'PUBLISHED') INTO v_rela_publicados
  FROM public.rela_listings;

  SELECT max(created_at), count(*) FILTER (WHERE created_at > now() - interval '30 days')
  INTO v_rela_ultimo, v_rela_leads_30d
  FROM public.leads WHERE source = 'rela_zonaprop' AND deleted_at IS NULL;

  RETURN jsonb_build_object(
    'generado_at', now(),
    'alerts_created', v_created,
    'alerts_resolved', v_resolved,
    'lead_sin_crear', jsonb_build_object(
      'rela', v_rela_huerf,
      'ml', v_ml_huerf,
      'total', v_rela_huerf + v_ml_huerf
    ),
    -- LEDGER DE INTENTOS (web / tasación): qué pasó con cada envío del
    -- formulario. `error` = el servidor no pudo guardar (pérdida real).
    'intentos', jsonb_build_object(
      'total_24h', v_intentos_total,
      'ok_24h', v_intentos_ok,
      'errores_24h', v_intentos_error,
      'validaciones_24h', v_intentos_validacion,
      'sin_lead_24h', v_intentos_sin_lead,
      'errores_por_canal', v_intentos_por_canal
    ),
    'silencio', jsonb_build_object(
      'ml', jsonb_build_object(
        'publicaciones_activas', v_ml_publicadas,
        'leads_30d', v_ml_leads_30d,
        'ultimo_lead', v_ml_ultimo,
        'dias_sin_lead', CASE WHEN v_ml_ultimo IS NULL THEN NULL
                              ELSE floor(extract(epoch FROM (now() - v_ml_ultimo)) / 86400)::int END
      ),
      'rela', jsonb_build_object(
        'avisos_publicados', v_rela_publicados,
        'leads_30d', v_rela_leads_30d,
        'ultimo_lead', v_rela_ultimo,
        'dias_sin_lead', CASE WHEN v_rela_ultimo IS NULL THEN NULL
                              ELSE floor(extract(epoch FROM (now() - v_rela_ultimo)) / 86400)::int END
      )
    )
  );
END
$fn$;

-- ------------------------------------------------------------
-- 3. Extender bh_captacion_status() con la sección de reconciliación
-- ------------------------------------------------------------
-- Misma firma () → el panel (que la llama por RPC) no cambia de contrato.
-- Se AGREGA una sección; los keys previos quedan idénticos.
CREATE OR REPLACE FUNCTION public.bh_captacion_status()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_ml_publicadas       integer := 0;
  v_ml_ultimo_evento    timestamptz;
  v_ml_eventos_7d       integer := 0;
  v_ml_leads_7d         integer := 0;
  v_ml_leads_30d        integer := 0;
  v_ml_ultimo_lead      timestamptz;

  v_rela_publicados     integer := 0;
  v_rela_bloqueados     integer := 0;
  v_rela_ultimo_evento  timestamptz;
  v_rela_eventos_7d     integer := 0;
  v_rela_leads_7d       integer := 0;
  v_rela_leads_30d      integer := 0;
  v_rela_ultimo_lead    timestamptz;

  v_web_leads_7d        integer := 0;
  v_web_leads_30d       integer := 0;
  v_web_ultimo_lead     timestamptz;

  v_ml_estado           text;
  v_rela_estado         text;
  v_web_estado          text;
  v_ml_silencio_dias    integer;
  v_rela_silencio_dias  integer;
  v_web_silencio_dias   integer;
BEGIN
  -- ---------- Mercado Libre ----------
  SELECT count(*) INTO v_ml_publicadas
  FROM public.ml_listings WHERE ml_status = 'active';

  SELECT max(received_at),
         count(*) FILTER (WHERE received_at > now() - interval '7 days')
  INTO v_ml_ultimo_evento, v_ml_eventos_7d
  FROM public.ml_webhook_events WHERE topic = 'vis_leads';

  SELECT count(*) FILTER (WHERE created_at > now() - interval '7 days'),
         count(*) FILTER (WHERE created_at > now() - interval '30 days'),
         max(created_at)
  INTO v_ml_leads_7d, v_ml_leads_30d, v_ml_ultimo_lead
  FROM public.leads WHERE source = 'ml' AND deleted_at IS NULL;

  -- ---------- RELA / ZonaProp ----------
  SELECT count(*) FILTER (WHERE status = 'PUBLISHED'),
         count(*) FILTER (WHERE status = 'BLOCKED')
  INTO v_rela_publicados, v_rela_bloqueados
  FROM public.rela_listings;

  SELECT max(received_at),
         count(*) FILTER (WHERE received_at > now() - interval '7 days')
  INTO v_rela_ultimo_evento, v_rela_eventos_7d
  FROM public.rela_webhook_events;

  SELECT count(*) FILTER (WHERE created_at > now() - interval '7 days'),
         count(*) FILTER (WHERE created_at > now() - interval '30 days'),
         max(created_at)
  INTO v_rela_leads_7d, v_rela_leads_30d, v_rela_ultimo_lead
  FROM public.leads WHERE source = 'rela_zonaprop' AND deleted_at IS NULL;

  -- ---------- Web (landing + fichas) ----------
  SELECT count(*) FILTER (WHERE created_at > now() - interval '7 days'),
         count(*) FILTER (WHERE created_at > now() - interval '30 days'),
         max(created_at)
  INTO v_web_leads_7d, v_web_leads_30d, v_web_ultimo_lead
  FROM public.leads
  WHERE source IN ('landing_page', 'landing', 'web', 'contacto', 'whatsapp')
    AND deleted_at IS NULL;

  -- ---------- Semáforos ----------
  IF v_ml_publicadas = 0 THEN
    v_ml_estado := 'sin_publicaciones';
  ELSIF v_ml_leads_7d > 0 OR v_ml_eventos_7d > 0 THEN
    v_ml_estado := 'ok';
  ELSE
    v_ml_estado := 'sin_consultas';
  END IF;

  IF v_rela_leads_7d > 0 THEN
    v_rela_estado := 'ok';
  ELSIF v_rela_publicados > 0 AND v_rela_eventos_7d = 0 THEN
    v_rela_estado := 'sin_callbacks';
  ELSIF v_rela_publicados = 0 AND v_rela_bloqueados > 0 THEN
    v_rela_estado := 'avisos_bloqueados';
  ELSE
    v_rela_estado := 'sin_avisos';
  END IF;

  IF v_web_leads_7d > 0 THEN
    v_web_estado := 'ok';
  ELSE
    v_web_estado := 'sin_captura';
  END IF;

  v_ml_silencio_dias   := CASE WHEN v_ml_ultimo_lead IS NULL THEN NULL
                                ELSE GREATEST(floor(extract(epoch FROM (now() - v_ml_ultimo_lead)) / 86400)::integer, 0) END;
  v_rela_silencio_dias := CASE WHEN v_rela_ultimo_lead IS NULL THEN NULL
                                ELSE GREATEST(floor(extract(epoch FROM (now() - v_rela_ultimo_lead)) / 86400)::integer, 0) END;
  v_web_silencio_dias  := CASE WHEN v_web_ultimo_lead IS NULL THEN NULL
                                ELSE GREATEST(floor(extract(epoch FROM (now() - v_web_ultimo_lead)) / 86400)::integer, 0) END;

  RETURN jsonb_build_object(
    'generado_at', now(),
    'ml', jsonb_build_object(
      'estado', v_ml_estado,
      'publicaciones_activas', v_ml_publicadas,
      'eventos_vis_leads_7d', v_ml_eventos_7d,
      'ultimo_evento', v_ml_ultimo_evento,
      'leads_7d', v_ml_leads_7d,
      'leads_30d', v_ml_leads_30d,
      'ultimo_lead', v_ml_ultimo_lead,
      'silencio_dias', v_ml_silencio_dias
    ),
    'rela', jsonb_build_object(
      'estado', v_rela_estado,
      'avisos_publicados', v_rela_publicados,
      'avisos_bloqueados', v_rela_bloqueados,
      'eventos_7d', v_rela_eventos_7d,
      'ultimo_evento', v_rela_ultimo_evento,
      'leads_7d', v_rela_leads_7d,
      'leads_30d', v_rela_leads_30d,
      'ultimo_lead', v_rela_ultimo_lead,
      'silencio_dias', v_rela_silencio_dias
    ),
    'web', jsonb_build_object(
      'estado', v_web_estado,
      'leads_7d', v_web_leads_7d,
      'leads_30d', v_web_leads_30d,
      'ultimo_lead', v_web_ultimo_lead,
      'silencio_dias', v_web_silencio_dias
    ),
    -- NUEVO (2026-12-09): estado del blindaje. Cada barrido deja un heartbeat
    -- con el resultado real de su pasada; el panel lo muestra para que se
    -- vea si la red de seguridad está viva (y no sólo "conectado").
    'reconciliacion', jsonb_build_object(
      'heartbeats', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
                 'canal', s.canal,
                 'estado', s.estado,
                 'ultima_pasada_at', s.ultima_pasada_at,
                 'ultima_pasada_ok', s.ultima_pasada_ok,
                 'ultima_pasada_ok_at', s.ultima_pasada_ok_at,
                 'umbral_min', s.umbral_min,
                 'ventana_dias', s.ventana_dias,
                 'encontrados', s.encontrados,
                 'reingeridos', s.reingeridos,
                 'errores', s.errores,
                 'minutos_desde_pasada', s.minutos_desde_pasada
               )), '[]'::jsonb)
        FROM (
          SELECT h.canal, h.umbral_min, h.ultima_pasada_at, h.ultima_pasada_ok,
                 h.ultima_pasada_ok_at, h.ventana_dias, h.encontrados,
                 h.reingeridos, h.errores,
                 CASE
                   WHEN h.ultima_pasada_at IS NULL THEN 'sin_pasada'
                   WHEN h.ultima_pasada_at < now() - make_interval(mins => h.umbral_min) THEN 'sin_pasada'
                   WHEN NOT h.ultima_pasada_ok
                    AND (h.ultima_pasada_ok_at IS NULL
                         OR h.ultima_pasada_ok_at < now() - make_interval(mins => h.umbral_min * 3))
                     THEN 'fallando'
                   ELSE 'ok'
                 END AS estado,
                 CASE WHEN h.ultima_pasada_at IS NULL THEN NULL
                      ELSE floor(extract(epoch FROM (now() - h.ultima_pasada_at)) / 60)::int END
                   AS minutos_desde_pasada
          FROM public.captura_heartbeats h
          ORDER BY h.canal
        ) s
      ),
      'lead_sin_crear', jsonb_build_object(
        'rela', (
          SELECT count(*) FROM public.rela_webhook_events
          WHERE processed = true AND lead_id IS NULL
            AND received_at > now() - interval '24 hours'
        ),
        'ml', (
          SELECT count(*) FROM (
            SELECT DISTINCT nullif(replace(e.resource, '/vis/leads/', ''), '') AS ml_uuid
            FROM public.ml_webhook_events e
            WHERE e.topic = 'vis_leads' AND e.status = 'processed'
              AND e.received_at > now() - interval '24 hours'
          ) x
          WHERE x.ml_uuid IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.ml_lead_id = x.ml_uuid)
            AND NOT EXISTS (
              SELECT 1 FROM public.leads l
              WHERE l.notes ILIKE '%Evento ML vinculado: ' || x.ml_uuid || '%'
            )
        )
      ),
      -- LEDGER DE INTENTOS (web / tasación): el contraste "el visitante
      -- intentó y no quedó lead". Es la única defensa de los canales SIN
      -- webhook (antes no había ni una traza de un envío fallido).
      'intentos', jsonb_build_object(
        'total_24h', (
          SELECT count(*) FROM public.audit_log
          WHERE action = 'captura_intento' AND created_at > now() - interval '24 hours'
        ),
        'ok_24h', (
          SELECT count(*) FROM public.audit_log
          WHERE action = 'captura_intento' AND created_at > now() - interval '24 hours'
            AND metadata->>'resultado' = 'ok'
        ),
        'errores_24h', (
          SELECT count(*) FROM public.audit_log
          WHERE action = 'captura_intento' AND created_at > now() - interval '24 hours'
            AND metadata->>'resultado' = 'error'
        ),
        'validaciones_24h', (
          SELECT count(*) FROM public.audit_log
          WHERE action = 'captura_intento' AND created_at > now() - interval '24 hours'
            AND metadata->>'resultado' = 'validacion'
        ),
        'sin_lead_24h', (
          SELECT count(*) FROM public.audit_log a
          WHERE a.action = 'captura_intento' AND a.created_at > now() - interval '24 hours'
            AND a.metadata->>'resultado' IN ('ok', 'duplicado')
            AND a.record_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.id = a.record_id)
        )
      )
    )
  );
END
$fn$;

-- ------------------------------------------------------------
-- 4. Recalibrar la alarma de SILENCIO contra la cadencia REAL
-- ------------------------------------------------------------
-- El umbral de 48 h para ML era ruido: la cadencia medida (90 días) es de
-- ~15,3 leads/mes en ML y ~13,3 en RELA, con gaps reales de hasta 9 días.
-- Con 48 h la alarma se abría cada dos semanas y el dueño terminó
-- ignorándola — justo lo que hace que una alarma REAL no se vea.
-- Nueva calibración: 12 días (288 h) para ML y 12 días para RELA.
-- La firma NO cambia (integer, integer): el CREATE OR REPLACE conserva los
-- GRANT y esta versión de Postgres acepta cambiar los defaults.
CREATE OR REPLACE FUNCTION public.bh_check_captacion_health(
  p_ml_horas_sin_consultas integer DEFAULT 288,
  p_rela_dias_sin_callbacks integer DEFAULT 12
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_st            jsonb;
  v_ml_estado     text;
  v_rela_estado   text;
  v_ml_leads_24h  integer := 0;
  v_ml_leads_7d   integer := 0;
  v_ml_ultimo_lead_ts timestamptz;
  v_rela_api_error   text;
  v_rela_api_last    timestamptz;
  v_rela_api_base    text;
  v_open_alert    integer := 0;
  v_created       integer := 0;
  v_resolved      integer := 0;
BEGIN
  v_st := public.bh_captacion_status();
  v_ml_estado   := v_st -> 'ml'   ->> 'estado';
  v_rela_estado := v_st -> 'rela' ->> 'estado';

  SELECT count(*) FILTER (WHERE created_at > now() - interval '24 hours'),
         count(*) FILTER (WHERE created_at > now() - interval '7 days')
  INTO v_ml_leads_24h, v_ml_leads_7d
  FROM public.leads WHERE source = 'ml' AND deleted_at IS NULL;

  -- `->>` devuelve texto: hay que castear antes de formatear la fecha.
  BEGIN
    v_ml_ultimo_lead_ts := (v_st #>> '{ml,ultimo_lead}')::timestamptz;
  EXCEPTION WHEN others THEN
    v_ml_ultimo_lead_ts := NULL;
  END;

  -- ---------- ML sin consultas ----------
  SELECT count(*) INTO v_open_alert
  FROM public.supervision_alerts
  WHERE alert_type = 'ml_sin_consultas' AND status = 'open';

  IF v_ml_estado = 'sin_consultas' THEN
    IF v_open_alert = 0 THEN
      INSERT INTO public.supervision_alerts
        (module, severity, alert_type, title, description, evidence, status)
      VALUES (
        'portales',
        'high',
        'ml_sin_consultas',
        'Mercado Libre: no llegan consultas de las publicaciones',
        format('Hay %s publicación(es) activa(s) en Mercado Libre pero no entró ninguna consulta en las últimas %s h (último lead: %s). El canal suele traer 30+ consultas/mes: revisá el tópico VIS Leads en el gestor de aplicaciones de ML y el acceso de lectura de leads de inmuebles de la app.',
               (v_st -> 'ml' ->> 'publicaciones_activas')::integer,
               p_ml_horas_sin_consultas,
               COALESCE(to_char(v_ml_ultimo_lead_ts, 'DD/MM/YYYY HH24:MI'), 'nunca')),
        jsonb_build_object(
          'publicaciones_activas', (v_st -> 'ml' ->> 'publicaciones_activas')::integer,
          'eventos_vis_leads_7d', (v_st -> 'ml' ->> 'eventos_vis_leads_7d')::integer,
          'leads_7d', v_ml_leads_7d,
          'leads_24h', v_ml_leads_24h,
          'ultimo_evento', v_st -> 'ml' ->> 'ultimo_evento',
          'ultimo_lead', v_st -> 'ml' ->> 'ultimo_lead',
          'umbral_horas', p_ml_horas_sin_consultas
        ),
        'open'
      );
      v_created := v_created + 1;
    END IF;
  ELSIF v_open_alert > 0 THEN
    UPDATE public.supervision_alerts
    SET status = 'resolved',
        resolved_at = now(),
        notes = COALESCE(notes || ' | ', '') || 'Auto-resuelto: volvieron las consultas de ML.'
    WHERE alert_type = 'ml_sin_consultas' AND status = 'open';
    GET DIAGNOSTICS v_resolved = ROW_COUNT;
  END IF;

  -- ---------- RELA sin callbacks ----------
  SELECT count(*) INTO v_open_alert
  FROM public.supervision_alerts
  WHERE alert_type = 'rela_sin_callbacks' AND status = 'open';

  IF v_rela_estado = 'sin_callbacks' THEN
    IF v_open_alert = 0 THEN
      INSERT INTO public.supervision_alerts
        (module, severity, alert_type, title, description, evidence, status)
      VALUES (
        'portales',
        'high',
        'rela_sin_callbacks',
        'RELA / ZonaProp: hay avisos publicados pero no llegan callbacks',
        format('Hay %s aviso(s) publicado(s) en RELA y no entró ningún callback en los últimos %s días. El endpoint de callbacks puede no estar configurado en el panel de RELA o el secret no coincidir.',
               (v_st -> 'rela' ->> 'avisos_publicados')::integer,
               p_rela_dias_sin_callbacks),
        jsonb_build_object(
          'avisos_publicados', (v_st -> 'rela' ->> 'avisos_publicados')::integer,
          'avisos_bloqueados', (v_st -> 'rela' ->> 'avisos_bloqueados')::integer,
          'eventos_7d', (v_st -> 'rela' ->> 'eventos_7d')::integer,
          'ultimo_evento', v_st -> 'rela' ->> 'ultimo_evento',
          'umbral_dias', p_rela_dias_sin_callbacks
        ),
        'open'
      );
      v_created := v_created + 1;
    END IF;
  ELSIF v_open_alert > 0 THEN
    UPDATE public.supervision_alerts
    SET status = 'resolved',
        resolved_at = now(),
        notes = COALESCE(notes || ' | ', '') || 'Auto-resuelto: volvieron los callbacks de RELA.'
    WHERE alert_type = 'rela_sin_callbacks' AND status = 'open';
    GET DIAGNOSTICS v_resolved = ROW_COUNT;
  END IF;

  -- ---------- RELA API caída (521 / login / red) ----------
  -- `rela-sync` (fail-soft) escribe last_error en cada fallo y la limpia en
  -- el primer polling exitoso. No hace falta ninguna llamada de red acá: la
  -- señal ya la dejó el cron que corre cada 10 min.
  SELECT last_error, last_sync_at, base_url
  INTO v_rela_api_error, v_rela_api_last, v_rela_api_base
  FROM public.rela_config WHERE id = true;

  SELECT count(*) INTO v_open_alert
  FROM public.supervision_alerts
  WHERE alert_type = 'rela_api_down' AND status = 'open';

  IF v_rela_api_error IS NOT NULL THEN
    IF v_open_alert = 0 THEN
      INSERT INTO public.supervision_alerts
        (module, severity, alert_type, title, description, evidence, status)
      VALUES (
        'portales',
        'high',
        'rela_api_down',
        'RELA / ZonaProp: la API no responde',
        format('El último polling de contactos falló: %s. Última corrida: %s. Mientras la API esté caída no se importan contactos ni se pueden publicar avisos. El cron reintenta cada 10 minutos y esta alarma se cierra sola en cuanto vuelva.',
               left(v_rela_api_error, 300),
               COALESCE(to_char(v_rela_api_last, 'DD/MM/YYYY HH24:MI'), 'nunca')),
        jsonb_build_object(
          'last_error', left(v_rela_api_error, 500),
          'last_sync_at', v_rela_api_last,
          'base_url', v_rela_api_base
        ),
        'open'
      );
      v_created := v_created + 1;
    END IF;
  ELSIF v_open_alert > 0 THEN
    UPDATE public.supervision_alerts
    SET status = 'resolved',
        resolved_at = now(),
        notes = COALESCE(notes || ' | ', '') || 'Auto-resuelto: la API de RELA volvió a responder.'
    WHERE alert_type = 'rela_api_down' AND status = 'open';
    GET DIAGNOSTICS v_resolved = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'estado', v_st,
    'alerts_created', v_created,
    'alerts_resolved', v_resolved
  );
END
$fn$;

-- ------------------------------------------------------------
-- 5. Permisos
-- ------------------------------------------------------------
-- La función de ESCRITURA (alarma) es solo service_role: crea alertas.
REVOKE ALL ON FUNCTION public.bh_check_captacion_reconciliacion() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bh_check_captacion_reconciliacion() TO service_role;

-- La de LECTURA (panel) sigue siendo authenticated + service_role.
REVOKE ALL ON FUNCTION public.bh_captacion_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bh_captacion_status() TO authenticated, service_role;

-- La alarma de silencio: firma intacta, umbrales recalibrados.
REVOKE ALL ON FUNCTION public.bh_check_captacion_health(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bh_check_captacion_health(integer, integer) TO service_role;

-- ------------------------------------------------------------
-- 6. Cron: reconciliación cada 15 min
-- ------------------------------------------------------------
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'bh-captacion-reconciliacion-15min';
SELECT cron.schedule(
  'bh-captacion-reconciliacion-15min',
  '*/15 * * * *',
  $cron$
  SELECT public.bh_check_captacion_reconciliacion();
  $cron$
);

-- ------------------------------------------------------------
-- 7. Barridos DIARIOS de reconciliación (ventana amplia de 30 días)
-- ------------------------------------------------------------
-- El poll de 10 min (RELA, 2 días) y el sweep de 30 min (ML, 3 días) son de
-- FRESCURA: mantienen el canal al día. Para recuperar lo que se hubiera
-- perdido (un blackout largo, una API caída un día entero) hace falta una
-- pasada con ventana AMPLIA, una vez por día.
--
-- Son idempotentes por diseño:
--   · RELA deduplica por `poll:<id>` en `rela_webhook_events` → los contactos
--     ya importados cuentan como duplicados y NO se vuelven a escribir.
--   · ML deduplica por `leads.ml_lead_id` + el claim del ledger → sólo se
--     reinyectan las consultas que NO tienen lead.
-- Medido contra producción: 30/30 contactos de la ventana de 30 días ya
-- estaban mapeados → 30 duplicados, 0 escrituras.
--
-- Horarios (UTC): 03:25 y 03:35 → 00:25 y 00:35 ART (madrugada: la API de
-- RELA no tiene el traffic de los publishing hours y no se pisa con el poll
-- de 10 min).
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'rela-contacts-reconcile-daily';
SELECT cron.schedule(
  'rela-contacts-reconcile-daily',
  '25 3 * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/rela-sync',
    headers := jsonb_build_object('Content-Type','application/json','x-sync-secret',(SELECT value->>'secret' FROM public.zernio_config WHERE key='sync_secret' LIMIT 1)),
    body := '{"days": 30, "preview": false}'::jsonb
  );
  $cron$
);

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'ml-vis-sweep-reconcile-daily';
SELECT cron.schedule(
  'ml-vis-sweep-reconcile-daily',
  '35 3 * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/ml-vis-sweep',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (SELECT value->>'secret' FROM public.zernio_config WHERE key='sync_secret' LIMIT 1)
    ),
    body := '{"days": 30}'::jsonb
  );
  $cron$
);

-- ------------------------------------------------------------
-- 8. Barrido horario de comentarios de redes (FB/IG)
-- ------------------------------------------------------------
-- Meta deja de entregar comentarios por webhook sin avisar. El botón
-- "Sincronizar" del panel era la única red de seguridad y dependía de que
-- alguien lo clickeara. Ahora corre sola cada hora (mismo motor:
-- _shared/social-comments.ts) y es idempotente (upsert ignoreDuplicates).
-- 07:10 ART: fuera de la ventana de publicación y sin pisar el poll de RELA.
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'social-comments-sweep-hourly';
SELECT cron.schedule(
  'social-comments-sweep-hourly',
  '10 * * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/social-comments-sweep',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (SELECT value->>'secret' FROM public.zernio_config WHERE key='sync_secret' LIMIT 1)
    ),
    body := '{}'::jsonb
  );
  $cron$
);

