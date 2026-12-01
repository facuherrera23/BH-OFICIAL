-- ============================================================
-- Encuestas de visita: requieren visita COMPLETADA (2026-12-01)
--
-- Pedido del dueño: se podían mandar encuestas de propiedades que el
-- cliente nunca visitó ("¿cómo vas a responder una encuesta de algo que
-- no viste?"). La regla dura vive en la base (BEFORE INSERT): sin una
-- visita con status='completada' para el mismo (lead, propiedad), el
-- INSERT se rechaza. La UI además oculta el botón (admin-crm.js) y el
-- funnel valida antes de abrir WhatsApp.
--
-- SECURITY DEFINER a propósito: la regla es de INTEGRIDAD, no de
-- visibilidad — un agente distinto al dueño de la visita (o un lead
-- traspasado) igual debe poder enviar si la visita existe.
--
-- NOTA: NO toca encuestas existentes (sólo INSERTs nuevos). Hay 10
-- encuestas activas sin visita completada creadas antes de esta regla —
-- quedan visibles; su limpieza es decisión aparte del dueño (con copia).
-- ============================================================

CREATE OR REPLACE FUNCTION public.visit_surveys_require_completed_visit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.visits v
    WHERE v.lead_id = NEW.lead_id
      AND v.property_id = NEW.property_id
      AND v.status = 'completada'
      AND v.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'La encuesta requiere una visita completada de esta propiedad para este lead'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_visit_surveys_completed_visit ON public.visit_surveys;
CREATE TRIGGER trg_visit_surveys_completed_visit
  BEFORE INSERT ON public.visit_surveys
  FOR EACH ROW EXECUTE FUNCTION public.visit_surveys_require_completed_visit();

-- Convención del repo para funciones nuevas: sin EXECUTE público (el trigger
-- se dispara sin chequear EXECUTE; los grants quedan solo para service_role).
REVOKE ALL ON FUNCTION public.visit_surveys_require_completed_visit() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.visit_surveys_require_completed_visit() TO service_role;
