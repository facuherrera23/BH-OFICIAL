// Personas unificadas del CRM — Idea 1 (22/12/2026).
//
// Pedido del dueño sobre docs/UNIFICAR-LEADS-PROPIETARIOS-20261214.md (Opción
// A + bonus D): una sola lista (interesados + propietarios), una sola
// búsqueda, chips por rol y una ficha por persona — SIN mover ni borrar dato
// alguno: la lista lee la vista `crm_personas` (WITH security_invoker = true,
// la RLS de leads y owners aplica tal cual) y el vínculo vive en
// `persona_links`. Las escrituras siguen yendo a cada tabla por su lado.
//
// Este spec cubre las DOS capas:
//   1. estática: la migración (vista + tabla + grants + policies), los guards
//      de modo y los despachadores del realtime, el switch sin handlers
//      inline y la documentación en el README;
//   2. conductual: el admin-crm.js REAL contra fake-postgrest — el DEFAULT del
//      CRM es la vista unificada (sin pin de modo en el harness), los chips
//      filtran, la búsqueda sanitiza (C1) y cada fila abre SU ficha.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test.describe('Personas unificadas (Idea 1) — guards estáticos', () => {
  test('migración 20261222000001: vista security_invoker + grants + persona_links con sus 4 policies', () => {
    const sql = read('supabase/migrations/20261222000001_crm_personas_unificadas.sql');
    expect(sql).toContain('CREATE OR REPLACE VIEW public.crm_personas');
    expect(sql).toContain('WITH (security_invoker = true)');
    expect(sql).toMatch(/REVOKE ALL ON public\.crm_personas FROM PUBLIC, anon/);
    expect(sql).toMatch(/GRANT SELECT ON public\.crm_personas TO authenticated, service_role/);
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.persona_links');
    expect(sql).toContain('UNIQUE (lead_id, owner_id)');
    ['select', 'insert', 'update', 'delete'].forEach((cmd) => {
      expect(sql).toContain('CREATE POLICY persona_links_' + cmd);
    });
    // La lectura/escritura del vínculo hereda la visibilidad del lado owners
    // (subconsulta recursiva), nunca una copia de esa lógica.
    expect(sql).toMatch(/EXISTS \(SELECT 1 FROM public\.owners o WHERE o\.id = persona_links\.owner_id\)/);
  });

  test('migración 20261222000002: la vista queda de sólo lectura por contrato', () => {
    const sql = read('supabase/migrations/20261222000002_crm_personas_vista_solo_lectura.sql');
    expect(sql).toMatch(/REVOKE ALL ON public\.crm_personas FROM PUBLIC, anon, authenticated, service_role/);
    expect(sql).toMatch(/GRANT SELECT ON public\.crm_personas TO authenticated, service_role/);
  });

  test('admin-crm.js: guard del modo unificado, búsqueda C1 y despachadores del realtime', () => {
    const js = read('assets/js/admin-crm.js');
    expect(js).toContain("if (_viewMode !== 'personas' || _personaBusy) return;");
    expect(js).toContain('PERSONA_SEARCH_FIELDS');
    // Sanitización C1 (misma que las búsquedas de leads y de owners): el texto
    // no puede formar/romper el or() de PostgREST.
    expect(js).toMatch(/replace\(\/\[%\]\/g, ' '\)\.replace\(\/\[,\(\)\]\/g, ' '\)/);
    // El realtime llama refresh() Y refreshOwners(): en modo unificado ambos
    // despachan a loadPersonas (el flag _personaBusy converge en una carga).
    // 27/12/2026 (trial Idea 2): el switch suma el 4° modo 'persona' → el
    // dispatch conoce loadPersonasV2 sin cambiar el comportamiento de Idea 1.
    expect(js).toContain("refresh: function () { return _viewMode === 'persona' ? loadPersonasV2() : _viewMode === 'personas' ? loadPersonas() : loadLeads(); }");
    expect(js).toContain("refreshOwners: function () { return _viewMode === 'persona' ? loadPersonasV2() : _viewMode === 'personas' ? loadPersonas() : loadOwners(); }");
    // Default personas sin elección explícita guardada; los modos guardados se respetan.
    expect(js).toContain("savedMode === 'leads' || savedMode === 'owners' || savedMode === 'persona'");
    // Las escrituras no pasan por la vista: el loader sólo hace select.
    const loader = js.slice(js.indexOf('async function loadPersonas'), js.indexOf('function updatePersonaKpis'));
    expect(loader).not.toMatch(/\.insert\(|\.update\(|\.upsert\(|\.delete\(/);
  });

  test('admin.html: switch segmentado de 4 vistas y sin handlers inline', () => {
    const html = read('admin.html');
    expect(html).toContain('id="crmViewSwitch"');
    ['personas', 'leads', 'owners'].forEach((v) => {
      expect(html).toContain('data-view="' + v + '"');
    });
    const start = html.indexOf('id="crmViewSwitch"');
    const block = html.slice(start, start + 1400);
    expect(block).not.toMatch(/on(click|error|load|change)=/i);
    // El toggle binario viejo ya no existe.
    expect(html).not.toContain('id="crmModeToggle"');
  });

  test('README: la vista unificada y la tabla de vínculos quedan documentadas', () => {
    const md = read('README.md');
    expect(md).toContain('crm_personas');
    expect(md).toContain('persona_links');
    expect(md).toContain('security_invoker = true');
  });

  test('paso 3: el detector NUNCA vincula solo — propone y un humano confirma', () => {
    const js = read('assets/js/admin-crm.js');
    // El detector solo LEE: _findOwnerMatch no escribe vínculos.
    const matcher = js.slice(js.indexOf('async function _findOwnerMatch'), js.indexOf('async function _getPersonaLinks'));
    expect(matcher).not.toContain('_setPersonaLink');
    // La escritura existe y es un upsert sobre el UNIQUE (lead_id, owner_id).
    expect(js).toContain("{ onConflict: 'lead_id,owner_id' }");
    // La propuesta del panel exige clic explícito (botones data-persona-*).
    expect(js).toContain('data-persona-vincular');
    expect(js).toContain('data-persona-descartar');
    // El diálogo del alta usa showConfirmDialog (nunca confirm() nativo).
    const suggest = js.slice(js.indexOf('async function suggestOwnerLinkForLead'), js.indexOf('renderPersonaBannerAsync'));
    expect(suggest).toContain('showConfirmDialog');
    expect(suggest).not.toContain('window.confirm(');
  });

  test('paso 3: el alta manual propone solo en leads NUEVOS (nunca en edición)', () => {
    const app = read('assets/js/admin-app.js');
    expect(app).toContain('const wasNew = !editingLeadId;');
    const hook = app.slice(app.indexOf('if (wasNew && savedLeadId'), app.indexOf('if (wasNew && savedLeadId') + 400);
    expect(hook).toContain('window.BH_CRM.suggestOwnerLinkForLead');
  });

  test('paso 3: el expediente del propietario tiene su chip cruzado', () => {
    const op = read('assets/js/admin-propietarios.js');
    expect(op).toContain('_paintOwnerPersonaRow');
    expect(op).toContain("from('persona_links')");
    expect(op).toContain("window.BH_CRM.open(b.dataset.personaLead)");
  });
});

test.describe('Personas unificadas — conductual (admin-crm.js REAL + fake-postgrest)', () => {
  test('el default del CRM es la vista unificada: lista, chips con conteo, badges y KPIs neutros', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
    await page.goto('/tests/helpers/crm-personas-harness.html');
    await page.waitForFunction(() => window.__HARNESS_READY === true);
    await page.evaluate(() => { window.initCrm(); });
    await page.waitForSelector('.crm-role-chip');
    /* 4 personas en el fixture: 3 leads (Lucia, Diego, Mismo Tel) + Roberto. */
    await page.waitForFunction(() => document.querySelectorAll('.crm-row').length === 4);

    const estado = await page.evaluate(() => {
      const active = document.querySelector('.crm-view-switch-btn.is-active');
      const chips = [...document.querySelectorAll('.crm-role-chip')].map((c) => ({
        role: c.dataset.role,
        count: c.querySelector('.crm-role-chip-count').textContent.trim(),
        active: c.classList.contains('is-active')
      }));
      const badges = {
        lead: document.querySelectorAll('.crm-role-badge--lead').length,
        owner: document.querySelectorAll('.crm-role-badge--owner').length
      };
      const kpiLabels = [...document.querySelectorAll('#tab-leads .crm-kpis .crm-kpi-label')].map((l) => l.textContent.trim());
      const kpiVisible = [...document.querySelectorAll('#tab-leads .crm-kpis .crm-kpi')].filter((c) => c.style.display !== 'none').length;
      const hidden = (id) => { const el = document.getElementById(id); return !el || el.style.display === 'none'; };
      return {
        activeView: active ? active.dataset.view : null,
        chips, badges,
        kpiLabels: kpiLabels.slice(0, 4), kpiVisible,
        leadFiltersHidden: hidden('crmStatusFilter') && hidden('crmOriginFilter'),
        ownerFiltersHidden: hidden('crmOwnerExclFilter') && hidden('crmOwnerStatusFilter'),
        trashHidden: hidden('crmTrashToggle'),
        newLeadHidden: hidden('btnNewLead'),
        newOwnerHidden: hidden('btnNewOwnerCrm')
      };
    });

    expect(estado.activeView).toBe('personas');
    /* Los data-role son los valores de `tipo` de la vista (lead/propietario). */
    expect(estado.chips).toEqual([
      { role: 'todos', count: '4', active: true },
      { role: 'lead', count: '3', active: false },
      { role: 'propietario', count: '1', active: false }
    ]);
    expect(estado.badges).toEqual({ lead: 3, owner: 1 });
    expect(estado.kpiLabels).toEqual(['Personas', 'Interesados', 'Propietarios', 'Vínculos']);
    expect(estado.kpiVisible).toBe(4);
    // Los filtros y botones de un rol NO aparecen en la vista unificada.
    expect(estado.leadFiltersHidden).toBe(true);
    expect(estado.ownerFiltersHidden).toBe(true);
    expect(estado.trashHidden).toBe(true);
    expect(estado.newLeadHidden).toBe(true);
    expect(estado.newOwnerHidden).toBe(true);
    expect(errors).toEqual([]);
  });

  test('los chips filtran por rol y la búsqueda es una sola caja para las dos tablas', async ({ page }) => {
    await page.goto('/tests/helpers/crm-personas-harness.html');
    await page.waitForFunction(() => window.__HARNESS_READY === true);
    await page.evaluate(() => { window.initCrm(); });
    await page.waitForFunction(() => document.querySelectorAll('.crm-row').length === 4);

    // Chip Propietarios → sólo el padrón.
    await page.click('.crm-role-chip[data-role="propietario"]');
    await page.waitForFunction(() => document.querySelectorAll('.crm-row').length === 1);
    const ownerOnly = await page.evaluate(() => ({
      name: document.querySelector('.crm-row .crm-client-row strong').textContent.trim(),
      badge: document.querySelector('.crm-row .crm-role-badge').className,
      chipActive: document.querySelector('.crm-role-chip[data-role="propietario"]').classList.contains('is-active')
    }));
    expect(ownerOnly.name).toBe('Roberto Activo');
    expect(ownerOnly.badge).toContain('crm-role-badge--owner');
    expect(ownerOnly.chipActive).toBe(true);

    // Volver a Todos y buscar por nombre en UNA caja (casa a los dos roles).
    await page.click('.crm-role-chip[data-role="todos"]');
    await page.waitForFunction(() => document.querySelectorAll('.crm-row').length === 4);
    await page.fill('#crmSearch', 'Diego');
    await page.waitForFunction(() => document.querySelectorAll('.crm-row').length === 1);
    const searched = await page.evaluate(() => document.querySelector('.crm-row .crm-client-row strong').textContent.trim());
    expect(searched).toBe('Diego Comprador');

    // Búsqueda con caracteres de sintaxis de PostgREST: no rompen el or() (C1).
    await page.fill('#crmSearch', 'a,b(c)%d');
    await page.waitForTimeout(600);
    const sane = await page.evaluate(() => {
      /* El or() de la ÚLTIMA búsqueda sobre la vista (el log es acumulativo). */
      const entries = window.__HARNESS_LOG || [];
      for (let i = entries.length - 1; i >= 0; i--) {
        const e = entries[i];
        if (e.table !== 'crm_personas') continue;
        const f = (e.filters || []).filter(function (x) { return x.t === 'or'; })[0];
        if (f) return { rows: document.querySelectorAll('.crm-row').length, cond: f.cond };
      }
      return { rows: document.querySelectorAll('.crm-row').length, cond: '' };
    });
    expect(sane.rows).toBe(0);
    /* C1: el texto NO puede formar/romper el or() de PostgREST — los 8 campos
       buscables siguen siendo exactamente 8 predicados ilike (ni más ni menos). */
    expect(sane.cond).not.toContain('b(c');
    const ilikeCount = (sane.cond.match(/ilike\.%/g) || []).length;
    expect(ilikeCount).toBe(8);
  });

  test('cada fila abre SU ficha: propietario → expediente del padrón; interesado → panel lateral', async ({ page }) => {
    await page.goto('/tests/helpers/crm-personas-harness.html');
    await page.waitForFunction(() => window.__HARNESS_READY === true);
    await page.evaluate(() => { window.initCrm(); });
    await page.waitForFunction(() => document.querySelectorAll('.crm-row').length === 4);

    // Fila de propietario → editOwner (expediente del padrón).
    await page.click('.crm-row[data-kind="propietario"] [data-action="openPersonaFicha"]');
    await page.waitForFunction(() => (window.__OWNER_FICHA_CALLS || []).length === 1);
    const ownerCall = await page.evaluate(() => window.__OWNER_FICHA_CALLS[0]);
    expect(ownerCall.id).toBe('33333333-3333-3333-3333-333333333333');
    expect(ownerCall.tab).toBe('tasks');

    // Fila de interesado → panel lateral del lead (con sus datos). El orden
    // es created_at DESC → la primera fila lead es Lucia (20/12 > 19/12).
    const firstLeadName = await page.evaluate(() =>
      document.querySelector('.crm-row[data-kind="lead"] .crm-client-row strong').textContent.trim());
    expect(firstLeadName).toBe('Lucia Interesada');
    await page.click('.crm-row[data-kind="lead"] [data-action="openPersonaFicha"]');
    await page.waitForFunction(() => {
      const panel = document.getElementById('crmSidePanel');
      return panel && panel.classList.contains('open') && panel.textContent.indexOf('Lucia Interesada') !== -1;
    });
    const panelOpen = await page.evaluate(() => document.getElementById('crmSidePanel').classList.contains('open'));
    expect(panelOpen).toBe(true);
  });

  test('banner del panel: chip del vínculo confirmado, propuesta del detector y vincular', async ({ page }) => {
    await page.goto('/tests/helpers/crm-personas-harness.html');
    await page.waitForFunction(() => window.__HARNESS_READY === true);
    await page.evaluate(() => { window.initCrm(); });
    await page.waitForFunction(() => document.querySelectorAll('.crm-row').length === 4);

    /* Diego YA tiene vínculo vinculado con Roberto → chip cruzado en su panel
       (la misma persona en las dos listas se ve desde las dos fichas). */
    await page.evaluate(() => { window.BH_CRM.open('22222222-2222-2222-2222-222222222222'); });
    await page.waitForSelector('.crm-persona-banner--link');
    const chipTxt = await page.evaluate(() => document.querySelector('.crm-persona-banner--link').textContent);
    expect(chipTxt).toContain('propietario');
    expect(chipTxt).toContain('Roberto Activo');

    /* 'Mismo Telefono que Roberto' comparte teléfono con Roberto y NO tiene
       vínculo → el banner PROPONE (nunca vincula solo). */
    await page.evaluate(() => { window.BH_CRM.close(); window.BH_CRM.open('44444444-4444-4444-4444-444444444444'); });
    await page.waitForSelector('.crm-persona-banner--suggest');
    const sugTxt = await page.evaluate(() => document.querySelector('.crm-persona-banner--suggest').textContent);
    expect(sugTxt).toContain('Roberto Activo');
    expect(sugTxt).toContain('Vincular');

    /* Confirmar el vínculo: upsert en persona_links + la propuesta se
       convierte en chip (el par queda resuelto y no se vuelve a proponer). */
    await page.click('.crm-persona-banner--suggest [data-persona-vincular]');
    await page.waitForSelector('.crm-persona-banner--link');
    const upserts = await page.evaluate(() =>
      (window.__HARNESS_LOG || []).filter((e) => e.table === 'persona_links' && e.op === 'upsert').length);
    expect(upserts).toBeGreaterThan(0);

    /* Y el chip del expediente del propietario lo consume admin-propietarios:
       aquí sólo se verifica que la fila de persona_links quedó vinculado. */
    const linked = await page.evaluate(() =>
      (window.__HARNESS_LOG || []).some((e) => e.table === 'persona_links'));
    expect(linked).toBe(true);
  });

  /* Hallazgo de la pasada de auditoría 28/12 (Idea 1): el enriquecimiento de
     propiedades leía jr[0]/jr[1]/jr[2] por posición fija, pero los jobs se
     arman condicionalmente — con el chip "Propietarios" no hay leads en la
     página y jr[2] quedaba undefined: las propiedades del owner se perdían.
     El fix usa índices dinámicos; este test con el harness REAL lo prueba
     (con el código viejo fallaría: la columna quedaría en "—"). */
  test('chip "Propietarios": las propiedades del owner NO se pierden', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
    await page.goto('/tests/helpers/crm-personas-harness.html');
    await page.waitForFunction(() => window.__HARNESS_READY === true);
    await page.evaluate(() => { window.initCrm(); });
    await page.waitForSelector('.crm-role-chip');
    await page.waitForFunction(() => document.querySelectorAll('.crm-row').length === 4);
    await page.click('.crm-role-chip[data-role="propietario"]');
    await page.waitForFunction(() => document.querySelectorAll('.crm-row').length === 1);
    await page.waitForFunction(() => (document.querySelector('#crmLeadList')?.textContent || '').includes('ML-777'));
    const html = await page.locator('#crmLeadList').innerHTML();
    expect(html).toContain('ML-777');
    expect(html).toContain('DA-P0001');
    expect(errors).toEqual([]);
  });
});