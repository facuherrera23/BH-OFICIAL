-- ============================================
-- 20261227000001 — Idea 2 (TRIAL): registro madre por persona
-- ============================================
-- Qué es: capa ADITIVA del trial de la Idea 2 ("un único registro por persona"),
-- que convive EN PARALELO con la Idea 1 (vista crm_personas + persona_links,
-- vivas desde 2026-12-22). Ninguna lado se modifica: leads y owners siguen con
-- sus filas, sus 23 FK, sus 11 triggers y su RLS; `personas` agrega identidad
-- y una FK nullable `persona_id` en ambas ramas.
--
-- Reversibilidad (documentada y probada en el guard):
--   DROP VIEW IF EXISTS public.personas_resumen;
--   ALTER TABLE public.leads DROP COLUMN IF EXISTS persona_id;
--   ALTER TABLE public.owners DROP COLUMN IF EXISTS persona_id;
--   DROP TABLE IF EXISTS public.personas;
-- ...y nada más: los datos de negocio no se tocaron nunca.
--
-- Alcance del trial (decisión del dueño 27/12/2026):
--   · Lista + ficha por persona (roles combinados) + búsqueda por DNI/CUIT en un
--     modo dedicado del CRM ("persona"), visible SÓLO para super_admin (RLS
--     conservadora: la identidad no se expone a brokers mientras el modelo no
--     esté decidido).
--   · Backfill 1:1 (una persona por lead vivo y por propietario vivo). Los 2
--     cruces medidos el 14/12 NO se fusionan solos (regla del dueño: nunca hay
--     vinculación automática silenciosa): la ficha de persona los propone vía
--     persona_links y un humano confirma o descarta.
--   · La ingesta NO se rewiró (P2 diferida hasta la decisión): durante el trial
--     los leads/owners nuevos nacen en sus tablas con persona_id NULL. El
--     backfill es IDEMPOTENTE y puede re-correrse cuando se quiera.
--   · La captura del prerrequisito (email + DNI/CUIT obligatorios en el alta de
--     propietario) vive en admin.html/admin-propietarios.js, no acá.
-- ============================================

CREATE TABLE IF NOT EXISTS public.personas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text,
  email text,
  phone text,
  whatsapp text,
  dni_cuit text,
  preferred_contact text,
  notes text,
  -- Puente del backfill 1:1 ('lead:<uuid>' / 'owner:<uuid>'): queda como
  -- procedencia del registro (de dónde nació la persona). Única por origen.
  origin_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

COMMENT ON TABLE public.personas IS 'Idea 2 (trial 27/12/2026): identidad madre por persona (registro único). Las ramas (leads/owners) cuelgan de ella por persona_id; la Idea 1 (crm_personas + persona_links) sigue viva en paralelo. Sólo super_admin lee/escribe (RLS): el trial no expone identidades a brokers.';

CREATE UNIQUE INDEX IF NOT EXISTS personas_origin_ref_idx ON public.personas (origin_ref) WHERE origin_ref IS NOT NULL;

-- FKs nullable: las ramas NO se repuntan (las 23 FK existentes siguen donde
-- están). persona_id NULL = persona todavía no backfillean/linkeada (ingesta
-- nueva durante el trial).
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS persona_id uuid REFERENCES public.personas(id);
ALTER TABLE public.owners ADD COLUMN IF NOT EXISTS persona_id uuid REFERENCES public.personas(id);
CREATE INDEX IF NOT EXISTS leads_persona_id_idx ON public.leads (persona_id);
CREATE INDEX IF NOT EXISTS owners_persona_id_idx ON public.owners (persona_id);

ALTER TABLE public.personas ENABLE ROW LEVEL SECURITY;

-- RLS conservadora: sólo super_admin (el trial lo decide el dueño; un broker
-- NUNCA ve identidades madre mientras el modelo no esté aprobado).
DROP POLICY IF EXISTS personas_select ON public.personas;
CREATE POLICY personas_select ON public.personas
  FOR SELECT TO authenticated
  USING (public.is_super_admin((select auth.uid())));

DROP POLICY IF EXISTS personas_insert ON public.personas;
CREATE POLICY personas_insert ON public.personas
  FOR INSERT TO authenticated
  WITH CHECK (public.is_super_admin((select auth.uid())));

DROP POLICY IF EXISTS personas_update ON public.personas;
CREATE POLICY personas_update ON public.personas
  FOR UPDATE TO authenticated
  USING (public.is_super_admin((select auth.uid())))
  WITH CHECK (public.is_super_admin((select auth.uid())));

REVOKE ALL ON public.personas FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.personas TO authenticated;
GRANT ALL ON public.personas TO service_role;

DROP TRIGGER IF EXISTS personas_updated_at ON public.personas;
CREATE TRIGGER personas_updated_at
  BEFORE UPDATE ON public.personas
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- Vista resumen para la lista/ficha. WITH (security_invoker = true): la RLS de
-- personas (super_admin) y la de cada rama aplican tal cual (patrón obligatorio
-- de la Idea 1: sin eso la vista correría como postgres y filtraría fichas).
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
  (SELECT string_agg(DISTINCT l.stage::text, ',') FROM public.leads l WHERE l.persona_id = p.id AND l.deleted_at IS NULL) AS lead_stages
FROM public.personas p
WHERE p.deleted_at IS NULL;

COMMENT ON VIEW public.personas_resumen IS 'Idea 2 (trial): lista de personas con conteo por rol y etapas de sus leads. WITH (security_invoker=true): hereda la RLS de personas (super_admin) y de las ramas.';

REVOKE ALL ON public.personas_resumen FROM PUBLIC, anon;
GRANT SELECT ON public.personas_resumen TO authenticated, service_role;

-- Backfill 1:1 IDEMPOTENTE (puede re-correrse: leads/owners creados después del
-- trial, o fichas completadas). Vivos únicamente; los borrados no se tocan.
INSERT INTO public.personas (full_name, phone, whatsapp, email, dni_cuit, origin_ref)
SELECT l.full_name, l.phone, l.whatsapp, l.email, NULL, 'lead:' || l.id::text
FROM public.leads l
WHERE l.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM public.personas p WHERE p.origin_ref = 'lead:' || l.id::text);

INSERT INTO public.personas (full_name, phone, whatsapp, email, dni_cuit, origin_ref)
SELECT o.full_name, o.phone, NULL, o.email, o.dni_cuit, 'owner:' || o.id::text
FROM public.owners o
WHERE o.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM public.personas p WHERE p.origin_ref = 'owner:' || o.id::text);

UPDATE public.leads l SET persona_id = p.id
FROM public.personas p
WHERE p.origin_ref = 'lead:' || l.id::text AND l.persona_id IS NULL;

UPDATE public.owners o SET persona_id = p.id
FROM public.personas p
WHERE p.origin_ref = 'owner:' || o.id::text AND o.persona_id IS NULL;