// Propietarios — guards de regresión.
// 2026-10-17: el tab Propietarios se retiró del sidebar (duplicaba el CRM) y el
// padrón vive 100% en el modo "Propietarios" del CRM. El engine de edición
// (modales, CUIT, dedupe, papelera, exports) sigue en admin-propietarios.js.
const { test, expect } = require('@playwright/test');

test.describe('Propietarios — padrón dentro del CRM (post-migración)', () => {
  test('admin.html: sin tab ni item de sidebar duplicado; acceso por CRM completo', async ({ request }) => {
    const html = await (await request.get('/admin.html')).text();
    // Lo que ya NO existe (migración al CRM):
    expect(html).not.toContain('data-tab="tab-propietarios"');
    expect(html).not.toContain('id="tab-propietarios"');
    expect(html).not.toContain('id="sideBadgeOwners"');
    expect(html).not.toContain('id="ownersTableBody"');
    expect(html).not.toContain('id="ownerSearchInput"');
    // El acceso por CRM sigue completo:
    expect(html).toContain('id="crmModeToggle"');
    expect(html).toContain('id="btnNewOwnerCrm"');
    expect(html).toContain('id="btnGenerateTokenCrm"');
    expect(html).toContain('id="btnExportOwnersCsvCrm"');
    expect(html).toContain('id="btnExportOwnersPdfCrm"');
    expect(html).toContain('id="crmOwnerAlerts"');
    // El editor (modales) sobrevive fuera del tab removido:
    expect(html).toContain('id="ownerModal"');
    expect(html).toContain('id="portalLinkModal"');
  });

  test('admin-propietarios.js: engine intacto — soft-delete, restore, dedupe y validación CUIT', async ({ request }) => {
    const js = await (await request.get('/assets/js/admin-propietarios.js')).text();
    expect(js).toContain('toggleOwnersTrash');
    expect(js).toContain('restoreOwner');
    expect(js).toContain("ilike('dni_cuit'");
    // dígito verificador CUIT (11 dígitos, algoritmo módulo 11):
    expect(js).toContain('dígito verificador');
    // nul-safe tras la remoción del tab: su loadOwners debe cortar si el DOM viejo no existe
    expect(js).toContain("$('#ownersTableBody')");
    expect(js).toContain('if (!tbody) return');
    // exports reutilizados por los botones del CRM:
    expect(js).toContain('window.adminApp.exportOwnersCSV');
    expect(js).toContain('window.adminApp.exportOwnersPDF');
  });

  test('admin-propietarios.js: dedupe de tareas de propietario y tags de documentos', async ({ request }) => {
    const js = await (await request.get('/assets/js/admin-propietarios.js')).text();
    expect(js).toContain('existingTask');
    expect(js).toContain('autoKey');
  });

  test('portal-propietario: normalización AR de teléfono (no concatena 549 crudo)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain('portalWaNumber');
    expect(js).toContain("indexOf('549')");
    expect(js).not.toContain("'https://wa.me/549' +");
  });

  test('admin-crm.js: vista Propietarios del CRM — papelera, alertas y acceso externo', async ({ request }) => {
    const js = await (await request.get('/assets/js/admin-crm.js')).text();
    expect(js).toContain('loadOwners');
    expect(js).toContain('renderOwnerList');
    // Modo papelera propio del CRM (antes solo existía en el tab):
    expect(js).toContain('_ownerTrash');
    expect(js).toContain('data-action="restoreOwner"');
    // Banner de alertas del padrón (exclusividad, DNI/CUIT):
    expect(js).toContain('renderOwnerAlerts');
    expect(js).toContain('crmOwnerAlerts');
    // Apertura externa (búsqueda global redirige al CRM):
    expect(js).toContain('openOwners');
  });

  test('admin-app.js: sin referencias al tab removido; búsqueda global redirige al CRM', async ({ request }) => {
    const js = await (await request.get('/assets/js/admin-app.js')).text();
    expect(js).not.toContain("'tab-propietarios'");
    expect(js).not.toContain('sideBadgeOwners');
    expect(js).toContain('openOwners(o.id)');
    // Sidebar colapsable (desktop):
    expect(js).toContain('bh_sidebar_collapsed');
    expect(js).toContain('sidebarCollapseToggle');
  });
});

test.describe('Portal del Propietario — simplificación 2026-12-11 (pedido del empleador)', () => {
  // "en vez de Mercado Libre, pondría Portales donde está publicada" + links por
  // propiedad + resumen de consultas + visitas/encuestas más simples.

  test('resumen accionable: "Portales donde está publicada" en vez de "Mercado Libre"', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain('Portales donde está publicada');
    expect(js).toContain("key:'portales'");
    expect(js).toContain('data-summary=');
    expect(js).toContain('bindSummaryClicks');
    expect(js).toContain('openConsultasModal');
    // ML sólo cuenta/publica si el item está vivo (nunca un link a uno cerrado):
    expect(js).toContain("p.ml_status !== 'closed'");
    // ml_item_id es MLA2126241311 → la URL real de ML es MLA-2126241311:
    expect(js).toContain("replace(/^([A-Z]{3})(\\d+)$/i, '$1-$2')");
  });

  test('links de portales por RPC por token (el portal corre como anon)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain("supabase.rpc('portal_get_portal_links', { p_token: token })");
    // NUNCA leer las tablas directo: su RLS SELECT es sólo authenticated →
    // el rol anon recibiría 0 filas EN SILENCIO (bug real a evitar).
    expect(js).not.toContain(".from('lavoz_listings')");
    expect(js).not.toContain(".from('rela_listings')");
    // Formato real verificado del aviso de ZonaProp (id 60742746):
    expect(js).toContain('veclapin-');
    // El link "Sitio" va a la ficha estática publicada (la home NO lee ?q=).
    expect(js).toContain("'/fichas/' + encodeURIComponent(p.property_code) + '.html'");
  });

  test('modal de consultas: una fila por persona, etapa + motivo de rechazo, sin datos de contacto', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain("supabase.rpc('portal_get_consultas', { p_token: token })");
    expect(js).toContain('consulta-chip');
    expect(js).toContain('lost_reason');
    // Privacidad: la RPC ni siquiera devuelve email/teléfono (sólo nombre+inicial).
    const start = js.indexOf('function openConsultasModal');
    const end = js.indexOf('\n    function showCompareModal', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = js.slice(start, end);
    expect(body).not.toMatch(/\.(phone|email)\b/);
    // (el label de origen "WhatsApp" es legítimo: lo que no puede haber es
    //  el número ni el email del contacto)
  });

  test('visitas y encuestas colapsadas con <details> (nada desaparece, sólo se ordena)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain('<details class="portal-more">');
    expect(js).toContain('Ver agenda completa');
    expect(js).toContain('Ver historial y estadísticas');
    expect(js).toContain('Ver respuestas');
  });

  test('migraciones: RPCs SECURITY DEFINER con search_path fijo y EXECUTE explícito', async ({ request }) => {
    const m1 = await (await request.get('/supabase/migrations/20261211000001_portal_consultas_resumen.sql')).text();
    const m2 = await (await request.get('/supabase/migrations/20261211000002_portal_links.sql')).text();
    expect(m1).toContain('portal_get_consultas');
    expect(m2).toContain('portal_get_portal_links');
    for (const sql of [m1, m2]) {
      expect(sql).toContain('SECURITY DEFINER');
      expect(sql).toMatch(/search_path\s+(?:=|TO)\s+''/i);
      expect(sql).toMatch(/REVOKE ALL ON FUNCTION/i);
      expect(sql).toMatch(/GRANT EXECUTE/i);
      // Token inválido/revocado/vencido → NULL (el portal muestra su error propio)
      expect(sql).toMatch(/revoked_at|expires_at/);
    }
  });
});
