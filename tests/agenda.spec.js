// Agenda/Visitas — guards de regresión (rondas 1-5).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

test.describe('Agenda/Visitas — estructura del módulo', () => {
  test('modal de visita usa input date (con año) y selector de lead', async ({ request }) => {
    const html = await (await request.get('/admin.html')).text();
    expect(html).toContain('id="visitDateDay"');
    expect(html).toContain('type="date"');
    expect(html).toContain('id="visitDateTime"');
    expect(html).toContain('id="visitLeadSelectEl"');
    expect(html).toContain('id="visitCopyLinkBtn"');
    expect(html).toContain('id="visitGCalBtn"');
    // KPI strip con asistencia:
    expect(html).toContain('id="agendaKpiAsistencia"');
    expect(html).toContain('id="agendaKpiVencidas"');
  });

  test('la agenda carga visitas excluyendo eliminadas y con ventana temporal', async ({ request }) => {
    const js = await (await request.get('/assets/js/admin-agenda.js')).text();
    expect(js).toContain("is('deleted_at', null)");
    expect(js).toContain('loadLeadContextForVisit');
    expect(js).toContain('refreshBrokerSlots');
    expect(js).toContain('calShareDayBtn');
  });

  test('confirmar-visita incluye la propiedad en el detalle', async ({ request }) => {
    const html = await (await request.get('/confirmar-visita.html')).text();
    expect(html).toContain('id="detailPropertyRow"');
    const js = await (await request.get('/assets/js/pages/confirmar-visita-page.js')).text();
    expect(js).toContain('p_reason');
    expect(js).toContain('America/Argentina/Buenos_Aires');
  });

  test('admin-crm tiene acciones completas de visitas (confirmar/progreso/completar/cancelar)', async ({ request }) => {
    const js = await (await request.get('/assets/js/admin-crm.js')).text();
    expect(js).toContain("'en_curso'");
    expect(js).toContain('data-visit-action="start"');
    expect(js).toContain('data-visit-action="complete"');
    expect(js).toContain('data-visit-action="cancel"');
    expect(js).toContain('data-visit-action="duplicate"');
    expect(js).toContain('data-visit-action="reschedule"');
  });

  test('admin-crm: encuesta de visita (botones, envío por WhatsApp y estado)', async ({ request }) => {
    const js = await (await request.get('/assets/js/admin-crm.js')).text();
    expect(js).toContain('sendSurveyForProperty');
    expect(js).toContain('ensureSurveyToken');
    expect(js).toContain('id="crmSurveyBtn"');
    expect(js).toContain('data-survey-action="send"');
    expect(js).toContain('/encuesta.html?token=');
    expect(js).toContain('visit_surveys');
    const encuesta = await (await request.get('/encuesta.html')).text();
    expect(encuesta).toContain('id="s_general"');
    expect(encuesta).toContain('id="comprariaChips"');
  });

  test('visitas: drag&drop reprogramación presente', async ({ request }) => {
    const js = await (await request.get('/assets/js/admin-agenda.js')).text();
    expect(js).toContain('rescheduleVisitToDay');
    expect(js).toContain('dataTransfer');
  });
});

// ---------------------------------------------------------------------------
// 1/12 — LA VISITA NACE AGENDADA (pedido del dueño: encuestas con la secuencia
// completa "agendá → visitá → encuesta"). El hueco era el formulario de la
// Agenda: permitía crear la visita DIRECTAMENTE 'completada' y así saltarse
// el candado de encuestas (20261201000003). Tres capas:
// ---------------------------------------------------------------------------
test.describe('Agenda/Visitas — la visita nace agendada (1/12)', () => {
  test('el ALTA de visita no ofrece estado (y el submit fuerza pendiente)', async ({ request }) => {
    const html = await (await request.get('/admin.html')).text();
    expect(html).toContain('id="visitStatusField"');
    expect(html).toContain('id="visitStatusSelect"');
    const js = await (await request.get('/assets/js/admin-agenda.js')).text();
    // Los DOS abridores de alta ocultan el campo y bloquean el select.
    const veces = (js.match(/statusField\.style\.display = 'none'/g) || []).length;
    expect(veces, 'los 2 caminos de alta (btnNewVisit y openVisitModal) ocultan el estado').toBe(2);
    expect((js.match(/statusSel\.disabled = true/g) || [])).toHaveLength(2);
    // El submit fuerza pendiente en el alta (el select disabled no viaja).
    expect(js).toContain("if (!editingVisitId) data.status = 'pendiente';");
    // Y en EDICIÓN el estado vuelve (ahí vive el ciclo de vida de la visita).
    const iEdit = js.indexOf('editingVisitId = id;');
    expect(js.slice(iEdit, iEdit + 500)).toContain("statusField.style.display = ''");
    expect(js.slice(iEdit, iEdit + 500)).toContain('statusSel.disabled = false');
  });

  test('la DB rechaza una visita que no nazca agendada (trigger)', () => {
    const mig = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '20261201000004_visits_nacen_agendadas.sql'), 'utf8');
    expect(mig).toContain('CREATE TRIGGER trg_visits_scheduled_birth');
    expect(mig).toContain("NEW.status NOT IN ('pendiente', 'confirmada')");
    expect(mig).toContain("SET search_path = ''");
    // Convención del repo: sin EXECUTE público en funciones nuevas.
    expect(mig).toContain('REVOKE ALL ON FUNCTION public.visits_require_scheduled_birth() FROM PUBLIC, anon, authenticated');
    expect(mig).not.toMatch(/DELETE\s+FROM/i);
    expect(mig).not.toMatch(/DROP\s+TABLE/i);
  });

  test('el agente que recibe un lead traspasado ve y gestiona sus visitas (RLS)', () => {
    // El traspaso mueve lead + tareas pero NO las visitas: sin esta rama en la
    // policy, el agente nuevo no veía las visitas del lead → el candado de
    // encuestas lo bloqueaba con "sin visita completada" aunque existiera.
    const mig = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '20261201000005_visits_rls_agente_del_lead.sql'), 'utf8');
    expect(mig).toContain('DROP POLICY IF EXISTS visits_select');
    expect(mig).toContain('DROP POLICY IF EXISTS visits_update');
    // La rama nueva va en USING y WITH CHECK: SELECT USING + UPDATE USING +
    // UPDATE WITH CHECK = 3.
    expect((mig.match(/l\.assigned_to = \(SELECT a2\.id/g) || []).length).toBe(3);
    // DELETE sigue super_admin-only (no se toca).
    expect(mig).not.toContain('visits_delete');
    expect(mig).not.toContain('visits_insert');
    // auth.uid() envuelto en (SELECT ...) (lint auth_rls_initplan).
    expect(mig).not.toMatch(/(?<!\()SELECT auth\.uid\(\)/);
  });
});
