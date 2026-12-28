-- ============================================
-- 20261228000002 — Idea 2: identidad sin vacíos + merge manual de personas
-- ============================================
-- Dos mejoras para producción:
--   1) IDENTIDAD SIN CADENAS DE TEXTO VACÍAS: medido el 28/12/2026 había 1
--      owner con email/dni_cuit = '' (el resto de los faltantes es NULL). Un
--      '' y un NULL significan lo mismo ("no capturado") pero rompen los
--      predicados (or(email.is.null,...) no casa con ''). Se normalizan a
--      NULL (lossless) y un CHECK evita la regresión (el form del owner ya
--      manda null desde el cliente).
--   2) MERGE MANUAL DE PERSONAS (`personas_merge`): un lead SIN nombre (el
--      handoff de WhatsApp solo captura teléfono) no puede casar por
--      teléfono+nombre → nace una persona partida. Hasta ahora no había forma
--      de unirla salvo confirmar un vínculo lead↔propietario. Esta RPC permite
--      al super_admin unir dos personas existente-a-existente: repunta las
--      ramas, copia los campos de identidad vacíos, soft-deleta la fuente y
--      traza `persona_merge` (reversible). Idempotente y gateada.
-- ============================================

-- 1) Normalización '' → NULL (lossless) + CHECK anti-regresión
UPDATE public.owners SET email = NULLIF(email, '') WHERE email = '';
UPDATE public.owners SET dni_cuit = NULLIF(dni_cuit, '') WHERE dni_cuit = '';

ALTER TABLE public.owners DROP CONSTRAINT IF EXISTS owners_no_empty_email;
ALTER TABLE public.owners ADD CONSTRAINT owners_no_empty_email CHECK (email IS NULL OR email <> '');
ALTER TABLE public.owners DROP CONSTRAINT IF EXISTS owners_no_empty_dni;
ALTER TABLE public.owners ADD CONSTRAINT owners_no_empty_dni CHECK (dni_cuit IS NULL OR dni_cuit <> '');

-- 2) Merge manual de personas (super_admin / service_role)
CREATE OR REPLACE FUNCTION public.personas_merge(p_source uuid, p_target uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_src record;
  v_leads integer; v_owners integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_super_admin(auth.uid()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso');
  END IF;
  IF p_source IS NULL OR p_target IS NULL OR p_source = p_target THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalidos');
  END IF;
  SELECT * INTO v_src FROM public.personas WHERE id = p_source AND deleted_at IS NULL;
  IF v_src.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fuente_inexistente');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.personas WHERE id = p_target AND deleted_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'destino_inexistente');
  END IF;

  /* Campos de identidad que el destino no tenga: se copian de la fuente. */
  UPDATE public.personas
     SET email = COALESCE(NULLIF(btrim(email), ''), NULLIF(btrim(v_src.email), '')),
         dni_cuit = COALESCE(NULLIF(btrim(dni_cuit), ''), NULLIF(btrim(v_src.dni_cuit), '')),
         phone = COALESCE(NULLIF(btrim(phone), ''), NULLIF(btrim(v_src.phone), '')),
         whatsapp = COALESCE(NULLIF(btrim(whatsapp), ''), NULLIF(btrim(v_src.whatsapp), '')),
         preferred_contact = COALESCE(NULLIF(btrim(preferred_contact), ''), NULLIF(btrim(v_src.preferred_contact), ''))
   WHERE id = p_target;

  UPDATE public.leads SET persona_id = p_target WHERE persona_id = p_source;
  GET DIAGNOSTICS v_leads = ROW_COUNT;
  UPDATE public.owners SET persona_id = p_target WHERE persona_id = p_source;
  GET DIAGNOSTICS v_owners = ROW_COUNT;

  UPDATE public.personas SET deleted_at = now() WHERE id = p_source;

  INSERT INTO public.audit_log (user_id, action, module, table_name, record_id, status, metadata)
  VALUES (auth.uid(), 'persona_merge', 'crm', 'personas', p_target, 'success',
          jsonb_build_object('source', p_source, 'target', p_target, 'leads', v_leads, 'owners', v_owners));

  RETURN jsonb_build_object('ok', true, 'leads', v_leads, 'owners', v_owners);
END;
$$;

REVOKE ALL ON FUNCTION public.personas_merge(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personas_merge(uuid, uuid) TO authenticated, service_role;
COMMENT ON FUNCTION public.personas_merge(uuid, uuid) IS 'Idea 2: une manualmente dos personas (casos partidas por leads sin nombre o errores de identidad). Repunta ramas, copia identidad vacía, soft-deleta la fuente y traza persona_merge. Sólo super_admin / service_role.';