-- ============================================================================
-- Fix de la migración 20261219000003 (aplicada minutos antes en la misma
-- sesión — doctrina "una migración aplicada NO se edita": el fix va ACÁ).
--
-- 1) bh_sup_week_comparison: el JOIN exponía la columna `modules` del CTE
--    `mods` (alias m) y el SELECT final pedía `m.mods` → 42703 EN RUNTIME
--    (plpgsql resuelve columnas al ejecutar, no al crear — por eso la
--    migración aplicó "verde" y el deny-path pasaba: el gate hacía raise
--    antes de llegar a la query). Detectado por la verificación del path
--    de permiso con JWT simulado de super_admin.
-- 2) bh_sup_today_stats: el bucket `other` debe incluir module IS NULL
--    (espejo exacto del if/else-if del cliente, que cae en `else s.other++`
--    con módulo nulo). `module NOT IN (...)` con NULL da NULL → no contaba.
-- 3) bh_sup_week_comparison: `modules` excluye filas con módulo NULL
--    (jsonb_object_agg no admite clave null; el cliente viejo ponía la key
--    "null" — irrelevante para el render, que solo lee módulos conocidos).
-- ============================================================================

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
      count(*) FILTER (WHERE module IS NULL OR module NOT IN ('properties', 'crm', 'portales', 'rela'))::int AS other,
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
      jsonb_object_agg(module, cnt) FILTER (WHERE module IS NOT NULL) AS modules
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
    'modules', COALESCE(m.modules, '{}'::jsonb),
    'active_ms', (COALESCE(g.gap_s, 0) * 1000)::bigint + 300000
  ))
  INTO v_out
  FROM agg a
  LEFT JOIN mods m USING (user_id)
  LEFT JOIN gaps g USING (user_id);

  RETURN COALESCE(v_out, '[]'::jsonb);
END;
$fn$;

-- Permisos: CREATE OR REPLACE conserva el ACL existente (no se regenera);
-- se re-firema igual por belt-and-suspenders (revocar PUBLIC/anon, grant
-- authenticated — invocador real: el panel).
REVOKE ALL ON FUNCTION public.bh_sup_today_stats(timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bh_sup_week_comparison(timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bh_sup_today_stats(timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bh_sup_week_comparison(timestamptz, timestamptz) TO authenticated;
