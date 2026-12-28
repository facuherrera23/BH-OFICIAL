-- ============================================
-- 20261227000006 — Idea 2: confirmar un vínculo UNIFICA las personas
-- ============================================
-- Hueco cerrado: hasta ahora, cuando un humano confirmaba "es la misma
-- persona" (persona_links = 'vinculado'), quedaban DOS filas en `personas`
-- (una por rama) con el link como único puente — el modo persona seguía
-- mostrando dos personas. El enunciado de la Idea 2 pide "la persona es una
-- sola; los roles cuelgan de ella": al confirmar, la persona absorbida pasa
-- a la del otra rama y queda de baja lógica (reversible: se puede repuntar de
-- vuelta con la traza de audit_log).
--
-- Reglas:
--   · SOLO después de confirmación humana (lo llama _setPersonaLink cuando
--     status = 'vinculado'); nunca automático.
--   · Gate: super_admin (o service_role). Un broker que confirme el link deja
--     el link (persona_links) pero NO une personas (owners es UPDATE
--     super_admin-only: repuntar su rama sería inconsistente con la RLS).
--   · Idempotente: si las ramas ya comparten persona → no-op.
--   · La persona objetivo es la MÁS VIEJA (estable); la absorbida se
--     soft-deleta y sus campos de identidad vacíos se copian a la objetivo.
--   · Traza: audit_log 'persona_link_merge' con ambos ids (reversible).
-- ============================================

CREATE OR REPLACE FUNCTION public.personas_link_merge(p_lead_id uuid, p_owner_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lp uuid; v_op uuid; v_target uuid; v_absorbed uuid;
  v_abs record;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_super_admin(auth.uid()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso');
  END IF;

  SELECT l.persona_id INTO v_lp FROM public.leads l WHERE l.id = p_lead_id AND l.deleted_at IS NULL;
  SELECT o.persona_id INTO v_op FROM public.owners o WHERE o.id = p_owner_id AND o.deleted_at IS NULL;
  IF v_lp IS NULL OR v_op IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_persona');
  END IF;
  IF v_lp = v_op THEN
    RETURN jsonb_build_object('ok', true, 'merged', false);
  END IF;

  /* La más vieja es la objetivo (estable entre corridas concurrentes). */
  SELECT p.id INTO v_target FROM public.personas p WHERE p.id IN (v_lp, v_op) ORDER BY p.created_at ASC LIMIT 1;
  v_absorbed := CASE WHEN v_target = v_lp THEN v_op ELSE v_lp END;

  SELECT * INTO v_abs FROM public.personas WHERE id = v_absorbed;

  UPDATE public.owners SET persona_id = v_target WHERE id = p_owner_id AND persona_id IS DISTINCT FROM v_target;
  UPDATE public.leads SET persona_id = v_target WHERE id = p_lead_id AND persona_id IS DISTINCT FROM v_target;

  /* Campos de identidad que la objetivo no tenga: se copian de la absorbida. */
  UPDATE public.personas
     SET email = COALESCE(NULLIF(btrim(email), ''), NULLIF(btrim(v_abs.email), '')),
         dni_cuit = COALESCE(NULLIF(btrim(dni_cuit), ''), NULLIF(btrim(v_abs.dni_cuit), '')),
         phone = COALESCE(NULLIF(btrim(phone), ''), NULLIF(btrim(v_abs.phone), '')),
         whatsapp = COALESCE(NULLIF(btrim(whatsapp), ''), NULLIF(btrim(v_abs.whatsapp), '')),
         preferred_contact = COALESCE(NULLIF(btrim(preferred_contact), ''), NULLIF(btrim(v_abs.preferred_contact), ''))
   WHERE id = v_target;

  UPDATE public.personas SET deleted_at = now() WHERE id = v_absorbed;

  INSERT INTO public.audit_log (user_id, action, module, table_name, record_id, status, metadata)
  VALUES (auth.uid(), 'persona_link_merge', 'crm', 'personas', v_target, 'success',
          jsonb_build_object('lead', p_lead_id, 'owner', p_owner_id, 'target', v_target, 'absorbed', v_absorbed));

  RETURN jsonb_build_object('ok', true, 'merged', true, 'target', v_target, 'absorbed', v_absorbed);
END;
$$;

REVOKE ALL ON FUNCTION public.personas_link_merge(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personas_link_merge(uuid, uuid) TO authenticated, service_role;
COMMENT ON FUNCTION public.personas_link_merge(uuid, uuid) IS 'Idea 2: al confirmar un vínculo lead↔propietario (persona_links vinculado), une las dos personas en la más vieja y soft-deleta la absorbida (reversible vía audit_log persona_link_merge). Solo super_admin / service_role; idempotente.';