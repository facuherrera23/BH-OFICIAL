// GUARD: prevención del incidente del 05/12/2026 (disco lleno → crash-loop).
//
//   La base creció a 1.21 GB (límite free: 500 MB), el volumen físico se
//   llenó y Postgres entró en crash-loop ("could not write to file
//   pg_wal/xlogtemp: No space left on device") cada ~25 segundos. Sin
//   backups en free, sin expansión de disco en free: el sistema cayó
//   completo hasta el upgrade.
//
// Este spec falla si alguien elimina las defensas instaladas en la
// migración 20261205000001:
//   · bh_check_db_size(): alarma horaria de tamaño (≥400/460 MB → alerta
//     en el panel de Supervisión, con auto-resolve).
//   · El VACUUM FULL semanal: **NO puede correr en pg_cron** (15/12/2026,
//     medido: "VACUUM cannot run inside a transaction block" y "VACUUM
//     cannot be executed from a function"; dblink tampoco sirve porque el
//     rol postgres no es superuser). Vive en el CI: workflow
//     db-maintenance.yml + scripts/db-vacuum-full.mjs (Management API,
//     autocommit ⇒ VACUUM legal).
//   · ANALYZE semanal en pg_cron (bh-db-analyze-weekly): mantiene las
//     estadísticas del planner al día en las tablas grandes.
//   · Purga semanal de cron.job_run_details >30 días (telemetría de
//     pg_cron: 151k filas / 75 MB, nunca analizada ni purgada).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MIG = 'supabase/migrations/20261205000001_db_size_alarm_vacuum_crons.sql';
const MIG2 = 'supabase/migrations/20261205000002_retention_tightening.sql';
const MIG3 = 'supabase/migrations/20261215000001_vacuum_full_fuera_de_pg_cron.sql';
const MIG4 = 'supabase/migrations/20261215000002_vacuum_targets_tamano_particiones.sql';

const read = (p) =>
  fs.existsSync(path.join(ROOT, p)) ? fs.readFileSync(path.join(ROOT, p), 'utf8') : '';
const sql = read(MIG);
const sql2 = read(MIG2);
const sql3 = read(MIG3);
const sql4 = read(MIG4);
const script = read('scripts/db-vacuum-full.mjs');
const workflow = read('.github/workflows/db-maintenance.yml');
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');

test.describe('guard del incidente 05/12/2026 (disco lleno)', () => {
  test('la migración de prevención existe', () => {
    expect(sql.length, 'falta ' + MIG).toBeGreaterThan(1000);
  });

  test('bh_check_db_size: alarma con umbrales 400/460 y auto-resolve', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.bh_check_db_size(');
    expect(sql).toContain("alert_type = 'db_size'");
    expect(sql).toContain('p_warn_mb numeric DEFAULT 400');
    expect(sql).toContain('p_crit_mb numeric DEFAULT 460');
    /* el mismo patrón open/resolve que bh_check_io_budget */
    expect(sql).toMatch(/status IN \('open', 'assigned', 'investigating', 'acknowledged'\)/);
    expect(sql).toMatch(/SET status = 'resolved', resolved_at = now\(\)/);
  });

  test('cron horario de la alarma instalado', () => {
    expect(sql).toContain("'bh-db-size-check-hourly'");
    expect(sql).toContain("'40 * * * *'");
    expect(sql).toContain('SELECT public.bh_check_db_size();');
  });

  test('el VACUUM FULL quedó FUERA de pg_cron (medido el 15/12/2026)', () => {
    /* La migración original (05/12) metía el VACUUM FULL en un cron: NUNCA
       pudo correr (pg_cron corre cada job en una transacción). El rediseño
       (15/12) lo da de baja y lo manda al CI. */
    expect(sql3).toContain("jobname = 'bh-vacuum-full-weekly'");
    expect(sql3).toContain('cron.unschedule(v_jobid)');
    expect(sql3).toContain('VACUUM cannot run inside a transaction block');
    expect(sql3).toContain('VACUUM cannot be executed from a function');
    /* el cron nuevo es ANALYZE (que sí corre en transacción) */
    expect(sql3).toContain("'bh-db-analyze-weekly'");
    expect(sql3).toContain("'30 9 * * 0'");
    expect(sql3).toContain('ANALYZE public.audit_log;');
  });

  test('el VACUUM FULL real corre en el CI (Management API, autocommit)', () => {
    expect(workflow).toContain("cron: '0 10 * * 0'");
    expect(workflow).toContain('node scripts/db-vacuum-full.mjs');
    expect(workflow).toContain('secrets.SUPABASE_ACCESS_TOKEN');
    expect(workflow).toContain('secrets.SUPABASE_PROJECT_REF');
    expect(script).toContain('/database/query');
    expect(script).toContain('VACUUM (FULL, ANALYZE)');
    expect(script).toContain('public.bh_vacuum_full_targets()');
    /* una request por VACUUM: si se agruparan, el endpoint los correría
       dentro de una transacción y el VACUUM sería rechazado */
    expect(script).toContain('await sql(`VACUUM (FULL, ANALYZE) ${full};`);');
  });

  test('la lista de tablas del VACUUM FULL tiene los permisos de la casa', () => {
    expect(sql3).toContain('CREATE OR REPLACE FUNCTION public.bh_vacuum_full_targets()');
    expect(sql3).toContain('REVOKE ALL ON FUNCTION public.bh_vacuum_full_targets() FROM PUBLIC, anon, authenticated;');
    expect(sql3).toContain('GRANT EXECUTE ON FUNCTION public.bh_vacuum_full_targets() TO service_role;');
    expect(sql4).toContain('CREATE OR REPLACE FUNCTION public.bh_vacuum_full_targets()');
    /* tamaño real de las particionadas (el padre no tiene storage propio) */
    expect(sql4).toContain("c.relkind = 'p'");
    expect(sql4).toContain('pg_inherits');
  });

  test('la alerta del cron imposible se cierra con la nota', () => {
    expect(sql3).toContain("evidence ->> 'jobname' IN ('bh-vacuum-full-weekly', 'bh-vacuum-probe')");
    expect(sql3).toContain("status = 'resolved'");
  });

  test('cron semanal de purga de telemetría pg_cron (antes del compactado)', () => {
    expect(sql).toContain("'bh-job-run-details-purge-weekly'");
    expect(sql).toMatch(/DELETE FROM cron\.job_run_details WHERE start_time < now\(\) - interval ''?30 days''?;/);
    /* el rediseño lo mueve a las 09:00 UTC (antes del compactado del CI) */
    expect(sql3).toContain("'bh-job-run-details-purge-weekly'");
    expect(sql3).toContain("'0 9 * * 0'");
  });

  test('la purga de telemetría no toca datos de negocio', () => {
    /* La ÚNICA sentencia DELETE de la migración es la de cron.job_run_details.
       Nada de leads, properties, visits, owners, tasaciones, alquileres. */
    const deletes = sql.match(/DELETE FROM\s+[a-z_."]+/gi) || [];
    expect(deletes.length).toBeGreaterThan(0);
    for (const d of deletes) {
      expect(d.toLowerCase()).toContain('job_run_details');
    }
    expect(sql).not.toMatch(/TRUNCATE/i);
    expect(sql).not.toMatch(/DROP TABLE/i);
  });

  test('permisos de la casa: REVOKE PUBLIC/anon/authenticated + GRANT service_role', () => {
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.bh_check_db_size\(numeric, numeric\) FROM PUBLIC, anon, authenticated/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.bh_check_db_size\(numeric, numeric\) TO service_role/);
  });

  test('el README documenta la alarma y los nuevos crons', () => {
    expect(readme).toContain('bh-db-size-check-hourly');
    expect(readme).toContain('bh-job-run-details-purge-weekly');
    expect(readme).toContain('bh-db-analyze-weekly');
    expect(readme).toContain('db-maintenance.yml');
    expect(readme).toContain('VACUUM cannot be executed from a function');
    // Cifra real de crons activos medida contra producción (15/12/2026).
    expect(readme).toContain('43 jobs');
  });

  test('migración 2: auditoría a 30 días (la palanca anti-recurrencia)', () => {
    /* La auditoría escribía ~500 MB/mes con retención a 60d — el plan free
       se re-llenaba en semanas. 30d reduce el crecimiento a la mitad. */
    expect(sql2).toContain("bh_archive_audit_log(30, 5000, 20)");
    expect(sql2).not.toContain('bh_archive_audit_log(60');
  });

  test('migración 2: webhook events con ventanas 7d/90d y archivado previo', () => {
    expect(sql2).toContain("interval '7 days'");
    expect(sql2).toContain("interval '90 days'");
    /* la copia previa al borrado es la doctrina: el INSERT al archive precede al DELETE */
    const insert = sql2.indexOf('INSERT INTO public.ml_webhook_events_archive');
    const del = sql2.indexOf('DELETE FROM public.ml_webhook_events WHERE id = ANY(v_ids)');
    expect(insert).toBeGreaterThan(-1);
    expect(del).toBeGreaterThan(insert);
  });

  test('migración 2: archives con fin de vida a 90 días + cron semanal', () => {
    expect(sql2).toContain('CREATE OR REPLACE FUNCTION public.bh_purge_old_archives(');
    /* las 6 tablas de archive, cada una con su columna temporal correcta */
    expect(sql2).toContain('DELETE FROM public.ml_webhook_events_archive');
    expect(sql2).toContain('DELETE FROM public.audit_log_archive');
    expect(sql2).toContain('DELETE FROM public.supervision_baselines_archive');
    expect(sql2).toContain('DELETE FROM public.ml_sync_queue_success_archive');
    expect(sql2).toContain('DELETE FROM public.ml_sync_history_success_archive');
    expect(sql2).toContain('DELETE FROM public.ml_sync_queue_failed_archive');
    expect(sql2).toContain("'bh-archives-purge-weekly'");
    expect(sql2).toContain("'0 10 * * 0'");
    /* sin TRUNCATE: solo DELETE por ventana */
    expect(sql2).not.toMatch(/TRUNCATE/i);
    /* nada de negocio: las únicas tablas tocadas son archives/telemetría */
    expect(sql2).not.toMatch(/DELETE FROM (leads|properties|visits|owners|tasaciones|alquileres_)/);
  });
});
