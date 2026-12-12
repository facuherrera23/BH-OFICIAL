-- Portal del Propietario: resumen de consultas.
-- Pedido del empleador (2026-12-11): al tocar "Consultas" el portal muestra
-- una fila por persona con su estado y, si fue rechazada, el motivo.
--
-- Privacidad:
--   * Nunca expone teléfono, email ni notas (solo nombre, etapa, motivo,
--     origen y códigos de propiedad).
--   * Deduplica por email o últimos 8 dígitos del teléfono para que la misma
--     persona no aparezca dos veces (caso real: Sergio Calvo x2 en DA-P0021).
--   * Sólo leads vinculados a propiedades del dueño (property_id directo o
--     lead_properties), excluyendo soft-deleted.
--
-- Sigue el patrón del club "RPC pública por token": SECURITY DEFINER,
-- search_path='' y EXECUTE para anon/authenticated/service_role.

CREATE OR REPLACE FUNCTION public.portal_get_consultas(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $func$
DECLARE
  tok   public.owner_portal_tokens%ROWTYPE;
  items jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO tok FROM public.owner_portal_tokens WHERE token = p_token LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF tok.revoked_at IS NOT NULL THEN RETURN NULL; END IF;
  IF tok.expires_at IS NOT NULL AND tok.expires_at < now() THEN RETURN NULL; END IF;

  WITH base AS (
    SELECT l.id,
           l.full_name,
           l.stage::text AS stage,
           l.lost_reason,
           lower(COALESCE(l.source, 'otro')) AS source,
           l.created_at,
           COALESCE(
             NULLIF(lower(btrim(l.email)), ''),
             NULLIF(right(regexp_replace(COALESCE(l.phone, l.whatsapp, ''), '\D', '', 'g'), 8), ''),
             l.id::text
           ) AS dedup_key
      FROM public.leads l
     WHERE l.deleted_at IS NULL
       AND EXISTS (
         SELECT 1
           FROM public.properties p
          WHERE p.owner_id = tok.owner_id
            AND p.deleted_at IS NULL
            AND (l.property_id = p.id
                 OR EXISTS (SELECT 1 FROM public.lead_properties lp
                             WHERE lp.lead_id = l.id AND lp.property_id = p.id))
       )
  ),
  grp AS (
    SELECT dedup_key,
           (array_agg(full_name ORDER BY created_at DESC))[1]   AS name,
           (array_agg(stage ORDER BY created_at DESC))[1]       AS stage,
           (array_agg(lost_reason ORDER BY created_at DESC))[1] AS lost_reason,
           (array_agg(source ORDER BY created_at DESC))[1]      AS source,
           max(created_at)                                      AS created_at,
           array_agg(id)                                        AS ids
      FROM base
     GROUP BY dedup_key
     ORDER BY max(created_at) DESC
     LIMIT 200
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'name', g.name,
           'stage', g.stage,
           'lost_reason', g.lost_reason,
           'source', g.source,
           'created_at', g.created_at,
           'property_codes', COALESCE((
             SELECT jsonb_agg(c.code ORDER BY c.code)
               FROM (
                 SELECT DISTINCT p.property_code AS code
                   FROM public.properties p
                  WHERE p.owner_id = tok.owner_id
                    AND p.deleted_at IS NULL
                    AND p.property_code IS NOT NULL
                    AND (p.id IN (SELECT b.property_id FROM public.leads b
                                   WHERE b.id = ANY(g.ids) AND b.property_id IS NOT NULL)
                         OR p.id IN (SELECT lp.property_id FROM public.lead_properties lp
                                      WHERE lp.lead_id = ANY(g.ids)))
               ) c
           ), '[]'::jsonb)
         ) ORDER BY g.created_at DESC), '[]'::jsonb)
    INTO items
    FROM grp g;

  RETURN items;
END;
$func$;

REVOKE ALL ON FUNCTION public.portal_get_consultas(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.portal_get_consultas(text) TO anon, authenticated, service_role;
