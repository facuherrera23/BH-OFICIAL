-- ═══════════════════════════════════════════════════════════════════════════════
-- Portal del Propietario — ronda 2 de simplificación (2026-12-12)
--
-- Auditoría del 11/12: el portal tenía 3 RPCs anon sin UI (portal_send_note,
-- portal_complete_task, portal_log_access) y cero medición de accesos:
--   * portal_log_access insertaba en rate_limit_logs.event_type/metadata —
--     columnas que YA NO EXISTEN (la tabla quedó en id/key/created_at) → roto.
--   * portal_get_extra_data de producción dejó de devolver access_log, pero el
--     JS seguía leyéndolo → "Accesos recientes"/"Actividad del portal" jamás
--     se renderizaban (UI muerta).
--   * owner_tasks (17/26 propietarios con pendientes) viajaban en la RPC y
--     portal_complete_task existía — pero la UI no mostraba nada (feature a medias).
--   * portal_validate_token entregaba bank_name/cbu_cvu/alias_cbu y la UI nunca
--     los usaba (exposición sin beneficio).
--
-- Esta migración:
--   1. Tabla `portal_access_log` (club RLS sin policies, sólo service_role /
--      funciones SECURITY DEFINER). NADA SE BORRA SIN COPIA: es un log chico
--      (1 fila por carga del portal), no requiere retención agresiva.
--   2. `portal_log_access` reparada: valida token y escribe en la tabla nueva
--      (misma firma (text, text, jsonb) para no crear overload — p_metadata se
--      ignora, documentado).
--   3. `portal_get_portal_data`: registra el acceso (fail-soft, 1 fila por
--      carga válida) + expone bank_name/cbu_cvu/alias_cbu del OWNER (son sus
--      propios datos: la card "Datos para transferencias" los muestra).
--   4. `portal_get_extra_data`: vuelve a devolver `access_log` (últimos 20,
--      ahora con datos reales) + `access_total`. El resto de la función es
--      byte a byte la definición de producción verificada el 11/12/2026
--      (tasks/timeline incluidos — la UI recién ahora los consume).
--
-- Orden de despliegue (regla dura): aplicar ANTES del push del frontend.
-- ═══════════════════════════════════════════════════════════════════════════════

-- ── 1. Tabla de accesos al portal ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.portal_access_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES public.owners(id) ON DELETE CASCADE,
  token       text,
  event       text NOT NULL DEFAULT 'page_view',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS portal_access_log_owner_created_idx
  ON public.portal_access_log (owner_id, created_at DESC);

ALTER TABLE public.portal_access_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.portal_access_log FROM anon, authenticated;
GRANT ALL ON public.portal_access_log TO service_role;

COMMENT ON TABLE public.portal_access_log IS
  'Accesos al portal del propietario (1 fila por carga valida, event=page_view, o ingreso manual con codigo, event=login). Sin IP ni user-agent: el token ya identifica la fila. Club RLS sin policies: escriben las RPC SECURITY DEFINER (portal_get_portal_data / portal_log_access).';

-- ── 2. portal_log_access reparada (misma firma: no crear overload) ───────────
CREATE OR REPLACE FUNCTION public.portal_log_access(p_token text, p_event text DEFAULT 'page_view', p_metadata jsonb DEFAULT '{}')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_token public.owner_portal_tokens%ROWTYPE;
BEGIN
  SELECT * INTO v_token FROM public.owner_portal_tokens t WHERE t.token = p_token LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'token'); END IF;
  IF v_token.revoked_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'revoked'); END IF;
  IF v_token.expires_at IS NOT NULL AND v_token.expires_at < now() THEN RETURN jsonb_build_object('ok', false, 'error', 'expired'); END IF;

  -- p_metadata se conserva en la firma por compatibilidad pero NO se persiste:
  -- el portal nunca manda PII y el token ya identifica la fila.
  INSERT INTO public.portal_access_log (owner_id, token, event)
    VALUES (v_token.owner_id, p_token, lower(COALESCE(NULLIF(btrim(p_event), ''), 'page_view')));
  RETURN jsonb_build_object('ok', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.portal_log_access(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.portal_log_access(text, text, jsonb) TO anon, authenticated, service_role;

-- ── 3. portal_get_portal_data: log de acceso + datos bancarios del owner ─────
CREATE OR REPLACE FUNCTION public.portal_get_portal_data(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_token        public.owner_portal_tokens%ROWTYPE;
  v_owner        jsonb;
  v_owner_id     uuid;
  v_properties   jsonb := '[]'::jsonb;
  v_leads_src    jsonb := '[]'::jsonb;
  v_lead_total   integer := 0;
  v_lead_30d     integer := 0;
  v_visits       jsonb;
  v_usd_rate     numeric;
  v_next_visit   jsonb;
  v_broker       jsonb;
  v_activity     jsonb := '[]'::jsonb;
  v_excl_start   date;
  v_excl_end     date;
  v_excl_leads   integer := 0;
  v_excl_visits  integer := 0;
  v_excl_vdone   integer := 0;
  v_excl_days    integer;
  v_prev_start   date;
  v_prev_end     date;
  v_prev_leads   integer := 0;
  v_prev_visits  integer := 0;
  v_prev_vdone   integer := 0;
BEGIN
  SELECT * INTO v_token FROM public.owner_portal_tokens t WHERE t.token = p_token LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_token.revoked_at IS NOT NULL THEN RETURN NULL; END IF;
  IF v_token.expires_at IS NOT NULL AND v_token.expires_at < now() THEN RETURN NULL; END IF;
  v_owner_id := v_token.owner_id;

  SELECT jsonb_build_object(
           'id', o.id, 'full_name', o.full_name, 'email', o.email, 'phone', o.phone,
           'dni_cuit', o.dni_cuit, 'preferred_contact', o.preferred_contact,
           'exclusive', o.exclusive, 'exclusive_start', o.exclusive_start, 'exclusive_end', o.exclusive_end,
           'commission_sale', o.commission_sale, 'commission_rent', o.commission_rent,
           'commission_split', o.commission_split, 'contract_notes', o.contract_notes,
           'bank_name', o.bank_name, 'cbu_cvu', o.cbu_cvu, 'alias_cbu', o.alias_cbu
         ) INTO v_owner FROM public.owners o WHERE o.id = v_owner_id;
  IF v_owner IS NULL THEN RETURN NULL; END IF;

  -- Log de acceso (2026-12-12): 1 fila por carga válida del portal. Fail-soft:
  -- el registro de accesos JAMÁS tumba la carga de datos (auditoría: era la
  -- única medición de uso del portal y estaba rota).
  BEGIN
    INSERT INTO public.portal_access_log (owner_id, token, event)
      VALUES (v_owner_id, p_token, 'page_view');
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  SELECT COALESCE(jsonb_agg(t.js), '[]'::jsonb) INTO v_properties
    FROM (
      SELECT jsonb_build_object(
               'id', p.id, 'property_code', p.property_code, 'title', p.title, 'description', p.description,
               'zone', p.zone, 'address', p.address,
               'property_type', p.property_type::text, 'status', p.status::text, 'price_usd', p.price_usd, 'price_currency', p.price_currency,
               'is_published', p.is_published, 'featured', p.featured, 'is_oportunidad', p.is_oportunidad, 'is_retasada', p.is_retasada,
               'area_total', p.surface_total, 'area_covered', p.surface_covered, 'area_m2', p.area_m2,
               'rooms', p.rooms, 'bedrooms', p.bedrooms, 'bathrooms', p.bathrooms, 'garage_spaces', p.garage_spaces,
               'image_urls', COALESCE(to_jsonb(p.image_urls), '[]'::jsonb), 'video_url', p.video_url,
               'created_at', p.created_at, 'updated_at', p.updated_at,
               'ml_item_id', ml.ml_item_id, 'ml_status', ml.ml_status, 'ml_last_sync', ml.last_sync,
               'leads_total', COALESCE(st.leads_total, 0), 'leads_30d', COALESCE(st.leads_30d, 0),
               'visits_total', COALESCE(st.visits_total, 0), 'visits_done', COALESCE(st.visits_done, 0), 'visits_next', COALESCE(st.visits_next, 0),
               'last_lead_at', st.last_lead_at, 'last_visit_at', st.last_visit_at
             ) AS js
        FROM public.properties p
        LEFT JOIN LATERAL (
          SELECT
            (SELECT COUNT(*) FROM public.leads l
              WHERE l.property_id = p.id
                 OR EXISTS (SELECT 1 FROM public.lead_properties lp WHERE lp.lead_id = l.id AND lp.property_id = p.id)
            ) AS leads_total,
            (SELECT COUNT(*) FROM public.leads l
              WHERE (l.property_id = p.id
                 OR EXISTS (SELECT 1 FROM public.lead_properties lp WHERE lp.lead_id = l.id AND lp.property_id = p.id))
                AND l.created_at >= now() - interval '30 days'
            ) AS leads_30d,
            (SELECT COUNT(*) FROM public.visits v WHERE v.property_id = p.id) AS visits_total,
            (SELECT COUNT(*) FROM public.visits v WHERE v.property_id = p.id AND v.status = 'completada') AS visits_done,
            (SELECT COUNT(*) FROM public.visits v WHERE v.property_id = p.id AND v.visit_date >= now() AND v.status IN ('pendiente','confirmada')) AS visits_next,
            (SELECT MAX(l.created_at) FROM public.leads l
              WHERE l.property_id = p.id
                 OR EXISTS (SELECT 1 FROM public.lead_properties lp WHERE lp.lead_id = l.id AND lp.property_id = p.id)
            ) AS last_lead_at,
            (SELECT MAX(v.visit_date) FROM public.visits v WHERE v.property_id = p.id AND v.status = 'completada') AS last_visit_at
        ) st ON TRUE
        LEFT JOIN LATERAL (
          SELECT m.ml_item_id, m.ml_status, m.last_sync FROM public.ml_listings m
          WHERE m.property_id = p.id ORDER BY m.last_sync DESC NULLS LAST LIMIT 1
        ) ml ON TRUE
       WHERE p.owner_id = v_owner_id AND p.deleted_at IS NULL
       ORDER BY p.created_at DESC
    ) t;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('source', s.source, 'count', s.cnt) ORDER BY s.cnt DESC), '[]'::jsonb) INTO v_leads_src
    FROM (SELECT lower(COALESCE(l.source, 'otro')) AS source, COUNT(DISTINCT l.id) AS cnt
          FROM public.leads l
          JOIN public.properties p
            ON p.owner_id = v_owner_id
           AND (l.property_id = p.id
                OR EXISTS (SELECT 1 FROM public.lead_properties lp WHERE lp.lead_id = l.id AND lp.property_id = p.id))
          GROUP BY 1) s;

  SELECT COUNT(DISTINCT l.id), COUNT(DISTINCT l.id) FILTER (WHERE l.created_at >= now() - interval '30 days')
    INTO v_lead_total, v_lead_30d
    FROM public.leads l
    JOIN public.properties p
      ON p.owner_id = v_owner_id
     AND (l.property_id = p.id
          OR EXISTS (SELECT 1 FROM public.lead_properties lp WHERE lp.lead_id = l.id AND lp.property_id = p.id));

  SELECT jsonb_build_object(
           'total', COUNT(*),
           'pendientes', COUNT(*) FILTER (WHERE v.status = 'pendiente'),
           'confirmadas', COUNT(*) FILTER (WHERE v.status = 'confirmada'),
           'completadas', COUNT(*) FILTER (WHERE v.status = 'completada'),
           'canceladas', COUNT(*) FILTER (WHERE v.status = 'cancelada'),
           'proximas', COUNT(*) FILTER (WHERE v.visit_date >= now() AND v.status IN ('pendiente','confirmada'))
         ) INTO v_visits
    FROM public.visits v JOIN public.properties p ON p.id = v.property_id WHERE p.owner_id = v_owner_id;

  SELECT NULLIF(s.value->>'usd_rate', '')::numeric INTO v_usd_rate FROM public.app_settings s WHERE s.key = 'preferences' LIMIT 1;

  SELECT jsonb_build_object(
           'visit_date', v.visit_date, 'client_name', v.client_name, 'status', v.status,
           'property_code', p.property_code, 'property_title', p.title
         )
    INTO v_next_visit
    FROM public.visits v
    JOIN public.properties p ON p.id = v.property_id
   WHERE p.owner_id = v_owner_id
     AND v.visit_date >= now()
     AND v.status IN ('pendiente', 'confirmada')
   ORDER BY v.visit_date ASC
   LIMIT 1;

  SELECT jsonb_build_object(
           'full_name', a.full_name, 'email', a.email, 'phone', a.phone, 'photo_url', a.photo_url
         )
    INTO v_broker
    FROM public.properties p
    JOIN public.agents a ON a.id = p.agent_id
   WHERE p.owner_id = v_owner_id
     AND p.agent_id IS NOT NULL
     AND a.deleted_at IS NULL
   ORDER BY p.created_at DESC
   LIMIT 1;

  SELECT COALESCE(jsonb_agg(e.ev ORDER BY (e.ev->>'at') DESC), '[]'::jsonb) INTO v_activity
    FROM (
      SELECT * FROM (
        SELECT jsonb_build_object(
                 'at', p.created_at, 'type', 'publicacion',
                 'text', 'Se publicó ' || COALESCE(p.property_code, 'una propiedad'),
                 'property_code', p.property_code
               ) AS ev
          FROM public.properties p
         WHERE p.owner_id = v_owner_id AND p.deleted_at IS NULL
        UNION ALL
        SELECT jsonb_build_object(
                 'at', ml.created_at, 'type', 'ml_publicacion',
                 'text', 'Se publicó en Mercado Libre: ' || COALESCE(p.property_code, ''),
                 'property_code', p.property_code
               )
          FROM public.ml_listings ml
          JOIN public.properties p ON p.id = ml.property_id
         WHERE p.owner_id = v_owner_id
        UNION ALL
        SELECT jsonb_build_object(
                 'at', ml.last_sync, 'type', 'ml_sync',
                 'text', 'Sincronización con Mercado Libre (' || COALESCE(p.property_code, '') || ')',
                 'property_code', p.property_code
               )
          FROM public.ml_listings ml
          JOIN public.properties p ON p.id = ml.property_id
         WHERE p.owner_id = v_owner_id AND ml.last_sync IS NOT NULL AND ml.last_sync > ml.created_at
        UNION ALL
        SELECT jsonb_build_object(
                 'at', lpq.created_at, 'type', 'consulta',
                 'text', 'Nueva consulta sobre ' || COALESCE(lpq.property_code, 'una propiedad') ||
                         ' (' || COALESCE(lpq.source, 'web') || ')',
                 'property_code', lpq.property_code
               )
          FROM (
            SELECT DISTINCT l.id AS lead_id, p.id AS pid, l.created_at, l.source, p.property_code
              FROM public.leads l
              JOIN public.properties p
                ON p.owner_id = v_owner_id
               AND (l.property_id = p.id
                    OR EXISTS (SELECT 1 FROM public.lead_properties x WHERE x.lead_id = l.id AND x.property_id = p.id))
          ) lpq
        UNION ALL
        SELECT jsonb_build_object(
                 'at', v.created_at, 'type', 'visita_agendada',
                 'text', 'Visita agendada para ' || COALESCE(p.property_code, 'una propiedad'),
                 'property_code', p.property_code
               )
          FROM public.visits v
          JOIN public.properties p ON p.id = v.property_id
         WHERE p.owner_id = v_owner_id
        UNION ALL
        SELECT jsonb_build_object(
                 'at', v.visit_date, 'type', 'visita_completada',
                 'text', 'Visita completada en ' || COALESCE(p.property_code, 'una propiedad'),
                 'property_code', p.property_code
               )
          FROM public.visits v
          JOIN public.properties p ON p.id = v.property_id
         WHERE p.owner_id = v_owner_id AND v.status = 'completada'
      ) u
      WHERE (u.ev->>'at') IS NOT NULL
      ORDER BY u.ev->>'at' DESC
      LIMIT 8
    ) e;

  v_excl_start := (v_owner->>'exclusive_start')::date;
  v_excl_end := (v_owner->>'exclusive_end')::date;
  IF v_excl_start IS NOT NULL THEN
    SELECT COUNT(DISTINCT l.id) INTO v_excl_leads
      FROM public.leads l
      JOIN public.properties p
        ON p.owner_id = v_owner_id
       AND p.deleted_at IS NULL
       AND (l.property_id = p.id
            OR EXISTS (SELECT 1 FROM public.lead_properties lp WHERE lp.lead_id = l.id AND lp.property_id = p.id))
     WHERE l.created_at::date >= v_excl_start
       AND l.created_at::date <= COALESCE(v_excl_end, now()::date);

    SELECT COUNT(*), COUNT(*) FILTER (WHERE v.status = 'completada')
      INTO v_excl_visits, v_excl_vdone
      FROM public.visits v
      JOIN public.properties p ON p.id = v.property_id
     WHERE p.owner_id = v_owner_id
       AND p.deleted_at IS NULL
       AND v.visit_date::date >= v_excl_start
       AND v.visit_date::date <= COALESCE(v_excl_end, now()::date);
  END IF;

  IF v_excl_start IS NOT NULL AND v_excl_end IS NOT NULL THEN
    v_excl_days := GREATEST(v_excl_end - v_excl_start, 1);
    v_prev_end := v_excl_start - 1;
    v_prev_start := v_prev_end - v_excl_days + 1;

    SELECT COUNT(DISTINCT l.id) INTO v_prev_leads
      FROM public.leads l
      JOIN public.properties p
        ON p.owner_id = v_owner_id
       AND p.deleted_at IS NULL
       AND (l.property_id = p.id
            OR EXISTS (SELECT 1 FROM public.lead_properties lp WHERE lp.lead_id = l.id AND lp.property_id = p.id))
     WHERE l.created_at::date >= v_prev_start
       AND l.created_at::date <= v_prev_end;

    SELECT COUNT(*), COUNT(*) FILTER (WHERE v.status = 'completada')
      INTO v_prev_visits, v_prev_vdone
      FROM public.visits v
      JOIN public.properties p ON p.id = v.property_id
     WHERE p.owner_id = v_owner_id
       AND p.deleted_at IS NULL
       AND v.visit_date::date >= v_prev_start
       AND v.visit_date::date <= v_prev_end;
  END IF;

  RETURN jsonb_build_object(
    'owner', v_owner, 'properties', v_properties,
    'leads_by_source', v_leads_src, 'lead_total', v_lead_total, 'lead_last30', v_lead_30d,
    'visits', COALESCE(v_visits, '{}'::jsonb), 'usd_rate', COALESCE(v_usd_rate, 0),
    'next_visit', v_next_visit, 'broker', v_broker, 'activity', v_activity,
    'excl_stats', jsonb_build_object(
      'leads', v_excl_leads, 'visits', v_excl_visits, 'visits_done', v_excl_vdone,
      'period_start', v_excl_start, 'period_end', v_excl_end, 'period_days', v_excl_days,
      'prev_leads', v_prev_leads, 'prev_visits', v_prev_visits, 'prev_visits_done', v_prev_vdone,
      'prev_period_start', v_prev_start, 'prev_period_end', v_prev_end
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.portal_get_portal_data(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.portal_get_portal_data(text) TO anon, authenticated, service_role;

-- ── 4. portal_get_extra_data: access_log real + access_total ─────────────────
CREATE OR REPLACE FUNCTION public.portal_get_extra_data(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_token         public.owner_portal_tokens%ROWTYPE;
  v_owner_id      uuid;
  v_upcoming      jsonb := '[]'::jsonb;
  v_history       jsonb := '[]'::jsonb;
  v_weekly_leads  jsonb := '[]'::jsonb;
  v_weekly_visits jsonb := '[]'::jsonb;
  v_documents     jsonb := '[]'::jsonb;
  v_requirements  jsonb := '[]'::jsonb;
  v_commissions   jsonb := '[]'::jsonb;
  v_liquidations  jsonb := '[]'::jsonb;
  v_payments      jsonb := '[]'::jsonb;
  v_tasaciones    jsonb := '[]'::jsonb;
  v_zone_avg      jsonb := '{}'::jsonb;
  v_tasks         jsonb := '[]'::jsonb;
  v_timeline      jsonb := '[]'::jsonb;
  v_access_log    jsonb := '[]'::jsonb;
  v_access_total  integer := 0;
BEGIN
  SELECT * INTO v_token FROM public.owner_portal_tokens t WHERE t.token = p_token LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_token.revoked_at IS NOT NULL THEN RETURN NULL; END IF;
  IF v_token.expires_at IS NOT NULL AND v_token.expires_at < now() THEN RETURN NULL; END IF;
  v_owner_id := v_token.owner_id;

  SELECT COALESCE(jsonb_agg(v.js ORDER BY (v.js->>'visit_date') ASC), '[]'::jsonb) INTO v_upcoming
    FROM (
      SELECT jsonb_build_object('visit_date', vs.visit_date, 'client_name', vs.client_name, 'status', vs.status, 'confirmed', vs.confirmed_at IS NOT NULL, 'property_code', p.property_code, 'property_title', p.title, 'property_id', p.id) AS js
        FROM public.visits vs JOIN public.properties p ON p.id = vs.property_id
       WHERE p.owner_id = v_owner_id AND p.deleted_at IS NULL AND vs.deleted_at IS NULL AND vs.visit_date >= now() AND vs.status IN ('pendiente', 'confirmada') LIMIT 10
    ) v;

  SELECT COALESCE(jsonb_agg(v.js ORDER BY (v.js->>'visit_date') DESC), '[]'::jsonb) INTO v_history
    FROM (
      SELECT jsonb_build_object('visit_date', vs.visit_date, 'client_name', vs.client_name, 'status', vs.status, 'notes', vs.notes, 'cancel_reason', vs.cancel_reason, 'duration_minutes', vs.duration_minutes, 'property_code', p.property_code, 'property_title', p.title, 'property_id', p.id) AS js
        FROM public.visits vs JOIN public.properties p ON p.id = vs.property_id
       WHERE p.owner_id = v_owner_id AND p.deleted_at IS NULL AND vs.deleted_at IS NULL AND vs.visit_date < now() LIMIT 15
    ) v;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('week', s.week_start, 'count', s.cnt) ORDER BY s.week_start), '[]'::jsonb) INTO v_weekly_leads
    FROM (
      SELECT date_trunc('week', l.created_at)::date AS week_start, COUNT(DISTINCT l.id) AS cnt
        FROM public.leads l JOIN public.properties p ON p.owner_id = v_owner_id AND p.deleted_at IS NULL AND (l.property_id = p.id OR EXISTS (SELECT 1 FROM public.lead_properties lp WHERE lp.lead_id = l.id AND lp.property_id = p.id))
       WHERE l.created_at >= now() - interval '12 weeks' GROUP BY 1
    ) s;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('week', s.week_start, 'count', s.cnt) ORDER BY s.week_start), '[]'::jsonb) INTO v_weekly_visits
    FROM (
      SELECT date_trunc('week', vs.visit_date)::date AS week_start, COUNT(*) AS cnt
        FROM public.visits vs JOIN public.properties p ON p.id = vs.property_id
       WHERE p.owner_id = v_owner_id AND p.deleted_at IS NULL AND vs.deleted_at IS NULL AND vs.visit_date >= now() - interval '12 weeks' GROUP BY 1
    ) s;

  SELECT COALESCE(jsonb_agg(d.js ORDER BY (d.js->>'prop_code')), '[]'::jsonb) INTO v_documents
    FROM (
      SELECT jsonb_build_object('prop_code', p.property_code, 'prop_id', p.id, 'prop_title', p.title, 'documents', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', pd.name, 'type', pd.type, 'storage_path', pd.storage_path, 'uploaded_at', pd.uploaded_at, 'document_key', pd.document_key) ORDER BY pd.uploaded_at DESC) FROM public.property_documents pd WHERE pd.property_id = p.id), '[]'::jsonb)) AS js
        FROM public.properties p WHERE p.owner_id = v_owner_id AND p.deleted_at IS NULL ORDER BY p.created_at
    ) d;

  SELECT COALESCE(jsonb_agg(r.js ORDER BY (r.js->>'sort_order')), '[]'::jsonb) INTO v_requirements
    FROM (
      SELECT jsonb_build_object('operation_type', dr.operation_type, 'document_key', dr.document_key, 'label', dr.label, 'description', dr.description, 'is_mandatory', dr.is_mandatory, 'sort_order', dr.sort_order) AS js FROM public.document_requirements dr ORDER BY dr.operation_type, dr.sort_order
    ) r;

  SELECT COALESCE(jsonb_agg(c.js ORDER BY (c.js->>'created_at') DESC), '[]'::jsonb) INTO v_commissions
    FROM (
      SELECT jsonb_build_object('id', cm.id, 'property_code', p.property_code, 'property_title', p.title, 'operation_type', cm.operation_type, 'commission_amount_usd', cm.commission_amount_usd, 'commission_amount_ars', cm.commission_amount_ars, 'iibb_amount_ars', cm.iibb_amount_ars, 'ganancias_amount_ars', cm.ganancias_amount_ars, 'net_amount_ars', cm.net_amount_ars, 'status', cm.status, 'due_date', cm.due_date, 'paid_date', cm.paid_date, 'liquidation_id', cm.liquidation_id, 'created_at', cm.created_at) AS js
        FROM public.commissions cm JOIN public.properties p ON p.id = cm.property_id WHERE cm.owner_id = v_owner_id
    ) c;

  SELECT COALESCE(jsonb_agg(l.js ORDER BY (l.js->>'period_start') DESC), '[]'::jsonb) INTO v_liquidations
    FROM (
      SELECT jsonb_build_object('id', cl.id, 'period_start', cl.period_start, 'period_end', cl.period_end, 'gross_commission_usd', cl.gross_commission_usd, 'gross_amount_ars', cl.gross_amount_ars, 'iibb_retention_ars', cl.iibb_retention_ars, 'ganancias_retention_ars', cl.ganancias_retention_ars, 'net_amount_ars', cl.net_amount_ars, 'status', cl.status, 'created_at', cl.created_at) AS js FROM public.commission_liquidations cl WHERE cl.owner_id = v_owner_id
    ) l;

  SELECT COALESCE(jsonb_agg(p.js ORDER BY (p.js->>'payment_date') DESC), '[]'::jsonb) INTO v_payments
    FROM (
      SELECT jsonb_build_object('id', cp.id, 'commission_id', cp.commission_id, 'liquidation_id', cp.liquidation_id, 'amount_ars', cp.amount_ars, 'payment_method', cp.payment_method, 'reference', cp.reference, 'payment_date', cp.payment_date) AS js FROM public.commission_payments cp WHERE cp.owner_id = v_owner_id
    ) p;

  SELECT COALESCE(jsonb_agg(t.js ORDER BY (t.js->>'created_at') DESC), '[]'::jsonb) INTO v_tasaciones
    FROM (
      SELECT jsonb_build_object('id', ta.id, 'title', ta.title, 'type', ta.type, 'valuation_usd', ta.valuation_usd, 'valuation_ars', ta.valuation_ars, 'report_url', ta.report_url, 'status', ta.status, 'created_at', ta.created_at, 'delivered_at', ta.delivered_at, 'property_code', (SELECT p.property_code FROM public.properties p WHERE p.id = ta.property_id)) AS js FROM public.tasaciones ta WHERE ta.owner_id = v_owner_id
    ) t;

  SELECT jsonb_object_agg(z.zone, z.avg_m2) INTO v_zone_avg
    FROM (
      SELECT zone, ROUND(AVG(price_usd / NULLIF(COALESCE(surface_total, area_m2, 1), 0))) AS avg_m2 FROM public.properties WHERE deleted_at IS NULL AND is_published = true AND zone IS NOT NULL AND zone != '' AND COALESCE(surface_total, area_m2, 0) > 0 AND price_usd > 0 GROUP BY zone
    ) z;

  SELECT COALESCE(jsonb_agg(t.js ORDER BY (t.js->>'due_date') ASC NULLS LAST), '[]'::jsonb) INTO v_tasks
    FROM (
      SELECT jsonb_build_object('id', ot.id, 'description', ot.description, 'due_date', ot.due_date, 'status', ot.status, 'priority', ot.priority, 'result_notes', ot.result_notes, 'type', ot.type) AS js FROM public.owner_tasks ot WHERE ot.owner_id = v_owner_id
    ) t;

  SELECT COALESCE(jsonb_agg(te.js ORDER BY (te.js->>'created_at') DESC), '[]'::jsonb) INTO v_timeline
    FROM (
      SELECT jsonb_build_object('id', ote.id, 'type', ote.type, 'text', ote.text, 'created_at', ote.created_at) AS js FROM public.owner_timeline_entries ote WHERE ote.owner_id = v_owner_id
    ) te;

  -- Accesos reales al portal (2026-12-12): portal_get_portal_data registra una
  -- fila por carga; portal_log_access registra el ingreso manual con código.
  -- Últimos 20 + total (el total va aparte para que el límite no mienta).
  SELECT COALESCE(jsonb_agg(a.js ORDER BY (a.js->>'created_at') DESC), '[]'::jsonb) INTO v_access_log
    FROM (
      SELECT jsonb_build_object('created_at', al.created_at, 'event', al.event) AS js
        FROM public.portal_access_log al
       WHERE al.owner_id = v_owner_id
       ORDER BY al.created_at DESC
       LIMIT 20
    ) a;

  SELECT COUNT(*)::integer INTO v_access_total FROM public.portal_access_log al WHERE al.owner_id = v_owner_id;

  RETURN jsonb_build_object(
    'upcoming_visits', v_upcoming, 'visit_history', v_history,
    'weekly_leads', v_weekly_leads, 'weekly_visits', v_weekly_visits,
    'documents', v_documents, 'requirements', v_requirements,
    'commissions', v_commissions, 'liquidations', v_liquidations, 'payments', v_payments,
    'tasaciones', v_tasaciones, 'zone_avg', v_zone_avg, 'tasks', v_tasks,
    'timeline', v_timeline,
    'access_log', v_access_log, 'access_total', v_access_total
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.portal_get_extra_data(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.portal_get_extra_data(text) TO anon, authenticated, service_role;
