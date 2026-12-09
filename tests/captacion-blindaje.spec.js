// Blindaje de captación — guard del plan de 5 lotes (09/12/2026).
//
// POR QUÉ EXISTE: el 08/12/2026 se perdió un lead de ZonaProp del día en
// curso y NADIE se enteró. La causa inmediata fue el rango [fromDate, toDate)
// de la API de RELA (toDate EXCLUSIVO + día ART), ya corregida. Pero el
// hallazgo de fondo es más grave que el bug:
//
//   · pg_cron marca "succeeded" porque lo que ejecutó fue el SELECT de
//     net.http_post — la edge function puede fallar por dentro sin que el
//     cron lo note. `bh_check_cron_health` mira status='failed' y no ve NADA.
//     Ese es el hueco EXACTO del blackout.
//   · Una alarma por SILENCIO no puede detectar la pérdida de UN solo día:
//     con la cadencia real (ML 15,3 leads/mes, RELA 13,3 leads/mes, gaps
//     reales de hasta 9 días) cualquier umbral corto es ruido y cualquier
//     umbral largo llega tarde.
//
// QUÉ PROTEGE (todo estático: lee el repo, NO toca la BD ni la red):
//   1. La tabla captura_heartbeats: RLS ON, sin policies, service_role escribe.
//   2. La RPC bh_check_captacion_reconciliacion: SECDEF, search_path fijo,
//      anon NO puede, y tiene las 4 ramas (dead-man, lead sin crear,
//      silencio REPORTADO, intentos fallidos).
//   3. La alarma de silencio está RECALIBRADA (12 días / 288 h, no 48 h).
//   4. La tabla/función NO se puede "desblindar": la alarma de silencio sola
//      no alcanza — tiene que existir heartbeat + reconciliación + ledger.
//   5. Cada barrido deja heartbeat (rela-sync, ml-vis-sweep,
//      ml-questions-sweep, social-comments-sweep) y el helper es fail-soft.
//   6. Los barridos DIARIOS de reconciliación usan ventana >= 30 días.
//   7. social-comments-sweep está en NO_VERIFY (deploy.yml) Y en
//      CALLED_WITHOUT_JWT (functions-deploy.spec.js) — sin eso, el cron
//      muere en silencio con 401.
//   8. El LEDGER DE INTENTOS: contact-submit y tasacion-submit registran
//      CADA intento (ok / duplicado / validación / rate-limit / error) y NO
//      guardan PII.
//   9. form_submit_error: el servidor lo acepta y el cliente lo emite.
//  10. ml-webhook marca el evento vinculado (si no, huérfanos falsos).
//  11. La Voz (canal sin API) aparece en el panel como carga manual.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

const mig = read('supabase', 'migrations', '20261209000002_captura_blindaje.sql');
const migLavoz = read('supabase', 'migrations', '20261209000003_captura_lavoz.sql');
const hbHelper = read('supabase', 'functions', '_shared', 'captura-heartbeat.ts');
const intentoHelper = read('supabase', 'functions', '_shared', 'captura-intento.ts');
const socialShared = read('supabase', 'functions', '_shared', 'social-comments.ts');
const relaSync = read('supabase', 'functions', 'rela-sync', 'index.ts');
const mlSweep = read('supabase', 'functions', 'ml-vis-sweep', 'index.ts');
const mlQuestions = read('supabase', 'functions', 'ml-questions-sweep', 'index.ts');
const socialSweep = read('supabase', 'functions', 'social-comments-sweep', 'index.ts');
const socialComments = read('supabase', 'functions', 'social-comments', 'index.ts');
const mlWebhook = read('supabase', 'functions', 'ml-webhook', 'index.ts');
const contactSubmit = read('supabase', 'functions', 'contact-submit', 'index.ts');
const tasacionSubmit = read('supabase', 'functions', 'tasacion-submit', 'index.ts');
const trackFn = read('supabase', 'functions', 'track-event', 'index.ts');
const landingJs = read('assets', 'js', 'landing-app.js');
const tasacionJs = read('assets', 'js', 'pages', 'tasacion-page.js');
const portales = read('assets', 'js', 'admin-portales.js');
const deployYml = read('.github', 'workflows', 'deploy.yml');
const deploySpec = read('tests', 'functions-deploy.spec.js');

test.describe('blindaje de captación (heartbeat + reconciliación + ledger)', () => {
  /* ------------------------------------------------------------------
     1. La tabla de heartbeats
     ------------------------------------------------------------------ */
  test('captura_heartbeats: RLS ON, sin policies, service_role escribe', () => {
    expect(mig).toContain('CREATE TABLE IF NOT EXISTS public.captura_heartbeats');
    expect(mig).toMatch(/ALTER TABLE public\.captura_heartbeats ENABLE ROW LEVEL SECURITY/);
    expect(mig).toMatch(/REVOKE ALL ON TABLE public\.captura_heartbeats FROM anon, authenticated/);
    expect(mig).toMatch(/GRANT ALL ON TABLE public\.captura_heartbeats TO service_role/);
    expect(mig).not.toMatch(/CREATE POLICY[^;]*captura_heartbeats/i);
  });

  test('captura_heartbeats guarda el RESULTADO de la pasada, no sólo la ejecución', () => {
    const bloque = mig.slice(mig.indexOf('CREATE TABLE IF NOT EXISTS public.captura_heartbeats'));
    const tabla = bloque.slice(0, bloque.indexOf(');'));
    for (const c of [
      'ultima_pasada_at', 'ultima_pasada_ok', 'ultima_pasada_ok_at',
      'ventana_dias', 'encontrados', 'reingeridos', 'errores', 'umbral_min',
    ]) {
      expect(tabla).toContain(c);
    }
  });

  test('los 4 canales quedan sembrados VIVOS (la migración corre antes del deploy)', () => {
    expect(mig).toMatch(/INSERT INTO public\.captura_heartbeats[\s\S]*?ON CONFLICT \(canal\) DO UPDATE SET umbral_min = EXCLUDED\.umbral_min/);
    for (const canal of ['rela', 'ml', 'ml_questions', 'social']) {
      expect(mig).toMatch(new RegExp(`\\('${canal}',\\s*now\\(\\),\\s*true,\\s*now\\(\\)`));
    }
  });

  /* ------------------------------------------------------------------
     2. La RPC de reconciliación
     ------------------------------------------------------------------ */
  test('bh_check_captacion_reconciliacion: SECDEF, search_path fijo, sólo service_role', () => {
    expect(mig).toMatch(/CREATE OR REPLACE FUNCTION public\.bh_check_captacion_reconciliacion\(\)[\s\S]*?SECURITY DEFINER\s+SET search_path = ''/);
    expect(mig).toContain('REVOKE ALL ON FUNCTION public.bh_check_captacion_reconciliacion() FROM PUBLIC, anon, authenticated');
    expect(mig).toContain('GRANT EXECUTE ON FUNCTION public.bh_check_captacion_reconciliacion() TO service_role');
  });

  test('la reconciliación tiene las 4 ramas (dead-man, lead sin crear, silencio, intentos)', () => {
    // (a) dead-man: el canal no dejó heartbeat dentro de su umbral.
    expect(mig).toContain('captura_sweep_sin_heartbeat');
    expect(mig).toContain('make_interval(mins => v_hb.umbral_min)');
    // (b) lead sin crear: el ledger local dice "procesado" pero no hay lead.
    expect(mig).toContain('captura_lead_sin_crear');
    expect(mig).toMatch(/rela_webhook_events[\s\S]{0,200}processed = true[\s\S]{0,120}lead_id IS NULL/);
    expect(mig).toMatch(/'[%']?Evento ML vinculado: '\s*\|\|\s*v_uv/);
    // (c) silencio: se REPORTA (no se alarma acá → no duplicar alertas).
    expect(mig).toMatch(/-- \(c\) SILENCIO recalibrado: se REPORTA/);
    // (d) ledger de intentos del web / tasación.
    expect(mig).toContain('captura_intento_fallido');
    expect(mig).toContain('captura_formulario_roto');
  });

  test('bh_captacion_status expone la sección de reconciliación (misma firma)', () => {
    expect(mig).toMatch(/CREATE OR REPLACE FUNCTION public\.bh_captacion_status\(\)/);
    expect(mig).toContain("'reconciliacion', jsonb_build_object(");
    expect(mig).toContain("'heartbeats'");
    expect(mig).toContain("'lead_sin_crear'");
    expect(mig).toContain("'intentos'");
    // La de LECTURA sigue siendo de authenticated + service_role.
    expect(mig).toContain('REVOKE ALL ON FUNCTION public.bh_captacion_status() FROM PUBLIC, anon');
    expect(mig).toContain('GRANT EXECUTE ON FUNCTION public.bh_captacion_status() TO authenticated, service_role');
  });

  /* ------------------------------------------------------------------
     3. La alarma de silencio recalibrada — y NO como única defensa
     ------------------------------------------------------------------ */
  test('la alarma de silencio está recalibrada contra la cadencia REAL (12 días)', () => {
    expect(mig).toMatch(/CREATE OR REPLACE FUNCTION public\.bh_check_captacion_health\(\s*p_ml_horas_sin_consultas integer DEFAULT 288,\s*p_rela_dias_sin_callbacks integer DEFAULT 12/);
    // El umbral viejo (48 h) era ruido: el dueño terminó ignorando la alarma.
    expect(mig).not.toMatch(/p_ml_horas_sin_consultas integer DEFAULT 48/);
    expect(mig).not.toMatch(/p_rela_dias_sin_callbacks integer DEFAULT 2,/);
  });

  test('la alarma de silencio NO es la única defensa (hay heartbeat + reconciliación + ledger)', () => {
    // Si alguien borra el heartbeat, la reconciliación o el ledger, la alarma
    // de silencio queda como única defensa → vuelve el agujero del blackout.
    expect(mig).toContain('captura_heartbeats');
    expect(mig).toContain('bh_check_captacion_reconciliacion');
    expect(mig).toContain("action = 'captura_intento'");
    expect(hbHelper).toContain('writeCapturaHeartbeat');
    expect(intentoHelper).toContain('registrarIntentoCaptura');
  });

  /* ------------------------------------------------------------------
     4. Los crons
     ------------------------------------------------------------------ */
  test('cron de reconciliación cada 15 minutos', () => {
    expect(mig).toContain("'bh-captacion-reconciliacion-15min'");
    expect(mig).toMatch(/cron\.schedule\(\s*'bh-captacion-reconciliacion-15min',\s*'\*\/15 \* \* \* \*'/);
  });

  test('barridos DIARIOS de reconciliación con ventana de 30 días (recuperar lo perdido)', () => {
    expect(mig).toContain("'rela-contacts-reconcile-daily'");
    expect(mig).toContain("'ml-vis-sweep-reconcile-daily'");
    expect(mig).toMatch(/body := '\{"days": 30, "preview": false\}'::jsonb/);
    expect(mig).toMatch(/body := '\{"days": 30\}'::jsonb/);
  });

  test('barrido horario de comentarios de redes (Meta deja de entregarlos sin avisar)', () => {
    expect(mig).toContain("'social-comments-sweep-hourly'");
    expect(mig).toContain('https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/social-comments-sweep');
  });

  /* ------------------------------------------------------------------
     5. El helper de heartbeat es fail-soft
     ------------------------------------------------------------------ */
  test('el helper de heartbeat NUNCA hace fallar al barrido', () => {
    expect(hbHelper).toMatch(/catch[\s\S]{0,400}console\.error/);
    expect(hbHelper).toContain("'captura_heartbeats'");
    expect(hbHelper).toContain("onConflict: 'canal'");
    // No puede pisar el umbral (que vive en la fila, no en el código).
    expect(hbHelper).not.toContain('umbral_min');
  });

  test('los 4 barridos dejan heartbeat con su resultado real', () => {
    expect(relaSync).toContain("writeCapturaHeartbeat(supabase, 'rela'");
    expect(mlSweep).toContain("writeCapturaHeartbeat(supabase, 'ml'");
    expect(mlQuestions).toContain("writeCapturaHeartbeat(supabase, 'ml_questions'");
    expect(socialSweep).toContain("writeCapturaHeartbeat(supabase, 'social'");
  });

  test('ml-vis-sweep acepta la ventana por body (3 d por defecto, hasta 90)', () => {
    expect(mlSweep).toContain('WINDOW_DAYS_DEFAULT = 3');
    expect(mlSweep).toContain('WINDOW_DAYS_MAX = 90');
    expect(mlSweep).toMatch(/Number\(body\.days \?\? WINDOW_DAYS_DEFAULT\)/);
  });

  /* ------------------------------------------------------------------
     6. El deploy: la función nueva NO_VERIFY + CALLED_WITHOUT_JWT
     ------------------------------------------------------------------ */
  test('social-comments-sweep está en NO_VERIFY (sin eso el cron muere con 401)', () => {
    const m = deployYml.match(/NO_VERIFY=\(([^)]*)\)/);
    expect(m).not.toBeNull();
    expect(m[1]).toMatch(/"social-comments-sweep"/);
  });

  test('social-comments-sweep está en CALLED_WITHOUT_JWT del guard de deploy', () => {
    expect(deploySpec).toMatch(/\{ fn: 'social-comments-sweep', caller: [^}]+\}/);
  });

  test('el motor de comentarios es COMPARTIDO (el panel y el barrido usan el mismo)', () => {
    expect(socialShared).toContain('export async function syncSocialComments');
    expect(socialComments).toContain("from '../_shared/social-comments.ts'");
    expect(socialSweep).toContain("from '../_shared/social-comments.ts'");
    // El panel NO puede mantener su propia copia (feature duplicada).
    expect(socialComments).not.toMatch(/async function syncComments\(platform: string\) \{\s*if \(platform !== 'facebook'/);
  });

  test('el barrido de comentarios es idempotente (upsert ignoreDuplicates)', () => {
    expect(socialShared).toContain("onConflict: 'external_id'");
    expect(socialShared).toContain('ignoreDuplicates: true');
  });

  /* ------------------------------------------------------------------
     7. El LEDGER DE INTENTOS (web / tasación)
     ------------------------------------------------------------------ */
  test('contact-submit registra CADA intento en el ledger', () => {
    expect(contactSubmit).toContain("from '../_shared/captura-intento.ts'");
    expect(contactSubmit).toContain('registrarIntentoCaptura');
    for (const r of ["'ok'", "'duplicado'", "'validacion'", "'rate_limit'", "'error'", "'ignorado'"]) {
      expect(contactSubmit).toContain(`ledger(${r}`);
    }
    // El punto de la pérdida en silencio: el insert del lead falló.
    expect(contactSubmit).toContain("errorCode: 'lead_insert_error'");
  });

  test('tasacion-submit registra CADA intento en el ledger', () => {
    expect(tasacionSubmit).toContain("from '../_shared/captura-intento.ts'");
    expect(tasacionSubmit).toContain('registrarIntentoCaptura');
    expect(tasacionSubmit).toContain("errorCode: 'lead_insert_error'");
  });

  test('el ledger NO guarda PII (ni nombre, ni email, ni teléfono, ni mensaje)', () => {
    // El helper sanea los textos y sólo manda conteos/códigos.
    expect(intentoHelper).toContain('export function sinPII');
    expect(intentoHelper).toContain('[A-Za-z0-9._%+-]+@');
    expect(intentoHelper).toContain("'[email]'");
    expect(intentoHelper).toContain("'[tel]'");
    const cuerpo = intentoHelper.slice(intentoHelper.indexOf('export async function registrarIntentoCaptura'));
    // Ningún campo PII en el metadata que se persiste.
    expect(cuerpo).not.toMatch(/p_metadata:[^}]*\b(email|phone|whatsapp|full_name|message)\b/i);
  });

  test('el ledger NO persiste IP ni user-agent (el ledger es de conteos)', () => {
    // La IP ya la guarda `rate_limit_logs` para el rate-limit; guardar la IP de
    // cada intento sumaría dato personal sin valor diagnóstico (mismo criterio
    // que la ingesta de RELA, que pasa p_ip/p_user_agent en NULL).
    const cuerpo = intentoHelper.slice(intentoHelper.indexOf('export async function registrarIntentoCaptura'));
    expect(cuerpo).toMatch(/p_ip:\s*null/);
    expect(cuerpo).toMatch(/p_user_agent:\s*null/);
    expect(cuerpo).not.toMatch(/p_ip:\s*(ipValida|params\.ip)/);
    expect(cuerpo).not.toMatch(/p_user_agent:\s*params\.userAgent/);
  });

  test('el ledger nunca puede tumbar el envío del formulario', () => {
    const cuerpo = intentoHelper.slice(intentoHelper.indexOf('export async function registrarIntentoCaptura'));
    expect(cuerpo).toMatch(/try \{[\s\S]*?\} catch \(err\) \{/);
    expect(cuerpo).toContain('return false');
  });

  /* ------------------------------------------------------------------
     8. form_submit_error: servidor + cliente
     ------------------------------------------------------------------ */
  test('track-event acepta form_submit_error (whitelist)', () => {
    expect(trackFn).toContain("'form_submit_error'");
  });

  test('el cliente emite form_submit_error cuando el envío falla', () => {
    expect(landingJs).toContain("bhTrack('form_submit_error'");
    expect(tasacionJs).toContain("bhTrack('form_submit_error'");
  });

  /* ------------------------------------------------------------------
     9. ml-webhook: marcar el evento vinculado (huérfanos falsos)
     ------------------------------------------------------------------ */
  test('ml-webhook marca el evento vinculado (si no, huérfanos falsos)', () => {
    expect(mlWebhook).toContain('async function marcarEventoVinculado');
    expect(mlWebhook).toContain('Evento ML vinculado:');
    // El early-return de la pregunta ya respondida debe marcar la cobertura.
    expect(mlWebhook).toMatch(/if \(existingQ\?\.lead_id\) \{[\s\S]{0,300}marcarEventoVinculado/);
  });

  /* ------------------------------------------------------------------
     10. La Voz (canal sin API) en el panel
     ------------------------------------------------------------------ */
  test('La Voz tiene su propio RPC de estado (canal sin API, carga manual)', () => {
    expect(migLavoz).toMatch(/CREATE OR REPLACE FUNCTION public\.bh_captacion_lavoz\(\)[\s\S]*?SECURITY DEFINER\s+SET search_path = ''/);
    expect(migLavoz).toContain("'estado', 'carga_manual'");
    expect(migLavoz).toContain('REVOKE ALL ON FUNCTION public.bh_captacion_lavoz() FROM PUBLIC, anon');
    expect(migLavoz).toContain('GRANT EXECUTE ON FUNCTION public.bh_captacion_lavoz() TO authenticated, service_role');
  });

  test('el panel muestra La Voz y la sección de Reconciliación', () => {
    expect(portales).toContain("rpc('bh_captacion_lavoz')");
    expect(portales).toContain("label: 'La Voz (a mano)'");
    expect(portales).toContain('reconciliacionPanel');
    expect(portales).toContain('st.reconciliacion');
  });
});
