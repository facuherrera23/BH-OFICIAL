-- ============================================
-- 20261227000002 — Idea 2 COMPLETA: la ingesta siembra la persona madre
-- ============================================
-- Cierra la Idea 2 (Opción B del análisis del 14/12): después de la capa de
-- lectura del 27/12 (tabla personas + FK persona_id + backfill 1:1 + vista
-- personas_resumen + modo 'persona' del CRM), FALTA que los registros nuevos
-- nazcan con su persona. Se hace EN LA BASE (triggers BEFORE INSERT), no
-- rewirando los 8+ caminos de ingesta (contact-submit, tasacion-submit,
-- ml-webhook, RELA, La Voz, redes ×3, alta manual, alta de propietario):
-- un solo punto, cubre los caminos existentes y los futuros, y no toca el
-- código de ningún edge function (cero riesgo de deploy).
--
-- Regla de identidad (la misma que el detector de la Idea 1, en SQL):
--   · email exacto (sin espacios, sin mayúsculas) → misma persona;
--   · DNI/CUIT exacto → misma persona;
--   · teléfono normalizado (bh_norm_phone, espejo de normalizeArPhone del
--     panel) Y nombre normalizado → misma persona (teléfono solo NO basta:
--     los 2 cruces medidos el 14/12 son familiares con nombres distintos);
--   · si nada casa → persona nueva.
-- El rol (interesado/propietario) sigue cuelgando de las ramas: esto es
-- identidad, NO vinculación de roles (persona_links sigue siendo el único
-- mecanismo de vínculo lead↔propietario, con confirmación humana).
--
-- fusionar_leads: el duplicado pasa a la persona del principal (misma persona
-- consolidada); su persona absorbida queda como procedencia (no se borra).
--
-- Reversibilidad: DROP TRIGGER ×2 + DROP FUNCTION ×3 + las columnas persona_id
-- (de la migración 20261227000001) + la tabla personas. Los datos de negocio
-- nunca se tocaron.
-- ============================================

-- 1. Normalizador de teléfonos AR (espejo EXACTO de normalizeArPhone en
--    assets/js/admin-crm.js: 00/549/54, 0 inicial, 9 móvil corto, áreas
--    móviles con marcador 15, largo 8-12). Verificado vector por vector
--    contra el JS el 27/12/2026 (ver guard tests/idea2-personas.spec.js).
CREATE OR REPLACE FUNCTION public.bh_norm_phone(p text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  d text; area text; rest text;
BEGIN
  d := regexp_replace(coalesce(p, ''), '\D', '', 'g');
  IF d = '' THEN RETURN NULL; END IF;
  IF d LIKE '00%' THEN d := substring(d FROM 3); END IF;
  IF d LIKE '549%' THEN d := substring(d FROM 4);
  ELSIF d LIKE '54%' THEN d := substring(d FROM 3); END IF;
  IF d LIKE '0%' THEN d := substring(d FROM 2); END IF;
  IF d LIKE '9%' AND length(d) <= 12 THEN d := substring(d FROM 2); END IF;
  IF (substring(d FROM 1 FOR 3) IN ('11', '221', '341', '351'))
     OR (substring(d FROM 1 FOR 2) IN ('11', '221', '341', '351')) THEN
    area := CASE WHEN substring(d FROM 1 FOR 3) IN ('11', '221', '341', '351')
                 THEN substring(d FROM 1 FOR 3) ELSE substring(d FROM 1 FOR 2) END;
    rest := substring(d FROM length(area) + 1);
    IF rest LIKE '15%' THEN rest := substring(rest FROM 3); END IF;
    d := area || rest;
  ELSIF d LIKE '15%' THEN
    d := substring(d FROM 3);
  END IF;
  IF length(d) BETWEEN 8 AND 12 THEN RETURN d; END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.bh_norm_phone(text) FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION public.bh_norm_phone(text) IS 'Idea 2: normalizador AR de teléfonos, espejo de normalizeArPhone del panel (mismas reglas, verificado vector por vector). Solo lo usa personas_resolve (SECURITY DEFINER).';

-- 2. Resolución de identidad madre: reuse por email / DNI / teléfono+nombre;
--    si nada casa, crea. SECURITY DEFINER: los triggers corren como el
--    invocador (un broker inserta leads) y la RLS de personas es super_admin
--    — la resolución de identidad no puede depender de eso.
CREATE OR REPLACE FUNCTION public.personas_resolve(
  p_full_name text, p_email text, p_phone text, p_whatsapp text, p_dni text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text; v_dni text; v_name text; v_phone text; v_id uuid;
BEGIN
  v_email := lower(btrim(coalesce(p_email, '')));
  v_dni := btrim(coalesce(p_dni, ''));
  v_name := lower(btrim(coalesce(p_full_name, '')));
  v_phone := coalesce(public.bh_norm_phone(p_phone), public.bh_norm_phone(p_whatsapp));

  IF v_email <> '' THEN
    SELECT p.id INTO v_id FROM public.personas p
     WHERE p.deleted_at IS NULL AND lower(btrim(coalesce(p.email, ''))) = v_email
     LIMIT 1;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  END IF;

  IF v_dni <> '' THEN
    SELECT p.id INTO v_id FROM public.personas p
     WHERE p.deleted_at IS NULL AND btrim(coalesce(p.dni_cuit, '')) = v_dni
     LIMIT 1;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  END IF;

  IF v_phone IS NOT NULL AND v_phone <> '' AND v_name <> '' THEN
    SELECT p.id INTO v_id FROM public.personas p
     WHERE p.deleted_at IS NULL
       AND (public.bh_norm_phone(p.phone) = v_phone OR public.bh_norm_phone(p.whatsapp) = v_phone)
       AND lower(btrim(coalesce(p.full_name, ''))) = v_name
     LIMIT 1;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  END IF;

  INSERT INTO public.personas (full_name, email, phone, whatsapp, dni_cuit)
  VALUES (nullif(btrim(coalesce(p_full_name, '')), ''),
          nullif(v_email, ''),
          nullif(btrim(coalesce(p_phone, '')), ''),
          nullif(btrim(coalesce(p_whatsapp, '')), ''),
          nullif(v_dni, ''))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.personas_resolve(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personas_resolve(text, text, text, text, text) TO authenticated, service_role;
COMMENT ON FUNCTION public.personas_resolve(text, text, text, text, text) IS 'Idea 2: identidad madre — reusa persona por email exacto, DNI exacto o teléfono normalizado + nombre; si nada casa crea. Lo usan los triggers de ingesta (BEFORE INSERT en leads/owners) y el relleno retroactivo.';

-- 3. Trigger de ingesta: TODO insert nuevo nace con su persona.
CREATE OR REPLACE FUNCTION public.personas_assign_on_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.persona_id IS NULL THEN
    IF TG_TABLE_NAME = 'owners' THEN
      NEW.persona_id := public.personas_resolve(NEW.full_name, NEW.email, NEW.phone, NULL, NEW.dni_cuit);
    ELSE
      NEW.persona_id := public.personas_resolve(NEW.full_name, NEW.email, NEW.phone, NEW.whatsapp, NULL);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.personas_assign_on_insert() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personas_assign_on_insert() TO authenticated, service_role;

DROP TRIGGER IF EXISTS trg_leads_persona_assign ON public.leads;
CREATE TRIGGER trg_leads_persona_assign
  BEFORE INSERT ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.personas_assign_on_insert();

DROP TRIGGER IF EXISTS trg_owners_persona_assign ON public.owners;
CREATE TRIGGER trg_owners_persona_assign
  BEFORE INSERT ON public.owners
  FOR EACH ROW EXECUTE FUNCTION public.personas_assign_on_insert();

-- 4. Relleno retroactivo: los leads/owners vivos creados antes del trigger
--    (o del backfill 1:1) reciben su persona con la MISMA regla de identidad.
--    Idempotente: solo toca filas con persona_id NULL.
UPDATE public.leads l
   SET persona_id = public.personas_resolve(l.full_name, l.email, l.phone, l.whatsapp, NULL)
 WHERE l.persona_id IS NULL AND l.deleted_at IS NULL;

UPDATE public.owners o
   SET persona_id = public.personas_resolve(o.full_name, o.email, o.phone, NULL, o.dni_cuit)
 WHERE o.persona_id IS NULL AND o.deleted_at IS NULL;

-- 5. fusionar_leads (fix 3 + repunta de persona): el duplicado consolidado
--    pasa a la persona del principal (misma persona). El cuerpo es IDÉNTICO a
--    20261126000012 (fix 3); solo se agrega el paso 8.5 y la traza en la
--    auditoría. Si algo de este CREATE OR REPLACE se desvía del fix 3, la
--    fusión se rompe: el guard tests/fusion-leads.spec.js lo cubre.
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
  --      principal; si el principal no tenía y el duplicado sí, al revés. La
  --      persona absorbida queda como procedencia (no se borra: reversible).
  v_persona := v_antes.persona_id;
  IF v_persona IS NULL THEN v_persona := v_dup.persona_id; END IF;
  IF v_persona IS NOT NULL THEN
    UPDATE public.leads SET persona_id = v_persona WHERE id IN (p_principal, p_duplicado);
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
            'persona', v_persona
          ));

  RETURN jsonb_build_object(
    'principal', p_principal,
    'duplicado', p_duplicado,
    'actividades', v_act, 'tareas', v_tar, 'propiedades', v_props,
    'visitas', v_vis, 'encuestas', v_surveys,
    'visitas_cerradas', v_visitas_muertas,
    'campos_completados', to_jsonb(v_campos),
    'persona', v_persona
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fusionar_leads(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fusionar_leads(uuid, uuid) TO authenticated, service_role;