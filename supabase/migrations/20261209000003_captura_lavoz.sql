-- ============================================
-- 20261209000003 — Estado de captación de La Voz (canal sin API)
-- ============================================
-- MOTIVO (blindaje de captación, 09/12/2026): el panel "Estado de captación"
-- muestra ML, RELA y Web. La Voz NO aparecía, y como no aparece, el dueño
-- no tiene forma de saber si ese canal está vivo o muerto.
--
-- La diferencia con los demás: LA VOZ NO TIENE API. Los avisos se publican
-- a mano (script `lavoz-publisher.mjs` con perfil de navegador) y las
-- consultas llegan por WhatsApp o email, FUERA del CRM. Los leads se cargan
-- a mano con `source='lavoz'`.
--
-- Por eso NO hay heartbeat ni barrido posible para este canal: la defense
-- es la VISIBILIDAD (que el panel diga explícitamente "carga manual") y el
-- contraste de los leads cargados a mano.
--
-- Por qué NO se edita una migración ya aplicada: esto va en archivo nuevo.
-- ============================================

-- ------------------------------------------------------------
-- 1. RPC del estado de La Voz
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bh_captacion_lavoz()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_publicados  integer := 0;
  v_vencidos    integer := 0;
  v_con_error   integer := 0;
  v_leads_7d    integer := 0;
  v_leads_30d   integer := 0;
  v_ultimo_lead timestamptz;
BEGIN
  SELECT count(*) FILTER (WHERE status = 'published'),
         count(*) FILTER (WHERE status = 'expired'),
         count(*) FILTER (WHERE status = 'failed')
  INTO v_publicados, v_vencidos, v_con_error
  FROM public.lavoz_listings;

  SELECT count(*) FILTER (WHERE created_at > now() - interval '7 days'),
         count(*) FILTER (WHERE created_at > now() - interval '30 days'),
         max(created_at)
  INTO v_leads_7d, v_leads_30d, v_ultimo_lead
  FROM public.leads
  WHERE source = 'lavoz' AND deleted_at IS NULL;

  RETURN jsonb_build_object(
    'canal', 'lavoz',
    /* 'carga_manual' NO es un estado bueno ni malo: es la nature del canal.
       El panel lo muestra como informativo (no como alarma). */
    'estado', 'carga_manual',
    'aviso', 'La Voz no tiene API: los avisos se publican a mano y las consultas llegan por WhatsApp o email, fuera del CRM. Los leads se cargan a mano con origen "lavoz".',
    'avisos_publicados', v_publicados,
    'avisos_vencidos', v_vencidos,
    'avisos_con_error', v_con_error,
    'leads_7d', v_leads_7d,
    'leads_30d', v_leads_30d,
    'ultimo_lead', v_ultimo_lead,
    'silencio_dias', CASE WHEN v_ultimo_lead IS NULL THEN NULL
                          ELSE GREATEST(floor(extract(epoch FROM (now() - v_ultimo_lead)) / 86400)::integer, 0) END
  );
END
$fn$;

-- ------------------------------------------------------------
-- 2. Permisos: lectura (el panel) → authenticated + service_role
-- ------------------------------------------------------------
REVOKE ALL ON FUNCTION public.bh_captacion_lavoz() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bh_captacion_lavoz() TO authenticated, service_role;
