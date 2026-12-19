-- Auditoría de cambios de copropietarios (19/12/2026 — hallazgo T1 de la auditoría).
--
-- CONTEXTO: savePropCoOwners (panel admin) agrega/quita filas de
-- property_co_owners, pero el cliente NO puede insertar en audit_log (RLS:
-- lectura solo super_admin) y insert_audit_log es solo service_role → el
-- cambio de copropietarios quedaba SIN TRAZA.
--
-- SOLUCIÓN: RPC SECURITY DEFINER dedicada, gated a los mismos roles que la
-- policy de escritura de property_co_owners (super_admin / broker activo).
-- El cliente la llama best-effort (nunca bloquea el guardado).
--
-- Aditiva: no modifica tablas ni policies existentes. search_path='' y grants
-- explícitos según el hardening de funciones nuevas (AGENTS.md 2026-11-11):
--   anon ✗ · authenticated ✓ · service_role ✓ → baseline del advisor sin
--   cambios (la función NO entra al club anon-SECDEF: anon no tiene EXECUTE).

CREATE OR REPLACE FUNCTION public.log_property_co_owners_change(
  p_property_id uuid,
  p_added       uuid[] DEFAULT NULL,
  p_removed     uuid[] DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user uuid;
BEGIN
  v_user := auth.uid();
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  -- Mismo gate que la policy property_co_owners_write (super_admin o broker activo).
  IF NOT (
    public.is_super_admin(v_user)
    OR EXISTS (
      SELECT 1 FROM public.profiles pr
       WHERE pr.id = v_user
         AND pr.role = 'broker'::public.user_role
         AND pr.is_active IS DISTINCT FROM false
    )
  ) THEN
    RAISE EXCEPTION 'not_permitted';
  END IF;

  -- Sin cambios que registrar: no-op (no dejar filas vacías en audit_log).
  IF COALESCE(array_length(p_added, 1), 0) = 0
     AND COALESCE(array_length(p_removed, 1), 0) = 0 THEN
    RETURN;
  END IF;

  INSERT INTO public.audit_log (
    user_id, action, module, table_name, record_id,
    entity_type, entity_id, metadata, status, created_at
  ) VALUES (
    v_user,
    'property_co_owners_change',
    'propiedades',
    'property_co_owners',
    p_property_id,
    'property',
    p_property_id,
    jsonb_build_object(
      'added',   COALESCE(p_added,   ARRAY[]::uuid[]),
      'removed', COALESCE(p_removed, ARRAY[]::uuid[])
    ),
    'success',
    now()
  );
END;
$function$;

-- Hardening: revocar PUBLIC/anon y otorgar sólo a los invocadores reales.
REVOKE ALL ON FUNCTION public.log_property_co_owners_change(uuid, uuid[], uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.log_property_co_owners_change(uuid, uuid[], uuid[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.log_property_co_owners_change(uuid, uuid[], uuid[]) TO authenticated, service_role;
