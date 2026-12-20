// Auditoría 20/12/2026 — secretos estrictos + migraciones de la ronda.
//
// CLASE DE BUG que este spec mata (todas ocurrieron en el proyecto):
//   · Puerta fail-OPEN: `if (secret && header !== secret)` — si el secret NO
//     estaba configurado, la puerta se SALTABA y la función quedaba abierta a
//     internet (exclusive-expiry-alert, zernio-sync, backup-snapshot,
//     ml-vis-sweep). El patrón correcto es fail-CLOSED: `if (!secret || header
//     !== secret) → 401`.
//   · Bypass por Authorization: supervision-digest y alquileres-month-reminder
//     aceptaban CUALQUIER request con un header Authorization (sin validarlo).
//   · Cron/trigger sin x-sync-secret: net.http_post siempre devuelve "1 row" y
//     pg_cron marca succeeded → 401 silencioso (la clase de los 4 crons de
//     2026-10-15). Los crons 21/24 y el trigger de comisiones iban sin secret.
//   · current_setting('app.settings.*') → NULL en este proyecto (el pisón de
//     2026-10-15): el trigger de comisiones mandaba Authorization Bearer NULL.
//   · app_settings_select con USING(true): cualquier agente leía las keys con
//     secretos (social_youtube.client_secret, social_meta_webhook.verify_token).
//
// Guards ESTÁTICOS: leen el repo, no tocan la BD ni la red.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));

/* Los comentarios SQL (`--`) explican el bug viejo con las literales que los
   guards prohíben (current_setting, USING(true), …). Se quitan para que los
   chequeos negativos miren el CÓDIGO, no la documentación (mismo criterio que
   tests/cron-health.spec.js). */
const stripSql = (src) => src.replace(/--.*$/gm, '');

const FN = (name) => read(`supabase/functions/${name}/index.ts`);

// Las 10 funciones que esta ronda volvió secret-estricto (fail-closed).
const SECRET_FNS = [
  'trigger_commission_on_close',
  'supervision-digest',
  'cron_exclusivity_renewals',
  'alquileres-month-reminder',
  'visits-process-reminders',
  'ml-questions-sweep',
  'exclusive-expiry-alert',
  'zernio-sync',
  'backup-snapshot',
  'ml-vis-sweep',
];

test.describe('Auditoría 20/12/2026 — secret estricto fail-closed', () => {
  test('las 10 funciones comparan x-sync-secret y son fail-CLOSED', () => {
    for (const fn of SECRET_FNS) {
      const src = FN(fn);
      // La comparación contra el header existe…
      expect(src, `${fn}: compara x-sync-secret`).toMatch(/req\.headers\.get\(['"]x-sync-secret['"]\)\s*!==/);
      // …y el gate es fail-closed (`!secret ||`), no fail-open (`secret &&`).
      expect(src, `${fn}: gate fail-closed`).toMatch(/!\s*(?:syncSecret|secret)\s*\|\|/);
      expect(src, `${fn}: sin fail-open`).not.toMatch(/(?:syncSecret|secret)\s*&&\s*req\.headers\.get\(['"]x-sync-secret['"]\)/);
    }
  });

  test('el secret se lee de zernio_config key=sync_secret (no de app.settings)', () => {
    for (const fn of SECRET_FNS) {
      const src = FN(fn);
      expect(src, `${fn}: lee zernio_config`).toContain('sync_secret');
      expect(src, `${fn}: sin current_setting`).not.toContain('current_setting(');
    }
  });
});

test.describe('Auditoría 20/12/2026 — supervision-digest sin bypass ni test_mode', () => {
  const src = FN('supervision-digest');

  test('no acepta el bypass por Authorization (secret estricto)', () => {
    expect(src).not.toContain('Missing authorization');
    expect(src).not.toMatch(/!secretOk\s*&&\s*!authHeader/);
    expect(src).not.toContain('const authHeader = req.headers.get("Authorization")');
  });

  test('no tiene test_mode/test_email (redirección del digest a casillas libres)', () => {
    expect(src).not.toContain('test_mode');
    expect(src).not.toContain('test_email');
  });

  test('la respuesta no filtra kpis', () => {
    expect(src).not.toMatch(/kpis:\s*digestData\.kpis/);
  });
});

test.describe('Auditoría 20/12/2026 — migraciones de la ronda', () => {
  test('20261220000001: trigger con x-sync-secret + índice único de comisiones', () => {
    const sql = stripSql(read('supabase/migrations/20261220000001_trigger_commission_sync_secret.sql'));
    expect(sql).toContain('trigger_commission_on_property_closed');
    expect(sql).toContain("'x-sync-secret'");
    expect(sql).toContain("FROM public.zernio_config WHERE key = 'sync_secret'");
    expect(sql).not.toContain('current_setting(');
    expect(sql).not.toContain('app.settings.service_role_key');
    // Índice único que hace atómico el dedup (la fn traduce 23505 a skipped).
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS\s+commissions_property_id_key\s+ON public\.commissions \(property_id\)/);
  });

  test('20261220000002: crons 21/24 con x-sync-secret + timeout 30s', () => {
    const sql = stripSql(read('supabase/migrations/20261220000002_cron_sync_secret_visits_ml.sql'));
    expect(sql).toContain("'visits-reminders'");
    expect(sql).toContain("'ml-questions-sweep'");
    // Dos alter_job (conserva jobid/historial), nunca schedule/unschedule.
    expect((sql.match(/cron\.alter_job\(/g) || []).length).toBe(2);
    expect(sql).not.toContain('cron.schedule(');
    expect(sql).not.toContain('cron.unschedule(');
    // Cada command apunta a su función…
    expect(sql).toContain('functions/v1/visits-process-reminders');
    expect(sql).toContain('functions/v1/ml-questions-sweep');
    // …y lleva secret + timeout. El bloque de verificación de la propia
    // migración RAISE si algún command quedó sin ellos (ya corrido en prod).
    expect(sql).toContain("'x-sync-secret'");
    expect(sql).toContain('timeout_milliseconds := 30000');
    expect(sql).not.toContain('current_setting(');
  });

  test('20261220000003: app_settings_select restringe las keys sensibles', () => {
    const sql = stripSql(read('supabase/migrations/20261220000003_app_settings_rls_sensitive.sql'));
    expect(sql).toMatch(/DROP POLICY IF EXISTS app_settings_select ON public\.app_settings/);
    expect(sql).toMatch(/CREATE POLICY app_settings_select ON public\.app_settings\s+FOR SELECT TO authenticated/);
    expect(sql).toContain('is_super_admin((select auth.uid()))');
    // Denylist de las keys con secretos.
    expect(sql).toContain("'integrations'");
    expect(sql).toContain("'social_youtube'");
    expect(sql).toContain("'social_meta_webhook'");
    // Ya no es permissive.
    expect(sql).not.toMatch(/USING\s*\(\s*true\s*\)/);
  });

  test('20261220000004: property_co_owners sin FOR ALL + índice del FK created_by', () => {
    const sql = stripSql(read('supabase/migrations/20261220000004_property_co_owners_advisor_fixes.sql'));
    expect(sql).toMatch(/DROP POLICY IF EXISTS property_co_owners_write/);
    // El FOR ALL se parte en los tres comandos.
    expect(sql).toMatch(/CREATE POLICY property_co_owners_insert\s+ON public\.property_co_owners\s+FOR INSERT/);
    expect(sql).toMatch(/CREATE POLICY property_co_owners_update\s+ON public\.property_co_owners\s+FOR UPDATE/);
    expect(sql).toMatch(/CREATE POLICY property_co_owners_delete\s+ON public\.property_co_owners\s+FOR DELETE/);
    expect(sql).not.toMatch(/FOR ALL TO authenticated/);
    // auth.uid() envuelto (auth_rls_initplan) y el FK indexado.
    expect(sql).toContain('(select auth.uid())');
    expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS property_co_owners_created_by_idx\s+ON public\.property_co_owners \(created_by\)/);
  });
});

test.describe('Auditoría 20/12/2026 — zernio-webhook-test eliminado (M4)', () => {
  test('el directorio ya no existe', () => {
    expect(exists('supabase/functions/zernio-webhook-test')).toBe(false);
  });

  test('salió de NO_VERIFY, config.toml y del mapa de llamadores', () => {
    const yml = read('.github/workflows/deploy.yml');
    const noVerify = yml.match(/NO_VERIFY=\(([^)]*)\)/);
    expect(noVerify, 'NO_VERIFY presente').not.toBeNull();
    expect(noVerify[1]).not.toContain('zernio-webhook-test');
    // El webhook REAL sigue en NO_VERIFY.
    expect(noVerify[1]).toContain('"zernio-webhook"');

    const toml = read('supabase/config.toml');
    expect(toml).not.toContain('zernio-webhook-test');

    const deploySpec = read('tests/functions-deploy.spec.js');
    expect(deploySpec).not.toMatch(/\{ fn: 'zernio-webhook-test'/);
  });
});

test.describe('Auditoría 20/12/2026 — ml-questions-sweep sin rate-limit por IP spooﬁable', () => {
  test('ya no usa checkRateLimit (la puerta es el secret)', () => {
    const src = FN('ml-questions-sweep');
    expect(src).not.toContain('checkRateLimit');
    expect(src).not.toContain('x-forwarded-for');
  });
});

test.describe('Auditoría 20/12/2026 — admin.html sin texto colgante (L1)', () => {
  test('no quedó un hash de commit suelto tras un </script>', () => {
    const html = read('admin.html');
    // El incidente: " d8ffc97 (crm: follow unico...)" pegado tras un </script>.
    expect(html).not.toContain('d8ffc97');
    // Patrón del incidente: texto "hash (mensaje)" inmediatamente tras un
    // cierre de script (se renderiza como texto basura en el panel).
    expect(html).not.toMatch(/<\/script>\s*[0-9a-f]{7,10} \(/);
  });
});