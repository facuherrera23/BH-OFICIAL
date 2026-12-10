-- 20261209000007 — Visitas: "No fui" (no_show) también revierte la etapa del lead.
--
-- PROBLEMA (2026-12-09, pedido del empleador: "lo de visita en CRM, hay una cosa
-- que no entiendo bien el funcionamiento"):
--   El trigger `trg_visits_lead_cancel_revert` sólo revertía el lead cuando la
--   visita pasaba a 'cancelada'. Si el cliente NO venía ('no_show' — el botón
--   "No fui" del CRM y de la Agenda), el lead se quedaba en 'visita_agendada'
--   PARA SIEMPRE, aunque la visita ya no existiera como pendiente. Caso real:
--   Olga Sosa Ponssa (RELA, 24/11) quedó en 'visita_agendada' con su visita en
--   'no_show' del 26/11 → 13 días con el panel mintiendo.
--
-- FIX:
--   1) `trg_visits_lead_cancel_revert` ahora revierte con 'cancelada' Y 'no_show'.
--   2) `count_pending_visits_for_lead` cuenta también 'en_curso' (una visita en
--      curso SIGUE siendo una visita viva: si se cancela otra, el lead no debe
--      volver a 'contactado').
--   3) Reconciliación del dato histórico: los leads en 'visita_agendada' sin
--      ninguna visita viva se reparan (con 'completada' → 'visita_realizada',
--      si no → 'contactado'), con traza en audit_log.
--
-- REGLA (documentada en README/AGENTS):
--   - 'no_show' y 'cancelada' son cierres NEGATIVOS → el lead vuelve a 'contactado'.
--   - 'completada' → 'visita_realizada' (nunca a 'negociacion': eso es a mano).
--   - 'negociacion' / 'cerrado_*' NUNCA se tocan al cerrar una visita.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) count_pending_visits_for_lead: 'en_curso' también es una visita viva
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.count_pending_visits_for_lead(p_lead_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
  SELECT count(*)::integer
  FROM public.visits
  WHERE lead_id = p_lead_id
    AND deleted_at IS NULL
    AND status IN ('pendiente', 'confirmada', 'en_curso');
$fn$;

COMMENT ON FUNCTION public.count_pending_visits_for_lead(uuid) IS
  'Visitas VIVAS del lead (pendiente/confirmada/en_curso). en_curso cuenta: una visita en curso sigue viva y no debe disparar la reversa a contactado.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) La reversa también dispara con 'no_show'
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.trg_visits_lead_cancel_revert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  -- Visita cerrada sin que el cliente venga ('no_show') o cancelada → el lead
  -- vuelve a 'contactado' SI no le quedan visitas vivas.
  -- (2026-12-09: antes sólo miraba 'cancelada' ⇒ el lead quedaba en
  --  'visita_agendada' para siempre tras un "No fui".)
  IF NEW.status IN ('cancelada', 'no_show')
     AND OLD.status IS DISTINCT FROM NEW.status
     AND NEW.lead_id IS NOT NULL
     AND NEW.deleted_at IS NULL
  THEN
    IF public.count_pending_visits_for_lead(NEW.lead_id) = 0 THEN
      UPDATE public.leads
         SET stage = 'contactado',
             updated_at = now()
       WHERE id = NEW.lead_id
         AND stage = 'visita_agendada';
    END IF;
  END IF;
  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.trg_visits_lead_cancel_revert() IS
  'Visita cancelada O no_show sin visitas vivas → el lead vuelve a contactado (nunca se pisa negociacion/cerrado_*).';

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) Reconciliación del dato histórico (idempotente, con traza)
-- ─────────────────────────────────────────────────────────────────────────────
DO $do$
DECLARE
  v_row record;
  v_new_stage public.lead_stage;
  v_total integer := 0;
BEGIN
  FOR v_row IN
    SELECT l.id,
           l.full_name,
           l.stage AS stage_previo,
           CASE
             WHEN EXISTS (
               SELECT 1 FROM public.visits v
                WHERE v.lead_id = l.id
                  AND v.deleted_at IS NULL
                  AND v.status = 'completada'
             ) THEN 'visita_realizada'::public.lead_stage
             ELSE 'contactado'::public.lead_stage
           END AS stage_nuevo
      FROM public.leads l
     WHERE l.stage = 'visita_agendada'
       AND l.deleted_at IS NULL
       AND NOT EXISTS (
             SELECT 1 FROM public.visits v
              WHERE v.lead_id = l.id
                AND v.deleted_at IS NULL
                AND v.status IN ('pendiente', 'confirmada', 'en_curso')
       )
  LOOP
    IF v_row.stage_nuevo <> v_row.stage_previo THEN
      UPDATE public.leads
         SET stage = v_row.stage_nuevo,
             updated_at = now()
       WHERE id = v_row.id
         AND stage = 'visita_agendada';

      INSERT INTO public.audit_log
        (action, module, table_name, record_id, metadata, status, created_at)
      VALUES
        ('visita_stage_revert',
         'crm',
         'leads',
         v_row.id,
         jsonb_build_object(
           'stage_previo', v_row.stage_previo,
           'stage_nuevo',  v_row.stage_nuevo,
           'motivo', 'reconciliacion_visitas: lead en visita_agendada sin visitas vivas'
         ),
         'success',
         now());

      v_total := v_total + 1;
    END IF;
  END LOOP;

  IF v_total > 0 THEN
    RAISE NOTICE 'visitas: % leads reconciliados (visita_agendada sin visita viva)', v_total;
  END IF;
END;
$do$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) Permisos (regla del proyecto: función nueva ⇒ search_path + grants)
-- ─────────────────────────────────────────────────────────────────────────────
-- count_pending_visits_for_lead: la usa el trigger (chain) + el panel.
REVOKE ALL ON FUNCTION public.count_pending_visits_for_lead(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_pending_visits_for_lead(uuid) TO authenticated, service_role;

-- El trigger lo invoca el UPDATE del broker (authenticated) ⇒ necesita EXECUTE.
REVOKE ALL ON FUNCTION public.trg_visits_lead_cancel_revert() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trg_visits_lead_cancel_revert() TO authenticated, service_role;
