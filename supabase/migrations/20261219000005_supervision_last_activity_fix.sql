-- ============================================================================
-- Fix de bh_sup_last_activity (migración 20261219000003): el SELECT final
-- anidaba un agregado dentro de otro — `jsonb_object_agg(user_id::text,
-- max(created_at))` sin GROUP BY → 42803 "aggregate function calls cannot
-- be nested" EN RUNTIME. Detectado por la verificación del path de permiso
-- (JWT simulado de super_admin) antes de ningún push: las otras 5 RPCs del
-- lote fueron revisadas y no tienen el patrón (jsonb_object_agg/jsonb_agg
-- sobre subconsultas ya agregadas o jsonb_build_object, que no es agregado).
-- Fix: agregado por usuario en subconsulta + object_agg sobre el resultado.
-- ============================================================================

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

  SELECT jsonb_object_agg(t.uid::text, t.last_at)
  INTO v_out
  FROM (
    SELECT user_id AS uid, max(created_at) AS last_at
    FROM public.audit_log
    WHERE user_id = ANY(p_user_ids)
      AND created_at >= p_since
    GROUP BY user_id
  ) t;

  RETURN COALESCE(v_out, '{}'::jsonb);
END;
$fn$;

REVOKE ALL ON FUNCTION public.bh_sup_last_activity(uuid[], timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bh_sup_last_activity(uuid[], timestamptz) TO authenticated;
