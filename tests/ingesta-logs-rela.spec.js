// GUARD: ingesta de logs de Supabase (15/12/2026).
//
// QUÉ PASÓ (medido sobre `edge_logs`, 24 h): 115.849 eventos / ~40 MB, de los
// cuales 91.949 (79%) eran del NAVEGADOR. La causa raíz era una tormenta de
// realtime: el cron `rela-contacts-poll` (cada 10 min) corría `rela-sync`,
// que escribía las 25 filas de `rela_listings` SIEMPRE (aunque no cambiaran
// nada: `last_sync_at` + `remote_snapshot`) ⇒ 3.600 UPDATEs/día. Esa tabla
// está publicada en `supabase_realtime` ⇒ cada UPDATE emitía un evento que el
// panel amplificaba en ~17 recargas COMPLETAS de loadProperties() por ráfaga
// (17 GET `owners` medidos en 9 segundos, en los minutos :00 :10 :20 :30 :40
// :50 ⇒ disparador del servidor, no del navegador).
//
// Además: `loadNotifications()` armaba timestamps con milisegundos ⇒ URL
// nueva por llamada ⇒ un OPTIONS/preflight nuevo por refresh (~8.000
// requests/día duplicados), y `_shared/rela.ts` releía `rela_tokens` de la DB
// en CADA llamada a la API de RELA (~50 por corrida × 144 = 5.859 GET/24 h).
//
// Este spec falla si alguien vuelve a:
//   · escribir la fila de rela_listings aunque nada cambie,
//   · dejar el refresco de Propiedades sin throttle / con pestaña oculta,
//   · dejar los timestamps de notificaciones con milisegundos,
//   · re-leer el token de RELA en cada llamada,
//   · o volver a poner un VACUUM dentro de un cron de pg_cron (imposible:
//     Postgres lo rechaza con "VACUUM cannot run inside a transaction block"
//     y, dentro de un PROCEDURE, "VACUUM cannot be executed from a function").
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

const SYNC_SRC = read('supabase', 'functions', 'rela-sync', 'index.ts');
const RELA_SHARED = read('supabase', 'functions', '_shared', 'rela.ts');
const APP_SRC = read('assets', 'js', 'admin-app.js');
const MIG = read('supabase', 'migrations', '20261215000001_vacuum_full_fuera_de_pg_cron.sql');
const MIG2 = read('supabase', 'migrations', '20261215000002_vacuum_targets_tamano_particiones.sql');
const MIG3 = read('supabase', 'migrations', '20261215000003_analyze_supervision_anomalies.sql');
const SCRIPT = read('scripts', 'db-vacuum-full.mjs');
const WORKFLOW = read('.github', 'workflows', 'db-maintenance.yml');
const README = read('README.md');
const AGENTS = read('AGENTS.md');

test.describe('fix #1 — rela-sync no escribe cuando nada cambia', () => {
  test('el select trae las columnas que se comparan', () => {
    const sel = SYNC_SRC.match(/\.select\('id, property_id, codigo_aviso[^\n]+/);
    expect(sel).not.toBeNull();
    for (const col of ['id_aviso_navplat', 'remote_status', 'plan', 'last_error', 'auto_push_attempts']) {
      expect(sel[0], 'falta ' + col + ' en el select de rela_listings').toContain(col);
    }
  });

  test('el UPDATE principal es condicional (patch con cambios reales)', () => {
    expect(SYNC_SRC).toContain('const patch: Record<string, unknown> = {};');
    expect(SYNC_SRC).toContain('const setIfChanged = (col: string, value: unknown, current: unknown) =>');
    expect(SYNC_SRC).toContain('if (Object.keys(patch).length > 0) {');
    expect(SYNC_SRC).toContain(".update(patch).eq('id', l.id)");
    /* El update NO puede ser un objeto literal con last_sync_at/remoto_snapshot
       incondicional (eso era la ráfaga). */
    expect(SYNC_SRC).not.toMatch(/update\(\{\s*codigo_aviso: remoto\.codigo/);
  });

  test('los campos significativos que se comparan', () => {
    for (const campo of [
      "setIfChanged('codigo_aviso'",
      "setIfChanged('id_aviso_navplat'",
      "setIfChanged('remote_status'",
      "setIfChanged('plan'",
      "setIfChanged('last_error'",
      "setIfChanged('auto_push_attempts'",
      "setIfChanged('status'",
    ]) {
      expect(SYNC_SRC, 'falta ' + campo).toContain(campo);
    }
  });

  test('last_sync_at y remote_snapshot sólo se escriben con un cambio real', () => {
    const iGuard = SYNC_SRC.indexOf('if (Object.keys(patch).length > 0) {');
    const iSnapshot = SYNC_SRC.indexOf('patch.remote_snapshot = aviso;');
    const iLastSync = SYNC_SRC.indexOf('patch.last_sync_at = new Date().toISOString();');
    expect(iGuard).toBeGreaterThan(-1);
    expect(iSnapshot).toBeGreaterThan(iGuard);
    expect(iLastSync).toBeGreaterThan(iGuard);
  });

  test('los UPDATE repetidos (omitido_fotos y error) también son condicionales', () => {
    expect(SYNC_SRC).toContain('if (l.last_error !== mensaje) {');
    expect(SYNC_SRC).toContain('if (l.last_error !== (err as Error).message) {');
  });

  test('el heartbeat global sigue actualizándose en cada corrida', () => {
    /* Si el global no se actualizara, el panel mostraría una "Última sync"
       vieja (es `rela_config.last_sync_at`, no el de la fila). */
    expect(SYNC_SRC).toContain("from('rela_config').update({");
    expect(SYNC_SRC).toMatch(/last_sync_at: new Date\(\)\.toISOString\(\)/);
  });
});

test.describe('fix #2 — cliente: throttle real + sin recargas en background', () => {
  test('el bloque del throttle existe y es de 3 s', () => {
    expect(APP_SRC).toContain('/* PROPS-REFRESH:START');
    expect(APP_SRC).toContain('/* PROPS-REFRESH:END');
    expect(APP_SRC).toContain('const PROPERTIES_REFRESH_MS = 3000;');
  });

  test('no refresca con la pestaña oculta ni fuera de la tab Propiedades', () => {
    expect(APP_SRC).toContain('document.hidden || window.currentSection !==');
    expect(APP_SRC).toContain("'tab-propiedades'");
  });

  test('tiene catch-up al volver a mirar la pestaña', () => {
    expect(APP_SRC).toContain("document.addEventListener('visibilitychange'");
    expect(APP_SRC).toContain('_propertiesRefreshPending');
  });

  test('el handler de realtime pide el refresco por el puente window.__BH', () => {
    expect(APP_SRC).toContain('window.__BH.schedulePropertiesRefresh');
    expect(APP_SRC).toContain('schedulePropertiesRefresh,');
  });

  test('el debounce viejo de 400 ms ya no está', () => {
    expect(APP_SRC).not.toMatch(/_propertiesRefreshTimer\s*=\s*setTimeout\([\s\S]{0,120}?400\)/);
  });

  test('las notificaciones redondean el timestamp al minuto (mata los preflight duplicados)', () => {
    expect(APP_SRC).toContain('const floorMinute = (ms) => new Date(Math.floor(ms / 60000) * 60000).toISOString();');
    const iLoad = APP_SRC.indexOf('async function loadNotifications()');
    const bloque = APP_SRC.slice(iLoad, iLoad + 900);
    expect(bloque).toContain('floorMinute(Date.now() - 7 * 24 * 60 * 60 * 1000)');
    expect(bloque).toContain('floorMinute(Date.now())');
    expect(bloque).not.toContain('new Date().toISOString()');
  });
});

test.describe('fix #3 — el token de RELA se cachea en memoria', () => {
  test('cache a nivel de módulo y de instancia', () => {
    expect(RELA_SHARED).toContain('type CachedToken = { token: string; expiresAt: number };');
    expect(RELA_SHARED).toContain('let _sharedToken: CachedToken | null = null;');
    expect(RELA_SHARED).toContain('private cachedToken: CachedToken | null = null;');
  });

  test('la caché se consulta ANTES de leer la DB', () => {
    const iCache = RELA_SHARED.indexOf('if (inst && inst.expiresAt - TOKEN_REFRESH_MARGIN_MS > now) return inst.token;');
    const iDb = RELA_SHARED.indexOf(".from('rela_tokens')");
    expect(iCache).toBeGreaterThan(-1);
    expect(iDb).toBeGreaterThan(iCache);
  });

  test('el token nuevo (login o DB) se guarda en la caché', () => {
    expect(RELA_SHARED).toContain('this.cachedToken = cached;');
    expect(RELA_SHARED).toContain('_sharedToken = cached;');
  });
});

test.describe('VACUUM FULL fuera de pg_cron (rediseño 15/12/2026)', () => {
  test('la migración da de baja el cron imposible y crea el de ANALYZE', () => {
    expect(MIG).toContain("jobname = 'bh-vacuum-full-weekly'");
    expect(MIG).toContain('cron.unschedule(v_jobid)');
    expect(MIG).toContain("'bh-db-analyze-weekly'");
    expect(MIG).toContain("'30 9 * * 0'");
    expect(MIG).toContain('ANALYZE public.audit_log;');
  });

  test('la purga de telemetría queda ANTES del compactado', () => {
    expect(MIG).toContain("'bh-job-run-details-purge-weekly'");
    expect(MIG).toContain("'0 9 * * 0'");
    /* el command COMPLETO (regla dura de alter_job) */
    expect(MIG).toContain("DELETE FROM cron.job_run_details WHERE start_time < now() - interval ''30 days'';");
  });

  test('la migración documenta por qué VACUUM no puede correr en pg_cron', () => {
    expect(MIG).toContain('VACUUM cannot run inside a transaction block');
    expect(MIG).toContain('VACUUM cannot be executed from a function');
  });

  test('la función de targets existe con los permisos de la casa', () => {
    expect(MIG).toContain('CREATE OR REPLACE FUNCTION public.bh_vacuum_full_targets()');
    expect(MIG).toContain('REVOKE ALL ON FUNCTION public.bh_vacuum_full_targets() FROM PUBLIC, anon, authenticated;');
    expect(MIG).toContain('GRANT EXECUTE ON FUNCTION public.bh_vacuum_full_targets() TO service_role;');
    expect(MIG2).toContain('CREATE OR REPLACE FUNCTION public.bh_vacuum_full_targets()');
  });

  test('el cron de ANALYZE quedó con el horario definitivo y la lista completa', () => {
    /* Verificado en producción el 15/12/2026: 5 corridas `succeeded` con el
       schedule de prueba `* * * * *` (~8 s cada una). */
    expect(MIG3).toContain("'bh-db-analyze-weekly'");
    expect(MIG3).toContain("schedule => '30 9 * * 0'");
    expect(MIG3).toContain('ANALYZE public.supervision_anomalies;');
    /* el command COMPLETO (regla dura de alter_job) */
    expect(MIG3).toContain('ANALYZE public.audit_log;');
    expect(MIG3).toContain('ANALYZE cron.job_run_details;');
  });

  test('la alerta del cron imposible se cierra con la nota', () => {
    expect(MIG).toContain("evidence ->> 'jobname' IN ('bh-vacuum-full-weekly', 'bh-vacuum-probe')");
    expect(MIG).toContain("status = 'resolved'");
  });

  test('el CI corre el VACUUM FULL con las credenciales del repo', () => {
    expect(WORKFLOW).toContain('schedule:');
    expect(WORKFLOW).toContain("cron: '0 10 * * 0'");
    expect(WORKFLOW).toContain('node scripts/db-vacuum-full.mjs');
    expect(WORKFLOW).toContain('secrets.SUPABASE_ACCESS_TOKEN');
    expect(WORKFLOW).toContain('secrets.SUPABASE_PROJECT_REF');
    /* hay una vía para PROBAR el workflow sin compactar nada (dry-run):
       si no, la única forma de verificar el CI escompactando producción. */
    expect(WORKFLOW).toContain('workflow_dispatch:');
    expect(WORKFLOW).toContain('dry_run:');
    expect(WORKFLOW).toContain("inputs.dry_run && '--dry-run'");
  });

  test('el YAML del workflow es parseable (el 15/12 lo deployed roto)', () => {
    /* BUG REAL: `name: VACUUM FULL (fuera de transaccion: /database/query …)`
       tiene un ": " SIN comillas ⇒ YAML inválido ⇒ GitHub no parsea el
       workflow, lo registra con trigger `push` por defecto y lo falla SIN
       jobs ("This run likely failed because of a workflow file issue").
       El workflow se desplegaba roto y nadie lo veía (el VACUUM FULL del
       domingo no iba a correr nunca).
       REGLA: todo valor con ": " va entre comillas. */
    const malas = WORKFLOW.split('\n')
      .map((l, i) => ({ n: i + 1, l }))
      .filter(({ l }) => /^\s*-\?\s*(name|run|uses|env):\s+[^'"|>#].*:\s/.test(l));
    expect(malas.map((m) => `${m.n}: ${m.l.trim()}`)).toEqual([]);
    /* y el nombre del step va entre comillas (el caso exacto del bug) */
    expect(WORKFLOW).toContain("name: 'VACUUM FULL (fuera de transaccion:");
  });

  test('el script consulta la lista y compacta tabla por tabla (una request por VACUUM)', () => {
    expect(SCRIPT).toContain('public.bh_vacuum_full_targets()');
    expect(SCRIPT).toContain('VACUUM (FULL, ANALYZE)');
    expect(SCRIPT).toContain('/database/query');
    /* si la lista viene vacía, no toca nada */
    expect(SCRIPT).toContain('se aborta sin tocar nada');
    /* y el comportamiento tiene test propio (mock HTTP): parseo del wrapper,
       un VACUUM por request, aborto con lista vacía */
    const unit = read('tests', 'unit', 'db-vacuum-full.test.mts');
    expect(unit.length).toBeGreaterThan(500);
    expect(unit).toContain('VACUUM por request');
  });

  test('el README y AGENTS documentan el rediseño', () => {
    for (const doc of [README, AGENTS]) {
      expect(doc).toContain('bh-db-analyze-weekly');
      expect(doc).toContain('db-maintenance.yml');
      expect(doc).toContain('VACUUM cannot be executed from a function');
    }
  });
});
