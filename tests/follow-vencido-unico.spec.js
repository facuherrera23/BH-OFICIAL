// Guard del fix "el follow-up vencido NO duplica la gestión del lead" (16/12/2026).
//
// Pedido del empleador: *"acordate de sacarle al lead … el follow de vencimiento
// … porque sino tengo que ingresar a dos gestiones a darle completado, ej.
// stefano, tengo más actividades de cosas vencidas que de gestiones"*.
//
// Causa raíz (medida en producción): el cron `crm-operacion-proactiva`
// (11:30 ART) convertía CADA alerta `lead_followup_overdue` en una tarea
// NUEVA de `lead_tasks` titulada "Follow-up vencido: <nombre>" — aunque el
// lead YA tuviera su propia tarea real. 47 tareas auto-generadas (34
// completadas + 13 pendientes), 34 notas extra en el timeline y 20 leads con
// tareas vencidas.
//
// Este spec es ESTÁTtico sobre la migración vigente (la ÚLTIMA definición de
// las RPCs manda: `CREATE OR REPLACE` pisa la anterior) + los dos frontales
// que participant. El guard CONDUCTUAL (feed real en Chromium) vive en
// `tests/crm-lead-panel.spec.js` con el harness `crm-lead-panel-harness.html`.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const MIG = 'supabase/migrations/20261216000001_follow_vencido_unico.sql';
const mig = read(MIG);
const codigo = mig.replace(/--.*$/gm, ''); // los comentarios cuentan el incidente; el CÓDIGO manda
const crm = read('assets/js/admin-crm.js');
const sup = read('assets/js/admin-supervision.js');
const harness = read('tests/helpers/crm-lead-panel-harness.html');

function bloqueFuncion(src, firma) {
  const i = src.indexOf(firma);
  expect(i, 'no se encuentra ' + firma).toBeGreaterThan(-1);
  const fin = src.indexOf('$function$;', i);
  return src.slice(i, fin > 0 ? fin : src.length);
}

test.describe('Follow-up vencido: una sola gestión por lead', () => {
  test('la RPC que convertía alertas en tareas YA NO inserta tareas', () => {
    const fn = bloqueFuncion(codigo, 'CREATE OR REPLACE FUNCTION public.crm_alertas_a_tareas(');
    // El núcleo del fix: la función no puede volver a crear la tarea
    // "Follow-up vencido: X" (era la segunda gestión del mismo lead).
    expect(fn).not.toContain('INSERT INTO public.lead_tasks');
    expect(fn).not.toMatch(/insert\s+into\s+public\.lead_tasks/i);
    // Cuando el lead YA tiene gestión viva, la alerta se apoya en ella.
    expect(fn).toContain("t.status IN ('pendiente', 'en_progreso')");
    expect(fn).toContain('Cubierto por la tarea');
    // Y el lead recalcula su próximo seguimiento con la tarea real
    // (misma regla que `syncLeadFollowup` del front).
    expect(fn).toContain('SET next_followup_at = v_next');
  });

  test('sin gestión ⇒ el follow vencido queda como NOTA (sin fecha de gestión)', () => {
    const fn = bloqueFuncion(codigo, 'CREATE OR REPLACE FUNCTION public.crm_alertas_a_tareas(');
    expect(fn).toContain('INSERT INTO public.lead_activities');
    expect(fn).toContain("'Seguimiento vencido'");
    expect(fn).toContain('sin fecha de gestión');
    // El lead sale de la cola de seguimientos (no vuelve a reclamar).
    expect(fn).toContain('SET next_followup_at = NULL');
    // Idempotente: no duplica la nota si vuelve a pasar.
    expect(fn).toContain("la.description = v_nota");
  });

  test('la cola de alertas no pide lo que la tarea del lead ya dice', () => {
    const fn = bloqueFuncion(codigo, 'CREATE OR REPLACE FUNCTION public.crm_queue_followup_alerts()');
    expect(fn).toContain('not exists');
    expect(fn).toContain('t.due_at <= now()');
    expect(fn.toLowerCase()).toContain("t.status in ('pendiente', 'en_progreso')");
    // El lead colgado (en_espera) y los terminales siguen excluidos.
    expect(fn).toContain("l.stage not in ('cerrado_ganado', 'cerrado_perdido', 'en_espera')");
  });

  test('la limpieza es REVERSIBLE (UPDATE), sin DELETE ni DROP, y con traza', () => {
    expect(codigo).not.toMatch(/DELETE\s+FROM/i);
    expect(codigo).not.toMatch(/TRUNCATE/i);
    expect(codigo).not.toMatch(/DROP\s/i);
    // Los follows auto-generados se cancelan (no se borran).
    expect(codigo).toContain("status = 'cancelada'");
    expect(codigo).toContain("SET status = 'cancelada'");
    // Recalcula el próximo seguimiento de los leads afectados.
    expect(codigo).toContain('UPDATE public.leads l');
    expect(codigo).toContain('next_followup_at = (');
    // Y deja traza en audit_log.
    expect(codigo).toContain('public.insert_audit_log(');
    expect(codigo).toContain("p_action => 'lead_follow_vencido_limpieza'");
  });

  test('las dos RPCs siguen siendo SECURITY DEFINER, search_path fijo y service_role', () => {
    expect((codigo.match(/SET search_path = ''/g) || []).length).toBe(2);
    expect((codigo.match(/SECURITY DEFINER/g) || []).length).toBe(2);
    expect(codigo).toContain('REVOKE ALL ON FUNCTION public.crm_queue_followup_alerts() FROM PUBLIC, anon, authenticated;');
    expect(codigo).toContain('GRANT EXECUTE ON FUNCTION public.crm_queue_followup_alerts() TO service_role;');
    expect(codigo).toContain('REVOKE ALL ON FUNCTION public.crm_alertas_a_tareas(integer, boolean) FROM PUBLIC, anon, authenticated;');
    expect(codigo).toContain('GRANT EXECUTE ON FUNCTION public.crm_alertas_a_tareas(integer, boolean) TO service_role;');
    expect(codigo).not.toContain('GRANT EXECUTE ON FUNCTION public.crm_alertas_a_tareas(integer, boolean) TO anon;');
    expect(codigo).not.toContain('GRANT EXECUTE ON FUNCTION public.crm_alertas_a_tareas(integer, boolean) TO authenticated;');
  });

  test('el feed del lead NO muestra el follow vencido cancelado', () => {
    const iHelper = crm.indexOf('function esTareaFollowVencidoCancelada(');
    expect(iHelper, 'existe el helper esTareaFollowVencidoCancelada').toBeGreaterThan(-1);
    const helper = crm.slice(iHelper, crm.indexOf('\n}', iHelper));
    expect(helper).toContain("'cancelada'");
    expect(helper).toContain('[alert:');
    // Se usa en el render del feed unificado.
    const iTl = crm.indexOf('function buildUnifiedTimeline(');
    expect(iTl).toBeGreaterThan(-1);
    const tl = crm.slice(iTl);
    expect(tl).toContain('if (esTareaFollowVencidoCancelada(t)) return;');
  });

  test('el botón "Convertir en tarea" de Supervisión no duplica la gestión', () => {
    const iAT = sup.indexOf('async function alertToTask(');
    expect(iAT).toBeGreaterThan(-1);
    const fn = sup.slice(iAT, iAT + 4000);
    expect(fn).toContain("alert.alert_type === 'lead_followup_overdue'");
    expect(fn).toContain('yaCubierta: true');
    // La alerta de tarea escalada tampoco crea una segunda igual.
    expect(fn).toContain("alert.alert_type === 'task_overdue_escalated'");
    // El guard va ANTES del insert: si el lead tiene gestión viva, no inserta.
    const iGuard = fn.indexOf("alert.alert_type === 'lead_followup_overdue'");
    const iIns = fn.indexOf(".from('lead_tasks').insert([");
    expect(iGuard).toBeGreaterThan(-1);
    expect(iIns).toBeGreaterThan(iGuard);
    // Y el botón lo cuenta en el toast (el agente ve por qué no se creó).
    expect(sup).toContain('No se creó otra.');
  });

  test('el harness tiene el fixture del follow vencido cancelado (guard conductual)', () => {
    expect(harness).toContain("status: 'cancelada'");
    expect(harness).toContain('[alert:');
    expect(harness).toContain('Follow-up vencido: Lead Con Sugerencias');
  });
});

// ---------------------------------------------------------------------------
// 2ª ronda de la auditoría (17/12/2026): lo que quedó después del fix del 16/12
// ---------------------------------------------------------------------------
// El fix del 16/12 eliminó la tarea duplicada, pero la auditoría del 16/12
// (sólo lectura) encontró 4 problemas que seguían mostrando "la misma gestión"
// DOS veces o pidiendo atención de más:
//
//   BUG 1 — `mi_bandeja` sumaba el lead en "seguimientos" Y en "tareas"
//           (medido: 24 cosas para atender cuando había ~14).
//   BUG 2 — las tareas creadas desde el formulario rápido no sincronizaban
//           `leads.next_followup_at` (el lead quedaba fuera de la cola).
//   BUG 3 — las alertas de "tarea escalada" nunca se cerraban (24 abiertas,
//           0 resueltas) y el botón de Supervisión re-creaba la gestión.
//   BUG 4 — cada escalado metía una nota "Tarea escalada automáticamente" en
//           el timeline del lead (24 notas en 14 leads = el ruido que pidió
//           quitar el empleador).
const MIG2 = 'supabase/migrations/20261217000001_follow_unico_bandeja_escalado.sql';
const mig2 = read(MIG2);
const codigo2 = mig2.replace(/--.*$/gm, '');
const tasks = read('assets/js/admin-crm-tasks.js');

function bloque2(src, desde, hasta) {
  const i = src.indexOf(desde);
  expect(i, 'no se encuentra ' + desde).toBeGreaterThan(-1);
  const j = hasta ? src.indexOf(hasta, i) : src.length;
  return src.slice(i, j > 0 ? j : src.length);
}

test.describe('Follow-up: una sola gestión (2ª ronda — bandeja, escalado y sincronía)', () => {
  test('mi_bandeja NO cuenta el mismo lead dos veces (seguimiento + tarea vencida)', () => {
    const fn = bloque2(codigo2,
      'CREATE OR REPLACE FUNCTION public.mi_bandeja(',
      'CREATE OR REPLACE FUNCTION public.get_sidebar_badge_counts(');
    // La sección de seguimientos excluye los leads que YA tienen gestión vencida.
    expect(fn).toMatch(/AND NOT EXISTS \(\s*SELECT 1 FROM public\.lead_tasks t\s*WHERE t\.lead_id = l\.id/);
    expect(fn).toContain("t.status IN ('pendiente', 'en_progreso')");
    expect(fn).toContain('t.due_at < now()');
    // Aparece en el listado (CTE) y en el conteo (2 veces).
    expect((fn.match(/AND NOT EXISTS \(/g) || []).length).toBe(2);
  });

  test('el badge del sidebar usa la MISMA exclusión (badge == bandeja)', () => {
    const fn = bloque2(codigo2,
      'CREATE OR REPLACE FUNCTION public.get_sidebar_badge_counts(',
      'CREATE OR REPLACE FUNCTION public.crm_escalar_tareas_vencidas(');
    expect(fn).toContain('not exists (');
    expect(fn).toContain("t.status in ('pendiente', 'en_progreso')");
    expect(fn).toContain('t.due_at is not null');
    expect(fn).toContain('t.due_at < now()');
  });

  test('el escalado auto-resuelve las alertas huérfanas y NO inserta nota en el lead', () => {
    const fn = bloque2(codigo2, 'CREATE OR REPLACE FUNCTION public.crm_escalar_tareas_vencidas(');
    // Auto-resolve de la alerta cuya tarea ya no está vigente o cuyo lead no se gestiona.
    expect(fn).toContain("a.alert_type = 'task_overdue_escalated'");
    expect(fn).toContain("SET status = 'resolved'");
    expect(fn).toContain('resolved_at = now()');
    expect(fn).toContain("t.status IN ('pendiente', 'en_progreso')");
    expect(fn).toContain("l.stage IN ('cerrado_ganado', 'cerrado_perdido', 'en_espera')");
    // Y ya NO mete la nota "Tarea escalada automáticamente" en el timeline.
    expect(fn).not.toMatch(/insert\s+into\s+public\.lead_activities/i);
    // La firma no cambia (el cron no se toca).
    expect(fn).toMatch(/CREATE OR REPLACE FUNCTION public\.crm_escalar_tareas_vencidas\(\s*p_dias integer DEFAULT 7,\s*p_dry_run boolean DEFAULT false\s*\)/);
  });

  test('el backfill recalcula next_followup_at de los leads con gestión viva', () => {
    expect(codigo2).toContain('UPDATE public.leads l');
    expect(codigo2).toContain('SET next_followup_at = x.min_due');
    expect(codigo2).toContain('min(due_at) AS min_due');
    expect(codigo2).toContain("WHERE status IN ('pendiente', 'en_progreso')");
    expect(codigo2).toContain('public.insert_audit_log(');
    expect(codigo2).toContain("p_action => 'lead_follow_unico_limpieza'");
  });

  test('la limpieza es ADITIVA: ni DELETE ni DROP ni TRUNCATE', () => {
    expect(codigo2).not.toMatch(/DELETE\s+FROM/i);
    expect(codigo2).not.toMatch(/TRUNCATE/i);
    expect(codigo2).not.toMatch(/DROP\s/i);
  });

  test('las RPCs mantienen los permisos (service_role / authenticated)', () => {
    expect(codigo2).toContain('REVOKE ALL ON FUNCTION public.mi_bandeja(uuid) FROM PUBLIC, anon;');
    expect(codigo2).toContain('GRANT EXECUTE ON FUNCTION public.mi_bandeja(uuid) TO authenticated, service_role;');
    expect(codigo2).toContain('REVOKE ALL ON FUNCTION public.get_sidebar_badge_counts(uuid) FROM PUBLIC, anon;');
    expect(codigo2).toContain('GRANT EXECUTE ON FUNCTION public.get_sidebar_badge_counts(uuid) TO authenticated, service_role;');
    expect(codigo2).toContain('REVOKE ALL ON FUNCTION public.crm_escalar_tareas_vencidas(integer, boolean) FROM PUBLIC, anon, authenticated;');
    expect(codigo2).toContain('GRANT EXECUTE ON FUNCTION public.crm_escalar_tareas_vencidas(integer, boolean) TO service_role;');
    expect(codigo2).not.toContain('GRANT EXECUTE ON FUNCTION public.crm_escalar_tareas_vencidas(integer, boolean) TO authenticated;');
  });

  test('crear una tarea desde el CRM sincroniza next_followup_at', () => {
    // El helper es defensivo (no rompe si el CRM todavía no cargó).
    expect(tasks).toContain('async function sincronizarFollowupLead(leadId)');
    expect(tasks).toContain("window.BH_CRM && typeof window.BH_CRM.syncLeadFollowup === 'function'");
    // Se llama DESPUÉS de cada insert de lead_tasks (las 2 puertas de entrada).
    const inserts = tasks.split(".from('lead_tasks').insert([").length - 1;
    const calls = tasks.split('await sincronizarFollowupLead(leadId);').length - 1;
    expect(inserts).toBe(2);
    expect(calls).toBe(2);
    // Y `syncLeadFollowup` está exportado por el CRM.
    expect(crm).toContain('syncLeadFollowup: syncLeadFollowup');
  });

  test('el feed oculta la nota de escalado automático (sin borrarla)', () => {
    expect(crm).toContain('function esNotaEscaladaAutomatica(a)');
    expect(crm).toContain("a.title === 'Tarea escalada automáticamente'");
    const tl = bloque2(crm, 'function buildUnifiedTimeline(');
    expect(tl).toContain('if (esNotaEscaladaAutomatica(a)) return;');
    // El contador de registros cuenta lo QUE SE VE.
    expect(crm).toContain('function contarActividadesVisibles(');
    expect(crm).toContain('contarActividadesVisibles(activities)');
  });

  test('Supervisión no crea una segunda gestión desde una alerta muerta', () => {
    const fn = bloque2(sup, 'async function alertToTask(');
    const iGuard = fn.indexOf("alert.alert_type === 'task_overdue_escalated'");
    const iIns = fn.indexOf(".from('lead_tasks').insert([");
    expect(iGuard).toBeGreaterThan(-1);
    // El guard va ANTES del insert.
    expect(iIns).toBeGreaterThan(iGuard);
    // Si la tarea original está completada/cancelada → resuelve y NO inserta.
    expect(fn).toContain("esc.data.status !== 'completada' && esc.data.status !== 'cancelada'");
    expect(fn).toContain("status: 'resolved'");
    expect(fn).toContain('no se creó una segunda gestión');
  });

  test('el harness tiene el fixture de la nota de escalado (guard conductual)', () => {
    expect(harness).toContain('Tarea escalada automáticamente');
  });
});
