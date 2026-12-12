-- Portal del Propietario: enlaces a los portales donde está publicada cada propiedad.
-- Pedido del empleador (2026-12-11): en cada tarjeta, los enlaces a Mercado Libre,
-- el sitio público, La Voz y ZonaProp tienen que estar visibles y funcionar.
--
-- Por qué una RPC y no un SELECT directo desde el portal:
--   lavoz_listings y rela_listings tienen RLS con lectura sólo para
--   `authenticated`; el portal corre con la clave anon (sin login), así que
--   un `.from('rela_listings')` devuelve 0 filas EN SILENCIO y los enlaces
--   nunca aparecerían. Esta función valida el token del portal (mismo patrón
--   que portal_get_portal_data) y devuelve sólo los avisos publicados de las
--   propiedades del dueño:
--     { "lavoz": { "<property_id>": "<ad_url>" },
--       "rela":  { "<property_id>": "<id_aviso_navplat>" } }
--
-- Club "RPC pública por token": SECURITY DEFINER, search_path='' y EXECUTE
-- para anon/authenticated/service_role.

CREATE OR REPLACE FUNCTION public.portal_get_portal_links(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $func$
DECLARE
  tok     public.owner_portal_tokens%ROWTYPE;
  v_lavoz jsonb := '{}'::jsonb;
  v_rela  jsonb := '{}'::jsonb;
BEGIN
  SELECT * INTO tok FROM public.owner_portal_tokens WHERE token = p_token LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF tok.revoked_at IS NOT NULL THEN RETURN NULL; END IF;
  IF tok.expires_at IS NOT NULL AND tok.expires_at < now() THEN RETURN NULL; END IF;

  SELECT COALESCE(jsonb_object_agg(l.property_id::text, l.ad_url), '{}'::jsonb)
    INTO v_lavoz
    FROM public.lavoz_listings l
    JOIN public.properties p
      ON p.id = l.property_id
     AND p.owner_id = tok.owner_id
     AND p.deleted_at IS NULL
   WHERE l.status = 'published'
     AND l.ad_url IS NOT NULL;

  SELECT COALESCE(jsonb_object_agg(r.property_id::text, r.id_aviso_navplat::text), '{}'::jsonb)
    INTO v_rela
    FROM public.rela_listings r
    JOIN public.properties p
      ON p.id = r.property_id
     AND p.owner_id = tok.owner_id
     AND p.deleted_at IS NULL
   WHERE r.status = 'PUBLISHED'
     AND r.id_aviso_navplat IS NOT NULL;

  RETURN jsonb_build_object('lavoz', v_lavoz, 'rela', v_rela);
END;
$func$;

REVOKE ALL ON FUNCTION public.portal_get_portal_links(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.portal_get_portal_links(text) TO anon, authenticated, service_role;
