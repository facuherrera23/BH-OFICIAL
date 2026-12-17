-- ============================================
-- 20261217000001 — Follow-up: UNA sola gestión por lead (2ª ronda de la auditoría)
-- ============================================
--
-- Contexto: el 16/12/2026 se arregló la raíz (el cron `crm-operacion-proactiva`
-- ya NO convierte la alerta de follow vencido en una SEGUNDA tarea). La
-- auditoría del 16/12 (sólo lectura, sobre código + producción) encontró que
-- quedaban 4 problemas que maintained "la misma gestión" apareciendo DOS veces:
--
--   BUG 1 — La bandeja contaba el mismo lead dos veces.
--     `mi_bandeja()` listaba "seguimientos" (leads con `next_followup_at`
--     vencido) y "tareas" (lead_tasks vencidas) como dos secciones
--     SUMADAS. Como `next_followup_at` ES el `min(due_at)` de la tarea viva,
--     los 10 leads de "seguimientos" eran exactamente los mismos que
--     aparecían en "tareas" (medido: `seguimientos_que_ya_son_tarea_vencida`
--     = 10 de 10). El badge decía 24 cosas para atender cuando había ~14.
--     ⇒ Ahora "seguimientos" excluye los leads que YA tienen una gestión
--       vencida (mismo criterio que `crm_queue_followup_alerts()`): un lead
--       = una fila.
--
--   BUG 2 — `leads.next_followup_at` quedaba NULL cuando la tarea se creaba
--     desde el formulario rápido del panel (`admin-crm-tasks.js`: `createQuick`
--     y `showTaskForm` insertan `lead_tasks` sin llamar a `syncLeadFollowup`).
--     Caso medido: el lead "Lucrecia" tenía la tarea viva "Ver respuesta de
--     Encuesta" (vence 22/12) y `next_followup_at = NULL` → no estaba en la
--     cola de seguimientos ni disparaba alerta al vencer. El backfill de
--     abajo recalcula el follow-up de los leads vivos que tienen gestión viva.
--
--   BUG 3 — Las alertas de "tarea escalada" NUNCA se cerraban.
--     `crm_escalar_tareas_vencidas()` inserta la alerta (con `NOT EXISTS`
--     para no duplicar por tarea) pero no la resolvía cuando la tarea se
--     completaba/cancelaba o el lead se cerraba. Medido: 24 alertas abiertas,
--     0 resueltas; 11 apuntaban a tareas ya completadas o canceladas (7 de
--     ellas eran las follow-ups duplicadas que se cancelaron el 16/12).
--     Peor: el botón "Convertir en tarea" de Supervisión, sobre una alerta
--     cuya tarea ya estaba muerta, creaba una tarea NUEVA → reintroducía la
--     doble gestión que este proyecto viene eliminando.
--     ⇒ Ahora la función auto-resuelve esas alertas (y la limpieza de abajo
--       resuelve las que quedaron abiertas).
--
--   BUG 4 — Ruido en el timeline: cada escalado insertaba una nota
--     "Tarea escalada automáticamente" en el lead (24 notas en 14 leads).
--     Son justamente las "actividades de cosas vencidas" que pidió quitar el
--     empleador. La alerta de Supervisión + el chip "escaladas" de Mi día
--     siguen dando la visibilidad; la nota NO se inserta más. Las 24 notas
--     viejas NO se borran (quedan en la base): el front las oculta del feed
--     igual que las follow-ups vencidas canceladas.
--
-- Todo es ADITIVO: ninguna fila se borra (sólo UPDATE reversible) y todo queda
-- trazado en `audit_log`.
-- ============================================

-- ---------------------------------------------------------------------------
-- 1) `mi_bandeja()` — un lead aparece UNA sola vez (no como "seguimiento" y
--    al mismo tiempo como "tarea vencida").
--    Copia de la versión vigente (migración 20261127000004) con el fix.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mi_bandeja(p_user_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = ''
 AS $$
DECLARE
  v_uid uuid := COALESCE(p_user_id, auth.uid());
  v_role text;
  v_agent uuid;
  v_ver_todos boolean;
  v_seg jsonb; v_tar jsonb; v_vis jsonb; v_sin jsonb; v_sto jsonb;
  v_seg_total integer; v_tar_total integer; v_vis_total integer;
  v_sin_total integer; v_sto_total integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('error', 'sin sesion');
  END IF;

  SELECT p.role::text INTO v_role FROM public.profiles p WHERE p.id = v_uid;
  SELECT a.id INTO v_agent
    FROM public.agents a
   WHERE a.profile_id = v_uid AND a.status = 'activo' AND a.deleted_at IS NULL
   ORDER BY a.created_at
   LIMIT 1;
  v_ver_todos := (v_role IN ('super_admin', 'broker'));

  -- 1) Seguimientos vencidos (leads vivos con next_followup_at ya pasado).
  --    P1-6: un lead en espera vuelve acá SOLO cuando llega su fecha de
  --    regreso (next_followup_at). El flag 'espera' permite al front
  --    ofrecer "Reactivar" en vez de "Marcar contactado".
  --    17/12/2026: si el lead YA tiene una gestión VENCIDA, NO se lista acá:
  --    aparece en la sección "Tareas vencidas" (una sola vez). Antes el mismo
  --    lead se contaba en las dos secciones y el badge exageraba el trabajo.
  WITH seg AS (
    SELECT l.id AS lead_id, l.full_name AS nombre, l.stage, l.source,
           l.next_followup_at AS vence,
           COALESCE(NULLIF(l.whatsapp, ''), l.phone) AS telefono,
           l.lead_score AS score, a.full_name AS agente,
           (l.stage::text = 'en_espera') AS espera,
           (v_ver_todos OR l.assigned_to IS NOT DISTINCT FROM v_agent) AS mios
      FROM public.leads l
      LEFT JOIN public.agents a ON a.id = l.assigned_to
     WHERE l.deleted_at IS NULL
       AND l.stage NOT IN ('cerrado_ganado', 'cerrado_perdido')
       AND l.next_followup_at IS NOT NULL AND l.next_followup_at < now()
       AND (v_ver_todos OR l.assigned_to = v_agent)
       AND NOT EXISTS (
         SELECT 1 FROM public.lead_tasks t
          WHERE t.lead_id = l.id
            AND t.status IN ('pendiente', 'en_progreso')
            AND t.due_at IS NOT NULL
            AND t.due_at < now()
       )
     ORDER BY l.next_followup_at ASC
     LIMIT 20
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'lead_id', lead_id, 'nombre', nombre, 'stage', stage, 'source', source,
           'vence', vence, 'telefono', telefono, 'score', score,
           'agente', agente, 'espera', espera, 'mios', mios) ORDER BY vence NULLS LAST), '[]'::jsonb)
    INTO v_seg
    FROM seg;

  SELECT count(*) INTO v_seg_total
    FROM public.leads l
   WHERE l.deleted_at IS NULL
     AND l.stage NOT IN ('cerrado_ganado', 'cerrado_perdido')
     AND l.next_followup_at IS NOT NULL AND l.next_followup_at < now()
     AND (v_ver_todos OR l.assigned_to = v_agent)
     AND NOT EXISTS (
       SELECT 1 FROM public.lead_tasks t
        WHERE t.lead_id = l.id
          AND t.status IN ('pendiente', 'en_progreso')
          AND t.due_at IS NOT NULL
          AND t.due_at < now()
     );

  -- 2) Tareas de lead vencidas (pendientes con due_at ya pasado).
  --    P1-6: las tareas de un lead en espera están suspendidas (status
  --    'en_espera') y además se filtran por etapa: un lead colgado no
  --    reclama al agente.
  WITH tar AS (
    SELECT t.id AS tarea_id, t.lead_id, t.title, t.due_at,
           COALESCE(NULLIF(l.whatsapp, ''), l.phone) AS telefono,
           l.full_name AS nombre, l.stage, a.full_name AS agente,
           (v_ver_todos OR l.assigned_to IS NOT DISTINCT FROM v_agent) AS mios
      FROM public.lead_tasks t
      JOIN public.leads l ON l.id = t.lead_id
      LEFT JOIN public.agents a ON a.id = l.assigned_to
     WHERE t.status IN ('pendiente', 'en_progreso')
       AND t.due_at < now()
       AND l.stage NOT IN ('cerrado_ganado', 'cerrado_perdido', 'en_espera')
       AND l.deleted_at IS NULL
       AND (v_ver_todos OR l.assigned_to = v_agent)
     ORDER BY t.due_at ASC
     LIMIT 20
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'tarea_id', tarea_id, 'lead_id', lead_id, 'title', title, 'due_at', due_at,
           'telefono', telefono, 'nombre', nombre, 'stage', stage,
           'agente', agente, 'mios', mios) ORDER BY due_at NULLS LAST), '[]'::jsonb)
    INTO v_tar
    FROM tar;

  SELECT count(*) INTO v_tar_total
    FROM public.lead_tasks t
    JOIN public.leads l ON l.id = t.lead_id
   WHERE t.status IN ('pendiente', 'en_progreso')
     AND t.due_at < now()
     AND l.stage NOT IN ('cerrado_ganado', 'cerrado_perdido', 'en_espera')
     AND l.deleted_at IS NULL
     AND (v_ver_todos OR l.assigned_to = v_agent);

  -- 3) Visitas próximas (pendientes/confirmadas de los próximos 7 días).
  WITH vis AS (
    SELECT v.id AS visita_id, v.lead_id, v.client_name, v.client_phone,
           v.visit_date, v.status,
           p.property_code, p.title AS propiedad,
           (v_ver_todos OR v.agent_id IS NOT DISTINCT FROM v_agent) AS mios
      FROM public.visits v
      LEFT JOIN public.properties p ON p.id = v.property_id
     WHERE v.deleted_at IS NULL
       AND v.status IN ('pendiente', 'confirmada')
       AND v.visit_date >= now()
       AND v.visit_date <= now() + interval '7 days'
       AND (v_ver_todos OR v.agent_id = v_agent)
     ORDER BY v.visit_date ASC
     LIMIT 10
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'visita_id', visita_id, 'lead_id', lead_id, 'client_name', client_name,
           'telefono', client_phone, 'visit_date', visit_date, 'status', status,
           'property_code', property_code, 'propiedad', propiedad, 'mios', mios)
           ORDER BY visit_date NULLS LAST), '[]'::jsonb)
    INTO v_vis
    FROM vis;

  SELECT count(*) INTO v_vis_total
    FROM public.visits v
   WHERE v.deleted_at IS NULL
     AND v.status IN ('pendiente', 'confirmada')
     AND v.visit_date >= now()
     AND v.visit_date <= now() + interval '7 days'
     AND (v_ver_todos OR v.agent_id = v_agent);

  -- 4) Leads vivos sin agente (nadie es dueño — cualquiera puede reclamarlos).
  --    P1-6: un lead en espera no se reclama (no hay nada que hacer todavía).
  WITH sin AS (
    SELECT l.id AS lead_id, l.full_name AS nombre, l.stage, l.source, l.created_at,
           COALESCE(NULLIF(l.whatsapp, ''), l.phone) AS telefono, l.lead_score AS score
      FROM public.leads l
     WHERE l.deleted_at IS NULL
       AND l.assigned_to IS NULL
       AND l.stage NOT IN ('cerrado_ganado', 'cerrado_perdido', 'en_espera')
     ORDER BY l.created_at DESC
     LIMIT 20
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'lead_id', lead_id, 'nombre', nombre, 'stage', stage, 'source', source,
           'created_at', created_at, 'telefono', telefono, 'score', score, 'mios', false)
           ORDER BY created_at DESC), '[]'::jsonb)
    INTO v_sin
    FROM sin;

  SELECT count(*) INTO v_sin_total
    FROM public.leads l
   WHERE l.deleted_at IS NULL
     AND l.assigned_to IS NULL
     AND l.stage NOT IN ('cerrado_ganado', 'cerrado_perdido', 'en_espera');

  -- 5) Consultas sin tocar (stage='nuevo' sin ningún contacto registrado).
  WITH sto AS (
    SELECT l.id AS lead_id, l.full_name AS nombre, l.stage, l.source, l.created_at,
           COALESCE(NULLIF(l.whatsapp, ''), l.phone) AS telefono, l.lead_score AS score,
           a.full_name AS agente,
           (v_ver_todos OR l.assigned_to IS NOT DISTINCT FROM v_agent) AS mios
      FROM public.leads l
      LEFT JOIN public.agents a ON a.id = l.assigned_to
     WHERE l.deleted_at IS NULL
       AND l.stage = 'nuevo'
       AND l.last_contacted_at IS NULL
       AND (v_ver_todos OR l.assigned_to = v_agent OR l.assigned_to IS NULL)
     ORDER BY l.created_at ASC
     LIMIT 20
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'lead_id', lead_id, 'nombre', nombre, 'stage', stage, 'source', source,
           'created_at', created_at, 'telefono', telefono, 'score', score,
           'agente', agente, 'mios', mios) ORDER BY created_at ASC), '[]'::jsonb)
    INTO v_sto
    FROM sto;

  SELECT count(*) INTO v_sto_total
    FROM public.leads l
   WHERE l.deleted_at IS NULL
     AND l.stage = 'nuevo'
     AND l.last_contacted_at IS NULL
     AND (v_ver_todos OR l.assigned_to = v_agent OR l.assigned_to IS NULL);

  RETURN jsonb_build_object(
    'generado', now(),
    'ver_todos', v_ver_todos,
    'agente_id', v_agent,
    'seguimientos', v_seg,   'seguimientos_total', COALESCE(v_seg_total, 0),
    'tareas', v_tar,         'tareas_total', COALESCE(v_tar_total, 0),
    'visitas', v_vis,        'visitas_total', COALESCE(v_vis_total, 0),
    'sin_agente', v_sin,     'sin_agente_total', COALESCE(v_sin_total, 0),
    'sin_tocar', v_sto,      'sin_tocar_total', COALESCE(v_sto_total, 0),
    'total', COALESCE(v_seg_total, 0) + COALESCE(v_tar_total, 0)
           + COALESCE(v_sin_total, 0) + COALESCE(v_sto_total, 0)
  );
END;
 $$;

REVOKE ALL ON FUNCTION public.mi_bandeja(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mi_bandeja(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.mi_bandeja(uuid) IS
  'Mi bandeja: lo que hay que atender HOY (seguimientos vencidos, tareas vencidas, visitas próximas, leads sin agente, consultas sin tocar) — alcance por rol. Un lead con gestión vencida aparece UNA sola vez (en tareas).';

-- ---------------------------------------------------------------------------
-- 2) Badge del sidebar: la MISMA suma que `mi_bandeja` (badge == bandeja) y
--    con la MISMA exclusión (un lead = una fila).
--    Copia de la versión vigente (migración 20261127000004) con el fix.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_sidebar_badge_counts(p_user_id uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_props integer; v_leads integer; v_visits integer; v_owners integer; v_tasaciones integer;
  v_owner_tasks_overdue integer; v_lead_tasks_overdue integer;
  v_owner_tasks_soon integer; v_lead_tasks_soon integer;
  v_tasks_overdue_total integer;
  v_chat_unread_total integer; v_chat_unread_conversations integer;
  v_props_stale integer;
  v_ml_failed_24h integer; v_ml_last_event_at timestamptz;
  v_visits_today integer;
  v_leads_new_24h integer;
  v_alq_contracts integer;
  v_mi_bandeja integer; v_agent_id uuid; v_ver_todos boolean;
begin
  select count(*) into v_props from public.properties where is_published = true;
  select count(*) into v_leads from public.leads where deleted_at is null and stage not in ('cerrado_ganado', 'cerrado_perdido');
  select count(*) into v_visits from public.visits where status = 'pendiente';
  select count(*) into v_owners from public.owners where deleted_at is null and status = 'activo';
  select count(*) into v_tasaciones from public.tasaciones;
  select count(*) into v_owner_tasks_overdue
    from public.owner_tasks t
    join public.owners o on o.id = t.owner_id
   where t.status in ('pendiente', 'en_progreso') and t.due_date < now()
     and o.deleted_at is null and o.status = 'activo';
  select count(*) into v_owner_tasks_soon
    from public.owner_tasks t
    join public.owners o on o.id = t.owner_id
   where t.status in ('pendiente', 'en_progreso') and t.due_date >= now() and t.due_date <= now() + interval '24 hours'
     and o.deleted_at is null and o.status = 'activo';
  /* P1-6 (2026-11-27): el badge de tareas vencidas contaba tareas de leads
     CERRADOS (9) y BORRADOS (4) — 13 de 22 (59 %) era ruido. Ahora sólo
     cuenta tareas de leads vivos y no colgados (etapa en_espera). */
  select count(*) into v_lead_tasks_overdue
    from public.lead_tasks t
    join public.leads l on l.id = t.lead_id
   where t.status in ('pendiente', 'en_progreso') and t.due_at < now()
     and l.deleted_at is null
     and l.stage not in ('cerrado_ganado', 'cerrado_perdido', 'en_espera');
  select count(*) into v_lead_tasks_soon
    from public.lead_tasks t
    join public.leads l on l.id = t.lead_id
   where t.status in ('pendiente', 'en_progreso') and t.due_at >= now() and t.due_at <= now() + interval '24 hours'
     and l.deleted_at is null
     and l.stage not in ('cerrado_ganado', 'cerrado_perdido', 'en_espera');
  v_tasks_overdue_total := coalesce(v_lead_tasks_overdue, 0) + coalesce(v_owner_tasks_overdue, 0);

  select count(*) into v_leads_new_24h from public.leads where deleted_at is null and created_at > now() - interval '24 hours';

  select coalesce(sum(unread_count), 0), count(*) filter (where unread_count > 0)
    into v_chat_unread_total, v_chat_unread_conversations
    from public.zernio_conversations;

  select count(*) into v_props_stale from public.properties p
   where p.is_published = true and p.deleted_at is null
     and coalesce(
       (select max(v.visit_date) from public.visits v where v.property_id = p.id),
       p.created_at
     ) < case
       when exists (select 1 from public.visits v2 where v2.property_id = p.id) then now() - interval '60 days'
       else now() - interval '30 days'
     end;

  select count(*) into v_ml_failed_24h from public.ml_webhook_events where status = 'failed' and received_at > now() - interval '24 hours';
  select max(received_at) into v_ml_last_event_at from public.ml_webhook_events;

  select count(*) into v_visits_today from public.visits
   where status = 'pendiente' and visit_date::date = (now() at time zone 'America/Argentina/Buenos_Aires')::date;

  select count(*) into v_alq_contracts
    from (
      select jsonb_array_elements(s.state->'props') prop
        from public.alquileres_state s
       where s.user_id = coalesce(p_user_id, auth.uid())
         and jsonb_typeof(s.state->'props') = 'array'
    ) x
    where substring(x.prop->>'fin' from 1 for 7) ~ '^[0-9]{4}-[0-9]{2}$'
      and ((substring(x.prop->>'fin' from 1 for 4)::int * 12 + substring(x.prop->>'fin' from 6 for 2)::int)
           - (date_part('year', now() at time zone 'America/Argentina/Buenos_Aires')::int * 12
              + date_part('month', now() at time zone 'America/Argentina/Buenos_Aires')::int)) between -3 and 2;

  -- mi bandeja (2026-11-26): lo que hay que atender HOY — seguimientos
  -- vencidos + tareas de lead vencidas (SÓLO leads vivos) + leads sin agente
  -- + consultas sin tocar. Mismo alcance y MISMA suma que mi_bandeja(p.id):
  -- el badge y el "total" de la bandeja no pueden decir números distintos.
  -- P1-6: los leads en espera no cuentan (esperan su fecha de regreso).
  -- 17/12/2026: el lead con gestión VENCIDA cuenta UNA sola vez (en tareas):
  -- antes se sumaba en "seguimientos" y en "tareas" (el mismo lead dos veces).
  select a.id into v_agent_id
    from public.agents a
   where a.profile_id = coalesce(p_user_id, auth.uid())
     and a.status = 'activo' and a.deleted_at is null
   order by a.created_at limit 1;
  select coalesce(p.role in ('super_admin', 'broker'), false) into v_ver_todos
    from public.profiles p where p.id = coalesce(p_user_id, auth.uid());
  v_ver_todos := coalesce(v_ver_todos, false);
  select
      coalesce((select count(*) from public.leads l
                 where l.deleted_at is null
                   and l.stage not in ('cerrado_ganado', 'cerrado_perdido')
                   and l.next_followup_at is not null and l.next_followup_at < now()
                   and (v_ver_todos or l.assigned_to = v_agent_id)
                   and not exists (
                     select 1 from public.lead_tasks t
                      where t.lead_id = l.id
                        and t.status in ('pendiente', 'en_progreso')
                        and t.due_at is not null
                        and t.due_at < now()
                   )), 0)
    + coalesce((select count(*) from public.lead_tasks t
                  join public.leads l2 on l2.id = t.lead_id
                 where t.status in ('pendiente', 'en_progreso') and t.due_at < now()
                   and l2.deleted_at is null
                   and l2.stage not in ('cerrado_ganado', 'cerrado_perdido', 'en_espera')
                   and (v_ver_todos or l2.assigned_to = v_agent_id)), 0)
    + coalesce((select count(*) from public.leads l4
                 where l4.deleted_at is null and l4.assigned_to is null
                   and l4.stage not in ('cerrado_ganado', 'cerrado_perdido', 'en_espera')), 0)
    + coalesce((select count(*) from public.leads l3
                 where l3.deleted_at is null and l3.stage = 'nuevo'
                   and l3.last_contacted_at is null
                   and (v_ver_todos or l3.assigned_to = v_agent_id or l3.assigned_to is null)), 0)
    into v_mi_bandeja;

  return json_build_object(
    'properties', v_props,
    'leads', v_leads,
    'visits', v_visits,
    'owners', v_owners,
    'tasaciones', v_tasaciones,
    'owner_tasks_overdue', v_owner_tasks_overdue,
    'owner_tasks_soon', v_owner_tasks_soon,
    'lead_tasks_overdue', v_lead_tasks_overdue,
    'lead_tasks_soon', v_lead_tasks_soon,
    'tasks_overdue_total', v_tasks_overdue_total,
    'leads_new_24h', v_leads_new_24h,
    'chat_unread_total', v_chat_unread_total,
    'chat_unread_conversations', v_chat_unread_conversations,
    'properties_stale', v_props_stale,
    'ml_failed_24h', v_ml_failed_24h,
    'ml_last_event_at', v_ml_last_event_at,
    'visits_today', v_visits_today,
    'alq_contracts_expiring', v_alq_contracts,
    'mi_bandeja', coalesce(v_mi_bandeja, 0)
  );
end;
$function$;

REVOKE ALL ON FUNCTION public.get_sidebar_badge_counts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sidebar_badge_counts(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3) `crm_escalar_tareas_vencidas()` — auto-resolve + sin nota en el timeline.
--    Misma firma (integer, boolean) ⇒ el cron no se toca.
-- ---------------------------------------------------------------------------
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
  v_agente_nombre text;
  v_vencimiento text;
BEGIN
  SELECT p.id INTO v_owner
    FROM public.profiles p
   WHERE p.role::text = 'super_admin' AND p.is_active = true
   ORDER BY p.created_at ASC
   LIMIT 1;

  /* 17/12/2026 — AUTO-RESOLVE. Una alerta de escalado cuya tarea ya no está
     vigente (completada/cancelada) o cuyo lead ya no se gestiona (cerrado,
     borrado o en espera) NO debe seguir pidiendo atención: medido, 24
     alertas abiertas y 0 resueltas (11 sobre tareas ya terminadas). Además,
     el botón "Convertir en tarea" de Supervisión, sobre una alerta de tarea
     muerta, re-creaba una tarea nueva (la doble gestión del dueño). */
  IF NOT COALESCE(p_dry_run, false) THEN
    UPDATE public.supervision_alerts a
       SET status = 'resolved',
           resolved_at = now(),
           notes = COALESCE(a.notes, '') ||
             ' | Auto-resuelto 17/12/2026: la tarea original ya no está vigente o el lead ya no se gestiona.'
     WHERE a.alert_type = 'task_overdue_escalated'
       AND a.status IN ('open', 'assigned', 'investigating')
       AND (
         ( (a.evidence ->> 'task_id') ~ '^[0-9a-fA-F-]{36}$'
           AND NOT EXISTS (
             SELECT 1 FROM public.lead_tasks t
              WHERE t.id = (a.evidence ->> 'task_id')::uuid
                AND t.status IN ('pendiente', 'en_progreso')
           ) )
         OR
         ( (a.evidence ->> 'lead_id') ~ '^[0-9a-fA-F-]{36}$'
           AND EXISTS (
             SELECT 1 FROM public.leads l
              WHERE l.id = (a.evidence ->> 'lead_id')::uuid
                AND (l.deleted_at IS NOT NULL
                     OR l.stage IN ('cerrado_ganado', 'cerrado_perdido', 'en_espera'))
           ) )
       );
  END IF;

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

      /* 17/12/2026 — YA NO se inserta la nota "Tarea escalada automáticamente"
         en el timeline del lead: eran 24 notas en 14 leads (las "actividades
         de cosas vencidas" que pidió quitar el empleador). La alerta de
         Supervisión + el chip "escaladas" de Mi día siguen dando la
         visibilidad; el feed del lead queda limpio. */
    END IF;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$function$;

REVOKE ALL ON FUNCTION public.crm_escalar_tareas_vencidas(integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_escalar_tareas_vencidas(integer, boolean) TO service_role;

-- ---------------------------------------------------------------------------
-- 4) Limpieza de lo que quedó vivo (UPDATE, 0 DELETE, reversible).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_alertas int := 0;
  v_followups int := 0;
BEGIN
  /* 4.a) Alertas de escalado huérfanas: la tarea ya no está vigente o el lead
     ya no se gestiona. Se resuelven (no se borran). */
  UPDATE public.supervision_alerts a
     SET status = 'resolved',
         resolved_at = now(),
         notes = COALESCE(a.notes, '') ||
           ' | Auto-resuelto 17/12/2026: la tarea original ya no está vigente o el lead ya no se gestiona.'
   WHERE a.alert_type = 'task_overdue_escalated'
     AND a.status IN ('open', 'assigned', 'investigating')
     AND (
       ( (a.evidence ->> 'task_id') ~ '^[0-9a-fA-F-]{36}$'
         AND NOT EXISTS (
           SELECT 1 FROM public.lead_tasks t
            WHERE t.id = (a.evidence ->> 'task_id')::uuid
              AND t.status IN ('pendiente', 'en_progreso')
         ) )
       OR
       ( (a.evidence ->> 'lead_id') ~ '^[0-9a-fA-F-]{36}$'
         AND EXISTS (
           SELECT 1 FROM public.leads l
            WHERE l.id = (a.evidence ->> 'lead_id')::uuid
              AND (l.deleted_at IS NOT NULL
                   OR l.stage IN ('cerrado_ganado', 'cerrado_perdido', 'en_espera'))
         ) )
     );
  GET DIAGNOSTICS v_alertas = ROW_COUNT;

  /* 4.b) Follow-up desfasado: leads VIVOS con gestión viva pero sin
     `next_followup_at` (o con una fecha que no es la de su tarea viva más
     próxima). Caso medido: "Lucrecia" (tarea "Ver respuesta de Encuesta"
     vigente al 22/12 con `next_followup_at = NULL` → no entraba en la cola
     de seguimientos ni disparaba alerta al vencer).
     Misma regla que `syncLeadFollowup()` del front: manda la tarea viva. */
  UPDATE public.leads l
     SET next_followup_at = x.min_due,
         updated_at = now()
    FROM (
      SELECT lead_id, min(due_at) AS min_due
        FROM public.lead_tasks
       WHERE status IN ('pendiente', 'en_progreso')
         AND due_at IS NOT NULL
       GROUP BY lead_id
    ) x
   WHERE l.id = x.lead_id
     AND l.deleted_at IS NULL
     AND l.stage NOT IN ('cerrado_ganado', 'cerrado_perdido', 'en_espera')
     AND (l.next_followup_at IS NULL OR l.next_followup_at <> x.min_due);
  GET DIAGNOSTICS v_followups = ROW_COUNT;

  /* 4.c) Traza (auditoría): qué se resolvió y qué se recalculó. */
  PERFORM public.insert_audit_log(
    p_action => 'lead_follow_unico_limpieza',
    p_module => 'crm',
    p_table_name => 'supervision_alerts',
    p_entity_type => 'leads',
    p_metadata => jsonb_build_object(
      'alertas_escalado_resueltas', v_alertas,
      'followups_recalculados', v_followups
    )
  );
END $$;
