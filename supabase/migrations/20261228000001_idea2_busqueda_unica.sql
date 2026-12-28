-- ============================================
-- 20261228000001 — Idea 2: la búsqueda global muestra UNA fila por persona
-- ============================================
-- El enunciado pide "se busca a una persona una sola vez y se ve todo". Hoy la
-- búsqueda global tiene grupos de leads y de owners: la misma persona podía
-- salir 2-3 veces (el dolor de la Idea 2 en la caja de búsqueda). La vista
-- personas_resumen expone ahora `lead_id` y `owner_id` (el primer lead y el
-- primer propietario vivos de la persona) para que el cliente DEDUPLICHE: un
-- hit de lead/owner cuya persona ya está en los resultados se omite y queda la
-- fila de persona (que abre la ficha unificada).
--
-- RLS: la vista sigue security_invoker con la RLS de personas (super_admin),
-- así que para brokers/agents `cache.personas` viene VACÍA y la deduplicación
-- no aplica (se ven los grupos de siempre) — cero cambios de acceso.
-- Columnas nuevas: aditivas y reversibles (CREATE OR REPLACE VIEW).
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
WHERE p.deleted_at IS NULL;

COMMENT ON VIEW public.personas_resumen IS 'Idea 2: lista de personas con conteo por rol, etapas de sus leads y el primer lead/propietario vivo (para deduplicar la búsqueda global). WITH (security_invoker=true): hereda la RLS de personas (super_admin) y de las ramas. Sólo SELECT por contrato.';

REVOKE ALL ON public.personas_resumen FROM PUBLIC, anon;
GRANT SELECT ON public.personas_resumen TO authenticated, service_role;