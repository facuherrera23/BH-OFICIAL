-- ============================================================
-- Toda visita NACE agendada (2026-12-01, pedido del dueño)
--
-- "Que no sea posible mandar encuestas si no se agendó una visita con
-- anterioridad, así tiene sentido todo el sistema."
--
-- La secuencia completa queda impuesta de punta a punta:
--   visita nace AGENDADA (pendiente/confirmada)
--     → se completa ("Fui" / check-out → 'completada')
--       → recién ahí la encuesta (trigger 20261201000003).
--
-- El hueco que cerraba esto: el formulario de la Agenda permitía crear la
-- visita DIRECTAMENTE como 'completada' (nunca se agendó de verdad) y así
-- saltarse el candado de encuestas. Ahora un INSERT que nazca con otro
-- estado se rechaza. 'confirmada' queda permitido al nacer (cliente que ya
-- confirmó por fuera antes de que el agente la cargue).
--
-- La UI además oculta el select de estado en el alta (admin-agenda.js) y el
-- submit fuerza 'pendiente'. SECURITY DEFINER: la regla es de integridad.
-- ============================================================

CREATE OR REPLACE FUNCTION public.visits_require_scheduled_birth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  IF NEW.status IS NULL OR NEW.status NOT IN ('pendiente', 'confirmada') THEN
    RAISE EXCEPTION 'Una visita nace agendada (pendiente o confirmada). El estado "%" se alcanza después, editando la visita',
      COALESCE(NEW.status::text, 'NULL')
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_visits_scheduled_birth ON public.visits;
CREATE TRIGGER trg_visits_scheduled_birth
  BEFORE INSERT ON public.visits
  FOR EACH ROW EXECUTE FUNCTION public.visits_require_scheduled_birth();

-- Convención del repo para funciones nuevas: sin EXECUTE público.
REVOKE ALL ON FUNCTION public.visits_require_scheduled_birth() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.visits_require_scheduled_birth() TO service_role;
