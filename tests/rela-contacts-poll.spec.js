// RELA / ZonaProp — captación de contactos por polling (2026-11-19).
// Guards ESTÁTICOS: no tocan la BD ni la red.
//
// POR QUÉ: los callbacks no se pueden registrar (`PUT
// /v1/configuracion/callbacks` → 500 Access is denied del lado de
// QuintoAndar) y el panel decía "no trae leads". La captación viva es
// GET /v1/inmobiliarias/{codigo}/mensajes, compartida por el cron
// (rela-sync) y el botón (rela-contacts). El histórico DEBE importarse con
// preview previo: crear leads de golpe sin mostrar el impacto está prohibido.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

const SHARED = read('supabase', 'functions', '_shared', 'rela-leads.ts');
const DATES = read('supabase', 'functions', '_shared', 'rela-dates.ts');
const DATES_TEST = read('tests', 'unit', 'rela-dates.test.mts');
const CALLBACKS = read('supabase', 'functions', 'rela-callbacks', 'index.ts');
const SYNC = read('supabase', 'functions', 'rela-sync', 'index.ts');
const CONTACTS = read('supabase', 'functions', 'rela-contacts', 'index.ts');
const MIGRATION = read('supabase', 'migrations', '20261119000001_rela_contacts_poll_cron.sql');
const PORTALES = read('assets', 'js', 'admin-portales.js');
const DEPLOY = read('.github', 'workflows', 'deploy.yml');

test.describe('RELA — captación de contactos por polling', () => {
  test('el motor compartido consulta /mensajes con dedupe por poll:', () => {
    expect(SHARED).toContain('export async function pullRelaContacts');
    expect(SHARED).toContain('/mensajes?');
    expect(SHARED).toContain('fromDate=');
    expect(SHARED).toContain('pageable.size=');
    expect(SHARED).toContain("eventId = `poll:");
    expect(SHARED).toContain('rela_webhook_events');
  });

  test('el mensaje completo viaja al motor (no se recorta a 5 campos)', () => {
    // Bug real pre-deploy: el preview guardaba sólo id/nombre/email/fecha/aviso
    // y el ingest leía telefono/textoMensaje de ese objeto -> siempre NULL.
    expect(SHARED).toContain('result.detalles.push({ ...m })');
    expect(SHARED).toContain('String(m.telefono)');
    expect(SHARED).toContain('m.textoMensaje');
    expect(SHARED).toContain('idAvisoNavplat: m.idAvisoNavplat');
  });

  test('el preview NO escribe y el default del cron es 2 días', () => {
    expect(SHARED).toContain('if (preview)');
    expect(SHARED).toContain('consolidados++');
    expect(SYNC).toContain('body.days ?? 2');
    expect(SYNC).toContain('pullRelaContacts(');
    expect(CONTACTS).toContain('body.days ?? 30');
  });

  test('DRY_RUN frena los avisos pero NO la captación (es gratis)', () => {
    const bloque = SYNC.slice(SYNC.indexOf('if (!cfgRow.dry_run)'), SYNC.indexOf('const results'));
    expect(bloque).toContain('.from(\'rela_listings\')');
    expect(SYNC.indexOf('pullRelaContacts(')).toBeLessThan(SYNC.indexOf('if (!cfgRow.dry_run)'));
    expect(SYNC).toContain('skipped:');
  });

  test('un 521 de la API NO tumba el cron: degrada con traza accionable', () => {
    // Incidente real 2026-11-21: api-zp-sandbox-open.navent.com respondió
    // 521 (Cloudflare "Web server is down") y rela-sync devolvió 500 en cada
    // corrida del cron, sin dejar last_error ni motivo en el response.
    const bloque = SYNC.slice(SYNC.indexOf('const contactDays'), SYNC.indexOf('/* El DRY_RUN'));
    expect(bloque).toContain('try {');
    expect(bloque).toContain('} catch (err) {');
    expect(bloque).toContain('contactsError');
    expect(bloque).toContain('console.error(');
    expect(SYNC).toContain('degraded: true');
    expect(SYNC).toContain('contacts_error: contactsError');
    expect(SYNC).toContain('...(contactsError ? { last_error: contactsError } : {})');
    // El success path NO puede perder el resumen de contactos.
    expect(SYNC).toContain(': { contacts })');
  });

  test('callback y polling comparten el mismo motor de leads', () => {
    expect(CALLBACKS).toContain('ingestRelaContact');
    expect(CALLBACKS).toContain("from '../_shared/rela-leads.ts'");
    expect(SYNC).toContain("from '../_shared/rela-leads.ts'");
    expect(CONTACTS).toContain("from '../_shared/rela-leads.ts'");
    // Los labels del enum son los reales (inventar uno da 22P02 silencioso).
    expect(SHARED).toContain('("cerrado_ganado","cerrado_perdido")');
  });

  test('SLA: TODO lead RELA nace con tarea "Primer contacto" y reloj (auditoría 2026-12-02)', () => {
    // El punto único es ingestRelaContact (callbacks + cron + botón pasan por
    // acá): debe llamar al helper compartido en los DOS caminos — lead nuevo y
    // consolidado — con el mismo canal que muestran los demás orígenes.
    expect(SHARED).toContain("import { ensureFirstContactTask } from './firstContact.ts';");
    const llamadas = SHARED.match(/await ensureFirstContactTask\(/g) || [];
    expect(llamadas.length).toBe(2);
    expect(SHARED).toContain("channelLabel: 'ZonaProp'");
    // Lead nuevo: la llamada va DESPUÉS del insert y ANTES del return.
    const iInsert = SHARED.indexOf(".from('leads')");
    const iAlta = SHARED.indexOf('ensureFirstContactTask(supabase, String(lead.id)');
    const iReturn = SHARED.indexOf("return { lead_id: String(lead.id), created: true, consolidated: false };");
    expect(iAlta).toBeGreaterThan(iInsert);
    expect(iAlta).toBeLessThan(iReturn);
    // Consolidado: la llamada va tras el merge (reinicio del reloj si nunca
    // hubo contacto — mismo criterio que contact-submit para dups).
    const iMerge = SHARED.indexOf('mergeRelaEventIntoLead(supabase, String(existing.id)');
    const iDup = SHARED.indexOf('ensureFirstContactTask(supabase, String(existing.id)');
    expect(iDup).toBeGreaterThan(iMerge);
    // El helper compartido existe y es best-effort (no lanza): si la tarea
    // falla, el lead igual entra al CRM.
    const fc = read('supabase', 'functions', '_shared', 'firstContact.ts');
    expect(fc).toContain('export async function ensureFirstContactTask(');
    expect(fc).toContain('export const FIRST_CONTACT_TASK_TITLE =');
  });

  test('rela-contacts exige JWT y rol, y audita preview e importación', () => {
    expect(CONTACTS).toContain("WRITE_ROLES = ['super_admin', 'broker']");
    expect(CONTACTS).toContain("auth.startsWith('Bearer ')");
    expect(CONTACTS).toContain("body.preview === true");
    expect(CONTACTS).toContain('rela_contacts_preview');
    expect(CONTACTS).toContain('rela_contacts_pull');
    expect(CONTACTS).toContain("supabase.rpc('insert_audit_log'");
    // verify_jwt ON: NO debe figurar en NO_VERIFY del CI.
    expect(DEPLOY).not.toContain('"rela-contacts"');
    expect(DEPLOY).toContain('"rela-sync"');
  });

  test('el cron usa URL hardcodeada + secreto de zernio_config', () => {
    expect(MIGRATION).toContain("cron.schedule(");
    expect(MIGRATION).toContain("'rela-contacts-poll'");
    expect(MIGRATION).toContain("'*/10 * * * *'");
    expect(MIGRATION).toContain("https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/rela-sync");
    expect(MIGRATION).toContain("'x-sync-secret'");
    expect(MIGRATION).toContain("key = 'sync_secret'");
    expect(MIGRATION).toContain("'{\"days\": 2}'::jsonb");
    // current_setting('app.settings.*') devuelve NULL en este proyecto.
    // (el comentario de la migración lo menciona; se analiza sólo el SQL)
    const sql = MIGRATION.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect(sql).not.toContain('current_setting(');
  });

  test('el panel muestra el preview antes de importar', () => {
    expect(PORTALES).toContain('data-action="relaPullContacts"');
    expect(PORTALES).toContain('window.adminApp.relaPullContacts');
    expect(PORTALES).toContain('window.adminApp.relaImportContacts');
    expect(PORTALES).toContain("preview: true");
    expect(PORTALES).toContain("preview: false");
    expect(PORTALES).toContain("'rela-contacts'");
    // El botón de importar SOLO existe en el resumen del preview.
    const summary = PORTALES.slice(PORTALES.indexOf('function relaContactsSummary'), PORTALES.indexOf('window.adminApp.relaPullContacts'));
    expect(summary).toContain('res.preview &&');
    expect(summary).toContain('data-action="relaImportContacts"');
    expect(PORTALES).toContain('Vista previa — no se creó ningún lead todavía');
  });

  test('la delegación genérica rutea data-action a window.adminApp', () => {
    const APP = read('assets', 'js', 'admin-app.js');
    expect(APP).toContain("window.adminApp[btn.dataset.action]");
  });

  test('el rango de fechas es [fromDate, toDate) y cubre el día en curso', () => {
    // Incidente real 08/12/2026: el employer's lead de Lucrecia (ZonaProp,
    // tel. 3516 74-4170) NO entró al CRM y reportó "NO INGRESO AL CRM".
    // Causa raíz medida contra la API real: toDate es EXCLUSIVO. El poll
    // pedía toDate = hoy → el día en curso NUNCA aparecía.
    expect(DATES).toContain('toDate es EXCLUSIVO');
    expect(DATES).toContain('export function relaDateRange(');
    // El toDate se calcula como el día SIGUIENTE (+24h), no el de hoy.
    expect(DATES).toMatch(/toDate:\s*relaDateParam\(new Date\(now\.getTime\(\) \+ 24 \* 3600_000\)\)/);
    // El rango que se PIDE al servidor lleva margen por los dos lados.
    expect(DATES).toContain('export const RELA_DATE_MARGIN_DAYS');
    expect(DATES).toContain('export function relaServerRange(');
    expect(DATES).toMatch(/relaServerRange[\s\S]{0,900}RELA_DATE_MARGIN_DAYS/);
    // Los días se calculan en ART (UTC-3), que es como fecha la API.
    expect(DATES).toContain('- 3 * 3600_000');
    expect(DATES).toContain('export function artDayStartMs(');
    // El motor usa el módulo puro (nunca una copia de la lógica).
    expect(SHARED).toContain("from './rela-dates.ts'");
    expect(SHARED).toContain('const { fromDate, toDate } = relaDateRange(days)');
    expect(SHARED).toContain('const server = relaServerRange(days)');
    expect(SHARED).not.toMatch(/fromDate:\s*relaDateParam\([^)]*getTime\(\)\)\s*,/);
  });

  test('el filtro DEFINITIVO de la ventana se aplica en el cliente (día ART)', () => {
    // El servidor puede cambiar la semántica del rango: el recorte final
    // es nuestro, con el día ART exacto. Sin `fecha` no se puede clasificar
    // → se conserva (preferimos importar de más antes que perder un lead).
    expect(DATES).toContain('export function enVentanaRela(');
    expect(DATES).toMatch(/if \(!Number\.isFinite\(f\) \|\| f <= 0\) return true;/);
    expect(SHARED).toContain('const ventanaDesde = artDayStartMs(fromDate)');
    expect(SHARED).toContain('const ventanaHasta = artDayStartMs(toDate)');
    expect(SHARED).toContain('enVentanaRela((raw as RelaContact).fecha, ventanaDesde, ventanaHasta)');
    expect(SHARED).toContain('result.total = enVentana.length');
  });

  test('red de seguridad: si el rango server-side vuelve vacío, hay fallback sin rango', () => {
    // Si Navent cambia (o rompe) el filtro por fecha del API, el poll no
    // puede quedarse ciego: se reintenta SIN rango y el filtro del cliente
    // decide. Antes el lead se perdía en silencio.
    expect(SHARED).toContain('async function pullRelaContactRows(');
    expect(SHARED).toMatch(/if \(!result\.detalles\.length\) \{[\s\S]{0,400}null, null, pageSize/);
    expect(SHARED).toContain('se reintenta SIN rango y se filtra por fecha ART');
  });

  test('la semántica de fechas está fijada por tests unitarios', () => {
    // tests/unit/rela-dates.test.mts (node --test): fija toDate exclusivo,
    // la ventana ART, el margen del servidor y el fallback sin fecha.
    expect(DATES_TEST).toContain("from '../../supabase/functions/_shared/rela-dates.ts'");
    expect(DATES_TEST).toContain('la ventana EXACTA incluye el día en curso');
    expect(DATES_TEST).toContain('el rango del SERVIDOR lleva margen por ambos lados');
    expect(DATES_TEST).toContain('conserva lo que no tiene fecha');
  });

  test('el paso a producción está preparado por escrito, sin credenciales en el repo', () => {
    const docs = read('docs', 'integrations', 'RELA.md');
    const email = read('docs', 'integrations', 'RELA-EMAIL-QUINTOANDAR.md');
    const checklist = docs.slice(docs.indexOf('### Checklist: pasar RELA a producción'), docs.indexOf('## Arquitectura'));
    expect(checklist).toContain('RELA_BASE_URL=https://api-zp-open.navent.com');
    expect(checklist).toContain('RELA_CLIENT_SECRET');
    expect(checklist).toContain("update rela_config set base_url='https://api-zp-open.navent.com'");
    expect(checklist).toContain('dry_run');
    // El secreto nunca va al repo: sólo el placeholder del comando.
    expect(checklist).not.toMatch(/client_secret\s*[:=]\s*['"][A-Za-z0-9_-]{16,}/);
    // El reclamo actual pide fecha de vuelta del 521, callbacks y pack/créditos.
    expect(email).toContain('SP-61526');
    expect(email).toContain('integracion@ar.quintoandar.com');
    expect(email).toContain('Access is denied');
    expect(email).toContain('521');
    expect(email).toContain('Facundo Herrera Orquera');
  });
});
