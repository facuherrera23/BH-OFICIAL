-- ============================================================
-- 20261209000006 — Recalibrar la alarma de tamaño de base al plan Pro
-- ============================================================
-- Qué pasa: la alarma `db_size` quedó con los umbrales del plan FREE
--   (aviso 400 MB / crítico 460 MB sobre una cuota de DB de 500 MB). El
--   proyecto está en plan PRO desde hace meses (verificado el 09/12/2026:
--   get_organization → plan: "pro") y la base ya ocupa ~838 MB → la alarma
--   crítica quedó ABIERTA desde el 07/12/2026 como falso positivo (el plan
--   free no aplica: el disco de Pro es de 8 GB con autoescalado).
--
-- Cifras oficiales (supabase.com/pricing + docs/guides/platform/database-size,
-- verificadas el 09/12/2026):
--   · Pro: 8 GB de disco por proyecto (después $0.125/GB), con autoescalado
--     al 90 % de uso (+50 %) y modo read-only al 95 % del disco.
--   · Pro: 20 GB/ciclo de Log Ingestion incluidos (NO 5 GB — el dato del
--     README/AGENTS quedó viejo).
--   · Free: 500 MB de cuota de DB + disco FIJO de 2 GB (sin autoescalado).
--
-- Umbrales nuevos (sobre el disco de 8 GB):
--   · aviso   5.000 MB (62 % del disco) → revisar crecimiento y purgas
--   · crítico 6.500 MB (81 % del disco) → por debajo del 90 % de autoescalado
--     (7.373 MB) y del 95 % de read-only (7.782 MB): todavía hay margen para
--     purgar, archivar y hacer VACUUM FULL sin quedarse sin base.
--
-- Regla dura: nada destructivo — sólo la definición de la función.
-- ============================================================

CREATE OR REPLACE FUNCTION public.bh_check_db_size(
  p_warn_mb numeric DEFAULT 5000,
  p_crit_mb numeric DEFAULT 6500
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_mb            numeric;
  v_open_alert    integer := 0;
  v_created       integer := 0;
  v_resolved      integer := 0;
  v_severity      text;
BEGIN
  SELECT round(pg_database_size('postgres') / 1024.0 / 1024, 1) INTO v_mb;

  IF v_mb IS NULL THEN
    RETURN jsonb_build_object('error', 'no pg_database_size');
  END IF;

  SELECT count(*) INTO v_open_alert
  FROM public.supervision_alerts
  WHERE alert_type = 'db_size' AND status IN ('open', 'assigned', 'investigating', 'acknowledged');

  IF v_mb >= p_crit_mb THEN
    v_severity := 'critical';
  ELSIF v_mb >= p_warn_mb THEN
    v_severity := 'high';
  END IF;

  IF v_severity IS NOT NULL THEN
    IF v_open_alert = 0 THEN
      INSERT INTO public.supervision_alerts
        (module, severity, alert_type, title, description, evidence, status)
      VALUES (
        'supervision',
        v_severity,
        'db_size',
        'Tamaño de base cerca del límite del plan',
        format('La base ocupa %s MB (umbral aviso %s MB, crítico %s MB). Plan Pro: 8 GB de disco por proyecto con autoescalado automático al 90%% de uso; al 95%% del disco Supabase pone la base en modo read-only. Acción: ejecutar las purgas de retención + el VACUUM FULL semanal (bh-vacuum-full-weekly) y revisar el crecimiento de auditoría.',
               v_mb, p_warn_mb, p_crit_mb),
        jsonb_build_object('mb', v_mb, 'warn_mb', p_warn_mb, 'crit_mb', p_crit_mb,
                           'plan', 'pro', 'limite_disco_mb', 8192,
                           'autoscaling_90_mb', 7372.8, 'readonly_95_mb', 7782.4,
                           'recalibrado', '2026-12-09'),
        'open'
      );
      v_created := 1;
    END IF;
  ELSE
    UPDATE public.supervision_alerts
       SET status = 'resolved', resolved_at = now()
     WHERE alert_type = 'db_size' AND status IN ('open', 'assigned', 'investigating', 'acknowledged');
    IF FOUND THEN
      v_resolved := 1;
    END IF;
  END IF;

  RETURN jsonb_build_object('mb', v_mb, 'warn_mb', p_warn_mb, 'crit_mb', p_crit_mb,
                            'alerta_creada', v_created, 'alerta_resuelta', v_resolved);
END $fn$;

REVOKE ALL ON FUNCTION public.bh_check_db_size(numeric, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bh_check_db_size(numeric, numeric) TO service_role;
