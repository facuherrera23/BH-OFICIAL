-- ============================================
-- 20261227000003 — Idea 2: resolución de identidad DETERMINISTA
-- ============================================
-- Hallazgo de la pasada de auditoría sobre la migración 20261227000002:
-- `personas_resolve` elegía el match con `LIMIT 1` SIN orden. El backfill 1:1
-- (migración 20261227000001) creó una persona por lead y otra por propietario
-- por su cuenta; si una key de identidad (email/DNI/teléfono+nombre) existe en
-- DOS personas a la vez (p. ej. un propietario con email que además es lead),
-- el match elegía una al azar según el plan del planner. Con `ORDER BY
-- created_at` la resolución es estable: gana la persona MÁS VIEJA (la que
-- nació primero del 1:1), que es la que las ramas ya referencian.
-- El resto del cuerpo es IDÉNTICO a 20261227000002.
-- ============================================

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
     ORDER BY p.created_at
     LIMIT 1;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  END IF;

  IF v_dni <> '' THEN
    SELECT p.id INTO v_id FROM public.personas p
     WHERE p.deleted_at IS NULL AND btrim(coalesce(p.dni_cuit, '')) = v_dni
     ORDER BY p.created_at
     LIMIT 1;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  END IF;

  IF v_phone IS NOT NULL AND v_phone <> '' AND v_name <> '' THEN
    SELECT p.id INTO v_id FROM public.personas p
     WHERE p.deleted_at IS NULL
       AND (public.bh_norm_phone(p.phone) = v_phone OR public.bh_norm_phone(p.whatsapp) = v_phone)
       AND lower(btrim(coalesce(p.full_name, ''))) = v_name
     ORDER BY p.created_at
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