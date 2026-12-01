-- ============================================================
-- RLS de visitas: el agente asignado al lead también las ve y las gestiona
-- (2026-12-01, parte de "la lógica de encuestas y visitas perfecta")
--
-- El hueco: el traspaso de lead ("Pasar a otro agente") mueve el lead y sus
-- tareas abiertas, pero NO las visitas (quedan con el agent_id/created_by del
-- agente anterior). Con la policy anterior, el agente que RECIBÍA el lead no
-- veía esas visitas → la solapa Visitas quedaba vacía, el botón "Encuesta"
-- no aparecía y el funnel lo bloqueaba con "sin visita completada" aunque la
-- visita existiera. El candado de encuestas (20261201000003) se volvía en
-- contra del flujo legítimo justo en el escenario del handoff.
--
-- Ahora: el agente ASIGNADO AL LEAD ve las visitas de ese lead (SELECT) y
-- puede gestionarlas (UPDATE — cerrar "Fui", reprogramar). El histórico no se
-- re-atribuye: las filas conservan su agent_id/created_by original.
-- DELETE sigue siendo super_admin-only. INSERT no cambia (created_by = uno).
--
-- Verificación post-migración: las 4 policies de visits quedan TO
-- authenticated; las tablas referenciadas (profiles, agents, leads) no
-- referencian visits en sus policies → sin recursión.
-- ============================================================

DROP POLICY IF EXISTS visits_select ON public.visits;
CREATE POLICY visits_select ON public.visits
  FOR SELECT TO authenticated
  USING (
    (EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid()) AND p.role = 'super_admin'
    ))
    OR created_by = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.agents a
      WHERE a.id = visits.agent_id AND a.profile_id = (SELECT auth.uid())
    )
    -- NUEVO (1/12): el agente asignado al lead ve las visitas de ese lead.
    OR EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.id = visits.lead_id
        AND l.assigned_to = (SELECT a2.id FROM public.agents a2 WHERE a2.profile_id = (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS visits_update ON public.visits;
CREATE POLICY visits_update ON public.visits
  FOR UPDATE TO authenticated
  USING (
    (EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid()) AND p.role = 'super_admin'
    ))
    OR created_by = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.agents a
      WHERE a.id = visits.agent_id AND a.profile_id = (SELECT auth.uid())
    )
    OR EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.id = visits.lead_id
        AND l.assigned_to = (SELECT a2.id FROM public.agents a2 WHERE a2.profile_id = (SELECT auth.uid()))
    )
  )
  WITH CHECK (
    (EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid()) AND p.role = 'super_admin'
    ))
    OR created_by = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.agents a
      WHERE a.id = visits.agent_id AND a.profile_id = (SELECT auth.uid())
    )
    OR EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.id = visits.lead_id
        AND l.assigned_to = (SELECT a2.id FROM public.agents a2 WHERE a2.profile_id = (SELECT auth.uid()))
    )
  );
