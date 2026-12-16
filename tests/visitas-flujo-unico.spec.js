// VISITAS — un único camino de cierre + la etapa del lead la manda la DB.
//
// Contexto (09/12/2026, pedido del empleador: "lo de visita en CRM, hay una
// cosa que no entiendo bien el funcionamiento"): el módulo se contradecía
// según DÓNDE se cerraba una visita:
//   · Ficha del lead ("Completar…" / "Fui") → el JS pisaba `stage =
//     'visita_realizada'` a la fuerza (sin filtro: bajaba de 'negociacion') y
//     no preguntaba nada.
//   · Agenda, modal de la visita → `confirm()` NATIVO y el lead saltaba
//     DIRECTO a 'negociacion' (sin pasar por 'visita_realizada'), con un
//     update SIN filtro de etapa.
//   · Agenda, check-out → ni negociaba ni preguntaba.
//   · "No fui" (no_show) → el lead quedaba CLAVADO en 'visita_agendada'
//     (el trigger de reversa sólo miraba 'cancelada').
//
// Guardas:
//   1) el JS NO pisa la etapa al cerrar una visita (la mueve la DB),
//   2) los 4 caminos de cierre pasan por el MISMO helper (trasCerrarVisita),
//   3) el paso a 'negociacion' usa el diálogo del panel y filtra la etapa,
//   4) la pestaña de WhatsApp se abre antes del primer await (popup blocker),
//   5) la migración revierte con 'no_show' y reconcilia los leads huérfanos.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const crm = read('assets/js/admin-crm.js');
const agenda = read('assets/js/admin-agenda.js');
const migr = read('supabase/migrations/20261209000007_visitas_no_show_revierte_etapa.sql');

/* Quita comentarios (para no contar palabras dentro de la prosa). */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ');
}

/* Extrae una función por nombre (balance de llaves). */
function extractFn(src, name) {
  const start = src.indexOf('async function ' + name + '(');
  if (start === -1) throw new Error('no existe ' + name);
  const braceStart = src.indexOf('{', start);
  let depth = 0, i = braceStart;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('llaves sin cerrar en ' + name);
}

/* ── 1) El JS no pisa la etapa del lead al cerrar una visita ─────────────── */
test.describe('Visitas — la etapa la manda la DB, no el JS', () => {
  test('updateVisitStatus no hace update({stage}) al completar', () => {
    const fn = crm.slice(crm.indexOf('async function updateVisitStatus('), crm.indexOf('async function cerrarVisitaRapido('));
    expect(fn.length).toBeGreaterThan(200);
    expect(fn).not.toMatch(/from\('leads'\)\s*\.update\(\{\s*stage:/);
    expect(fn).not.toContain("stage: 'visita_realizada'");
    /* el cierre sigue ofreciendo la encuesta, pero por el helper único */
    expect(fn).toContain('trasCerrarVisita(leadId, visitId, panel)');
  });

  test('cerrarVisitaRapido no hace update({stage}) al marcar "Fui"', () => {
    const fn = crm.slice(crm.indexOf('async function cerrarVisitaRapido('), crm.indexOf('/* ── FIX 2026-12-09: UN ÚNICO CAMINO'));
    expect(fn.length).toBeGreaterThan(200);
    expect(fn).not.toMatch(/from\('leads'\)\s*\.update\(\{\s*stage:/);
    expect(fn).not.toContain("stage: 'visita_realizada'");
    expect(fn).toContain('trasCerrarVisita(v.lead_id, visitId, null, popupPre || null)');
  });

  test('la etapa de una visita completada la mueve el trigger de la DB', () => {
    /* el helper NO decide la etapa: sólo ofrece llevarla a negociación */
    const fn = extractFn(crm, 'trasCerrarVisita');
    expect(fn).toContain(".in('stage', ['visita_realizada'])");
    expect(fn).toContain("stage: 'negociacion'");
    /* la negociación sólo se propone si el lead quedó en 'visita_realizada' */
    expect(fn).toContain("lr.data.stage === 'visita_realizada'");
  });
});

/* ── 2) Un único camino de cierre ────────────────────────────────────────── */
test.describe('Visitas — un único camino de cierre', () => {
  test('el helper está exportado por el CRM', () => {
    expect(crm).toContain('trasCerrarVisita: trasCerrarVisita');
  });

  test('el modal de la Agenda delega el cierre (sin confirm() nativo)', () => {
    expect(agenda).toContain('window.BH_CRM.trasCerrarVisita(newLeadId, editingVisitId, null)');
    expect(agenda).not.toContain('confirm(\'¿Mover el lead a "Negociación"?\')');
  });

  test('el check-out de la Agenda delega el mismo cierre', () => {
    const fn = agenda.slice(agenda.indexOf('window.adminApp.checkoutVisit'), agenda.indexOf('function remindUpcomingVisits'));
    expect(fn.length).toBeGreaterThan(200);
    expect(fn).toContain('window.BH_CRM.trasCerrarVisita(v.lead_id, id, null)');
  });

  test('la negociación se pregunta con el diálogo del panel', () => {
    const fn = extractFn(crm, 'trasCerrarVisita');
    expect(fn).toContain('window.showConfirmDialog');
    expect(fn).toContain('¿Pasás el lead a Negociación?');
  });

  test('la pestaña de WhatsApp se abre ANTES del primer await (popup blocker)', () => {
    const fn = stripComments(extractFn(crm, 'trasCerrarVisita'));
    const open = fn.indexOf("window.open('about:blank'");
    const firstAwait = fn.indexOf('await ');
    expect(open).toBeGreaterThan(-1);
    expect(open).toBeLessThan(firstAwait);
    /* y se reutiliza en el envío de la encuesta */
    expect(fn).toContain('offerSurveyAfterVisit(leadId, visitId, panel || null, true, popup)');
    expect(crm).toContain('async function sendSurveyForProperty(lead, propId, propTitle, panel, openEarly, popupPre)');
  });
});

/* ── 3) Conductual: el helper real contra un cliente Supabase falso ──────── */
test.describe('Visitas — comportamiento de trasCerrarVisita', () => {
  function montar(leadStage, confirmar) {
    const calls = { updates: [], survey: 0, opened: 0, closed: 0 };
    const popup = { close() { calls.closed++; } };
    const db = () => ({
      from(table) {
        return {
          select() {
            return {
              eq() {
                return { async maybeSingle() { return { data: { id: 'L1', stage: leadStage }, error: null }; } };
              }
            };
          },
          update(patch) {
            const rec = { table, patch, filters: {} };
            const chain = {
              eq(col, val) { rec.filters[col] = val; return chain; },
              in(col, vals) {
                rec.filters[col] = vals;
                calls.updates.push(rec);
                return Promise.resolve({ error: null, data: null });
              }
            };
            return chain;
          }
        };
      }
    });
    const ctx = {
      db,
      toast() {},
      console,
      offerSurveyAfterVisit: async () => { calls.survey++; },
      window: {
        open() { calls.opened++; return popup; },
        showConfirmDialog: async () => confirmar
      }
    };
    vm.createContext(ctx);
    vm.runInContext(extractFn(crm, 'trasCerrarVisita') + '\nglobalThis.__fn = trasCerrarVisita;', ctx);
    return { calls, run: ctx.__fn };
  }

  test('lead en negociación → NO se pisa la etapa, pero se ofrece la encuesta', async () => {
    const { calls, run } = montar('negociacion', true);
    await run('L1', 'V1', null);
    expect(calls.updates.length).toBe(0);
    expect(calls.survey).toBe(1);
  });

  test('lead en visita_realizada + confirmación → pasa a negociación con filtro de etapa', async () => {
    const { calls, run } = montar('visita_realizada', true);
    await run('L1', 'V1', null);
    expect(calls.updates.length).toBe(1);
    expect(calls.updates[0].patch.stage).toBe('negociacion');
    expect(calls.updates[0].filters.id).toBe('L1');
    expect(calls.updates[0].filters.stage).toEqual(['visita_realizada']);
    expect(calls.survey).toBe(1);
  });

  test('el agente dice NO → el lead queda en visita_realizada y se ofrece la encuesta', async () => {
    const { calls, run } = montar('visita_realizada', false);
    await run('L1', 'V1', null);
    expect(calls.updates.length).toBe(0);
    expect(calls.survey).toBe(1);
  });

  test('el popup se abre aunque el lead no esté en visita_realizada', async () => {
    const { calls, run } = montar('negociacion', false);
    await run('L1', 'V1', null);
    expect(calls.opened).toBe(1);
  });
});

/* ── 4) La migración: "No fui" también revierte + reconciliación ─────────── */
test.describe('Visitas — migración de reversa (no_show) y reconciliación', () => {
  test('la reversa dispara con cancelada Y no_show', () => {
    expect(migr).toContain("NEW.status IN ('cancelada', 'no_show')");
    expect(migr).toContain('count_pending_visits_for_lead(NEW.lead_id) = 0');
    expect(migr).toContain("stage = 'contactado'");
    /* nunca pisa negociación ni un cierre */
    expect(migr).toContain("AND stage = 'visita_agendada'");
  });

  test('una visita en curso cuenta como visita viva', () => {
    expect(migr).toContain("status IN ('pendiente', 'confirmada', 'en_curso')");
  });

  test('reconcilia los leads en visita_agendada sin visitas vivas, con traza', () => {
    expect(migr).toContain('visita_stage_revert');
    expect(migr).toContain('reconciliacion_visitas');
    expect(migr).toContain("l.stage = 'visita_agendada'");
  });

  test('la migración respeta el hardening (search_path + grants)', () => {
    expect(migr).toContain("SET search_path = ''");
    expect(migr).toContain('REVOKE ALL ON FUNCTION public.count_pending_visits_for_lead(uuid) FROM PUBLIC, anon');
    expect(migr).toContain('GRANT EXECUTE ON FUNCTION public.count_pending_visits_for_lead(uuid) TO authenticated, service_role');
    expect(migr).toContain('REVOKE ALL ON FUNCTION public.trg_visits_lead_cancel_revert() FROM PUBLIC, anon');
  });
});
