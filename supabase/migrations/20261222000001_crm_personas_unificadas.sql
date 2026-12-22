-- ============================================
-- 20261222000001 — CRM: personas unificadas (Idea 1 = Opción A + vínculo D)
-- ============================================
-- Motivo (pedido del dueño 21/12/2026, sobre el análisis de
-- docs/UNIFICAR-LEADS-PROPIETARIOS-20261214.md): el CRM muestra `leads`
-- (interesados) y `owners` (propietarios) como DOS listas, dos búsquedas y
-- dos fichas. La Idea 1 NO mueve ni borra datos: agrega una capa de LECTURA
-- que los muestra juntos, y un vínculo explícito lead↔propietario para las
-- personas que existen en las dos tablas.
--
-- Qué hace (TODO aditivo; reversible con DROP VIEW + DROP TABLE y nada más):
--   1. Vista `crm_personas` con WITH (security_invoker = true): une `leads`
--      vivas + `owners` vivos con una columna `tipo` ('lead' |
--      'propietario'). security_invoker es OBLIGATORIO: sin eso la vista
--      correría como dueño (postgres) y saltearía la RLS — `owners` tiene
--      SELECT acotado (super_admin / broker de sus propiedades) y `leads`
--      SELECT abierto; la vista debe heredar las DOS reglas tal cual.
--   2. Tabla `persona_links`: vínculo lead↔propietario con estado
--      ('propuesto' | 'vinculado' | 'descartado'). RLS: lectura/escritura
--      gateadas a quien puede ver el lado PROPIETARIO del vínculo (la
--      subconsulta a `owners` recursa la RLS del usuario actual: hereda
--      owners_select exacto sin duplicar su lógica); DELETE sólo super_admin.
--
-- Qué NO hace: no toca columnas ni filas de `leads`/`owners`, no migra
-- datos, no agrega triggers ni funciones nuevas sobre esas tablas. La
-- escritura sigue yendo a la tabla que corresponde (el panel decide por
-- `tipo`); la vista es Sólo lectura por contrato (GRANT SELECT y nada más).
--
-- Tipos verificados contra information_schema el 22/12/2026 (doctrina
-- "código vs schema real"): leads.stage es enum lead_stage (se castea a
-- text), owners.exclusive boolean NOT NULL, owners.exclusive_start/end date,
-- owners.agent_id uuid, leads.assigned_to uuid, timestamps timestamptz.
-- ============================================

-- 1. Vista unificada ------------------------------------------------------
CREATE OR REPLACE VIEW public.crm_personas
WITH (security_invoker = true)
AS
SELECT
  l.id,
  'lead'::text        AS tipo,
  l.full_name,
  l.phone,
  l.email,
  l.whatsapp,
  l.notes,
  l.preferred_zone,
  NULL::text          AS dni_cuit,
  NULL::text          AS address,
  l.stage::text       AS stage,
  l.source,
  l.operation_type,
  NULL::text          AS owner_status,
  NULL::boolean       AS exclusive,
  NULL::date          AS exclusive_start,
  NULL::date          AS exclusive_end,
  l.assigned_to       AS agent_id,
  l.next_followup_at,
  l.last_contacted_at,
  l.created_at,
  l.updated_at
FROM public.leads l
WHERE l.deleted_at IS NULL
UNION ALL
SELECT
  o.id,
  'propietario'::text,
  o.full_name,
  o.phone,
  o.email,
  NULL::text,
  o.notes,
  NULL::text,
  o.dni_cuit,
  o.address,
  NULL::text,
  NULL::text,
  NULL::text,
  o.status,
  o.exclusive,
  o.exclusive_start,
  o.exclusive_end,
  o.agent_id,
  NULL::timestamptz,
  NULL::timestamptz,
  o.created_at,
  o.updated_at
FROM public.owners o
WHERE o.deleted_at IS NULL;

COMMENT ON VIEW public.crm_personas IS
  'Capa de lectura del CRM unificado (Idea 1, 2026-12-21): leads + owners vivos con columna tipo (lead|propietario). WITH (security_invoker=true): la RLS de cada tabla base aplica tal cual (owners SELECT acotado, leads SELECT abierto). Sólo lectura por contrato: nunca escribir por la vista.';

-- Sólo SELECT: anon no tiene acceso (el panel exige sesión) y las escrituras
-- siguen yendo a cada tabla por su lado.
REVOKE ALL ON public.crm_personas FROM PUBLIC, anon;
GRANT SELECT ON public.crm_personas TO authenticated, service_role;

-- 2. Tabla de vínculos lead ↔ propietario --------------------------------
CREATE TABLE IF NOT EXISTS public.persona_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES public.owners(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'propuesto'
    CHECK (status IN ('propuesto', 'vinculado', 'descartado')),
  note text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Una sola fila por par: el detector no vuelve a proponer lo ya resuelto
  -- (propuesto/vinculado/descartado son estados del MISMO vínculo).
  UNIQUE (lead_id, owner_id)
);

COMMENT ON TABLE public.persona_links IS
  'Vínculo lead↔propietario (la misma persona en las dos listas): propuesto = sugerencia del sistema esperando confirmación; vinculado = confirmado por un humano; descartado = rechazado (no se vuelve a proponer). Origen: Idea 1 del 2026-12-21.';

-- Índice del lado propietario (UNIQUE(lead_id, owner_id) ya cubre lead_id) y
-- del FK created_by (advisor unindexed_foreign_keys, patrón L3 de 20/12).
CREATE INDEX IF NOT EXISTS persona_links_owner_id_idx ON public.persona_links (owner_id);
CREATE INDEX IF NOT EXISTS persona_links_created_by_idx ON public.persona_links (created_by);

ALTER TABLE public.persona_links ENABLE ROW LEVEL SECURITY;

-- updated_at como el resto de las tablas del proyecto.
DROP TRIGGER IF EXISTS persona_links_updated_at ON public.persona_links;
CREATE TRIGGER persona_links_updated_at
  BEFORE UPDATE ON public.persona_links
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- RLS: lectura y escritura gateadas a quien puede ver el lado PROPIETARIO del
-- vínculo. La subconsulta a `owners` recursa la RLS del usuario actual, así
-- que hereda owners_select exacto (super_admin, o broker de alguna de sus
-- propiedades) SIN duplicar esa lógica: si owners_select cambia, esto sigue.
DROP POLICY IF EXISTS persona_links_select ON public.persona_links;
CREATE POLICY persona_links_select ON public.persona_links
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.owners o WHERE o.id = persona_links.owner_id));

DROP POLICY IF EXISTS persona_links_insert ON public.persona_links;
CREATE POLICY persona_links_insert ON public.persona_links
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.owners o WHERE o.id = persona_links.owner_id));

DROP POLICY IF EXISTS persona_links_update ON public.persona_links;
CREATE POLICY persona_links_update ON public.persona_links
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.owners o WHERE o.id = persona_links.owner_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.owners o WHERE o.id = persona_links.owner_id));

-- DELETE sólo super_admin: un vínculo errado se corrige re-vinculando o por
-- el dueño; el agente no borra historial.
DROP POLICY IF EXISTS persona_links_delete ON public.persona_links;
CREATE POLICY persona_links_delete ON public.persona_links
  FOR DELETE TO authenticated
  USING (public.is_super_admin((select auth.uid())));

REVOKE ALL ON public.persona_links FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.persona_links TO authenticated;
GRANT ALL ON public.persona_links TO service_role;