// ENCUESTA DE VISITA DESDE EL LEAD — 1 clic y listo (16/12/2026).
//
// Contexto (pedido del empleador): "No estoy pudiendo mandar una encuesta a un
// cliente, Lucrecia es el lead, la casa es la de calle Tolosa → mandarla desde
// el lead, simple".
//
// El diagnóstico (medido en producción) fue de 3 capas:
//   1) el botón "Encuesta" del lead tiraba un toast de error cuando la visita
//      no estaba CERRADA y NO ofrecía ninguna acción (el "Fui" vive en la
//      pestaña "Seguimiento") → callejón sin salida: el agente mandaba la
//      encuesta a mano;
//   2) la pestaña de WhatsApp se abría DESPUÉS de varios awaits ⇒ el popup
//      blocker de Chrome la mataba (y el toast decía SIEMPRE "el navegador
//      bloqueó la pestaña", aunque hubiera abierto bien);
//   3) la ingesta RELA/ML guardaba `leads.property_id` pero NO creaba la fila
//      en `lead_properties` (que es lo que lee el panel) ⇒ 37-39 leads con
//      "Sin propiedades vinculadas".
//
// Este spec:
//   · ESTÁTICO: el flujo existe, delega en el camino único de cierre y abre
//     la pestaña ANTES del primer await; la ingesta vincula la propiedad.
//   · CONDUCTUAL: corre el admin-crm.js REAL en Chromium contra un cliente
//     Supabase falso (tests/helpers/encuesta-desde-lead-harness.html).
//     NO toca la base real ni producción.
//
// La REGLA del dueño NO se toca: la encuesta exige una visita `completada`
// (trigger `trg_visit_surveys_completed_visit`). Lo que cambia es que el
// botón RESUELVE el paso que faltaba (cerrar la visita abierta) en el mismo
// clic, delegando en `trasCerrarVisita` (camino único de cierre).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HARNESS = '/tests/helpers/encuesta-desde-lead-harness.html';
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const crm = read('assets/js/admin-crm.js');
const rela = read('supabase/functions/_shared/rela-leads.ts');
const ml = read('supabase/functions/ml-webhook/index.ts');

/* Extrae una función (sync o async) por nombre, con balance de llaves. */
function extractFn(src, name) {
  const re = new RegExp('(?:async )?function ' + name + '\\(');
  const m = re.exec(src);
  if (!m) throw new Error('no existe ' + name);
  const braceStart = src.indexOf('{', m.index);
  let depth = 0;
  for (let i = braceStart; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(m.index, i + 1); }
  }
  throw new Error('llaves sin cerrar en ' + name);
}

/* Quita comentarios (para no contar palabras de la prosa). */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ');
}

/* ── 1) Estático: el flujo desde el lead ─────────────────────────────────── */
test.describe('Encuesta desde el lead — el botón resuelve el paso que faltaba', () => {
  test('existe el helper único y lo usan TODOS los puntos de entrada', () => {
    expect(crm, 'existe el helper encuestaDesdeLead').toContain('async function encuestaDesdeLead(');
    /* Botón "Encuesta" de la sección Contacto. */
    expect(crm).toContain('encuestaDesdeLead(lead, props[0], panel, visits)');
    /* Botón por propiedad (pestaña Propiedades). */
    expect(crm).toContain("encuestaDesdeLead(lead, { property_id: propId, property_title: this.dataset.propTitle }, panel, visits)");
    /* Picker de varias propiedades. */
    expect(crm).toContain('encuestaDesdeLead(lead, prop, panel, visits)');
  });

  test('el flujo delega el cierre en el CAMINO ÚNICO (trasCerrarVisita)', () => {
    const fn = stripComments(extractFn(crm, 'encuestaDesdeLead'));
    /* Cierra con la acción "fui" (que es la que completa la visita) y le pasa
       la pestaña ya abierta. */
    expect(fn).toMatch(/cerrarVisitaRapido\(abierta\.id,\s*'fui',\s*popup\)/);
    /* Y el cierre rápido delega en trasCerrarVisita (nunca un update de etapa). */
    const rapido = stripComments(extractFn(crm, 'cerrarVisitaRapido'));
    expect(rapido).toContain('trasCerrarVisita(v.lead_id, visitId, null, popupPre || null)');
    expect(rapido).not.toMatch(/from\('leads'\)\s*\.update\(\{\s*stage:/);
  });

  test('la pestaña de WhatsApp se abre ANTES del primer await (popup blocker)', () => {
    const fn = stripComments(extractFn(crm, 'encuestaDesdeLead'));
    const open = fn.indexOf("window.open('about:blank'");
    const firstAwait = fn.indexOf('await ');
    expect(open, 'encuestaDesdeLead abre la pestaña').toBeGreaterThan(-1);
    expect(open, 'la pestaña se abre antes del primer await').toBeLessThan(firstAwait);
    /* Y laMISMA pestaña se reutiliza en todo el camino (no hay doble tab). */
    expect(fn).toContain('sendSurveyForProperty(lead, propId, propTitle, panel, true, popup)');
    /* El funnel sólo abre una ventana si el llamador no le pasó una. */
    const funnel = stripComments(extractFn(crm, 'sendSurveyForProperty'));
    expect(funnel).toContain('if (openEarly && !popup)');
  });

  test('la visita ABIERTA se detecta entre en_curso / confirmada / pendiente', () => {
    const fn = stripComments(extractFn(crm, 'visitaAbiertaDe'));
    expect(fn).toContain("v.status === 'en_curso'");
    expect(fn).toContain("v.status === 'confirmada'");
    expect(fn).toContain("v.status === 'pendiente'");
    /* Y la más reciente gana (la de Lucrecia: en_curso del 14/12). */
    expect(fn).toContain('visit_date');
  });

  test('sin visita completada NI abierta se explica qué hacer (no falla en silencio)', () => {
    const fn = stripComments(extractFn(crm, 'encuestaDesdeLead'));
    expect(fn).toContain('No hay visita de esta propiedad');
    expect(fn).toContain('agendá y realizá la visita');
  });

  test('la pestaña Propiedades también ofrece el botón con una visita abierta', () => {
    /* Antes el botón sólo aparecía con visita completada → el agente no
       tenía forma de llegar al "Fui" desde el lead. */
    expect(crm).toContain('var abiertaEsta = !!visitaAbiertaDe(visits, p.property_id);');
    expect(crm).toContain('if (visitoEsta || sv || abiertaEsta) {');
    expect(crm).toContain('Cerrar la visita pendiente y enviar la encuesta por WhatsApp');
  });

  test('la REGLA del dueño sigue viva: la encuesta exige visita completada', () => {
    /* El funnel sigue consultando la visita completada ANTES de crear el token. */
    const funnel = crm.slice(crm.indexOf('async function sendSurveyForProperty('), crm.indexOf('/* Actualiza el estado del chip'));
    expect(funnel.indexOf('visitaCompletada(')).toBeGreaterThan(-1);
    expect(funnel.indexOf('visitaCompletada(')).toBeLessThan(funnel.indexOf('ensureSurveyToken('));
    expect(funnel).toContain('Esta propiedad no tiene visita completada');
    /* Y el trigger de la DB NO se tocó (la migración sigue siendo la ley). */
    const mig = read('supabase/migrations/20261201000003_survey_requiere_visita_completada.sql');
    expect(mig).toContain('CREATE TRIGGER trg_visit_surveys_completed_visit');
    expect(mig).toContain("v.status = 'completada'");
  });
});

/* ── 2) Estático: la vinculación de la propiedad (el otro bug) ───────────── */
test.describe('Encuesta desde el lead — la propiedad queda VINCULADA', () => {
  test('RELA crea la fila en lead_properties al crear el lead', () => {
    expect(rela).toContain("from('lead_properties')");
    /* El alta del lead (no sólo el merge) tiene que vincular. */
    const alta = rela.slice(rela.indexOf(".from('leads')"), rela.indexOf('return lead;'));
    expect(alta, 'el alta de RELA inserta en lead_properties').toContain("from('lead_properties').insert({");
  });

  test('RELA vincula SIEMPRE que no exista la fila (no sólo si difiere del property_id)', () => {
    /* El bug: la condición invertida (`opts.propertyId !== lead.property_id`)
       hacía que en el caso NORMAL (la misma propiedad) nunca se vinculara. */
    expect(rela).not.toContain('opts.propertyId !== lead.property_id');
    expect(rela).toContain('if (opts.propertyId) {');
  });

  test('ML crea y vincula la fila en lead_properties', () => {
    expect(ml).not.toContain('opts.propertyId !== lead.property_id');
    expect(ml).toContain("from('lead_properties').insert({");
  });

  test('el panel cuenta la propiedad DIRECTA del lead (aunque falte la fila)', () => {
    /* Defensa: si la fila falta, el panel no dice "Sin propiedades vinculadas". */
    expect(crm).toContain('if (lead.property_id && !props.some(function (p) { return p.property_id === lead.property_id; })) {');
    /* Y la trae con código y precio (para el link a la ficha). */
    expect(crm).toContain("select('id, title, property_code, price_usd, price_currency')");
    /* El fallback viejo usaba .single() (con 0 filas => error => panel cerrado). */
    expect(crm).not.toContain(".select('id, title').eq('id', lead.property_id).single()");
  });
});

/* ── 3) Conductual: el admin-crm.js REAL contra un Supabase falso ────────── */
test.describe('Encuesta desde el lead — comportamiento real', () => {
  async function boot(page) {
    const errores = [];
    page.on('pageerror', (e) => errores.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errores.push('console: ' + m.text()); });
    await page.goto(HARNESS);
    await page.waitForFunction(() => window.__HARNESS_READY === true);
    await page.evaluate(() => { window.initCrm(); });
    return errores;
  }

  async function abrirLead(page, id) {
    await page.evaluate((leadId) => { window.BH_CRM.open(leadId); }, id);
    await page.waitForFunction(() => {
      const p = document.getElementById('crmSidePanel');
      return !!p && p.innerHTML.indexOf('id="crmSurveyBtn"') !== -1;
    }, { timeout: 10000 });
  }

  test('visita ABIERTA (en_curso): 1 clic → confirma, cierra la visita y manda la encuesta', async ({ page }) => {
    const errores = await boot(page);
    await abrirLead(page, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');

    // El botón existe (la propiedad está vinculada) y dice "Encuesta".
    const btn = await page.textContent('#crmSidePanel #crmSurveyBtn');
    expect(btn).toContain('Encuesta');

    await page.click('#crmSidePanel #crmSurveyBtn');

    // 1) Pregunta con el DIÁLOGO DEL PANEL (no confirm() nativo).
    await page.waitForFunction(() => window.__DIALOGS.length >= 1, { timeout: 10000 });
    const dialogo = await page.evaluate(() => window.__DIALOGS[0]);
    expect(dialogo.title).toContain('Cerrar la visita');
    expect(dialogo.message).toContain('¿La marcamos como realizada y mandamos la encuesta?');
    expect(dialogo.confirmText).toContain('Fui');

    // 2) La visita queda COMPLETADA (la regla de la DB se cumple).
    await page.waitForFunction(() => {
      const v = window.__FAKE_PG.store().visits.filter((x) => x.id === 'visit-en-curso')[0];
      return v && v.status === 'completada';
    }, { timeout: 10000 });

    // 3) Se crea la encuesta (1 fila, con token).
    await page.waitForFunction(() => window.__FAKE_PG.store().visit_surveys.length === 1, { timeout: 10000 });
    const encuesta = await page.evaluate(() => window.__FAKE_PG.store().visit_surveys[0]);
    expect(encuesta.lead_id).toBe('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
    expect(encuesta.property_id).toBe('prop-1');
    expect(encuesta.token).toBeTruthy();

    // 4) Se abre UNA sola pestaña y queda navegada al link de WhatsApp.
    const abiertos = await page.evaluate(() => ({ opens: window.__OPENS.length, redirects: window.__REDIRECTS }));
    expect(abiertos.opens, 'una sola pestaña (nada de doble tab)').toBe(1);
    expect(abiertos.redirects.length, 'la pestaña se navegó al link de la encuesta').toBe(1);
    expect(abiertos.redirects[0]).toContain('https://wa.me/');
    /* El link va URL-encoded dentro del texto de WhatsApp. */
    expect(abiertos.redirects[0]).toContain('encuesta.html%3Ftoken%3D');

    expect(errores).toEqual([]);
  });

  test('visita COMPLETADA: manda directo, sin preguntar nada', async ({ page }) => {
    const errores = await boot(page);
    await abrirLead(page, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');

    await page.click('#crmSidePanel #crmSurveyBtn');

    await page.waitForFunction(() => window.__FAKE_PG.store().visit_surveys.length === 1, { timeout: 10000 });
    const estado = await page.evaluate(() => ({
      dialogs: window.__DIALOGS.length,
      opens: window.__OPENS.length,
      redirects: window.__REDIRECTS
    }));
    // No se pregunta nada (la visita ya estaba cerrada).
    expect(estado.dialogs, 'no hay diálogo de cierre cuando la visita ya está cerrada').toBe(0);
    expect(estado.opens).toBe(1);
    expect(estado.redirects[0]).toContain('https://wa.me/');
    expect(errores).toEqual([]);
  });

  test('SIN visita: explica qué hacer y NO crea encuesta ni manda WhatsApp', async ({ page }) => {
    const errores = await boot(page);
    await abrirLead(page, 'cccccccc-cccc-cccc-cccc-cccccccccccc');

    await page.click('#crmSidePanel #crmSurveyBtn');
    await page.waitForTimeout(400);

    const estado = await page.evaluate(() => ({
      toast: (document.getElementById('toastText') || {}).textContent || '',
      surveys: window.__FAKE_PG.store().visit_surveys.length,
      redirects: window.__REDIRECTS.length,
      closes: window.__CLOSES
    }));
    expect(estado.toast).toContain('No hay visita de esta propiedad');
    expect(estado.surveys, 'no se crea ninguna encuesta').toBe(0);
    expect(estado.redirects, 'no se manda WhatsApp').toBe(0);
    expect(estado.closes, 'la pestaña vacía se cierra').toBeGreaterThan(0);
    expect(errores).toEqual([]);
  });
});
