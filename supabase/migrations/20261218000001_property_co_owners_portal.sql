-- Copropietarios con acceso al portal (2026-12-18)
--
-- PROBLEMA: una propiedad solo tenía UN titular (properties.owner_id). Cuando
-- hay varios dueños, el copropietario no podía ver la propiedad en su portal.
--
-- SOLUCIÓN (aditiva, sin tocar el titular): tabla puente property_co_owners.
--   - properties.owner_id SIGUE siendo el titular (sin cambio de semántica).
--   - Cada copropietario es un registro en owners con SU PROPIO token de
--     portal (owner_portal_tokens ya es 1 por owner) -> entra con su código y ve
--     las propiedades donde es titular O copropietario.
--
-- REGLA DE ALCANCE:
--   - Vistas por propiedad (listado, links, consultas, encuestas, visitas/novedades
--     de la propiedad) INCLUYEN propiedades copropiadas.
--   - Datos del dueño del token (perfil, banco, tareas, timeline, accesos,
--     tasaciones a su nombre, liquidaciones, notas) SIGUEN siendo solo del dueño
--     del token. El copropietario NO ve datos privados del titular.
--
-- Nada destructivo: CREATE TABLE/INDEX IF NOT EXISTS / CREATE OR REPLACE.


CREATE TABLE IF NOT EXISTS public.property_co_owners (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  owner_id    uuid NOT NULL REFERENCES public.owners(id) ON DELETE CASCADE,
  role        text NOT NULL DEFAULT 'copropietario',
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES auth.users(id),
  CONSTRAINT property_co_owners_property_owner_key UNIQUE (property_id, owner_id),
  CONSTRAINT property_co_owners_role_check CHECK (role IN ('copropietario'))
);

COMMENT ON TABLE public.property_co_owners IS
  'Copropietarios de una propiedad. properties.owner_id sigue siendo el titular; los copropietarios acceden al portal con su propio token (owner_portal_tokens).';
COMMENT ON COLUMN public.property_co_owners.role IS
  'Rol sobre la propiedad. Por ahora solo copropietario (extensible).';

CREATE INDEX IF NOT EXISTS property_co_owners_owner_id_idx
  ON public.property_co_owners (owner_id);
CREATE INDEX IF NOT EXISTS property_co_owners_property_id_idx
  ON public.property_co_owners (property_id);

ALTER TABLE public.property_co_owners ENABLE ROW LEVEL SECURITY;

-- Lectura: super_admin ve todo; broker activo también (consistente con gestión
-- de propiedades/owners). Los agentes ven copropietarios de sus propiedades.
DROP POLICY IF EXISTS property_co_owners_select ON public.property_co_owners;
CREATE POLICY property_co_owners_select ON public.property_co_owners
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.profiles pr
       WHERE pr.id = auth.uid()
         AND pr.role = 'broker'::public.user_role
         AND pr.is_active IS DISTINCT FROM false
    )
    OR EXISTS (
      SELECT 1
        FROM public.properties p
       WHERE p.id = property_co_owners.property_id
         AND p.agent_id = (SELECT a.id FROM public.agents a WHERE a.profile_id = auth.uid() LIMIT 1)
    )
  );

-- Escritura: super_admin o broker activo (el admin de propiedades lo usa staff).
DROP POLICY IF EXISTS property_co_owners_write ON public.property_co_owners;
CREATE POLICY property_co_owners_write ON public.property_co_owners
  FOR ALL TO authenticated
  USING (
    public.is_super_admin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.profiles pr
       WHERE pr.id = auth.uid()
         AND pr.role = 'broker'::public.user_role
         AND pr.is_active IS DISTINCT FROM false
    )
  )
  WITH CHECK (
    public.is_super_admin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.profiles pr
       WHERE pr.id = auth.uid()
         AND pr.role = 'broker'::public.user_role
         AND pr.is_active IS DISTINCT FROM false
    )
  );

REVOKE ALL ON TABLE public.property_co_owners FROM PUBLIC;
REVOKE ALL ON TABLE public.property_co_owners FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.property_co_owners TO authenticated;
GRANT ALL ON TABLE public.property_co_owners TO service_role;

-- ---------------------------------------------------------------------------
-- RPCs del portal: incluir propiedades donde el dueño del token es
-- COPROPIETARIO (además de titular). Los datos owner-wide (perfil, banco,
-- tareas, timeline, accesos, tasaciones del owner, liquidaciones, notas)
-- siguen atados al dueño del token (v_owner_id / tok.owner_id) = su propia
-- cuenta. No se exponen datos privados del titular.
-- ---------------------------------------------------------------------------

-- Portal RPCs: alcance por propiedad incluye titular + copropietarios.
-- Regla: datos del DUEÑO DEL TOKEN (perfil/banco/tareas/timeline/accesos/
-- tasaciones/liquidaciones/notas) siguen siendo solo del owner del token.
-- ---------------------------------------------------------------------------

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
               'is_owner', (p.owner_id = v_owner_id),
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
       WHERE (p.owner_id = v_owner_id
              OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id))
         AND p.deleted_at IS NULL
       ORDER BY p.created_at DESC
    ) t;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('source', s.source, 'count', s.cnt) ORDER BY s.cnt DESC), '[]'::jsonb) INTO v_leads_src
    FROM (SELECT lower(COALESCE(l.source, 'otro')) AS source, COUNT(DISTINCT l.id) AS cnt
          FROM public.leads l
          JOIN public.properties p
            ON (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id))
           AND p.deleted_at IS NULL
           AND (l.property_id = p.id
                OR EXISTS (SELECT 1 FROM public.lead_properties lp WHERE lp.lead_id = l.id AND lp.property_id = p.id))
          GROUP BY 1) s;

  SELECT COUNT(DISTINCT l.id), COUNT(DISTINCT l.id) FILTER (WHERE l.created_at >= now() - interval '30 days')
    INTO v_lead_total, v_lead_30d
    FROM public.leads l
    JOIN public.properties p
      ON (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id))
     AND p.deleted_at IS NULL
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
    FROM public.visits v JOIN public.properties p ON p.id = v.property_id WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id)) AND p.deleted_at IS NULL;

  SELECT NULLIF(s.value->>'usd_rate', '')::numeric INTO v_usd_rate FROM public.app_settings s WHERE s.key = 'preferences' LIMIT 1;

  SELECT jsonb_build_object(
           'visit_date', v.visit_date, 'client_name', v.client_name, 'status', v.status,
           'property_code', p.property_code, 'property_title', p.title
         )
    INTO v_next_visit
    FROM public.visits v
    JOIN public.properties p ON p.id = v.property_id
   WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id))
     AND p.deleted_at IS NULL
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
   WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id))
     AND p.deleted_at IS NULL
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
         WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id)) AND p.deleted_at IS NULL
        UNION ALL
        SELECT jsonb_build_object(
                 'at', ml.created_at, 'type', 'ml_publicacion',
                 'text', 'Se publicó en Mercado Libre: ' || COALESCE(p.property_code, ''),
                 'property_code', p.property_code
               )
          FROM public.ml_listings ml
          JOIN public.properties p ON p.id = ml.property_id
         WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id)) AND p.deleted_at IS NULL
        UNION ALL
        SELECT jsonb_build_object(
                 'at', ml.last_sync, 'type', 'ml_sync',
                 'text', 'Sincronización con Mercado Libre (' || COALESCE(p.property_code, '') || ')',
                 'property_code', p.property_code
               )
          FROM public.ml_listings ml
          JOIN public.properties p ON p.id = ml.property_id
         WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id)) AND p.deleted_at IS NULL AND ml.last_sync IS NOT NULL AND ml.last_sync > ml.created_at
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
                ON (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id))
               AND p.deleted_at IS NULL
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
         WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id)) AND p.deleted_at IS NULL
        UNION ALL
        SELECT jsonb_build_object(
                 'at', v.visit_date, 'type', 'visita_completada',
                 'text', 'Visita completada en ' || COALESCE(p.property_code, 'una propiedad'),
                 'property_code', p.property_code
               )
          FROM public.visits v
          JOIN public.properties p ON p.id = v.property_id
         WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id)) AND p.deleted_at IS NULL AND v.status = 'completada'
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
        ON (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id))
       AND p.deleted_at IS NULL
       AND (l.property_id = p.id
            OR EXISTS (SELECT 1 FROM public.lead_properties lp WHERE lp.lead_id = l.id AND lp.property_id = p.id))
     WHERE l.created_at::date >= v_excl_start
       AND l.created_at::date <= COALESCE(v_excl_end, now()::date);

    SELECT COUNT(*), COUNT(*) FILTER (WHERE v.status = 'completada')
      INTO v_excl_visits, v_excl_vdone
      FROM public.visits v
      JOIN public.properties p ON p.id = v.property_id
     WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id))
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
        ON (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id))
       AND p.deleted_at IS NULL
       AND (l.property_id = p.id
            OR EXISTS (SELECT 1 FROM public.lead_properties lp WHERE lp.lead_id = l.id AND lp.property_id = p.id))
     WHERE l.created_at::date >= v_prev_start
       AND l.created_at::date <= v_prev_end;

    SELECT COUNT(*), COUNT(*) FILTER (WHERE v.status = 'completada')
      INTO v_prev_visits, v_prev_vdone
      FROM public.visits v
      JOIN public.properties p ON p.id = v.property_id
     WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id))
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
       WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id)) AND p.deleted_at IS NULL AND vs.deleted_at IS NULL AND vs.visit_date >= now() AND vs.status IN ('pendiente', 'confirmada') LIMIT 10
    ) v;

  SELECT COALESCE(jsonb_agg(v.js ORDER BY (v.js->>'visit_date') DESC), '[]'::jsonb) INTO v_history
    FROM (
      SELECT jsonb_build_object('visit_date', vs.visit_date, 'client_name', vs.client_name, 'status', vs.status, 'notes', vs.notes, 'cancel_reason', vs.cancel_reason, 'duration_minutes', vs.duration_minutes, 'property_code', p.property_code, 'property_title', p.title, 'property_id', p.id) AS js
        FROM public.visits vs JOIN public.properties p ON p.id = vs.property_id
       WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id)) AND p.deleted_at IS NULL AND vs.deleted_at IS NULL AND vs.visit_date < now() LIMIT 15
    ) v;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('week', s.week_start, 'count', s.cnt) ORDER BY s.week_start), '[]'::jsonb) INTO v_weekly_leads
    FROM (
      SELECT date_trunc('week', l.created_at)::date AS week_start, COUNT(DISTINCT l.id) AS cnt
        FROM public.leads l JOIN public.properties p ON (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id)) AND p.deleted_at IS NULL AND (l.property_id = p.id OR EXISTS (SELECT 1 FROM public.lead_properties lp WHERE lp.lead_id = l.id AND lp.property_id = p.id))
       WHERE l.created_at >= now() - interval '12 weeks' GROUP BY 1
    ) s;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('week', s.week_start, 'count', s.cnt) ORDER BY s.week_start), '[]'::jsonb) INTO v_weekly_visits
    FROM (
      SELECT date_trunc('week', vs.visit_date)::date AS week_start, COUNT(*) AS cnt
        FROM public.visits vs JOIN public.properties p ON p.id = vs.property_id
       WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id)) AND p.deleted_at IS NULL AND vs.deleted_at IS NULL AND vs.visit_date >= now() - interval '12 weeks' GROUP BY 1
    ) s;

  SELECT COALESCE(jsonb_agg(d.js ORDER BY (d.js->>'prop_code')), '[]'::jsonb) INTO v_documents
    FROM (
      SELECT jsonb_build_object('prop_code', p.property_code, 'prop_id', p.id, 'prop_title', p.title, 'documents', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', pd.name, 'type', pd.type, 'storage_path', pd.storage_path, 'uploaded_at', pd.uploaded_at, 'document_key', pd.document_key) ORDER BY pd.uploaded_at DESC) FROM public.property_documents pd WHERE pd.property_id = p.id), '[]'::jsonb)) AS js
        FROM public.properties p WHERE (p.owner_id = v_owner_id OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = v_owner_id)) AND p.deleted_at IS NULL ORDER BY p.created_at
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


-- Portal del Propietario: enlaces a los portales donde está publicada cada propiedad.
-- Pedido del empleador (2026-12-11): en cada tarjeta, los enlaces a Mercado Libre,
-- el sitio público, La Voz y ZonaProp tienen que estar visibles y funcionar.
--
-- Por qué una RPC y no un SELECT directo desde el portal:
--   lavoz_listings y rela_listings tienen RLS con lectura sólo para
--   `authenticated`; el portal corre con la clave anon (sin login), así que
--   un `.from('rela_listings')` devuelve 0 filas EN SILENCIO y los enlaces
--   nunca aparecerían. Esta función valida el token del portal (mismo patrón
--   que portal_get_portal_data) y devuelve sólo los avisos publicados de las
--   propiedades del dueño:
--     { "lavoz": { "<property_id>": "<ad_url>" },
--       "rela":  { "<property_id>": "<id_aviso_navplat>" } }
--
-- Club "RPC pública por token": SECURITY DEFINER, search_path='' y EXECUTE
-- para anon/authenticated/service_role.

CREATE OR REPLACE FUNCTION public.portal_get_portal_links(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $func$
DECLARE
  tok     public.owner_portal_tokens%ROWTYPE;
  v_lavoz jsonb := '{}'::jsonb;
  v_rela  jsonb := '{}'::jsonb;
BEGIN
  SELECT * INTO tok FROM public.owner_portal_tokens WHERE token = p_token LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF tok.revoked_at IS NOT NULL THEN RETURN NULL; END IF;
  IF tok.expires_at IS NOT NULL AND tok.expires_at < now() THEN RETURN NULL; END IF;

  SELECT COALESCE(jsonb_object_agg(l.property_id::text, l.ad_url), '{}'::jsonb)
    INTO v_lavoz
    FROM public.lavoz_listings l
    JOIN public.properties p
      ON p.id = l.property_id
     AND (p.owner_id = tok.owner_id
          OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = tok.owner_id))
     AND p.deleted_at IS NULL
   WHERE l.status = 'published'
     AND l.ad_url IS NOT NULL;

  SELECT COALESCE(jsonb_object_agg(r.property_id::text, r.id_aviso_navplat::text), '{}'::jsonb)
    INTO v_rela
    FROM public.rela_listings r
    JOIN public.properties p
      ON p.id = r.property_id
     AND (p.owner_id = tok.owner_id
          OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = tok.owner_id))
     AND p.deleted_at IS NULL
   WHERE r.status = 'PUBLISHED'
     AND r.id_aviso_navplat IS NOT NULL;

  RETURN jsonb_build_object('lavoz', v_lavoz, 'rela', v_rela);
END;
$func$;


-- Portal del Propietario: resumen de consultas.
-- Pedido del empleador (2026-12-11): al tocar "Consultas" el portal muestra
-- una fila por persona con su estado y, si fue rechazada, el motivo.
--
-- Privacidad:
--   * Nunca expone teléfono, email ni notas (solo nombre, etapa, motivo,
--     origen y códigos de propiedad).
--   * Deduplica por email o últimos 8 dígitos del teléfono para que la misma
--     persona no aparezca dos veces (caso real: Sergio Calvo x2 en DA-P0021).
--   * Sólo leads vinculados a propiedades del dueño (property_id directo o
--     lead_properties), excluyendo soft-deleted.
--
-- Sigue el patrón del club "RPC pública por token": SECURITY DEFINER,
-- search_path='' y EXECUTE para anon/authenticated/service_role.

CREATE OR REPLACE FUNCTION public.portal_get_consultas(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $func$
DECLARE
  tok   public.owner_portal_tokens%ROWTYPE;
  items jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO tok FROM public.owner_portal_tokens WHERE token = p_token LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF tok.revoked_at IS NOT NULL THEN RETURN NULL; END IF;
  IF tok.expires_at IS NOT NULL AND tok.expires_at < now() THEN RETURN NULL; END IF;

  WITH base AS (
    SELECT l.id,
           l.full_name,
           l.stage::text AS stage,
           l.lost_reason,
           lower(COALESCE(l.source, 'otro')) AS source,
           l.created_at,
           COALESCE(
             NULLIF(lower(btrim(l.email)), ''),
             NULLIF(right(regexp_replace(COALESCE(l.phone, l.whatsapp, ''), '\D', '', 'g'), 8), ''),
             l.id::text
           ) AS dedup_key
      FROM public.leads l
     WHERE l.deleted_at IS NULL
       AND EXISTS (
         SELECT 1
           FROM public.properties p
          WHERE (p.owner_id = tok.owner_id
                 OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = tok.owner_id))
            AND p.deleted_at IS NULL
            AND (l.property_id = p.id
                 OR EXISTS (SELECT 1 FROM public.lead_properties lp
                             WHERE lp.lead_id = l.id AND lp.property_id = p.id))
       )
  ),
  grp AS (
    SELECT dedup_key,
           (array_agg(full_name ORDER BY created_at DESC))[1]   AS name,
           (array_agg(stage ORDER BY created_at DESC))[1]       AS stage,
           (array_agg(lost_reason ORDER BY created_at DESC))[1] AS lost_reason,
           (array_agg(source ORDER BY created_at DESC))[1]      AS source,
           max(created_at)                                      AS created_at,
           array_agg(id)                                        AS ids
      FROM base
     GROUP BY dedup_key
     ORDER BY max(created_at) DESC
     LIMIT 200
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'name', g.name,
           'stage', g.stage,
           'lost_reason', g.lost_reason,
           'source', g.source,
           'created_at', g.created_at,
           'property_codes', COALESCE((
             SELECT jsonb_agg(c.code ORDER BY c.code)
               FROM (
                 SELECT DISTINCT p.property_code AS code
                   FROM public.properties p
                  WHERE (p.owner_id = tok.owner_id
                         OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = tok.owner_id))
                    AND p.deleted_at IS NULL
                    AND p.property_code IS NOT NULL
                    AND (p.id IN (SELECT b.property_id FROM public.leads b
                                   WHERE b.id = ANY(g.ids) AND b.property_id IS NOT NULL)
                         OR p.id IN (SELECT lp.property_id FROM public.lead_properties lp
                                      WHERE lp.lead_id = ANY(g.ids)))
               ) c
           ), '[]'::jsonb)
         ) ORDER BY g.created_at DESC), '[]'::jsonb)
    INTO items
    FROM grp g;

  RETURN items;
END;
$func$;


CREATE OR REPLACE FUNCTION public.portal_get_surveys(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $func$
DECLARE
  tok public.owner_portal_tokens%ROWTYPE;
BEGIN
  SELECT * INTO tok FROM public.owner_portal_tokens WHERE token = p_token LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF tok.revoked_at IS NOT NULL THEN RETURN NULL; END IF;
  IF tok.expires_at IS NOT NULL AND tok.expires_at < now() THEN RETURN NULL; END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'property_id', p.id,
             'property_code', p.property_code,
             'property_title', p.title,
             'zone', p.zone,
             'submitted_at', s.submitted_at,
             'answers', s.answers
           ) ORDER BY s.submitted_at DESC)
      FROM public.visit_surveys s
      JOIN public.properties p ON p.id = s.property_id
      JOIN public.leads l ON l.id = s.lead_id
     WHERE (p.owner_id = tok.owner_id
            OR EXISTS (SELECT 1 FROM public.property_co_owners co WHERE co.property_id = p.id AND co.owner_id = tok.owner_id))
       AND p.deleted_at IS NULL
       AND l.deleted_at IS NULL
       AND s.finalized = true
  ), '[]'::jsonb);
END;
$func$;

-- Grants (idempotente). Club "RPC pública por token": mismas firmas/roles que
-- los tenían; se reafirman por claridad.
REVOKE ALL ON FUNCTION public.portal_get_portal_data(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.portal_get_extra_data(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.portal_get_portal_links(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.portal_get_consultas(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.portal_get_surveys(text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.portal_get_portal_data(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.portal_get_extra_data(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.portal_get_portal_links(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.portal_get_consultas(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.portal_get_surveys(text) TO anon, authenticated, service_role;

