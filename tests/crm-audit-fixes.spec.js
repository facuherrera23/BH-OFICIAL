// ============================================================
// CRM — fixes de la auditoría del 19/12/2026 (C1-C10)
// ------------------------------------------------------------
// Guards estáticos de los hallazgos C1-C10 de la auditoría
// COMPLETA de admin-crm.js (394 KB / ~7.100 líneas): sanitización
// de or(), límites que truncaban KPIs, esc faltante, diálogos
// nativos como primarios, referencias muertas y catches
// silenciosos. NO toca la base de datos.
// ============================================================
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const crmSrc = fs.readFileSync(path.join(ROOT, 'assets', 'js', 'admin-crm.js'), 'utf8');

test.describe('CRM — fixes auditoría 2026-12-19 (C1-C10)', () => {
  test('C1: las búsquedas sanitizan , ( ) para el or() de PostgREST', () => {
    // OJO: los paréntesis del character class van ESCAPADOS en el regex del guard
    // (sin escape serían grupos de captura y el match daría falso 0).
    const hits = crmSrc.match(/replace\(\/\[,\(\)\]\/g, ' '\)/g) || [];
    // 6 búsquedas: leads + owners + propiedades del panel + la unificada de
    // personas (Idea 1, 22/12/2026 — PERSONA_SEARCH_FIELDS) + la del modo
    // persona Idea 2 (27/12/2026 — PERSONA2_SEARCH_FIELDS) + la búsqueda del
    // merge manual de personas (28/12/2026 — runMergeSearch, misma regla C1:
    // faltaba [,()] y lo encontró la pasada de auditoría). Cada búsqueda nueva
    // que sanitice SUBE este pin con comentario; una que NO sanitice no entra.
    expect(hits.length).toBe(6);
    // La decisión documentada de CONSERVAR `_` (wildcard de emails con guión bajo,
    // FIX 2026-10-21) se mantiene: solo se agregaron , ( ).
    expect(crmSrc).toContain("replace(/[%]/g, ' ')");
  });

  test('C2: ningún .limit() en queries que alimentan KPIs/alertas/filtros', () => {
    // AGENTS.md: un .limit() en estas queries TRUNCA EN SILENCIO al crecer los
    // datos (la clase del bug histórico del dashboard). Los select ya son
    // explícitos; los límites legítimos (paginación, 1 fila, dropdown) quedan.
    expect(crmSrc).not.toMatch(/\.limit\((500|1000|5000)\)/);
    expect(crmSrc).toMatch(/TIMELINE_PAGE/);   // paginación del timeline (legítima)
    expect(crmSrc).toMatch(/PAGE_SIZE/);       // paginación de la lista (legítima)
    expect(crmSrc).toMatch(/\.limit\(1\)/);    // single-row (legítimo)
  });

  test('C3: "Asignarme" escapa el nombre del agente antes del innerHTML', () => {
    expect(crmSrc).toContain("+ esc(agentRes.data.full_name)");
    // la versión vieja (sin esc) no existe
    expect(crmSrc).not.toMatch(/innerHTML = '<i class="fas fa-check"><\/i> ' \+ agentRes\.data\.full_name;/);
  });

  test('C4: los 3 flujos CRUD usan el diálogo del panel (nativo solo fallback) + typos fuera', () => {
    // deleteLead: showConfirmDialog con guard typeof
    expect(crmSrc).toMatch(/async function deleteLead\(id\) \{[\s\S]{0,700}showConfirmDialog/);
    // eliminar tarea: ídem
    expect(crmSrc).toMatch(/async function doDeleteTlTask[\s\S]{0,700}showConfirmDialog/);
    // valor de cierre al ganar: showInputPrompt
    expect(crmSrc).toMatch(/showInputPrompt[\s\S]{0,300}Operación ganada/);
    // typos corregidos ("Se marcará como baja lógica" / "¿Eliminar esta tarea?")
    expect(crmSrc).not.toContain('Se marcara como baja logica');
    expect(crmSrc).not.toContain("confirm('Eliminar esta tarea?')");
    expect(crmSrc).toContain('Se marcará como baja lógica');
  });

  test('C5: la referencia muerta a #crmDtlEstValue ya no está en el CÓDIGO', () => {
    expect(crmSrc).not.toContain("querySelector('#crmDtlEstValue')");
    expect(crmSrc).not.toContain('panel.querySelector(\'#crmDtlEstValue\')');
  });

  test('C6: markLeadContacted (plantilla primer contacto) ya no tiene catch silencioso', () => {
    expect(crmSrc).toMatch(/markLeadContacted[\s\S]{0,400}console\.warn\('\[crm\] markLeadContacted/);
    // no queda ningún .catch(function () {}); mudo en el módulo
    expect(crmSrc).not.toMatch(/\.catch\(function \(\) \{\}\);/);
  });

  test('C7: el toast de encuesta refleja el estado REAL del portapapeles', () => {
    expect(crmSrc).toContain('var copied = false');
    expect(crmSrc).toContain('el portapapeles falló');
    // el "copiado" incondicional de antes quedó CONDICONADO al estado real:
    // cada toast que afirma "copiado" vive dentro de una rama `copied`.
    expect(crmSrc).toMatch(/if \(opened && copied\) \{\s*\n\s*toast\('Link de encuesta copiado\. Abriendo WhatsApp/);
    expect(crmSrc).toMatch(/if \(copied\) \{\s*\n\s*toast\('Link de encuesta copiado/);
  });

  test('C8/C9: las observaciones documentadas quedan comentadas en el código', () => {
    // C8: unificación teléfono/WhatsApp (campo único, sobrescribe el otro número)
    expect(crmSrc).toContain('C8 (auditoría CRM 19/12/2026');
    // C9: la inferencia de contacto preferido se materializa al guardar
    expect(crmSrc).toContain('C9 (auditoría CRM 19/12/2026');
  });

  test('C10: los best-effort dejan rastro (notas de visita + búsqueda de propiedades)', () => {
    const warns = crmSrc.match(/console\.warn\('\[crm\] nota de actividad:'/g) || [];
    expect(warns.length).toBe(5); // resultado, cancelación, cierre rápido, reprogramar ×2
    expect(crmSrc).toContain("[crm] búsqueda de propiedades:");
    // ningún insert de nota de visita termina en catch vacío
    expect(crmSrc).not.toMatch(/description: [^\n]*\n\s*\}\]\);\n\s*\} catch \(_\) \{\}/);
  });
});
