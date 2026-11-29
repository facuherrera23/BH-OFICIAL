// Vencimientos de contratos de alquiler → owner_tasks (P2, 2026-11-29).
//
// Guards de la clase de bug que ya costó 4 crons en este proyecto: cron con
// verify_jwt ON (401 antes de correr), URL armada con current_setting (NULL),
// y dry_run que escribe igual. Además protege las reglas de negocio measures
// contra datos reales: administración activa, ownerMap, sin agente inventado,
// dedup por descripción y due_date en ART.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// Normalizar EOL: el archivo se checkout con CRLF en Windows y los guards
// buscan secuencias con '\n'; sin esto el test falla por el salto de línea,
// no por el código (bug de guard, no de la edge function).
const fn = read('supabase/functions/alquileres-contract-reminder/index.ts').replace(/\r\n/g, '\n');
const cron = read('supabase/migrations/20261129000002_alquileres_contract_tasks.sql');
const enable = read('supabase/migrations/20261129000003_alquileres_contract_tasks_enable.sql');
const deployYml = read('.github/workflows/deploy.yml');

test.describe('Alquileres — vencimientos de contrato en el CRM', () => {
  test('el cron arranca en dry_run a las 08:00 ART con el patrón que funciona', () => {
    expect(cron).toContain("cron.schedule(");
    expect(cron).toContain("'alquileres-contract-reminder'");
    expect(cron).toContain("'0 11 * * *'"); // 08:00 ART = 11:00 UTC
    expect(cron).toContain(
      'https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/alquileres-contract-reminder',
    );
    expect(cron).toContain('x-sync-secret');
    expect(cron).toContain("value->>'secret' FROM public.zernio_config WHERE key = 'sync_secret'");
    expect(cron).toContain('timeout_milliseconds := 30000');
    expect(cron).not.toContain('current_setting(');
    expect(cron).toContain("cron.unschedule('alquileres-contract-reminder')");
    expect(cron).toContain("body := '{\"dry_run\":true}'::jsonb");
  });

  test('índice único parcial: una tarea por dueño + descripción, sin tocar otras tareas', () => {
    expect(cron).toContain('CREATE UNIQUE INDEX IF NOT EXISTS owner_tasks_alq_renovacion_unique');
    expect(cron).toContain('ON public.owner_tasks (owner_id, description)');
    expect(cron).toContain("WHERE description LIKE 'Renovación contrato %'");
    expect(cron).not.toMatch(/DELETE|TRUNCATE|DROP/i);
  });

  test('la habilitación usa alter_job (conserva jobid) y NO deja dry_run en el comando', () => {
    expect(enable).toContain('cron.alter_job(');
    expect(enable).not.toContain('cron.unschedule(');
    expect(enable).not.toContain('cron.schedule(');
    expect(enable).toContain("WHERE jobname = 'alquileres-contract-reminder'");
    expect(enable).toContain('job_id => v_jobid');
    expect(enable).toContain("body := '{}'::jsonb");
    const sqlSinComentarios = enable.replace(/--.*$/gm, '');
    expect(sqlSinComentarios).not.toContain('dry_run');
    expect(enable).toContain('x-sync-secret');
    expect(enable).toContain('timeout_milliseconds := 30000');
    expect(enable).not.toContain('current_setting(');
    expect(enable).not.toMatch(/DELETE|TRUNCATE|DROP/i);
  });

  test('la función está en NO_VERIFY y en el mapa de llamadores sin JWT', () => {
    const noVerify = deployYml.match(/NO_VERIFY=\(([^)]*)\)/);
    expect(noVerify, 'NO_VERIFY sin comentarios con ) adentro').not.toBeNull();
    expect(noVerify[1]).toContain('"alquileres-contract-reminder"');

    const guard = read('tests/functions-deploy.spec.js');
    expect(guard).toContain("{ fn: 'alquileres-contract-reminder'");
  });

  test('autenticación: x-sync-secret se valida ANTES de leer alquileres_state', () => {
    expect(fn).toContain("req.headers.get('x-sync-secret')");
    expect(fn).toContain(".eq('key', 'sync_secret')");
    const auth = fn.indexOf('No autorizado');
    const lectura = fn.indexOf("from('alquileres_state')");
    expect(auth).toBeGreaterThan(-1);
    expect(lectura).toBeGreaterThan(auth);
  });

  test('sólo administraciones activas (props + corr.n), igual que el dashboard', () => {
    expect(fn).toContain("const nombre = String((st.corr || {}).n || '').trim()");
    expect(fn).toContain('if (!nombre) continue;');
    expect(fn).toContain('if (!Array.isArray(props) || props.length === 0) continue;');
  });

  test('la clave del propietario es la MISMA de own(p) del core', () => {
    expect(fn).toContain("String(cod ?? '').split(/[^0-9a-zA-Z]+/)[0]");
    expect(fn).toContain('const mapa = (st.ownerMap || {})');
    expect(fn).toContain('sin_owner_map');
    expect(fn).not.toContain("split_part(");
  });

  test('ventana 0..3 meses en ART y due_date laborable (09:00 del día de fin)', () => {
    expect(fn).toContain('const VENTANA_MESES = 3');
    expect(fn).toContain("timeZone: 'America/Argentina/Buenos_Aires'");
    expect(fn).toContain('diffMeses(fin, hoy)');
    expect(fn).toContain('d < 0 || d > VENTANA_MESES');
    expect(fn).toContain('${fin}T09:00:00-03:00');
    expect(fn).toContain('remind_before_minutes: 1440');
  });

  test('nunca inventa agente: sólo owners.agent_id activo y no borrado', () => {
    expect(fn).toContain(".select('id, full_name, status, agent_id')");
    expect(fn).toContain(".eq('status', 'activo')");
    expect(fn).toContain(".is('deleted_at', null)");
    expect(fn).toContain('owner.agent_id && agentSet.has(owner.agent_id) ? owner.agent_id : null');
    expect(fn).toContain("owner.status !== 'activo'");
  });

  test('dry_run calcula todo pero NO escribe owner_tasks ni audit_log', () => {
    const dry = fn.indexOf('if (dryRun) return jsonResponse(200, resumen, req);');
    const insert = fn.indexOf(".from('owner_tasks')\n        .insert(row)");
    expect(dry).toBeGreaterThan(-1);
    expect(insert).toBeGreaterThan(dry);
    expect(fn).toContain('const dryRun = body.dry_run === true');
    expect(fn.slice(dry, insert)).not.toContain('.insert(');
    expect(fn).not.toContain('.delete(');
    expect(fn).not.toContain('.update(');
  });

  test('dedup por descripción exacta y traza best-effort en audit_log', () => {
    expect(fn).toContain("const PREFIX = 'Renovación contrato '");
    expect(fn).toContain('descripcionTarea(cod, fin)');
    expect(fn).toContain('yaExisten.has(');
    expect(fn).toContain("action: 'alq_contract_task'");
    expect(fn).toContain("module: 'alquileres'");
    expect(fn).toContain("table_name: 'owner_tasks'");
    // La traza envuelta en try/catch: un fallo de audit no tumba la tarea.
    const traza = fn.indexOf('await supabase.from(\'audit_log\').insert(');
    expect(traza).toBeGreaterThan(-1);
    expect(fn.slice(traza - 120, traza)).toContain('try {');
  });

  test('no reenvía correos: la alerta la da owner-tasks-reminder (ya existente)', () => {
    expect(fn).not.toContain('api.brevo.com');
    expect(fn).not.toContain('sendBrevoEmail');
    expect(fn).toContain('owner-tasks-reminder');
  });
});
