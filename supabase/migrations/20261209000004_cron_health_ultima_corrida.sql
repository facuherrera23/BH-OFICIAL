-- ============================================
-- 20261209000004 — Guardián de crons: la auto-resolución ignoraba las corridas EN VUELO
-- ============================================
-- MOTIVO (hallazgo del 09/12/2026, al verificar el blindaje de captación):
--   La alarma `cron_failed` de `bh_check_cron_health()` NO se auto-resolvía
--   para los jobs que corren seguido (ml-sync-every-5-min, */5, y
--   zernio-sync-every-2-min, */2): quedaban ABIERTAS desde el 04/12 aunque
--   ambos jobsENCADENAN "succeeded" todas las noches.
--
-- CAUSA RAÍZ (medida contra producción):
--   El auto-resolve hace:
--       SELECT r.status FROM cron.job_run_details r
--        WHERE r.jobid = v_jobid
--        ORDER BY r.start_time DESC
--        LIMIT 1;
--
--   En `cron.job_run_details`, la fila de una corrida EN VUELO tiene
--   `start_time = NULL` y `status = 'connecting'`. Y en Postgres, un
--   `ORDER BY ... DESC` pone los NULLs PRIMERO (NULLS FIRST es el default
--   para DESC). O sea: la fila en vuelo ganaba SIEMPRE el LIMIT 1 → la
--   "última corrida" que el guardián veía era `connecting`, nunca
--   `succeeded` → la alerta jamás se cerraba.
--
--   Con un job cada 5 minutos, la probabilidad de que haya una corrida en
--   vuelo cuando corre el guardián (cada 15 min) es altísima ⇒ las alertas
--   de los jobs rápidos quedaban pegadas para siempre.
--
-- POR QUÉ IMPORTA (no es cosmético):
--   · `ml-sync-every-5-min` es el sync de publicaciones de Mercado Libre.
--   · Una alarma que nunca se cierra ENSEÑA AL DUEÑO A IGNORAR LAS ALERTAS:
--     es EXACTAMENTE el motivo por el que la alarma de captación de 48 h
--     terminó ignorada (y por el que ahora hay reconciliación y no sólo
--     silencio). Un panel con rojas que nunca se van es un panel que nadie
--     mira.
--
-- EL FIX (1 línea, quirúrgico):
--   `ORDER BY r.start_time DESC NULLS LAST` → la última corrida COMPLETA
--   (la que tiene start_time) es la que manda. Una corrida en vuelo no
--   puede tapar el resultado de la anterior.
--
-- POR QUÉ UNA MIGRACIÓN NUEVA: una migración ya aplicada NO se edita
--   (regla del proyecto). El cuerpo de la función se re-declara completo
--   porque `CREATE OR REPLACE` lo necesita.
--
-- REGLA DURA: solo lectura de cron.job; la única escritura es la alerta.
--   SECURITY DEFINER con search_path='' y objetos calificados. Se conservan
--   los permisos: sólo service_role (+ postgres por ser owner).
-- ============================================

CREATE OR REPLACE FUNCTION public.bh_check_cron_health(p_ventana_minutos integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_ventana      integer := LEAST(GREATEST(COALESCE(p_ventana_minutos, 30), 5), 1440);
  v_job          record;
  v_abierta      record;
  v_abiertas     integer := 0;
  v_jobid        bigint;
  v_ultimo       text;
  v_n            integer := 0;
  v_creadas      integer := 0;
  v_resueltas    integer := 0;
  v_detectados   jsonb := '[]'::jsonb;
BEGIN
  -- Dos corridas simultáneas no deben abrir la misma alerta dos veces.
  PERFORM pg_advisory_xact_lock(hashtext('bh_check_cron_health'));

  -- ---------- 1) Fallos recientes → abrir/actualizar alerta por job ----------
  FOR v_job IN
    SELECT j.jobid,
           j.jobname,
           count(*) FILTER (WHERE r.status = 'failed')::integer AS fallos,
           max(r.start_time) FILTER (WHERE r.status = 'failed') AS ultimo_fallo,
           (array_agg(r.return_message ORDER BY r.start_time DESC)
              FILTER (WHERE r.status = 'failed'))[1] AS mensaje
      FROM cron.job j
      JOIN cron.job_run_details r ON r.jobid = j.jobid
     WHERE j.active
       AND r.start_time >= now() - (v_ventana || ' minutes')::interval
     GROUP BY j.jobid, j.jobname
    HAVING count(*) FILTER (WHERE r.status = 'failed') > 0
  LOOP
    SELECT count(*) INTO v_abiertas
      FROM public.supervision_alerts
     WHERE alert_type = 'cron_failed'
       AND status IN ('open', 'assigned', 'investigating', 'acknowledged')
       AND evidence ->> 'jobname' = v_job.jobname;

    IF v_abiertas = 0 THEN
      INSERT INTO public.supervision_alerts
        (module, severity, alert_type, title, description, evidence, status)
      VALUES (
        'supervision',
        'high',
        'cron_failed',
        format('Cron fallando: %s', v_job.jobname),
        format('El job %s falló %s vez/veces en los últimos %s min. Último error: %s. Revisá cron.job_run_details y no asumas que "1 row" de pg_cron significa que funcionó.',
               v_job.jobname, v_job.fallos, v_ventana,
               left(COALESCE(v_job.mensaje, 'sin mensaje'), 300)),
        jsonb_build_object(
          'jobid', v_job.jobid,
          'jobname', v_job.jobname,
          'fallos_ventana', v_job.fallos,
          'ultimo_fallo', v_job.ultimo_fallo,
          'mensaje', left(COALESCE(v_job.mensaje, ''), 500),
          'ventana_minutos', v_ventana
        ),
        'open'
      );
      v_creadas := v_creadas + 1;
    ELSE
      -- Misma alerta, dato fresco (no se abre una nueva por cada fallo).
      UPDATE public.supervision_alerts
         SET evidence = COALESCE(evidence, '{}'::jsonb) || jsonb_build_object(
               'fallos_ventana', v_job.fallos,
               'ultimo_fallo', v_job.ultimo_fallo,
               'mensaje', left(COALESCE(v_job.mensaje, ''), 500),
               'actualizado_at', now()
             ),
             description = format('El job %s sigue fallando: %s vez/veces en los últimos %s min. Último error: %s.',
               v_job.jobname, v_job.fallos, v_ventana,
               left(COALESCE(v_job.mensaje, 'sin mensaje'), 300))
       WHERE alert_type = 'cron_failed'
         AND status IN ('open', 'assigned', 'investigating', 'acknowledged')
         AND evidence ->> 'jobname' = v_job.jobname;
    END IF;

    v_detectados := v_detectados || jsonb_array_elements(
      jsonb_build_array(
        jsonb_build_object('jobname', v_job.jobname, 'fallos', v_job.fallos)
      )
    );
  END LOOP;

  -- ---------- 2) Job que volvió a OK → cerrar su alerta ----------
  FOR v_abierta IN
    SELECT id, evidence ->> 'jobname' AS jobname
      FROM public.supervision_alerts
     WHERE alert_type = 'cron_failed'
       AND status IN ('open', 'assigned', 'investigating', 'acknowledged')
  LOOP
    SELECT j.jobid INTO v_jobid
      FROM cron.job j
     WHERE j.jobname = v_abierta.jobname
       AND j.active
     LIMIT 1;

    IF v_jobid IS NOT NULL THEN
      /* ⚠️ EL FIX (09/12/2026): `NULLS LAST`.
         La fila de una corrida EN VUELO tiene start_time = NULL y status =
         'connecting'. Con `ORDER BY ... DESC` (NULLS FIRST por defecto) esa
         fila ganaba el LIMIT 1 y la alerta NUNCA se auto-resolvía para los
         jobs que corren seguido. Ahora manda la última corrida COMPLETA. */
      SELECT r.status INTO v_ultimo
        FROM cron.job_run_details r
       WHERE r.jobid = v_jobid
         AND r.start_time IS NOT NULL
       ORDER BY r.start_time DESC NULLS LAST
       LIMIT 1;

      IF v_ultimo = 'succeeded' THEN
        UPDATE public.supervision_alerts
           SET status = 'resolved',
               resolved_at = now(),
               notes = COALESCE(notes || ' | ', '') || 'Auto-resuelto: el cron volvió a succeeded.'
         WHERE id = v_abierta.id
           AND status IN ('open', 'assigned', 'investigating', 'acknowledged');
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_resueltas := v_resueltas + v_n;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ventana_minutos', v_ventana,
    'jobs_con_fallos', jsonb_array_length(v_detectados),
    'alertas_creadas', v_creadas,
    'alertas_resueltas', v_resueltas,
    'detalle', v_detectados
  );
END
$fn$;

-- ------------------------------------------------------------
-- Permisos (idénticos a los de la creación; `CREATE OR REPLACE`
-- conserva el owner, pero se repiten por si el ACL se perdió)
-- ------------------------------------------------------------
REVOKE ALL ON FUNCTION public.bh_check_cron_health(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bh_check_cron_health(integer) TO service_role;
