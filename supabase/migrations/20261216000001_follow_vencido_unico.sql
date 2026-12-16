-- 16/12/2026 — El follow-up vencido NO puede duplicar la gestión del lead.
--
-- Qué pasaba (medido en producción el 16/12/2026):
--   · el cron `crm-operacion-proactiva` (11:30 ART) convertía CADA alerta
--     `lead_followup_overdue` en una tarea NUEVA de `lead_tasks` titulada
--     "Follow-up vencido: <nombre>" — aunque el lead YA tuviera su propia
--     tarea real (la gestión que el agente tiene que hacer).
--   · 47 tareas auto-generadas (34 completadas + 13 pendientes), 34 notas
--     extra en el timeline (`"Follow-up vencido: …"` + el resultado) y 20
--     leads con tareas vencidas.
--   · El dueño tenía que completar DOS gestiones del mismo lead (ej. Stefano:
--     "Follow-up vencido: stefano" + "Ver si su cliente mantiene interes…"),
--     y su timeline se llenaba de "actividades de cosas vencidas".
--
-- Qué cambia (3 capas, sin borrar nada):
--   1) `crm_alertas_a_tareas()` deja de CREAR tareas:
--      · si el lead tiene una gestión viva → la alerta se apoya en esa tarea
--        (nota "Cubierto por la tarea …") y el `next_followup_at` del lead se
--        recalcula con la tarea real (misma regla que `syncLeadFollowup`).
--      · si el lead NO tiene ninguna gestión → el follow vencido queda como
--        NOTA del lead ("Seguimiento vencido", SIN fecha de gestión) y el
--        lead sale de la cola de seguimientos (`next_followup_at = NULL`).
--   2) `crm_queue_followup_alerts()` deja de abrir una alerta cuando el lead
--      ya tiene una gestión vencida: la alerta repetía lo que la tarea decía.
--   3) Limpieza de lo que quedó vivo: los 13 follows auto-generados pendientes
--      se CANCELAN (UPDATE reversible, 0 DELETE) y se sacan del lead; los
--      leads que no tenían ninguna otra gestión conservan el dato como nota.

-- ---------------------------------------------------------------------------
-- 1) `crm_queue_followup_alerts()` — no abre alerta si la gestión ya existe
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_queue_followup_alerts()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = ''
AS $function$
declare
  inserted int := 0;
  r record;
  v_fallback uuid;
begin
  select p.id into v_fallback
    from public.profiles p
   where p.role::text = 'super_admin' and p.is_active
   order by p.created_at limit 1;

  for r in
    select l.id, l.full_name, l.next_followup_at, l.assigned_to,
           a.profile_id as agent_profile_id
    from public.leads l
    left join public.agents a on a.id = l.assigned_to
    where l.deleted_at is null
      and l.next_followup_at is not null
      and l.next_followup_at < now()
      /* P1-6: un lead colgado NO es un follow-up olvidado — vuelve a la
         bandeja, que es el canal de trabajo diario. La alerta lo reclamaría
         dos veces por lo mismo. */
      and l.stage not in ('cerrado_ganado', 'cerrado_perdido', 'en_espera')
      /* 16/12/2026: si el lead YA tiene una gestión VENCIDA, la alerta
         repetía lo que la tarea decía (y la tarea auto-generada se
         convertía en una segunda gestión para el agente). Sólo se alerta el
         follow-up olvidado que NO tiene tarea: ése es el que hay que
         rescatar. */
      and not exists (
        select 1 from public.lead_tasks t
         where t.lead_id = l.id
           and t.status in ('pendiente', 'en_progreso')
           and t.due_at is not null
           and t.due_at <= now()
      )
  loop
    if not exists (
      select 1 from public.supervision_alerts s
      where s.alert_type = 'lead_followup_overdue'
        and s.evidence->>'lead_id' = r.id::text
        and s.status in ('open', 'assigned', 'investigating')
    ) then
      insert into public.supervision_alerts
        (user_id, module, severity, alert_type, title, description, evidence, status)
      values
        (coalesce(r.agent_profile_id, v_fallback), 'crm', 'medium', 'lead_followup_overdue',
         'Follow-up vencido: ' || coalesce(r.full_name, 'Lead'),
         'El seguimiento de ' || coalesce(r.full_name, 'este lead') || ' venció el ' ||
           to_char(r.next_followup_at at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY HH24:MI'),
         jsonb_build_object('lead_id', r.id, 'due_at', r.next_followup_at, 'assigned_to', r.assigned_to),
         'open');
      inserted := inserted + 1;
    end if;
  end loop;

  update public.supervision_alerts s
     set status = 'resolved', resolved_at = now()
   where s.alert_type = 'lead_followup_overdue'
     and s.status in ('open', 'assigned', 'investigating')
     and exists (
       select 1 from public.leads l
       where l.id::text = s.evidence->>'lead_id'
         and (l.deleted_at is not null
              or l.stage in ('cerrado_ganado', 'cerrado_perdido')
              /* P1-6: si el lead se colgó, su alerta vieja se cierra (ya no
                 corresponde: el lead vuelve a la bandeja). */
              or l.stage = 'en_espera'
              or l.next_followup_at is null
              or l.next_followup_at > now())
     );
  return inserted;
end;
$function$;

REVOKE ALL ON FUNCTION public.crm_queue_followup_alerts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_queue_followup_alerts() TO service_role;

-- ---------------------------------------------------------------------------
-- 2) `crm_alertas_a_tareas()` — la alerta se APOYA en la gestión real; si no
--    hay gestión, el follow vencido queda como NOTA (sin fecha de gestión).
--    Ya NO inserta filas en `lead_tasks` (era la doble gestión del dueño).
-- ---------------------------------------------------------------------------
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
  v_task_id uuid;
  v_task_title text;
  v_next timestamptz;
  v_due timestamptz;
  v_nota text;
  v_owner uuid;
  v_agent_auth uuid;
BEGIN
  SELECT p.id INTO v_owner
    FROM public.profiles p
   WHERE p.role::text = 'super_admin' AND p.is_active = true
   ORDER BY p.created_at ASC
   LIMIT 1;

  FOR r IN
    SELECT a.id AS alert_id, a.title, a.description, a.severity, a.evidence,
           (a.evidence ->> 'lead_id')::uuid AS lead_id,
           CASE WHEN (a.evidence ->> 'due_at') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
                THEN (a.evidence ->> 'due_at')::timestamptz
                ELSE NULL END AS due_at
      FROM public.supervision_alerts a
     WHERE a.alert_type = 'lead_followup_overdue'
       AND a.status = 'open'
       AND (a.evidence ->> 'lead_id') ~ '^[0-9a-fA-F-]{36}$'
     ORDER BY a.created_at ASC
     LIMIT GREATEST(COALESCE(p_limit, 50), 1)
  LOOP
    /* ¿El lead ya tiene una gestión viva? (la del agente: la que se
       completa desde el panel del lead). Si la hay NO se crea otra tarea:
       era justamente lo que obligaba a gestionar DOS veces el mismo lead. */
    SELECT t.id, t.title INTO v_task_id, v_task_title
      FROM public.lead_tasks t
     WHERE t.lead_id = r.lead_id
       AND t.status IN ('pendiente', 'en_progreso')
       AND t.due_at IS NOT NULL
     ORDER BY t.due_at ASC
     LIMIT 1;

    SELECT min(t.due_at) INTO v_next
      FROM public.lead_tasks t
     WHERE t.lead_id = r.lead_id
       AND t.status IN ('pendiente', 'en_progreso')
       AND t.due_at IS NOT NULL;

    /* Un agente del CRM NO es un usuario de auth: su profile_id sí lo es. */
    SELECT ag.profile_id INTO v_agent_auth
      FROM public.agents ag
     WHERE ag.id = (SELECT l.assigned_to FROM public.leads l WHERE l.id = r.lead_id);

    IF NOT COALESCE(p_dry_run, false) THEN
      IF v_task_id IS NOT NULL THEN
        /* Ya hay gestión → la alerta se apoya en la tarea real y el lead
           recalcula su próximo seguimiento con ella (misma regla que
           `syncLeadFollowup` del front). */
        UPDATE public.leads
           SET next_followup_at = v_next, updated_at = now()
         WHERE id = r.lead_id;

        UPDATE public.supervision_alerts
           SET status = 'assigned',
               assigned_to = COALESCE(v_agent_auth, v_owner),
               assigned_at = now(),
               notes = 'Cubierto por la tarea ' || v_task_id || ' — la gestión sigue en la tarea del lead (no se duplica)'
         WHERE id = r.alert_id;
      ELSE
        /* Sin gestión → el follow-up vencido queda como NOTA del lead, sin
           fecha de gestión (lo que pidió el dueño) y el lead sale de la
           cola de seguimientos. */
        v_due := COALESCE(r.due_at, now());
        v_nota := 'El seguimiento venció el ' ||
                  to_char(v_due at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY HH24:MI') ||
                  '. Queda como nota, sin fecha de gestión.';

        IF NOT EXISTS (
          SELECT 1 FROM public.lead_activities la
           WHERE la.lead_id = r.lead_id
             AND la.activity_type = 'note'
             AND la.title = 'Seguimiento vencido'
             AND la.description = v_nota
        ) THEN
          INSERT INTO public.lead_activities (lead_id, activity_type, title, description)
          VALUES (r.lead_id, 'note', 'Seguimiento vencido', v_nota);
        END IF;

        UPDATE public.leads
           SET next_followup_at = NULL, updated_at = now()
         WHERE id = r.lead_id;

        UPDATE public.supervision_alerts
           SET status = 'resolved', resolved_at = now(),
               notes = 'Registrado como nota en el lead (sin fecha de gestión).'
         WHERE id = r.alert_id;
      END IF;
    END IF;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$function$;

REVOKE ALL ON FUNCTION public.crm_alertas_a_tareas(integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_alertas_a_tareas(integer, boolean) TO service_role;

-- ---------------------------------------------------------------------------
-- 3) Limpieza de lo que quedó vivo (UPDATE, 0 DELETE, reversible).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  v_leads uuid[];
  v_tareas int := 0;
  v_notas int := 0;
  v_due timestamptz;
  v_nota text;
BEGIN
  /* Leads con follows auto-generados todavía pendientes. */
  SELECT array_agg(DISTINCT t.lead_id) INTO v_leads
    FROM public.lead_tasks t
   WHERE t.status IN ('pendiente', 'en_progreso')
     AND t.description LIKE '%[alert:%'
     AND t.title LIKE 'Follow-up vencido:%';

  /* 3.a) Cancelar los follows auto-generados: se sacan del lead sin borrar
     nada (status='cancelada' + motivo en `completed_note`). */
  FOR r IN
    SELECT t.id
      FROM public.lead_tasks t
     WHERE t.status IN ('pendiente', 'en_progreso')
       AND t.description LIKE '%[alert:%'
       AND t.title LIKE 'Follow-up vencido:%'
  LOOP
    UPDATE public.lead_tasks
       SET status = 'cancelada',
           completed_at = now(),
           completed_note = 'Follow-up vencido duplicado: cancelado para no duplicar la gestión del lead (16/12/2026).',
           updated_at = now()
     WHERE id = r.id;
    v_tareas := v_tareas + 1;
  END LOOP;

  /* 3.b) Los leads que NO tenían ninguna otra gestión conservan el dato
     como NOTA (sin fecha de gestión) — una sola nota por lead. */
  IF v_leads IS NOT NULL AND array_length(v_leads, 1) > 0 THEN
    FOR r IN
      SELECT l.id, l.next_followup_at
        FROM public.leads l
       WHERE l.id = ANY(v_leads)
         AND NOT EXISTS (
           SELECT 1 FROM public.lead_tasks t
            WHERE t.lead_id = l.id
              AND t.status IN ('pendiente', 'en_progreso'))
    LOOP
      v_due := COALESCE(r.next_followup_at, now());
      v_nota := 'El seguimiento venció el ' ||
                to_char(v_due at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY HH24:MI') ||
                '. Queda como nota, sin fecha de gestión.';

      IF NOT EXISTS (
        SELECT 1 FROM public.lead_activities la
         WHERE la.lead_id = r.id
           AND la.activity_type = 'note'
           AND la.title = 'Seguimiento vencido'
           AND la.description = v_nota
      ) THEN
        INSERT INTO public.lead_activities (lead_id, activity_type, title, description)
        VALUES (r.id, 'note', 'Seguimiento vencido', v_nota);
        v_notas := v_notas + 1;
      END IF;
    END LOOP;

    /* 3.c) Recalcular el próximo seguimiento de esos leads: si tienen
       gestión viva, la más próxima; si no, NULL (el follow ya no existe). */
    UPDATE public.leads l
       SET next_followup_at = (
             SELECT min(t.due_at)
               FROM public.lead_tasks t
              WHERE t.lead_id = l.id
                AND t.status IN ('pendiente', 'en_progreso')
                AND t.due_at IS NOT NULL),
           updated_at = now()
     WHERE l.id = ANY(v_leads)
       AND l.deleted_at IS NULL
       AND (l.next_followup_at IS NULL OR l.next_followup_at <= now());
  END IF;

  /* 3.d) Las alertas de follow-up vencido quedan resueltas: la gestión (o la
     nota) ya está en el lead. */
  UPDATE public.supervision_alerts
     SET status = 'resolved',
         resolved_at = now(),
         notes = 'Resuelto: la gestión quedó en la tarea real del lead (sin follow duplicado).'
   WHERE alert_type = 'lead_followup_overdue'
     AND status IN ('open', 'assigned', 'investigating');

  /* 3.e) Traza (auditoría): qué se canceló y cuántas notas quedaron. */
  PERFORM public.insert_audit_log(
    p_action => 'lead_follow_vencido_limpieza',
    p_module => 'crm',
    p_table_name => 'lead_tasks',
    p_entity_type => 'leads',
    p_metadata => jsonb_build_object(
      'tareas_canceladas', v_tareas,
      'notas_creadas', v_notas
    )
  );
END $$;
