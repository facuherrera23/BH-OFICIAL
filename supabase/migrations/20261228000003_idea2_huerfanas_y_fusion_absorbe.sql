-- ============================================
-- 20261228000003 — Idea 2: personas huérfanas fuera de la vista + la fusión absorbe la persona
-- ============================================
-- Dos huecos latentes cerrados (medido el 28/12/2026: 0 huérfanas HOY, pero
-- la primera fusión en producción habría creado una):
--
-- 1) VISTA SIN HUÉRFANAS: una persona cuyo único lead/propietario pasó a la
--    papelera (o fue absorbido) quedaba en `personas_resumen` con 0 ramas —
--    visible en la lista de personas y en la búsqueda global como una persona
--    de "0 lead · 0 prop". La vista ahora exige al menos UNA rama viva
--    (lead o owner no borrados). Una persona nueva nunca nace huérfana (el
--    trigger la crea junto con su rama, en la misma sentencia), así que el
--    filtro sólo esconde residuales. Reversible: se quita el predicado.
--
-- 2) LA FUSIÓN ABSORBE LA PERSONA: `fusionar_leads` repuntaba el lead
--    duplicado a la persona del principal pero dejaba VIVA la persona
--    absorbida → huérfana (caso 1). Ahora se soft-deleta (reversible: la traza
--    `lead_merged` guarda ambos ids en `persona_absorbida`). Si las ramas ya
--    compartían persona, no-op.
-- ============================================

CREATE OR REPLACE VIEW public.personas_resumen
WITH (security_invoker = true)
AS
SELECT
  p.id,
  p.full_name,
  p.email,
  p.phone,
  p.whatsapp,
  p.dni_cuit,
  p.preferred_contact,
  p.notes,
  p.origin_ref,
  p.created_at,
  p.updated_at,
  (SELECT count(*) FROM public.leads l WHERE l.persona_id = p.id AND l.deleted_at IS NULL) AS n_leads,
  (SELECT count(*) FROM public.owners o WHERE o.persona_id = p.id AND o.deleted_at IS NULL) AS n_owners,
  (SELECT string_agg(DISTINCT l.stage::text, ',') FROM public.leads l WHERE l.persona_id = p.id AND l.deleted_at IS NULL) AS lead_stages,
  (SELECT l.id FROM public.leads l WHERE l.persona_id = p.id AND l.deleted_at IS NULL ORDER BY l.created_at ASC LIMIT 1) AS lead_id,
  (SELECT o.id FROM public.owners o WHERE o.persona_id = p.id AND o.deleted_at IS NULL ORDER BY o.created_at ASC LIMIT 1) AS owner_id
FROM public.personas p
WHERE p.deleted_at IS NULL
  AND (
    EXISTS (SELECT 1 FROM public.leads l WHERE l.persona_id = p.id AND l.deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM public.owners o WHERE o.persona_id = p.id AND o.deleted_at IS NULL)
  );

COMMENT ON VIEW public.personas_resumen IS 'Idea 2: lista de personas CON AL MENOS UNA RAMA VIVA (sin huérfanas: lead/propietario de la papelera o absorbidos no cuentan). Con conteo por rol, etapas, primer lead/owner (dedup de búsqueda global). WITH (security_invoker=true): hereda la RLS de personas (super_admin) y de las ramas. Sólo SELECT por contrato.';

REVOKE ALL ON public.personas_resumen FROM PUBLIC, anon;
GRANT SELECT ON public.personas_resumen TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fusionar_leads(p_principal uuid, p_duplicado uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role text;
  v_antes public.leads%ROWTYPE;
  v_dup public.leads%ROWTYPE;
  v_despues public.leads%ROWTYPE;
  v_act integer; v_tar integer; v_props integer; v_vis integer; v_surveys integer;
  v_visitas_muertas integer := 0;
  v_campos text[] := ARRAY[]::text[];
  v_notas text;
  v_persona uuid;
  v_absorbida uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'sin sesion';
  END IF;
  SELECT p.role::text INTO v_role FROM public.profiles p WHERE p.id = v_uid;
  IF v_role NOT IN ('super_admin', 'broker') THEN
    RAISE EXCEPTION 'Solo super_admin o broker pueden fusionar leads';
  END IF;
  IF p_principal IS NULL OR p_duplicado IS NULL THEN
    RAISE EXCEPTION 'Faltan los leads a fusionar';
  END IF;
  IF p_principal = p_duplicado THEN
    RAISE EXCEPTION 'No se puede fusionar un lead consigo mismo';
  END IF;

  SELECT * INTO v_antes FROM public.leads WHERE id = p_principal;
  SELECT * INTO v_dup FROM public.leads WHERE id = p_duplicado;
  IF v_antes.id IS NULL OR v_dup.id IS NULL THEN
    RAISE EXCEPTION 'Lead inexistente';
  END IF;
  IF v_antes.deleted_at IS NOT NULL OR v_dup.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Uno de los leads está en la papelera';
  END IF;

  -- 1) Timeline completo.
  UPDATE public.lead_activities SET lead_id = p_principal WHERE lead_id = p_duplicado;
  GET DIAGNOSTICS v_act = ROW_COUNT;

  -- 2) Tareas (los triggers de recalc no corren: UPDATE de lead_id no es
  --    status/due_at → el followup se recalcula explícito más abajo).
  UPDATE public.lead_tasks SET lead_id = p_principal WHERE lead_id = p_duplicado;
  GET DIAGNOSTICS v_tar = ROW_COUNT;

  -- 3) Propiedades vinculadas (PK (lead_id, property_id): los repetidos fuera).
  DELETE FROM public.lead_properties lp
   WHERE lp.lead_id = p_duplicado
     AND EXISTS (SELECT 1 FROM public.lead_properties x
                  WHERE x.lead_id = p_principal AND x.property_id = lp.property_id);
  UPDATE public.lead_properties SET lead_id = p_principal WHERE lead_id = p_duplicado;
  GET DIAGNOSTICS v_props = ROW_COUNT;

  -- 4) Visitas VIVAS (el trigger trg_visits_sync_lead_stage marca
  --    visita_agendada al moverlas: correcto para una visita real).
  UPDATE public.visits SET lead_id = p_principal
   WHERE lead_id = p_duplicado AND status IN ('pendiente', 'confirmada');
  GET DIAGNOSTICS v_vis = ROW_COUNT;
  SELECT count(*) INTO v_visitas_muertas FROM public.visits WHERE lead_id = p_duplicado;

  -- 5) Encuestas (el índice único parcial de activas por (lead, propiedad)).
  DELETE FROM public.visit_surveys vs
   WHERE vs.lead_id = p_duplicado AND vs.archived_at IS NULL
     AND EXISTS (SELECT 1 FROM public.visit_surveys x
                  WHERE x.lead_id = p_principal AND x.property_id = vs.property_id
                    AND x.archived_at IS NULL);
  UPDATE public.visit_surveys SET lead_id = p_principal WHERE lead_id = p_duplicado;
  GET DIAGNOSTICS v_surveys = ROW_COUNT;

  -- 6) Campos vacíos del principal ← los del duplicado (NUNCA se pisan datos).
  v_notas := NULL;
  IF COALESCE(NULLIF(v_dup.notes, ''), '') <> '' AND COALESCE(NULLIF(v_dup.notes, ''), '') <> COALESCE(NULLIF(v_antes.notes, ''), '') THEN
    v_notas := trim(COALESCE(NULLIF(v_antes.notes, ''), '')
      || CASE WHEN COALESCE(NULLIF(v_antes.notes, ''), '') <> '' THEN E'\n' ELSE '' END
      || '[Lead fusionado] ' || v_dup.notes);
  END IF;

  /* FIX uq_leads_ml_lead_id: liberar el ml_lead_id del duplicado ANTES de
      llenar el del principal (el índice único parcial se evalúa por fila y el
      duplicado todavía sostenía el valor). Si el principal ya tiene el suyo,
      el COALESCE de abajo lo conserva y el del duplicado queda NULL. */
  IF v_dup.ml_lead_id IS NOT NULL AND v_antes.ml_lead_id IS NULL THEN
    UPDATE public.leads SET ml_lead_id = NULL WHERE id = p_duplicado;
  END IF;

  UPDATE public.leads p SET
      email = COALESCE(p.email, v_dup.email),
      phone = COALESCE(NULLIF(p.phone, ''), v_dup.phone),
      whatsapp = COALESCE(NULLIF(p.whatsapp, ''), v_dup.whatsapp),
      preferred_zone = COALESCE(NULLIF(p.preferred_zone, ''), v_dup.preferred_zone),
      preferred_type = COALESCE(p.preferred_type, v_dup.preferred_type),
      preferred_rooms = COALESCE(p.preferred_rooms, v_dup.preferred_rooms),
      preferred_contact_method = COALESCE(NULLIF(p.preferred_contact_method, ''), v_dup.preferred_contact_method),
      budget_usd = COALESCE(p.budget_usd, v_dup.budget_usd),
      estimated_value = COALESCE(p.estimated_value, v_dup.estimated_value),
      tipo_cliente = COALESCE(p.tipo_cliente, v_dup.tipo_cliente),
      operation_type = COALESCE(p.operation_type, v_dup.operation_type),
      property_id = COALESCE(p.property_id, v_dup.property_id),
      ml_lead_id = COALESCE(p.ml_lead_id, v_dup.ml_lead_id),
      consent_at = COALESCE(p.consent_at, v_dup.consent_at),
      created_at = LEAST(p.created_at, v_dup.created_at),
      notes = COALESCE(v_notas, p.notes)
   WHERE p.id = p_principal;

  SELECT * INTO v_despues FROM public.leads WHERE id = p_principal;
  IF COALESCE(v_antes.email, '') <> COALESCE(v_despues.email, '') THEN v_campos := array_append(v_campos, 'email'); END IF;
  IF COALESCE(v_antes.phone, '') <> COALESCE(v_despues.phone, '') THEN v_campos := array_append(v_campos, 'telefono'); END IF;
  IF COALESCE(v_antes.whatsapp, '') <> COALESCE(v_despues.whatsapp, '') THEN v_campos := array_append(v_campos, 'whatsapp'); END IF;
  IF COALESCE(v_antes.preferred_zone, '') <> COALESCE(v_despues.preferred_zone, '') THEN v_campos := array_append(v_campos, 'zona'); END IF;
  IF COALESCE(v_antes.budget_usd, 0) <> COALESCE(v_despues.budget_usd, 0) THEN v_campos := array_append(v_campos, 'presupuesto'); END IF;
  IF COALESCE(v_antes.tipo_cliente, '') <> COALESCE(v_despues.tipo_cliente, '') THEN v_campos := array_append(v_campos, 'tipo_cliente'); END IF;
  IF COALESCE(v_antes.operation_type, '') <> COALESCE(v_despues.operation_type, '') THEN v_campos := array_append(v_campos, 'operacion'); END IF;
  IF COALESCE(v_antes.ml_lead_id::text, '') <> COALESCE(v_despues.ml_lead_id::text, '') THEN v_campos := array_append(v_campos, 'ml_lead_id'); END IF;

  -- 7) Followup: MISMA regla que el trigger de tareas (la pendiente más próxima).
  UPDATE public.leads l
     SET next_followup_at = (
       SELECT min(t.due_at) FROM public.lead_tasks t
        WHERE t.lead_id = p_principal
          AND t.status IN ('pendiente', 'en_progreso')
          AND t.due_at IS NOT NULL
     )
   WHERE l.id = p_principal;

  -- 8) El duplicado va a la PAPELERA (soft-delete, nunca DELETE físico):
  --    conservar su fila es lo que hace la fusión reversible.
  UPDATE public.leads
     SET deleted_at = now(),
         lost_reason = 'duplicado',
         notes = 'Fusionado con el lead ' || p_principal::text || ' (' || to_char(now(), 'DD/MM/YYYY') || ')'
   WHERE id = p_duplicado;

  -- 8.5) Idea 2: MISMA persona consolidada. El duplicado pasa a la persona del
  --      principal; si el principal no tenía y el duplicado sí, al revés.
  v_persona := v_antes.persona_id;
  IF v_persona IS NULL THEN v_persona := v_dup.persona_id; END IF;
  IF v_persona IS NOT NULL THEN
    UPDATE public.leads SET persona_id = v_persona WHERE id IN (p_principal, p_duplicado);
  END IF;

  -- 8.6) Idea 2 (28/12/2026): la persona que NO quedó con las ramas se
  --      soft-deleta — dejarla viva la convertía en huérfana (0 ramas) visible
  --      en la lista y la búsqueda. Reversible: la traza guarda el id.
  v_absorbida := NULL;
  IF v_persona IS NOT NULL THEN
    IF v_dup.persona_id IS NOT NULL AND v_dup.persona_id IS DISTINCT FROM v_persona THEN
      v_absorbida := v_dup.persona_id;
      UPDATE public.personas SET deleted_at = now() WHERE id = v_absorbida;
    ELSIF v_antes.persona_id IS NOT NULL AND v_antes.persona_id IS DISTINCT FROM v_persona THEN
      v_absorbida := v_antes.persona_id;
      UPDATE public.personas SET deleted_at = now() WHERE id = v_absorbida;
    END IF;
  END IF;

  -- 9) Traza en el timeline del principal.
  INSERT INTO public.lead_activities (lead_id, activity_type, title, description)
  VALUES (p_principal, 'note',
          'Lead fusionado: ' || COALESCE(v_dup.full_name, 'sin nombre'),
          'Duplicado (origen ' || COALESCE(v_dup.source, '-') || ') consolidado en este lead. '
          || 'Movidos: ' || v_act || ' actividades, ' || v_tar || ' tareas, '
          || v_props || ' propiedades, ' || v_vis || ' visitas'
          || CASE WHEN v_visitas_muertas > 0 THEN ' (y ' || v_visitas_muertas || ' visitas cerradas quedaron en el lead original)' ELSE '' END
          || '.');

  -- 10) Auditoría.
  INSERT INTO public.audit_log (user_id, action, module, table_name, record_id, status, metadata)
  VALUES (v_uid, 'lead_merged', 'crm', 'leads', p_principal, 'success',
          jsonb_build_object(
            'principal', p_principal,
            'duplicado', p_duplicado,
            'actividades', v_act, 'tareas', v_tar, 'propiedades', v_props,
            'visitas', v_vis, 'encuestas', v_surveys,
            'campos_completados', to_jsonb(v_campos),
            'persona', v_persona,
            'persona_absorbida', v_absorbida
          ));

  RETURN jsonb_build_object(
    'principal', p_principal,
    'duplicado', p_duplicado,
    'actividades', v_act, 'tareas', v_tar, 'propiedades', v_props,
    'visitas', v_vis, 'encuestas', v_surveys,
    'visitas_cerradas', v_visitas_muertas,
    'campos_completados', to_jsonb(v_campos),
    'persona', v_persona,
    'persona_absorbida', v_absorbida
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fusionar_leads(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fusionar_leads(uuid, uuid) TO authenticated, service_role;