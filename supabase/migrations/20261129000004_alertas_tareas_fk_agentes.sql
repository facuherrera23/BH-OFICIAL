-- ============================================
-- 20261129000004 — Fix FK de alertas → tareas (29/11/2026)
-- ============================================
-- Incidente real: el cron `crm-operacion-proactiva` (jobid 46, 30 14 * * *)
-- falló el 28/11 con:
--   ERROR: insert or update on table "supervision_alerts" violates foreign
--   key constraint "supervision_alerts_assigned_to_fkey"
--   DETAIL: Key (assigned_to)=(30bfbea1-...) is not present in table "users".
-- Causa: `supervision_alerts.assigned_to` apunta a auth.users (profiles.id),
-- pero `crm_alertas_a_tareas()` escribía ahí un `agents.id` (el del lead).
-- `lead_tasks.assigned_to` SÍ apunta a agents: ese INSERT está bien y NO se
-- toca. La conversión de alertas en tareas no produjo ninguna tarea.
--
-- Fix: mapear `agents.profile_id` (que por FK es un id de auth.users) antes
-- de escribir `supervision_alerts.assigned_to`, con fallback al super_admin
-- activo. Se aplica a las dos RPCs del cron: la que falló y la que escala
-- tareas vencidas, donde el join del nombre de agente también comparaba
-- `agents.id` contra `profiles.id` (mostraba siempre "sin agente").
-- La firma es la misma: NO crea sobrecargas y el cron sigue igual.
-- `p_dry_run=true` cuenta sin escribir. No se tocan filas históricas.
-- ============================================

CREATE OR REPLACE FUNCTION public.crm_alertas_a_tareas(
  p_limit integer DEFAULT 50,
  p_dry_run boolean DEFAULT false
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  r record;
  v_n integer := 0;
  v_due timestamptz;
  v_lead_agent uuid;      -- agents.id (dueño de la tarea del CRM)
  v_agent_auth uuid;      -- profiles.id = auth.users.id (dueño de la alerta)
  v_owner uuid;           -- super_admin activo, fallback
BEGIN
  SELECT p.id INTO v_owner
    FROM public.profiles p
   WHERE p.role::text = 'super_admin' AND p.is_active = true
   ORDER BY p.created_at ASC
   LIMIT 1;

  FOR r IN
    SELECT a.id AS alert_id, a.title, a.description, a.severity, a.evidence,
           (a.evidence ->> 'lead_id')::uuid AS lead_id
      FROM public.supervision_alerts a
     WHERE a.alert_type = 'lead_followup_overdue'
       AND a.status = 'open'
       AND (a.evidence ->> 'lead_id') ~ '^[0-9a-fA-F-]{36}$'
       AND NOT EXISTS (
         SELECT 1 FROM public.lead_tasks t
          WHERE t.lead_id = (a.evidence ->> 'lead_id')::uuid
            AND t.description LIKE '%[alert:' || a.id::text || ']%'
       )
     ORDER BY a.created_at ASC
     LIMIT GREATEST(COALESCE(p_limit, 50), 1)
  LOOP
    SELECT assigned_to INTO v_lead_agent FROM public.leads WHERE id = r.lead_id;
    v_due := CASE WHEN (r.evidence ->> 'due_at') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
                  THEN (r.evidence ->> 'due_at')::timestamptz
                  ELSE now() + interval '24 hours' END;

    /* Un agente del CRM NO es un usuario de auth: su profile_id sí lo es. */
    SELECT a.profile_id INTO v_agent_auth
      FROM public.agents a
     WHERE a.id = COALESCE((r.evidence ->> 'assigned_to')::uuid, v_lead_agent);

    IF NOT COALESCE(p_dry_run, false) THEN
      INSERT INTO public.lead_tasks (
        lead_id, type, contact_type, title, description, priority, status,
        due_at, assigned_to, remind_before_minutes, created_at, updated_at
      ) VALUES (
        r.lead_id, 'contact', 'whatsapp',
        left(COALESCE(r.title, 'Seguimiento pendiente'), 180),
        left('[alert:' || r.alert_id::text || '] ' || COALESCE(r.description, 'Tarea creada desde una alerta de supervisión.'), 2000),
        CASE WHEN r.severity IN ('critical', 'high') THEN 'alta' ELSE 'media' END,
        'pendiente', v_due, COALESCE((r.evidence ->> 'assigned_to')::uuid, v_lead_agent),
        1440, now(), now()
      );
      UPDATE public.supervision_alerts
         SET status = 'assigned',
             assigned_to = COALESCE(v_agent_auth, v_owner),
             assigned_at = now(),
             notes = 'Convertida en tarea automáticamente (' || r.alert_id::text || ')'
       WHERE id = r.alert_id;
    END IF;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$function$;

REVOKE ALL ON FUNCTION public.crm_alertas_a_tareas(integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_alertas_a_tareas(integer, boolean) TO service_role;

--------------------------------------------------------------------
-- Escalado de tareas vencidas: misma corrección de identifiers. El owner
-- (super_admin) sigue siendo el asignado preferente; si no hay owner, el
-- fallback es el profile_id del agente, NUNCA su agents.id.
--------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_escalar_tareas_vencidas(
  p_dias integer DEFAULT 7,
  p_dry_run boolean DEFAULT false
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  r record;
  v_n integer := 0;
  v_dias integer := GREATEST(COALESCE(p_dias, 7), 1);
  v_owner uuid;
  v_owner_nombre text := 'sin super_admin activo';
  v_agente_nombre text;
  v_vencimiento text;
BEGIN
  SELECT p.id, p.full_name INTO v_owner, v_owner_nombre
    FROM public.profiles p
   WHERE p.role::text = 'super_admin' AND p.is_active = true
   ORDER BY p.created_at ASC
   LIMIT 1;

  FOR r IN
    SELECT t.id AS task_id, t.lead_id, t.title, t.due_at,
           t.assigned_to AS task_agent, l.assigned_to AS lead_agent,
           l.full_name, pr.full_name AS agente_nombre, ag.profile_id AS agente_auth
      FROM public.lead_tasks t
      JOIN public.leads l ON l.id = t.lead_id
      LEFT JOIN public.agents ag ON ag.id = COALESCE(t.assigned_to, l.assigned_to)
      LEFT JOIN public.profiles pr ON pr.id = ag.profile_id
     WHERE t.status IN ('pendiente', 'en_progreso')
       AND t.due_at < now() - (v_dias || ' days')::interval
       AND l.deleted_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.supervision_alerts a
          WHERE a.alert_type = 'task_overdue_escalated'
            AND a.evidence ->> 'task_id' = t.id::text)
     ORDER BY t.due_at ASC
  LOOP
    IF NOT COALESCE(p_dry_run, false) THEN
      v_agente_nombre := COALESCE(r.agente_nombre, 'sin agente');
      v_vencimiento := to_char(r.due_at at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY');

      INSERT INTO public.supervision_alerts (
        module, severity, alert_type, title, description, evidence, status,
        assigned_to, notes
      ) VALUES (
        'crm', 'high', 'task_overdue_escalated',
        'Tarea vencida hace más de ' || v_dias || ' días: ' || left(COALESCE(r.title, 'sin título'), 120),
        COALESCE(r.full_name, 'Lead') || ' · venció el ' || v_vencimiento
          || '. La tarea sigue abierta y nadie la escaló. Agente: ' || v_agente_nombre,
        jsonb_build_object(
          'task_id', r.task_id::text, 'lead_id', r.lead_id::text,
          'assigned_to', COALESCE(r.task_agent, r.lead_agent)::text,
          'agente', v_agente_nombre,
          'owner_notified', (v_owner IS NOT NULL)::text,
          'due_at', r.due_at, 'dias', v_dias),
        'open',
        COALESCE(v_owner, r.agente_auth),
        'Aviso al dueño del agente: ' || v_agente_nombre
          || ' tiene una tarea vencida hace más de ' || v_dias
          || ' días (' || COALESCE(r.full_name, 'Lead') || '). Revisá Mi día → tareas vencidas.'
      );

      IF NOT EXISTS (
        SELECT 1 FROM public.lead_activities la
         WHERE la.lead_id = r.lead_id
           AND la.activity_type = 'note'
           AND la.title = 'Tarea escalada automáticamente'
           AND la.description LIKE '%' || r.task_id::text || '%') THEN
        INSERT INTO public.lead_activities (lead_id, activity_type, title, description)
        VALUES (r.lead_id, 'note', 'Tarea escalada automáticamente',
                'La tarea "' || left(COALESCE(r.title, 'sin título'), 160)
                || '" venció el ' || v_vencimiento || ' (> ' || v_dias
                || ' días). Agente: ' || v_agente_nombre
                || '. Aviso al dueño: ' || v_owner_nombre || '. Tarea ' || r.task_id::text);
      END IF;
    END IF;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$function$;

REVOKE ALL ON FUNCTION public.crm_escalar_tareas_vencidas(integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_escalar_tareas_vencidas(integer, boolean) TO service_role;
