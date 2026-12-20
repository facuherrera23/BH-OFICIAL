-- ============================================
-- 20261220000004 — property_co_owners: hardening de policies + índice FK (L3)
-- ============================================
-- MOTIVO (auditoría 20/12/2026, L3): la tabla puente de copropietarios
-- (20261218000001) tenía tres detalles de RLS/índices que el advisor de
-- Supabase marca y que conviene corregir ya (la tabla arranca en 0 filas,
-- así que no hay datos en juego):
--
--   1. auth_rls_initplan: las policies llamaban auth.uid() a secas → se
--      evalúa por fila. Se envuelve en (select auth.uid()) para que se
--      resuelva una vez por statement (InitPlan).
--   2. multiple_permissive_policies: `property_co_owners_write` era FOR ALL,
--      así que una query SELECT casaba con DOS policies permissivas (la de
--      SELECT y la de escritura) → el planner las OR y evalúa de más. Se
--      SEPARA el FOR ALL en INSERT / UPDATE / DELETE: el SELECT queda solo
--      con property_co_owners_select. La semántica se conserva EXACTA:
--      super_admin o broker activo escriben; los agentes solo leen (la
--      policy de select es la única que incluye al agente de la propiedad).
--   3. unindexed_foreign_keys: created_by (FK a auth.users) no tenía índice.
--
-- Aditiva/segura: no cambia columnas ni datos. Las policies nuevas son
-- re-creaciones (DROP + CREATE) dentro de la misma transacción → no hay
-- ventana sin policy.
-- ============================================

-- 1+2. Lectura (misma semántica, auth.uid() envuelto)
DROP POLICY IF EXISTS property_co_owners_select ON public.property_co_owners;
CREATE POLICY property_co_owners_select ON public.property_co_owners
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin((select auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.profiles pr
       WHERE pr.id = (select auth.uid())
         AND pr.role = 'broker'::public.user_role
         AND pr.is_active IS DISTINCT FROM false
    )
    OR EXISTS (
      SELECT 1
        FROM public.properties p
       WHERE p.id = property_co_owners.property_id
         AND p.agent_id = (SELECT a.id FROM public.agents a WHERE a.profile_id = (select auth.uid()) LIMIT 1)
    )
  );

-- 2. Escritura: el FOR ALL se parte en los tres comandos (misma qual que la
--    policy original: super_admin o broker activo; los agentes NO escriben).
DROP POLICY IF EXISTS property_co_owners_write ON public.property_co_owners;

CREATE POLICY property_co_owners_insert ON public.property_co_owners
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_super_admin((select auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.profiles pr
       WHERE pr.id = (select auth.uid())
         AND pr.role = 'broker'::public.user_role
         AND pr.is_active IS DISTINCT FROM false
    )
  );

CREATE POLICY property_co_owners_update ON public.property_co_owners
  FOR UPDATE TO authenticated
  USING (
    public.is_super_admin((select auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.profiles pr
       WHERE pr.id = (select auth.uid())
         AND pr.role = 'broker'::public.user_role
         AND pr.is_active IS DISTINCT FROM false
    )
  )
  WITH CHECK (
    public.is_super_admin((select auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.profiles pr
       WHERE pr.id = (select auth.uid())
         AND pr.role = 'broker'::public.user_role
         AND pr.is_active IS DISTINCT FROM false
    )
  );

CREATE POLICY property_co_owners_delete ON public.property_co_owners
  FOR DELETE TO authenticated
  USING (
    public.is_super_admin((select auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.profiles pr
       WHERE pr.id = (select auth.uid())
         AND pr.role = 'broker'::public.user_role
         AND pr.is_active IS DISTINCT FROM false
    )
  );

-- 3. Índice del FK created_by (advisor unindexed_foreign_keys).
CREATE INDEX IF NOT EXISTS property_co_owners_created_by_idx
  ON public.property_co_owners (created_by);