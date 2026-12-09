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
const MIG2 = 'supabase/migrations/20261205000002_retention_tightening.sql';

const sql = fs.existsSync(path.join(ROOT, MIG))
  ? fs.readFileSync(path.join(ROOT, MIG), 'utf8')
  : '';
const sql2 = fs.existsSync(path.join(ROOT, MIG2))
  ? fs.readFileSync(path.join(ROOT, MIG2), 'utf8')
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

  test('bh-vacuum-full-weekly: multi-statement que cubre telemetría + auditoría en cascada', () => {
    /* Validado en Postgres 17 local (05/12/2026): el multi-statement corre
       en el protocolo simple de pg_cron y VACUUM (FULL) sobre el PADRE
       audit_log compacta TODAS sus particiones (6.9 MB de bloat → 16 kB). */
    expect(sql).toMatch(/VACUUM \(FULL, ANALYZE\) cron\.job_run_details;/);
    expect(sql).toMatch(/VACUUM \(FULL, ANALYZE\) public\.audit_log;/);
    expect(sql).toMatch(/VACUUM \(FULL, ANALYZE\) public\.ml_webhook_events;/);
    expect(sql).toMatch(/VACUUM \(FULL, ANALYZE\) public\.supervision_baselines;/);
    expect(sql).toMatch(/VACUUM \(FULL, ANALYZE\) public\.ml_webhook_events_archive;/);
    /* sin procedimientos: el multi-statement hace innecesario el CALL */
    expect(sql).not.toMatch(/bh_vacuum_full_mantenimiento/);
    expect(sql).not.toMatch(/CREATE OR REPLACE PROCEDURE/);
  });

  test('cron semanal de VACUUM FULL y de purga de telemetría pg_cron', () => {
    expect(sql).toContain("'bh-vacuum-full-weekly'");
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
  });

  test('el README documenta la alarma y los nuevos crons', () => {
    expect(readme).toContain('bh-db-size-check-hourly');
    expect(readme).toContain('bh-vacuum-full-weekly');
    expect(readme).toContain('bh-job-run-details-purge-weekly');
    // Cifra real de crons activos medida contra producción (09/12/2026).
    expect(readme).toContain('42 jobs');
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
