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
//   · bh_vacuum_full_mantenimiento(): VACUUM (FULL, ANALYZE) semanal —
//     los crons de retención borran filas pero SIN VACUUM FULL el tamaño
//     físico nunca baja (la causa silenciosa del incidente).
//   · Purga semanal de cron.job_run_details >30 días (telemetría de
//     pg_cron: 151k filas / 75 MB, nunca analizada ni purgada).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MIG = 'supabase/migrations/20261205000001_db_size_alarm_vacuum_crons.sql';

const sql = fs.existsSync(path.join(ROOT, MIG))
  ? fs.readFileSync(path.join(ROOT, MIG), 'utf8')
  : '';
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

  test('bh_vacuum_full_mantenimiento: es PROCEDURE con COMMIT (VACUUM exige no-transacción)', () => {
    expect(sql).toContain('CREATE OR REPLACE PROCEDURE public.bh_vacuum_full_mantenimiento()');
    /* Sin COMMIT entre tablas, VACUUM (FULL) falla con
       "VACUUM cannot run inside a transaction block". */
    expect(sql).toContain('COMMIT;');
    expect(sql).toMatch(/EXECUTE format\('VACUUM \(FULL, ANALYZE\)/);
    /* cubre las tablas que purgan filas + TODAS las particiones de audit_log */
    expect(sql).toContain("'job_run_details'");
    expect(sql).toContain("'supervision_baselines'");
    expect(sql).toContain("'ml_webhook_events'");
    expect(sql).toContain("'public.audit_log'::regclass");
  });

  test('cron semanal de VACUUM FULL y de purga de telemetría pg_cron', () => {
    expect(sql).toContain("'bh-vacuum-full-weekly'");
    expect(sql).toContain('CALL public.bh_vacuum_full_mantenimiento();');
    expect(sql).toContain("'bh-job-run-details-purge-weekly'");
    expect(sql).toMatch(/DELETE FROM cron\.job_run_details WHERE start_time < now\(\) - interval ''?30 days''?;/);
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
    expect(sql).toMatch(/REVOKE ALL ON PROCEDURE public\.bh_vacuum_full_mantenimiento\(\) FROM PUBLIC, anon, authenticated/);
    expect(sql).toMatch(/GRANT EXECUTE ON PROCEDURE public\.bh_vacuum_full_mantenimiento\(\) TO service_role/);
  });

  test('el README documenta la alarma y los nuevos crons', () => {
    expect(readme).toContain('bh-db-size-check-hourly');
    expect(readme).toContain('bh-vacuum-full-weekly');
    expect(readme).toContain('bh-job-run-details-purge-weekly');
    expect(readme).toContain('37 jobs');
  });
});
