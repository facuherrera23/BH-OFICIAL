-- ============================================
-- 20261128000018 — Recordatorios/reporte de encuestas: por encuesta, no por lead
-- ============================================
-- Hallazgo real (29/11/2026, sólo lectura en producción): un lead con DOS
-- encuestas activas (DA-P0009 del 10/10 y DA-P0007 del 17/10) terminó con:
--   · una sola nota "Encuesta cerrada sin respuesta" para las dos;
--   · las tareas de DA-P0009 contadas como si fueran de DA-P0007;
--   · el cierre (7 días) marcando como completadas las tareas de TODAS las
--     encuestas del lead, aunque la otra estuviera todavía viva.
--
-- Tres lugares contaban/filtraban por LEAD en vez de por encuesta:
--   1) `v_nr` en survey_pending_reminders: t.title LIKE ... AND lead_id = ...
--   2) el UPDATE de lead_tasks al cerrar: WHERE lead_id = ...
--   3) el dedup de la nota de cierre: title = 'Encuesta cerrada sin respuesta'
--      AND created_at > vs.created_at (por lead).
-- Además `cierre_de_dia.encuestas_q` tomaba `b.*` (la propiedad del LEAD),
-- no `vs.property_id`: con dos encuestas en propiedades distintas, el reporte
-- mostraba la misma propiedad/precio/ficha para ambas (y si el lead no tenía
-- property_id directo, ni siquiera salía el botón "Reenviar encuesta"). El
-- flag `enviada` sólo miraba la fecha de cualquier envío del lead.
--
-- Fix hacia adelante: el token UUID identifica cada encuesta en las tareas
-- (ya va en la description desde que se creó el esquema) y el survey_id en
-- las notas. Cero UPDATE/DELETE sobre datos existentes: las encuestas ya
-- cerradas y sus notas/tareas históricas NO se tocan.
--
-- `cierre_de_dia` se parchea sobre pg_get_functiondef para conservar el
-- `BH-SCOPE-GUARD` de la migración 20261128000017 y el resto del cuerpo.
-- Firma, SECURITY DEFINER, search_path, grants y cron: sin cambios.
-- ============================================

CREATE OR REPLACE FUNCTION public.survey_pending_reminders(p_dry_run boolean DEFAULT false)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  r record;
  v_edad interval;
  v_nr integer;
  v_n integer := 0;
  v_token text;
  v_prop text;
  v_score integer;
  v_score_txt text;
BEGIN
  FOR r IN
    SELECT vs.id AS survey_id, vs.lead_id, vs.property_id, vs.token,
           vs.created_at, vs.answers,
           l.assigned_to, p.property_code
      FROM public.visit_surveys vs
      JOIN public.leads l ON l.id = vs.lead_id
      LEFT JOIN public.properties p ON p.id = vs.property_id
     WHERE vs.finalized = false
       AND vs.archived_at IS NULL
       AND vs.created_at < now() - interval '48 hours'
       AND l.deleted_at IS NULL
     ORDER BY vs.created_at ASC
  LOOP
    v_token := r.token::text;
    v_prop := COALESCE(r.property_code, 'la propiedad');

    /* ANTES: contaba TODAS las tareas de encuesta del lead posteriores a
       esta encuesta → la encuesta nueva heredaba los recordatorios de la
       vieja y se cerraba sin los suyos. El token es único por encuesta. */
    SELECT count(*) INTO v_nr
      FROM public.lead_tasks t
     WHERE t.lead_id = r.lead_id
       AND t.title LIKE 'Encuesta sin responder%'
       AND t.description LIKE '%token=' || v_token || '%'
       AND t.created_at >= r.created_at;

    v_edad := now() - r.created_at;

    IF v_nr = 0 AND v_edad >= interval '48 hours' THEN
      IF NOT COALESCE(p_dry_run, false) THEN
        INSERT INTO public.lead_tasks (
          lead_id, type, contact_type, title, description, priority, status,
          due_at, assigned_to, remind_before_minutes, created_at, updated_at
        ) VALUES (
          r.lead_id, 'contact', 'whatsapp',
          'Encuesta sin responder — ' || v_prop,
          '[recordatorio:1] Reenviar el link: https://bienenhaus.com.ar/encuesta.html?token=' || v_token,
          'media', 'pendiente', now() + interval '24 hours', r.assigned_to, 1440, now(), now()
        );
      END IF;
      v_n := v_n + 1;

    ELSIF v_nr = 1 AND v_edad >= interval '96 hours' THEN
      IF NOT COALESCE(p_dry_run, false) THEN
        INSERT INTO public.lead_tasks (
          lead_id, type, contact_type, title, description, priority, status,
          due_at, assigned_to, remind_before_minutes, created_at, updated_at
        ) VALUES (
          r.lead_id, 'contact', 'whatsapp',
          'Encuesta sin responder (2° recordatorio) — ' || v_prop,
          '[recordatorio:2] Último reenvío del link: https://bienenhaus.com.ar/encuesta.html?token=' || v_token,
          'alta', 'pendiente', now() + interval '24 hours', r.assigned_to, 1440, now(), now()
        );
      END IF;
      v_n := v_n + 1;

    ELSIF v_nr >= 2 AND v_edad >= interval '7 days' THEN
      IF NOT COALESCE(p_dry_run, false) THEN
        UPDATE public.visit_surveys
           SET finalized = true, updated_at = now()
         WHERE id = r.survey_id;

        /* ANTES: cerraba las tareas de encuesta de TODO el lead. Ahora sólo
           las de ESTE token (las de la otra encuesta siguen vivas). */
        UPDATE public.lead_tasks
           SET status = 'completada', completed_at = now(), completed_note = 'Encuesta cerrada sin respuesta', updated_at = now()
         WHERE lead_id = r.lead_id
           AND title LIKE 'Encuesta sin responder%'
           AND description LIKE '%token=' || v_token || '%'
           AND status IN ('pendiente', 'en_progreso');

        SELECT round(avg((r.answers ->> s.k)::numeric))::int INTO v_score
          FROM unnest(ARRAY['ubicacion','superficie','distribucion','conservacion','general']) AS s(k)
         WHERE jsonb_typeof(r.answers) = 'object'
           AND r.answers ? s.k
           AND (r.answers ->> s.k) ~ '^[0-9]+$';
        v_score_txt := CASE WHEN v_score IS NULL THEN 'sin respuesta'
          ELSE v_score::text || '/10 (parcial)' END;

        /* La nota lleva el survey_id en la description y el dedup es por ese
           id: dos encuestas del mismo lead dejan DOS notas, cada una con su
           propiedad y su score. */
        IF NOT EXISTS (
          SELECT 1 FROM public.lead_activities la
           WHERE la.lead_id = r.lead_id
             AND la.title = 'Encuesta cerrada sin respuesta'
             AND la.description LIKE '%' || r.survey_id::text || '%'
        ) THEN
          INSERT INTO public.lead_activities (lead_id, activity_type, title, description)
          VALUES (
            r.lead_id, 'note', 'Encuesta cerrada sin respuesta',
            'Se enviaron 2 recordatorios para ' || v_prop
              || ' sin respuesta. La encuesta se cerró automáticamente. Score: '
              || v_score_txt || ' · Encuesta ' || r.survey_id::text
          );
        END IF;
      END IF;
      v_n := v_n + 1;
    END IF;
  END LOOP;
  RETURN v_n;
END;
$function$;

REVOKE ALL ON FUNCTION public.survey_pending_reminders(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.survey_pending_reminders(boolean) TO service_role;

-- El cuerpo de cierre_de_dia se reescribe desde su propia definición para no
-- duplicar ~180 líneas ni perder el guard de alcance (BH-SCOPE-GUARD).
DO $mig$
DECLARE
  v_def   text;
  v_viejo text := $old$encuestas_q AS (
    SELECT vs.id AS survey_id, vs.token, vs.created_at AS survey_created_at,
           EXISTS (SELECT 1 FROM public.lead_activities la
                    WHERE la.lead_id = vs.lead_id
                      AND la.title = 'Encuesta de visita enviada'
                      AND la.created_at >= vs.created_at) AS enviada,
           b.*
      FROM public.visit_surveys vs
      JOIN base b ON b.lead_id = vs.lead_id
     WHERE vs.finalized = false
       AND vs.archived_at IS NULL
       AND vs.submitted_at IS NULL
       AND b.stage::text NOT IN ('cerrado_ganado', 'cerrado_perdido', 'en_espera')
       AND vs.created_at < now() - interval '48 hours'
       AND b.en_scope
  ),$old$;
  v_nuevo text := $new$encuestas_q AS (
    SELECT vs.id AS survey_id, vs.token, vs.created_at AS survey_created_at,
           EXISTS (SELECT 1 FROM public.lead_activities la
                    WHERE la.lead_id = vs.lead_id
                      AND la.title = 'Encuesta de visita enviada'
                      AND la.description LIKE '%token=' || vs.token::text || '%') AS enviada,
           b.lead_id, b.nombre, b.telefono, b.stage, b.created_at,
           b.last_contacted_at, b.assigned_to,
           pr.id AS property_id, pr.title AS prop, pr.property_code,
           pr.price_usd, pr.price_currency,
           CASE WHEN pr.property_code IS NOT NULL
                THEN 'https://bienenhaus.com.ar/fichas/' || pr.property_code || '.html'
                ELSE '' END AS link,
           b.en_scope
      FROM public.visit_surveys vs
      JOIN base b ON b.lead_id = vs.lead_id
      LEFT JOIN public.properties pr ON pr.id = vs.property_id AND pr.deleted_at IS NULL
     WHERE vs.finalized = false
       AND vs.archived_at IS NULL
       AND vs.submitted_at IS NULL
       AND b.stage::text NOT IN ('cerrado_ganado', 'cerrado_perdido', 'en_espera')
       AND vs.created_at < now() - interval '48 hours'
       AND b.en_scope
  ),$new$;
BEGIN
  SELECT pg_get_functiondef('public.cierre_de_dia(uuid,boolean)'::regprocedure)::text
    INTO v_def;
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'Funcion public.cierre_de_dia no encontrada';
  END IF;
  IF strpos(v_def, '-- BH-SCOPE-GUARD') = 0 THEN
    RAISE EXCEPTION 'cierre_de_dia sin guard de alcance: no se parchea';
  END IF;

  IF strpos(v_def, v_nuevo) > 0 THEN
    RAISE NOTICE 'cierre_de_dia ya usa la propiedad de la encuesta';
  ELSIF strpos(v_def, v_viejo) = 0 THEN
    RAISE EXCEPTION 'Bloque encuestas_q inesperado en cierre_de_dia: no se parchea';
  ELSE
    v_def := replace(v_def, v_viejo, v_nuevo);
    EXECUTE v_def;
  END IF;
END
$mig$;

-- Verificación en la misma migración: falla en voz alta si alguien re-aplica
-- la definición vieja o si el guard de alcance desaparece.
DO $mig$
DECLARE
  v_def      text;
  v_reminder text;
BEGIN
  SELECT pg_get_functiondef('public.cierre_de_dia(uuid,boolean)'::regprocedure)::text INTO v_def;
  SELECT prosrc INTO v_reminder
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'survey_pending_reminders';

  IF strpos(v_def, '-- BH-SCOPE-GUARD') = 0
     OR strpos(v_def, 'LEFT JOIN public.properties pr ON pr.id = vs.property_id') = 0
     OR strpos(v_def, 'la.description LIKE ''%token='' || vs.token::text') = 0 THEN
    RAISE EXCEPTION 'Verificacion fallida en cierre_de_dia';
  END IF;
  IF v_reminder IS NULL
     OR strpos(v_reminder, 't.description LIKE ''%token='' || v_token || ''%''') = 0
     OR strpos(v_reminder, 'r.survey_id::text') = 0 THEN
    RAISE EXCEPTION 'Verificacion fallida en survey_pending_reminders';
  END IF;
END
$mig$;
