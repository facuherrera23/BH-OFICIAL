-- ============================================
-- 20261227000004 — Idea 2 completa: identidad madre REDONDA
-- ============================================
-- Cierra los 4 huecos que quedaban contra el enunciado de la Idea 2:
--   G1 "cómo prefiere que lo contactemos": `personas.preferred_contact`
--      existía en el esquema pero NUNCA se poblabo. Ahora el trigger lo
--      siembra desde la rama (leads.preferred_contact_method /
--      owners.preferred_contact), el resolve lo completa al reusar una
--      persona vacía, y un backfill rellena las 175 existentes.
--   G2 normalización de NOMBRE sin acentos: "María González" y "Maria
--      Gonzalez" eran personas DISTINTAS para el resolve (el teléfono
--      coincide pero el nombre no). `bh_norm_name` (lower + btrim +
--      translITERación de diacríticos + colapso de espacios) se usa en la
--      comparación nombre+teléfono. No hay extensión unaccent en el
--      proyecto (verificado: pg_extension), de ahí el mapa translate.
--   G3 autoservicio del portal: `portal_update_identity(p_token, p_email,
--      p_dni_cuit, p_preferred)` — el propietario completa/corrige su email
--      y DNI/CUIT desde SU portal (el prerrequisito de captura decía "y en
--      su portal"). Valida el token igual que el club de RPCs por token
--      (revocado/expirado/owner inactivo o borrado → token_invalido),
--      validación de email y de DNI (7-11 dígitos), actualiza owners Y la
--      persona madre, y traza en audit_log SIN PII (solo flags bool).
--   G4 (UI, del mismo commit): la ficha de persona muestra qué busca /
--      presupuesto / notas / tareas del lead y las comisiones del owner.
--
-- Reversibilidad: DROP FUNCTION ×3 (bh_norm_name, portal_update_identity y
-- el replace de personas_resolve vuelve a 20261227000003) + los triggers
-- vuelven a la firma anterior si se re-corre 002. Nada se borra ni reescribe.
-- ============================================

-- G2: normalizador de nombre (espejo de lo que el panel espera: mismo nombre
-- con/sin tildes = misma persona).
CREATE OR REPLACE FUNCTION public.bh_norm_name(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT NULLIF(
    regexp_replace(
      translate(
        lower(btrim(coalesce(p, ''))),
        'áéíóúüñàèìòùâêîôûçãõ',
        'aeiouuanaeiouaeioucao'
      ),
      '\s+', ' ', 'g'
    ),
  '');
$$;

REVOKE ALL ON FUNCTION public.bh_norm_name(text) FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION public.bh_norm_name(text) IS 'Idea 2: normaliza nombre para identidad (lower + sin tildes + espacios colapsados). No hay unaccent en el proyecto: mapa translate. Solo lo usa personas_resolve (SECURITY DEFINER).';

-- G1+G2: resolve con nombre normalizado y contacto preferido.
CREATE OR REPLACE FUNCTION public.personas_resolve(
  p_full_name text, p_email text, p_phone text, p_whatsapp text, p_dni text, p_preferred text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text; v_dni text; v_name text; v_phone text; v_pref text; v_id uuid;
BEGIN
  v_email := lower(btrim(coalesce(p_email, '')));
  v_dni := btrim(coalesce(p_dni, ''));
  v_name := public.bh_norm_name(p_full_name);
  v_phone := coalesce(public.bh_norm_phone(p_phone), public.bh_norm_phone(p_whatsapp));
  v_pref := nullif(btrim(coalesce(p_preferred, '')), '');

  IF v_email <> '' THEN
    SELECT p.id INTO v_id FROM public.personas p
     WHERE p.deleted_at IS NULL AND lower(btrim(coalesce(p.email, ''))) = v_email
     ORDER BY p.created_at
     LIMIT 1;
  END IF;

  IF v_id IS NULL AND v_dni <> '' THEN
    SELECT p.id INTO v_id FROM public.personas p
     WHERE p.deleted_at IS NULL AND btrim(coalesce(p.dni_cuit, '')) = v_dni
     ORDER BY p.created_at
     LIMIT 1;
  END IF;

  IF v_id IS NULL AND v_phone IS NOT NULL AND v_phone <> '' AND v_name IS NOT NULL AND v_name <> '' THEN
    SELECT p.id INTO v_id FROM public.personas p
     WHERE p.deleted_at IS NULL
       AND (public.bh_norm_phone(p.phone) = v_phone OR public.bh_norm_phone(p.whatsapp) = v_phone)
       AND public.bh_norm_name(p.full_name) = v_name
     ORDER BY p.created_at
     LIMIT 1;
  END IF;

  IF v_id IS NOT NULL THEN
    /* Reuso: si la persona no tenía contacto preferido y el registro nuevo
       lo trae, se lo completamos (solo cuando estaba vacío: nunca pisamos). */
    IF v_pref IS NOT NULL THEN
      UPDATE public.personas p
         SET preferred_contact = v_pref
       WHERE p.id = v_id AND (p.preferred_contact IS NULL OR p.preferred_contact = '');
    END IF;
    RETURN v_id;
  END IF;

  INSERT INTO public.personas (full_name, email, phone, whatsapp, dni_cuit, preferred_contact)
  VALUES (nullif(btrim(coalesce(p_full_name, '')), ''),
          nullif(v_email, ''),
          nullif(btrim(coalesce(p_phone, '')), ''),
          nullif(btrim(coalesce(p_whatsapp, '')), ''),
          nullif(v_dni, ''),
          v_pref)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.personas_resolve(text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personas_resolve(text, text, text, text, text, text) TO authenticated, service_role;

-- G1: los triggers siembran el contacto preferido desde la rama.
CREATE OR REPLACE FUNCTION public.personas_assign_on_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.persona_id IS NULL THEN
    IF TG_TABLE_NAME = 'owners' THEN
      NEW.persona_id := public.personas_resolve(NEW.full_name, NEW.email, NEW.phone, NULL, NEW.dni_cuit, NEW.preferred_contact);
    ELSE
      NEW.persona_id := public.personas_resolve(NEW.full_name, NEW.email, NEW.phone, NEW.whatsapp, NULL, NEW.preferred_contact_method);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.personas_assign_on_insert() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personas_assign_on_insert() TO authenticated, service_role;

-- G1: backfill del contacto preferido en las personas existentes (solo vacías).
UPDATE public.personas p
   SET preferred_contact = l.preferred_contact_method
  FROM public.leads l
 WHERE p.origin_ref = 'lead:' || l.id::text
   AND (p.preferred_contact IS NULL OR p.preferred_contact = '')
   AND l.preferred_contact_method IS NOT NULL AND l.preferred_contact_method <> '';

UPDATE public.personas p
   SET preferred_contact = o.preferred_contact
  FROM public.owners o
 WHERE p.origin_ref = 'owner:' || o.id::text
   AND (p.preferred_contact IS NULL OR p.preferred_contact = '')
   AND o.preferred_contact IS NOT NULL AND o.preferred_contact <> '';

-- G3: autoservicio de identidad desde el portal del propietario.
-- Mismo patrón de validación que el club de RPCs por token (portal_validate_token):
-- token revocado/expirado o owner borrado/inactivo → token_invalido.
CREATE OR REPLACE FUNCTION public.portal_update_identity(
  p_token text, p_email text, p_dni_cuit text, p_preferred text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_owner_id uuid; v_revoked timestamptz; v_expires timestamptz;
  v_del timestamptz; v_status text;
  v_email text; v_dni text; v_pref text;
BEGIN
  SELECT t.owner_id, t.revoked_at, t.expires_at
    INTO v_owner_id, v_revoked, v_expires
    FROM public.owner_portal_tokens t WHERE t.token = p_token;
  IF v_owner_id IS NULL OR v_revoked IS NOT NULL OR (v_expires IS NOT NULL AND v_expires < now()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'token_invalido');
  END IF;
  SELECT o.deleted_at, o.status INTO v_del, v_status
    FROM public.owners o WHERE o.id = v_owner_id;
  IF v_del IS NOT NULL OR v_status = 'inactivo' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'token_invalido');
  END IF;

  v_email := nullif(btrim(coalesce(p_email, '')), '');
  v_dni := nullif(btrim(coalesce(p_dni_cuit, '')), '');
  v_pref := nullif(btrim(coalesce(p_preferred, '')), '');

  IF v_email IS NOT NULL AND v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'email_invalido');
  END IF;
  IF v_dni IS NOT NULL AND length(regexp_replace(v_dni, '\D', '', 'g')) NOT BETWEEN 7 AND 11 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'dni_invalido');
  END IF;
  IF v_pref IS NOT NULL AND v_pref NOT IN ('whatsapp', 'phone', 'email') THEN v_pref := NULL; END IF;

  UPDATE public.owners
     SET email = COALESCE(v_email, email),
         dni_cuit = COALESCE(v_dni, dni_cuit),
         preferred_contact = COALESCE(v_pref, preferred_contact)
   WHERE id = v_owner_id AND deleted_at IS NULL;

  /* La identidad madre se mantiene en sync (mismos campos, solo los no vacíos). */
  UPDATE public.personas
     SET email = COALESCE(v_email, email),
         dni_cuit = COALESCE(v_dni, dni_cuit),
         preferred_contact = COALESCE(v_pref, preferred_contact)
   WHERE id = (SELECT o.persona_id FROM public.owners o WHERE o.id = v_owner_id)
     AND deleted_at IS NULL;

  /* Traza sin PII: solo flags de qué cambió. */
  INSERT INTO public.audit_log (user_id, action, module, table_name, record_id, status, metadata)
  VALUES (NULL, 'portal_identity_update', 'portal', 'owners', v_owner_id, 'success',
          jsonb_build_object('email', v_email IS NOT NULL, 'dni_cuit', v_dni IS NOT NULL, 'preferred', v_pref IS NOT NULL));

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.portal_update_identity(text, text, text, text) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_update_identity(text, text, text, text) TO anon, service_role;
COMMENT ON FUNCTION public.portal_update_identity(text, text, text, text) IS 'Idea 2 (G3): el propietario completa/corrige email, DNI/CUIT y contacto preferido desde su portal. Validación de token como el club por token; campos vacíos = conservar el actual; traza en audit_log sin PII.';