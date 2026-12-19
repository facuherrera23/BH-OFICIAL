-- ============================================================================
-- Auditoría global 19/12/2026 — M1: Centro de Supervisión sin truncación.
--
-- PROBLEMA: `admin-supervision.js` leía `audit_log` desde el cliente con
-- `.limit(1000..3000)` en 6 queries que alimentan KPIs/tarjetas (clase
-- documentada en AGENTS.md: "Cuidado con .limit() en queries que alimentan
-- KPIs"). Con ~5.000 filas/día de ingesta, la ventana de 14 días son ~70.000
-- filas: `fetchWeekComparison` (limit 3000, SIN order) y `fetchTopEntities`
-- (limit 2000) quedaban truncadas SIEMPRE, y el tope real de PostgREST
-- (1000 filas/respuesta) hace que cualquier `.limit()` mayor sea decoración.
-- Además la comparación semanal podía quedar incompleta.
--
-- FIX: agregación server-side (el resultado son pocas filas, no las 70.000).
-- Semántica espejo EXACTA de las funciones cliente reescritas:
--   · computeActiveMs: 0 si sin eventos · 5 min si 1 evento · suma de gaps
--     <= 30 min + 5 min si n>=2  →  active_ms en SQL (LAG + FILTER).
--   · buckets de módulos: properties→props · crm→leads · portales|rela→ml ·
--     resto→other (mismo orden que el if/else-if del cliente).
--   · errores: status IS NOT NULL AND status NOT IN ('success','ok').
--   · user_7day: días locales (últimos 7) + buckets de 4 h de la ventana
--     completa, en la timezone que manda el cliente (p_tz).
--
-- SEGURIDAD (regla dura de migraciones nuevas):
--   · SECURITY DEFINER + SET search_path = '' (referencias SIEMPRE califi-
--     cadas: public.audit_log, public.is_super_admin, auth.uid).
--   · Gate interno: is_super_admin(auth.uid()) — audit_log es solo lectura
--     para super_admin vía RLS; la RPC debe replicar ese gate porque al
--     correr como owner saltea RLS.
--   · REVOKE ... FROM PUBLIC, anon + GRANT ... TO authenticated (único
--     invocador real: el panel). Verificado con has_function_privilege.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) Actividad de HOY por usuario (reemplaza fetchTodayStats, limit 2000)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bh_sup_today_stats(p_day_start timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_out jsonb;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  WITH base AS (
    SELECT user_id, module, status, action, created_at
    FROM public.audit_log
    WHERE created_at >= p_day_start
      AND module <> 'supervision'
      AND user_id IS NOT NULL
  ),
  agg AS (
    SELECT
      user_id,
      count(*)::int AS total,
      count(*) FILTER (WHERE module = 'properties')::int AS props,
      count(*) FILTER (WHERE module = 'crm')::int AS leads,
      count(*) FILTER (WHERE module IN ('portales', 'rela'))::int AS ml,
      count(*) FILTER (WHERE module NOT IN ('properties', 'crm', 'portales', 'rela'))::int AS other,
      count(*) FILTER (WHERE status IS NOT NULL AND status NOT IN ('success', 'ok'))::int AS errors,
      count(*) FILTER (WHERE action = 'delete')::int AS deletes,
      min(created_at) AS first_at,
      max(created_at) AS last_at
    FROM base
    GROUP BY user_id
  ),
  gaps AS (
    SELECT user_id,
           COALESCE(SUM(gap_s) FILTER (WHERE gap_s <= 1800), 0) AS gap_s
    FROM (
      SELECT user_id,
             EXTRACT(EPOCH FROM created_at - lag(created_at) OVER (PARTITION BY user_id ORDER BY created_at)) AS gap_s
      FROM base
    ) t
    WHERE gap_s IS NOT NULL
    GROUP BY user_id
  )
  SELECT jsonb_object_agg(a.user_id::text, jsonb_build_object(
    'props', a.props,
    'leads', a.leads,
    'ml', a.ml,
    'other', a.other,
    'errors', a.errors,
    'deletes', a.deletes,
    'total', a.total,
    'first', a.first_at,
    'last', a.last_at,
    'active_ms', (COALESCE(g.gap_s, 0) * 1000)::bigint + 300000
  ))
  INTO v_out
  FROM agg a
  LEFT JOIN gaps g USING (user_id);

  RETURN COALESCE(v_out, '{}'::jsonb);
END;
$fn$;

COMMENT ON FUNCTION public.bh_sup_today_stats(timestamptz) IS
  'Supervisión (auditoría 19/12): actividad de hoy por usuario con active_ms calculado en SQL. Reemplaza al select truncado (limit 2000) de admin-supervision.js. Solo super_admin.';

-- ---------------------------------------------------------------------------
-- 2) Última actividad por usuario (reemplaza fetchLastActivity, limit 1000)
--    Ventana acotada por p_since: sin actividad en la ventana = inactivo.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bh_sup_last_activity(p_user_ids uuid[], p_since timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_out jsonb;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_object_agg(user_id::text, max(created_at))
  INTO v_out
  FROM public.audit_log
  WHERE user_id = ANY(p_user_ids)
    AND created_at >= p_since;

  RETURN COALESCE(v_out, '{}'::jsonb);
END;
$fn$;

COMMENT ON FUNCTION public.bh_sup_last_activity(uuid[], timestamptz) IS
  'Supervisión (auditoría 19/12): última actividad por usuario (max created_at) en ventana. Reemplaza al select truncado (limit 1000, order desc) que perdía usuarios antiguos. Solo super_admin.';

-- ---------------------------------------------------------------------------
-- 3) Resumen 14 días de UN usuario (reemplaza fetchUserSummary, limit 1000)
--    Los bordes los manda el cliente (medianoche local) para espejar exactly.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bh_sup_user_summary(
  p_user_id uuid,
  p_day_start timestamptz,
  p_two_weeks_ago timestamptz,
  p_this_week_start timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_out jsonb;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'today', count(*) FILTER (WHERE created_at >= p_day_start),
    'week', count(*) FILTER (WHERE created_at >= p_this_week_start),
    'last_week', count(*) FILTER (WHERE created_at >= p_two_weeks_ago AND created_at < p_this_week_start),
    'errors', count(*) FILTER (WHERE status IS NOT NULL AND status NOT IN ('success', 'ok'))
  )
  INTO v_out
  FROM public.audit_log
  WHERE user_id = p_user_id
    AND module <> 'supervision'
    AND created_at >= p_two_weeks_ago;

  RETURN COALESCE(v_out, '{}'::jsonb);
END;
$fn$;

COMMENT ON FUNCTION public.bh_sup_user_summary(uuid, timestamptz, timestamptz, timestamptz) IS
  'Supervisión (auditoría 19/12): hoy/semana-anterior/sem-actual/errores de un usuario en 14 días. Reemplaza al select truncado (limit 1000). Solo super_admin.';

-- ---------------------------------------------------------------------------
-- 4) Comparativa semanal por usuario (reemplaza fetchWeekComparison,
--    limit 3000 SIN order → subset no determinista)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bh_sup_week_comparison(p_since timestamptz, p_week_start timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_out jsonb;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  WITH base AS (
    SELECT user_id, module, created_at
    FROM public.audit_log
    WHERE user_id IS NOT NULL
      AND module <> 'supervision'
      AND created_at >= p_since
  ),
  agg AS (
    SELECT user_id,
      count(*) FILTER (WHERE created_at >= p_week_start)::int AS this_week,
      count(*) FILTER (WHERE created_at < p_week_start)::int AS last_week
    FROM base
    GROUP BY user_id
  ),
  mods AS (
    SELECT user_id,
      jsonb_object_agg(module, cnt) AS modules
    FROM (
      SELECT user_id, module, count(*) AS cnt
      FROM base
      WHERE created_at >= p_week_start
      GROUP BY user_id, module
    ) m
    GROUP BY user_id
  ),
  gaps AS (
    SELECT user_id,
           COALESCE(SUM(gap_s) FILTER (WHERE gap_s <= 1800), 0) AS gap_s
    FROM (
      SELECT user_id,
             EXTRACT(EPOCH FROM created_at - lag(created_at) OVER (PARTITION BY user_id ORDER BY created_at)) AS gap_s
      FROM base
      WHERE created_at >= p_week_start
    ) t
    WHERE gap_s IS NOT NULL
    GROUP BY user_id
  )
  SELECT jsonb_agg(jsonb_build_object(
    'user_id', a.user_id,
    'this_week', a.this_week,
    'last_week', a.last_week,
    'modules', COALESCE(m.mods, '{}'::jsonb),
    'active_ms', (COALESCE(g.gap_s, 0) * 1000)::bigint + 300000
  ))
  INTO v_out
  FROM agg a
  LEFT JOIN mods m USING (user_id)
  LEFT JOIN gaps g USING (user_id);

  RETURN COALESCE(v_out, '[]'::jsonb);
END;
$fn$;

COMMENT ON FUNCTION public.bh_sup_week_comparison(timestamptz, timestamptz) IS
  'Supervisión (auditoría 19/12): comparativa esta/la semana pasada + módulos + active_ms por usuario. Reemplaza al select truncado (limit 3000 sin order). Solo super_admin.';

-- ---------------------------------------------------------------------------
-- 5) Top entidades (reemplaza fetchTopEntities, limit 2000)
--    Devuelve los top p_limit grupos BRUTOS (module, entity_label); el
--    cliente aplica el relabel de UUIDs (MODULE_META) + merge + top 5.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bh_sup_top_entities(p_since timestamptz, p_limit int)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_out jsonb;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'module', module,
    'entity_label', entity_label,
    'count', cnt,
    'last', last_at
  ))
  INTO v_out
  FROM (
    SELECT module, entity_label, count(*) AS cnt, max(created_at) AS last_at
    FROM public.audit_log
    WHERE entity_label IS NOT NULL
      AND module <> 'supervision'
      AND created_at >= p_since
    GROUP BY module, entity_label
    ORDER BY cnt DESC
    LIMIT p_limit
  ) t;

  RETURN COALESCE(v_out, '[]'::jsonb);
END;
$fn$;

COMMENT ON FUNCTION public.bh_sup_top_entities(timestamptz, int) IS
  'Supervisión (auditoría 19/12): grupos (module, entity_label) más frecuentes de la ventana. Reemplaza al select truncado (limit 2000). Solo super_admin.';

-- ---------------------------------------------------------------------------
-- 6) Gráfico 7 días + horas de UN usuario (reemplaza fetchUser7Day,
--    limit 1000). p_tz = timezone del cliente (Intl) para espejar los
--    buckets locales (toDateString / getHours del código viejo).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bh_sup_user_7day(
  p_user_id uuid,
  p_since timestamptz,
  p_days_start timestamptz,
  p_tz text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_tz text := COALESCE(NULLIF(p_tz, ''), 'America/Argentina/Buenos_Aires');
  v_out jsonb;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'days', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('day', d::text, 'count', c))
      FROM (
        SELECT date_trunc('day', created_at AT TIME ZONE v_tz)::date AS d, count(*) AS c
        FROM public.audit_log
        WHERE user_id = p_user_id
          AND module <> 'supervision'
          AND created_at >= p_days_start
        GROUP BY 1
      ) x
    ), '[]'::jsonb),
    'hours', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('bucket', b, 'count', c) ORDER BY b)
      FROM (
        SELECT ((EXTRACT(HOUR FROM created_at AT TIME ZONE v_tz))::int / 4) * 4 AS b, count(*) AS c
        FROM public.audit_log
        WHERE user_id = p_user_id
          AND module <> 'supervision'
          AND created_at >= p_since
        GROUP BY 1
      ) y
    ), '[]'::jsonb)
  )
  INTO v_out;

  RETURN COALESCE(v_out, '{}'::jsonb);
END;
$fn$;

COMMENT ON FUNCTION public.bh_sup_user_7day(uuid, timestamptz, timestamptz, text) IS
  'Supervisión (auditoría 19/12): actividad por día (7 días) y por bucket de 4 h (ventana completa) de un usuario, en la timezone del cliente. Reemplaza al select truncado (limit 1000). Solo super_admin.';

-- ---------------------------------------------------------------------------
-- Permisos (regla dura: revocar PUBLIC/anon explícito — ALTER DEFAULT
-- PRIVILEGES de Supabase otorga EXECUTE al crearse — y grant al invocador
-- real: el panel, rol authenticated).
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.bh_sup_today_stats(timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bh_sup_last_activity(uuid[], timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bh_sup_user_summary(uuid, timestamptz, timestamptz, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bh_sup_week_comparison(timestamptz, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bh_sup_top_entities(timestamptz, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bh_sup_user_7day(uuid, timestamptz, timestamptz, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.bh_sup_today_stats(timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bh_sup_last_activity(uuid[], timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bh_sup_user_summary(uuid, timestamptz, timestamptz, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bh_sup_week_comparison(timestamptz, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bh_sup_top_entities(timestamptz, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bh_sup_user_7day(uuid, timestamptz, timestamptz, text) TO authenticated;
