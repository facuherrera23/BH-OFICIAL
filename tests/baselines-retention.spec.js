// Guard de la retención de `supervision_baselines` (29/11/2026).
//
// CONTEXTO: la tabla crecía ~2.800 filas/día (266k filas / 101 MB) porque
// `calculate_supervision_baselines()` inserta una fila por hora con
// `baseline_start` móvil. La detección de anomalías lee sólo la última
// baseline; el histórico se acumulaba sin consumidor.
//
// REGLA DURA: NADA SE BORRA SIN COPIA. Este spec falla si alguien:
//   • invierte el orden copiar → borrar;
//   • quita el filtro que conserva las baselines referenciadas por anomalías;
//   • abre los permisos de la función o de la tabla de archivo;
//   • desvía el cron o lo deja sin body.
//
// Guard ESTÁTICO: lee el repo, NO toca la BD ni la red.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MIG = 'supabase/migrations/20261129000005_baselines_retention_fk_indexes.sql';
const sql = fs.readFileSync(path.join(ROOT, MIG), 'utf8');

/** Quita comentarios SQL para que no cuenten como código. */
const code = sql.replace(/--[^\n]*/g, '');

/** Cuerpo de la función entre $fn$ ... $fn$. */
function fnBody(name) {
  const start = code.indexOf(`FUNCTION public.${name}`);
  expect(start, `función ${name} presente`).toBeGreaterThan(-1);
  const from = code.indexOf('$fn$', start);
  const to = code.indexOf('$fn$', from + 4);
  expect(from, 'apertura $fn$').toBeGreaterThan(-1);
  expect(to, 'cierre $fn$').toBeGreaterThan(from);
  return code.slice(from + 4, to);
}

const FN = 'bh_archive_supervision_baselines';
const body = fnBody(FN);

test.describe('retención de supervision_baselines', () => {
  test('los 4 índices de FK del advisor están creados', () => {
    for (const line of [
      'CREATE INDEX IF NOT EXISTS crm_envios_agente_id_idx',
      'CREATE INDEX IF NOT EXISTS crm_envios_visita_id_idx',
      'CREATE INDEX IF NOT EXISTS crm_envios_tarea_id_idx',
      'CREATE INDEX IF NOT EXISTS alquileres_portal_liquidaciones_published_by_idx',
    ]) {
      expect(code, line).toContain(line);
    }
  });

  test('la tabla de archivo es espejo, con PK y RLS sin policies', () => {
    expect(code).toContain('CREATE TABLE IF NOT EXISTS public.supervision_baselines_archive');
    expect(code).toContain('LIKE public.supervision_baselines INCLUDING DEFAULTS');
    expect(code).toContain('CONSTRAINT supervision_baselines_archive_pkey PRIMARY KEY (id)');
    expect(code).toContain('ALTER TABLE public.supervision_baselines_archive ENABLE ROW LEVEL SECURITY');
    expect(code).toMatch(/REVOKE ALL ON public\.supervision_baselines_archive FROM PUBLIC, anon, authenticated/);
    expect(code).toMatch(/GRANT ALL ON public\.supervision_baselines_archive TO service_role/);
  });

  test('la función es SECURITY DEFINER con search_path fijo y permisos cerrados', () => {
    const decl = code.slice(code.indexOf(`FUNCTION public.${FN}`), code.indexOf(`FUNCTION public.${FN}`) + 600);
    expect(decl).toContain('RETURNS jsonb');
    expect(decl).toContain('SECURITY DEFINER');
    expect(decl).toMatch(/SET search_path = ''/);
    expect(code).toMatch(
      /REVOKE ALL ON FUNCTION public\.bh_archive_supervision_baselines\(integer, integer, integer, boolean\)\s+FROM PUBLIC, anon, authenticated/
    );
    expect(code).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.bh_archive_supervision_baselines\(integer, integer, integer, boolean\)\s+TO service_role/
    );
  });

  test('el dry-run se resuelve ANTES de cualquier escritura', () => {
    const dry = body.indexOf('IF p_dry_run THEN');
    const ret = body.indexOf("'dry_run', true", dry);
    const ins = body.indexOf('INSERT INTO public.supervision_baselines_archive');
    const del = body.indexOf('DELETE FROM public.supervision_baselines');
    expect(dry).toBeGreaterThan(-1);
    expect(ret).toBeGreaterThan(dry);
    expect(ins).toBeGreaterThan(ret);
    expect(del).toBeGreaterThan(ins); // copia ANTES de borrar
  });

  test('todas las consultas de candidatos conservan las baselines referenciadas', () => {
    // 3 barridos de candidatos (conteo inicial, lote del borrado y conteo
    // final) usan NOT EXISTS; el cuarto es el conteo de referenciadas con
    // EXISTS. Si falta uno, se pierde la traza de una anomalía.
    const excluidas = body.match(/NOT EXISTS \(\s*SELECT 1 FROM public\.supervision_anomalies a WHERE a\.baseline_id = b\.id\s*\)/g) || [];
    expect(excluidas.length).toBe(3);
    const conservadas = body.match(/AND EXISTS \(\s*SELECT 1 FROM public\.supervision_anomalies a WHERE a\.baseline_id = b\.id\s*\)/g) || [];
    expect(conservadas.length).toBe(1);
  });

  test('el lote usa SKIP LOCKED y borra SOLO lo que se copió', () => {
    expect(body).toMatch(/FOR UPDATE SKIP LOCKED/);
    expect(body).toMatch(/USING copiados c\s+WHERE b\.id = c\.id/);
    expect(body).toMatch(/INSERT INTO public\.supervision_baselines_archive\s+SELECT b\.\*/);
    expect(body).toMatch(/ON CONFLICT \(id\) DO NOTHING/);
  });

  test('el cron diario existe, es único y pide el borrado explícitamente', () => {
    expect(code).toContain("cron.job WHERE jobname = 'bh-baselines-archive-daily'");
    expect(code).toContain("PERFORM cron.schedule(");
    expect(code).toContain("'bh-baselines-archive-daily'");
    expect(code).toContain("'15 4 * * *'");
    expect(code).toContain("'SELECT public.bh_archive_supervision_baselines(p_dry_run => false);'");
    // El default de la función es true: una llamada manual nunca borra.
    expect(code).toMatch(/p_dry_run\s+boolean DEFAULT true/);
    // Una sola definición del job (ni re-schedule ciego ni dos bloques).
    const schedules = (code.match(/cron\.schedule\(/g) || []).length;
    expect(schedules).toBe(1);
  });
});
