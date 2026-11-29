-- ============================================
-- 20261129000005 — Retención de baselines + índices de FK (29/11/2026)
-- ============================================
-- Auditoría de cierre: los advisors de performance seguían con 4 FKs sin
-- índice (INFO) y `supervision_baselines` había crecido a 266.245 filas /
-- 101 MB (~2.800 filas y ~1 MB por día): `calculate_supervision_baselines()`
-- inserta una fila por configuración/hora con `baseline_start` móvil, así que
-- el ON CONFLICT nunca reutiliza las filas viejas. La detección de anomalías
-- sólo lee la última baseline (`ORDER BY baseline_end DESC LIMIT 1`) y el
-- panel no consume el histórico, pero las filas antiguas se acumulaban.
--
-- REGLA DURA: NADA SE BORRA SIN COPIA. `bh_archive_supervision_baselines()`
-- copia cada lote a `supervision_baselines_archive` ANTES de borrarlo de la
-- tabla operativa. Las baselines referenciadas por `supervision_anomalies`
-- se conservan (si se borraran, el FK ON DELETE SET NULL rompería la traza
-- forense de la anomalía).
--
-- Estado real medido antes de esta migración (sólo lectura):
--   • 182.053 filas con baseline_end < 30 días y sin anomalía que las refiera.
--   • 5.386 filas viejas referenciadas → se conservan.
--   • Cron de retención: 15 4 * * * (01:15 ART), sin solape con los existentes.
-- ============================================

-- ------------------------------------------------------------
-- 1. Índices de las 4 FKs que el advisor marcó sin cobertura
-- ------------------------------------------------------------
-- Tablas chicas (crm_envios 6 filas, liquidaciones 8), pero el costo de
-- escritura es despreciable y el advisor queda en 0 unindexed_foreign_keys.
CREATE INDEX IF NOT EXISTS crm_envios_agente_id_idx
  ON public.crm_envios (agente_id);
CREATE INDEX IF NOT EXISTS crm_envios_visita_id_idx
  ON public.crm_envios (visita_id);
CREATE INDEX IF NOT EXISTS crm_envios_tarea_id_idx
  ON public.crm_envios (tarea_id);
CREATE INDEX IF NOT EXISTS alquileres_portal_liquidaciones_published_by_idx
  ON public.alquileres_portal_liquidaciones (published_by);

-- ------------------------------------------------------------
-- 2. Tabla de archivo (espejo, sin policies, sólo service_role)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.supervision_baselines_archive (
  LIKE public.supervision_baselines INCLUDING DEFAULTS,
  CONSTRAINT supervision_baselines_archive_pkey PRIMARY KEY (id)
);

ALTER TABLE public.supervision_baselines_archive ENABLE ROW LEVEL SECURITY;
-- Se suma al "club" de tablas RLS ON sin policies (acceso directo denegado;
-- el service_role de la función de retención es el único que escribe).
REVOKE ALL ON public.supervision_baselines_archive FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.supervision_baselines_archive TO service_role;

CREATE INDEX IF NOT EXISTS idx_baselines_archive_end
  ON public.supervision_baselines_archive (baseline_end DESC);

-- ------------------------------------------------------------
-- 3. Función de retención (dry-run por defecto: una llamada manual NO borra
--    nada; el cron pasa p_dry_run => false explícitamente)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bh_archive_supervision_baselines(
  p_keep_days   integer DEFAULT 30,
  p_max_batches integer DEFAULT 20,
  p_batch_size  integer DEFAULT 5000,
  p_dry_run     boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_cutoff      timestamptz;
  v_candidates  integer := 0;
  v_referenced  integer := 0;
  v_archived    integer := 0;
  v_batch       integer := 0;
  v_batches     integer := 0;
  v_remaining   integer := 0;
  v_i           integer;
BEGIN
  v_cutoff := now() - make_interval(days => GREATEST(p_keep_days, 1));

  SELECT count(*) INTO v_candidates
  FROM public.supervision_baselines b
  WHERE b.baseline_end < v_cutoff
    AND NOT EXISTS (
      SELECT 1 FROM public.supervision_anomalies a WHERE a.baseline_id = b.id
    );

  SELECT count(*) INTO v_referenced
  FROM public.supervision_baselines b
  WHERE b.baseline_end < v_cutoff
    AND EXISTS (
      SELECT 1 FROM public.supervision_anomalies a WHERE a.baseline_id = b.id
    );

  IF p_dry_run THEN
    RETURN jsonb_build_object(
      'dry_run', true,
      'keep_days', p_keep_days,
      'cutoff', v_cutoff,
      'candidates', v_candidates,
      'referenced_kept', v_referenced,
      'max_batches', p_max_batches,
      'batch_size', p_batch_size
    );
  END IF;

  FOR v_i IN 1..GREATEST(p_max_batches, 0) LOOP
    -- Un solo statement: la CTE `copiados` sólo devuelve las filas que
    -- efectivamente entraron al archivo; `borrados` elimina EXACTAMENTE esas.
    -- FOR UPDATE SKIP LOCKED evita pisar una corrida concurrente.
    WITH candidatos AS (
      SELECT b.id
      FROM public.supervision_baselines b
      WHERE b.baseline_end < v_cutoff
        AND NOT EXISTS (
          SELECT 1 FROM public.supervision_anomalies a WHERE a.baseline_id = b.id
        )
      ORDER BY b.baseline_end
      LIMIT GREATEST(p_batch_size, 1)
      FOR UPDATE SKIP LOCKED
    ), copiados AS (
      INSERT INTO public.supervision_baselines_archive
      SELECT b.* FROM public.supervision_baselines b
      JOIN candidatos c ON c.id = b.id
      ON CONFLICT (id) DO NOTHING
      RETURNING id
    ), borrados AS (
      DELETE FROM public.supervision_baselines b
      USING copiados c
      WHERE b.id = c.id
      RETURNING b.id
    )
    SELECT count(*) INTO v_batch FROM borrados;

    v_archived := v_archived + v_batch;
    v_batches := v_i;
    EXIT WHEN v_batch = 0;
  END LOOP;

  SELECT count(*) INTO v_remaining
  FROM public.supervision_baselines b
  WHERE b.baseline_end < v_cutoff
    AND NOT EXISTS (
      SELECT 1 FROM public.supervision_anomalies a WHERE a.baseline_id = b.id
    );

  RETURN jsonb_build_object(
    'dry_run', false,
    'keep_days', p_keep_days,
    'cutoff', v_cutoff,
    'candidates_before', v_candidates,
    'archived', v_archived,
    'remaining_candidates', v_remaining,
    'referenced_kept', v_referenced,
    'batches_used', v_batches
  );
END;
$fn$;

-- Supabase otorga EXECUTE a anon/authenticated por default al CREAR la
-- función: hay que revocarlos explícitamente (además de PUBLIC).
REVOKE ALL ON FUNCTION public.bh_archive_supervision_baselines(integer, integer, integer, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bh_archive_supervision_baselines(integer, integer, integer, boolean)
  TO service_role;

-- ------------------------------------------------------------
-- 4. Cron diario (01:15 ART). La llamada pasa p_dry_run => false de forma
--    explícita: el default de la función es true para que una llamada manual
--    nunca borre por accidente. El cron corre como postgres.
-- ------------------------------------------------------------
DO $cron$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'bh-baselines-archive-daily') THEN
    PERFORM cron.schedule(
      'bh-baselines-archive-daily',
      '15 4 * * *',
      'SELECT public.bh_archive_supervision_baselines(p_dry_run => false);'
    );
  END IF;
END
$cron$;
