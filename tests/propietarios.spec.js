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
    // El acceso por CRM sigue completo (switch segmentado de vistas desde la
    // Idea 1 del 22/12/2026: personas/leads/owners reemplaza al toggle viejo):
    expect(html).toContain('id="crmViewSwitch"');
    expect(html).toContain('data-view="personas"');
    expect(html).toContain('data-view="leads"');
    expect(html).toContain('data-view="owners"');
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
    const end = js.indexOf('\n    var CurrentDataProps', start);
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

test.describe('Portal del Propietario — ronda 2 (2026-12-12): simplificar SIN perder información', () => {
  // Auditoría del 11/12: métricas duplicadas, 2 secciones muertas, 3 RPCs anon
  // sin UI (una rota), cero medición de accesos, PII de visitas, token de 5 chars.
  // Regla del dueño: nada se quita — lo duplicado se muestra una vez, lo oculto
  // se muestra, lo muerto se revive.

  test('métricas sin duplicar: la única tira es #statGrid (el welcome no repite las 6 cifras)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).not.toContain('welcome-portfolio-summary');
    // La tira canónica sigue navegable:
    expect(js).toContain('stat-card--link');
    expect(js).toContain('data-go-tab=');
  });

  test('Ronda 5 al pie de Inicio (el welcome deja de ser una pared)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('id="extrasSlot"');
    expect(js).toContain("$('extrasSlot') || $('welcomeSlot')");
  });

  test('pendientes de tu parte: ELIMINADOS del portal (ronda 7 — decisión del empleador 17/12)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    const html = await (await request.get('/portal-propietario.html')).text();
    // El bloque "Pendientes de tu parte" (owner_tasks) NO se renderiza más:
    // el empleador lo sacó del Inicio porque el contenido interno puede ser
    // indebido y "trae problemas".
    const htmlSinComentarios = html.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(htmlSinComentarios).not.toContain('tasksSlot');
    expect(htmlSinComentarios).not.toContain('Pendientes de tu parte');
    expect(htmlSinComentarios).not.toContain('.task-check');
    expect(htmlSinComentarios).not.toContain('#tasksSection');
    expect(js).not.toContain('Pendientes de tu parte');
    expect(js).not.toContain('renderTasks');
    expect(js).not.toContain("supabase.rpc('portal_complete_task'");
    // La RPC sigue viva en la DB (no se borra nada): si el dueño cambia de
    // idea se reactiva la UI. Lo que no vuelve es el render.
  });

  test('nota al asesor: portal_send_note wired (el CSS .note-card/.note-form por fin se usa)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain("supabase.rpc('portal_send_note'");
    expect(js).toContain("type === 'nota_propietario'");
  });

  test('accesos reales: portal_access_log + RPC reparada + UNA sola sección (antes dos muertas)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    const sql = await (await request.get('/supabase/migrations/20261212000001_portal_accesos_tareas.sql')).text();
    // Las dos secciones muertas se unifican (misma info, una sola vez):
    expect(js).not.toContain('Accesos recientes');
    expect(js).toContain('Actividad del portal');
    // Ingreso manual registrado:
    expect(js).toContain("sb.rpc('portal_log_access'");
    // La migración crea el log y REPARA portal_log_access (rate_limit_logs ya no
    // tiene event_type/metadata — la función vieja estaba rota):
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.portal_access_log');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).not.toMatch(/INSERT INTO public\.rate_limit_logs/);
    expect(sql).toMatch(/portal_get_portal_data[\s\S]*portal_access_log/);
    expect(sql).toMatch(/access_total/);
  });

  test('migración ronda 2: SECURITY DEFINER + search_path fijo + grants explícitos', async ({ request }) => {
    const sql = await (await request.get('/supabase/migrations/20261212000001_portal_accesos_tareas.sql')).text();
    for (const fn of ['portal_log_access(text, text, jsonb)', 'portal_get_portal_data(text)', 'portal_get_extra_data(text)']) {
      expect(sql).toContain('REVOKE ALL ON FUNCTION public.' + fn + ' FROM PUBLIC');
      expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.' + fn + ' TO anon, authenticated, service_role');
    }
    expect((sql.match(/SET search_path TO ''/g) || []).length).toBeGreaterThanOrEqual(3);
  });

  test('privacidad: el nombre del visitante llega enmascarado (misma doctrina que teléfonos)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain('function maskName');
    // Agenda + próxima visita (display e ICS) — 4 usos mínimo:
    expect((js.match(/maskName\(/g) || []).length).toBeGreaterThanOrEqual(4);
  });

  test('documentación: el gate de exclusividad ya no la oculta para todos', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).not.toContain('exclVigente');
    expect(js).toContain('var hasDocs');
  });

  test('toolbar de propiedades: controles avanzados sólo con más de 3 propiedades', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain('var toolsOn = props.length > 3;');
    expect(js).toContain("toolsOn ? filtersHtml + sortHtml + searchHtml() : ''");
    // Escape hatch cuando un filtro por summary no trae nada con las tools ocultas:
    expect(js).toContain('propResetBtn');
  });

  test('seguridad: token de 10 caracteres + el token nunca viaja en el Referer', async ({ request }) => {
    const adminJs = await (await request.get('/assets/js/admin-propietarios.js')).text();
    expect(adminJs).toContain('new Uint8Array(10)');
    expect(adminJs).toContain('i < 10');
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('name="referrer" content="no-referrer"');
  });
});

test.describe('Portal del Propietario — ronda 2.1 (2026-12-12): pulido visual + bugs', () => {
  test('bug real: el ICS de la próxima visita se descargaba DOS veces (sin guard de bind)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain('if (b.dataset.bound) return;');
    expect(js).toContain("b.dataset.bound = '1'");
  });

  test('el digest semanal vive junto a Origen de consultas (no apilado con el banner de 30 días)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).not.toContain('welcomeEl.appendChild');
    expect(js).toContain('sourcesEl.appendChild');
  });

  test('"Solo activas" con fallback al resumen cuando toolsOn oculta la fila de filtros', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain('actCopyFallback');
  });

  test('sortBinds tiene UNA sola definición (la segunda era código muerto)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect((js.match(/function sortBinds\(\)/g) || []).length).toBe(1);
  });

  test('las notas se repoblan también en re-render (no sólo en portalExtra)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect((js.match(/renderNotesList\(\)/g) || []).length).toBeGreaterThanOrEqual(3);
  });

  test('Resumen general primero (statGrid antes que quick actions) y CSS muerto fuera', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const inicio = html.slice(html.indexOf('id="panel-inicio"'), html.indexOf('id="panel-propiedades"'));
    expect(inicio.indexOf('id="statGrid"')).toBeGreaterThan(-1);
    expect(inicio.indexOf('id="statGrid"')).toBeLessThan(inicio.indexOf('id="quickActionsSlot"'));
    expect(html).not.toContain('welcome-portfolio-summary');
  });
});

test.describe('Portal del Propietario — ronda 2.2 (2026-12-12): bugs de datos visibles al dueño', () => {
  test('Origen de consultas: mapa completo (ZonaProp/La Voz no salen como clave cruda)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain("rela_zonaprop:'ZonaProp'");
    expect(js).toContain("lavoz:'La Voz'");
    expect(js).toContain("tasacion:'Tasación'");
  });

  test('vista tabla: moneda real (price_ars no existe en el payload — ARS mostraba US$)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain("p.price_currency === 'ARS' ? 'AR$ ' : 'US$ '");
    expect(js).not.toContain('price_ars');
  });

  test('un solo aviso de calidad por card (qualBadge duplicado fuera)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).not.toContain('qualBadge');
  });

  test('actividad: la sync de ML se lee en lenguaje del dueño', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain("a.type === 'ml_sync'");
    expect(js).toContain("'Actualizado en Mercado Libre'");
  });

  test('"Acceso anterior": el último acceso mostrado ya no es la carga en curso', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain('var prevAccess = access[1] || null;');
    expect(js).toContain('Acceso anterior');
  });
});

test.describe('Portal del Propietario — ronda 3 (2026-12-12): zoom + barra fantasma + animaciones', () => {
  test('bug de zoom: --visible-w es SIEMPRE el viewport real (clientWidth, nunca screen.availWidth)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain('document.documentElement.clientWidth');
    // La causa raíz del corrimiento: clampear contra la pantalla reportada rompía
    // el centrado a zoom 100%/>100% si la ventana resultaba más ancha que `screen`.
    // (Se mira el código sin comentarios: el comentario del fix documenta el bug.)
    const code = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toContain('screen.availWidth');
    expect(code).not.toContain('Math.min(window.innerWidth, avail)');
    expect(code).toContain("window.addEventListener('orientationchange', syncVisibleWidth)");
    expect(code).toContain('window.visualViewport');
  });

  test('centrado simétrico: margin auto (el cálculo manual ignoraba el padding del contenedor)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const header = html.slice(html.indexOf('.portal-header-inner {'), html.indexOf('.portal-header-inner {') + 400);
    const tabs = html.slice(html.indexOf('.tabs-bar {'), html.indexOf('.tabs-bar {') + 400);
    const main = html.slice(html.indexOf('.portal-main {'), html.indexOf('.portal-main {') + 400);
    [header, tabs, main].forEach((block) => {
      expect(block).toContain('margin: 0 auto;');
      expect(block).not.toContain('calc((var(--visible-w, 100vw) - 1280px) / 2)');
    });
    expect(html).not.toContain('calc((var(--visible-w, 100vw) - 1280px) / 2)');
  });

  test('comparar propiedades: eliminado del portal (no queda check, barra ni modal)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    // Sin rastro del comparador en el JS
    expect(js).not.toMatch(/compareSelection|toggleCompare|updateCompareBar|showCompareModal/);
    expect(js).not.toContain('cmp-check');
    expect(js).not.toContain('fa-columns');
    expect(js).not.toContain('Comparar propiedades');

    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).not.toContain('.compare-bar');
    expect(html).not.toContain('.compare-table');
    expect(html).not.toContain('.cmp-check');
    expect(html).not.toContain('.cmp-go');
    expect(html).not.toContain('.cmp-clear');
    expect(html).not.toContain('@keyframes bar-up');
    // El overlay de Consultas sigue vivo con nombres propios (no "compare*")
    expect(html).toContain('.portal-modal {');
    expect(html).toContain('.portal-modal-inner {');
  });

  test('micro-interacciones: hover de tarjeta con zoom de foto y glow, sin romper reduced-motion', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('.prop-card:hover .prop-card-thumb { transform: scale(1.06); }');
    expect(html).toContain('.prop-card-thumb-wrap { overflow: hidden; }');
    expect(html).toContain('.prop-card:hover::before { opacity: 1; }');
    expect(html).toContain('.prop-summary-item:hover i { transform: scale(1.15); }');
    expect(html).toContain('.whatsapp-cta:hover { transform: translateY(-2px)');
    expect(html).toContain('@media (prefers-reduced-motion: reduce)');
  });

  test('overlays y bloques colapsables con entrada animada', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('@keyframes overlay-in');
    expect(html).toContain('@keyframes modal-pop');
    expect(html).toContain('.portal-modal-inner { animation: modal-pop');
    expect(html).toContain('.consultas-body .consulta-row { animation: fadeInUp');
    expect(html).toContain('.portal-more[open] > .portal-more-body { animation: fadeInUp');
  });
});

test.describe('Portal del Propietario — rediseño total (ronda 4, 2026-12-12): grid vertical + nada cortado', () => {
  test('propiedades en GRID de tarjetas verticales (foto a ancho completo 16/10)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('grid-template-columns: repeat(auto-fill, minmax(min(100%, 330px), 1fr))');
    expect(html).toContain('.prop-card-header { flex-direction: column; align-items: stretch; }');
    expect(html).toContain('.prop-card-thumb { width: 100%; height: auto; aspect-ratio: 16 / 10; }');
    expect(html).toContain('.prop-card-thumb--placeholder { width: 100%; aspect-ratio: 16 / 10; font-size: 42px; }');
    // el margin-bottom viejo desalineaba las filas del grid
    expect(html).toContain('margin-bottom: 0; /* el grid maneja el gap');
    // el detalle de la card también es vertical (padding lateral unificado)
    expect(html).toContain('.prop-card-detail { padding: 0 18px 18px; }');
  });

  test('esquinas de la foto sin colisiones: chevron arriba-derecha, portada abajo', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toMatch(/\.prop-card-expand \{\s*position: absolute; top: 12px; right: 12px;/);
    expect(html).toContain('.portada-tag { top: auto; bottom: 12px; left: 12px; font-size: 10px; padding: 3px 10px; }');
  });

  test('nada cortado: textos con overflow-wrap y doc-name a 2 líneas', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('.prop-card-title { font-size: 15.5px; line-height: 1.4; overflow-wrap: anywhere; }');
    expect(html).toContain('.excl-timeline-text, .consulta-name, .pt-title { overflow-wrap: anywhere; }');
    expect(html).toContain('-webkit-line-clamp: 2');
    expect(html).toContain('.pt-name { white-space: normal; }');
  });

  test('tabs como píldoras segmentadas (radio 999px) y mobile las 3 alcanzan', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toMatch(/border-radius: 999px;\s*padding: 9px 18px;/);
    expect(html).toContain('@media (max-width: 400px)');
    // en pantallas muy angostas las píldoras se apilan: siempre visibles, sin recortes
    expect(html).toContain('.tabs-bar { flex-wrap: wrap; row-gap: 6px; }');
    expect(html).toContain('.tab-btn .badge { display: none; }');
  });

  test('--glow-soft por fin declarada (se usaba en 3 box-shadows sin existir)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('--glow-soft: rgba(31,200,195,0.14);');
  });

  test('flotantes a la derecha: el WA ya no tapa el título de la card en mobile', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('.portal-wa-float { left: auto; right: calc(100vw - var(--visible-w, 100vw) + 16px); }');
    expect(html).toContain('.scroll-top-btn { bottom: 88px; }');
  });

  test('imprimir exclusividad: body.print-excl-only oculta los otros 2 paneles', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('body.print-excl-only #panel-inicio');
    expect(html).toContain('body.print-excl-only #panel-propiedades');
  });

  test('consolidación: los selectores duplicados quedaron en 1 sola definición', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const count = (name) => (html.match(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{', 'g')) || []).length;
    for (const name of ['.module-section', '.val-row', '.prop-card-detail-actions', '.prop-map-link',
      '.excl-urgency', '.note-card', '.access-log', '.util-card', '.act-copy-btn']) {
      expect(count(name), name).toBe(1);
    }
    // el :root viejo duplicado (byte a byte) se removió: queda original + rediseño
    expect(count(':root')).toBe(2);
  });
});

test.describe('Portal del Propietario — ronda 4.1 (2026-12-13): reparaciones de INICIO', () => {
  test('al scrollear no se superponen: barra OPACA + mini-KPI debajo de las píldoras', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    // antes: gradiente semitransparente → el texto de atrás se mezclaba.
    // la barra ahora es opaca y LISA (sin foto): gradiente oscuro sutil.
    expect(html).toContain('linear-gradient(180deg, #0d1219 0%, #070a10 100%)');
    expect(html).toContain('body.theme-light .tabs-bar { background: #eef0f3;');
    // la mini-KPI estaba a top:76px = el MISMO lugar que las píldoras sticky
    expect(html).toContain('.mini-kpi { top: 152px; background: rgba(14,19,26,0.98); }');
  });

  test('en mobile la mini-KPI va oculta (redundante y tapa contenido)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('.mini-kpi { display: none !important; }');
  });

  test('"Pendientes" y "Tu asesor" ya no quedan pegadas: el bloque de pendientes no existe (ronda 7)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const htmlSinComentarios = html.replace(/\/\*[\s\S]*?\*\//g, '');
    // #tasksSection se eliminó junto con el bloque "Pendientes de tu parte"
    // (ronda 7, 17/12/2026): ya no hay dos secciones pegadas.
    expect(htmlSinComentarios).not.toContain('#tasksSection');
    // el margin-bottom de .module-section va en su definición BASE (no duplicada)
    const base = html.slice(html.indexOf('.module-section {'), html.indexOf('.module-section {') + 400);
    expect(base).toContain('margin-bottom: 24px;');
  });
});

test.describe('Portal del Propietario — ronda 4.2 (2026-12-13): la card expandida ya no es un muro de texto', () => {
  test('descripción larga: clamp de 3 líneas + toggle "Leer descripción completa"', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain("var longDesc = descText.length > 180;");
    expect(js).toContain('prop-desc--clamp');
    expect(js).toContain('data-desc-toggle');
    expect(js).toContain('Leer descripción completa');
    // el toggle es reversible y marca aria-expanded
    expect(js).toContain("box.classList.toggle('prop-desc--full')");
    expect(js).toContain("b.setAttribute('aria-expanded'");
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('.prop-desc--clamp span {');
    expect(html).toContain('-webkit-line-clamp: 3;');
    expect(html).toContain('.prop-desc.prop-desc--full span { -webkit-line-clamp: unset;');
  });

  test('actividad reciente COLAPSADA por defecto (los datos siguen ahí)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain('<details class="portal-more prop-activity">');
    expect(js).toContain('Ver actividad reciente');
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('.prop-activity > summary { padding: 10px 12px; font-size: 12.5px; }');
  });
});

test.describe('Portal del Propietario — ronda 4.3 (2026-12-13): header, píldoras y chip de sesión', () => {
  test('el header NO crece al compactarse (si no, tapa el tope de las píldoras)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    // la regla vieja compact AGREGABA padding (10px 24px) y el header pasaba
    // de 77px a 93px → las píldoras sticky a top:76px quedaban tapadas.
    expect(html).toContain('.portal-header.compact .portal-header-inner { padding: 0; }');
    expect(html).toContain('.portal-header.compact .portal-logo-icon { width: 36px; height: 36px; }');
    // la barra arranca exactamente donde termina el header
    expect(html).toContain('top: 77px;');
  });

  test('la barra de píldoras NO muestra la foto de la casa (superficie limpia)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const bar = html.slice(html.indexOf('.tabs-bar {', html.indexOf('Ronda 4.3')), html.indexOf('.tabs-bar {', html.indexOf('Ronda 4.3')) + 700);
    // el dueño pidió que no se vea la imagen de la casa detrás de las píldoras
    expect(bar).not.toContain('hero-bg.webp');
    expect(bar).not.toContain('background-size: cover;');
    expect(bar).toContain('linear-gradient(180deg, #0d1219 0%, #070a10 100%)');
    expect(bar).toContain('box-shadow: 0 10px 30px rgba(0,0,0,0.35), inset 0 1px 0 rgba(31,200,195,0.08);');
    // en tema claro sigue siendo una superficie lisa
    expect(html).toContain('body.theme-light .tabs-bar { background: #eef0f3;');
  });

  test('el chip "Sesión" vive dentro de la barra (no se corta) y se oculta en pantallas angostas', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    // antes: position:absolute; top:68px → cruzaba la línea divisoria (77px)
    // y el header (z-index 100) le tapaba la mitad.
    expect(html).toContain('.session-chip {');
    expect(html).toContain('position: fixed;');
    expect(html).toContain('top: 96px;');
    expect(html).toContain('right: calc(100vw - var(--visible-w, 100vw) + 16px);');
    expect(html).toContain('@media (max-width: 900px) { .session-chip { display: none !important; } }');
  });

  test('en tema claro header y barra forman una sola superficie', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('body.theme-light .portal-header { background: #eef0f3; }');
    expect(html).toContain('body.theme-light .tabs-bar { background: #eef0f3;');
    expect(html).toContain('body.theme-light .session-chip { background: rgba(255,255,255,0.92); }');
  });
});

test.describe('Portal del Propietario — ronda 4.4 (2026-12-13): la banda de pestañas a TODO el largo', () => {
  test('la barra ocupa todo el ancho (antes quedaba encerrada en la columna de 1280px)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const i = html.indexOf('Ronda 4.4');
    expect(i).toBeGreaterThan(-1);
    const block = html.slice(i, i + 1200);
    expect(block).toContain('max-width: none;');
    expect(block).toContain('width: 100%;');
    expect(block).toContain('margin: 0;');
    // las píldoras NO se mueven: la columna de 1280px también está centrada
    expect(html).toContain('justify-content: center;');
  });

  test('el chip "Sesión" se alinea con el borde derecho del contenido (badge de usuario)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const i = html.indexOf('Ronda 4.4');
    const block = html.slice(i, i + 3000);
    // 24px de padding del header + la mitad del sobrante fuera de la columna
    // de 1280px; el término final compensa el scrollbar (100vw vs clientWidth).
    expect(block).toContain('right: calc(max(24px, (100vw - 48px - min(1280px, var(--visible-w, 100vw))) / 2 + 24px) + 100vw - var(--visible-w, 100vw));');
  });
});

test.describe('Portal del Propietario — ronda 4.5 (2026-12-13): la card de Mis Propiedades se abre A TODO el ancho', () => {
  test('la card expandida ocupa TODAS las columnas de la fila (ya no queda en la tira de ~330px)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const i = html.indexOf('Ronda 4.5');
    expect(i).toBeGreaterThan(-1);
    const block = html.slice(i, i + 2600);
    expect(block).toContain('.prop-list .prop-card.expanded {');
    expect(block).toContain('grid-column: 1 / -1;');
    // el header pasa a fila: foto de 380px a la izquierda + datos a la derecha
    expect(block).toContain('.prop-card.expanded .prop-card-header {');
    expect(block).toContain('flex-direction: row;');
    expect(block).toContain('width: 380px;');
  });

  test('el detalle se arma en 2 columnas (datos | fotos y acciones)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    const i = html.indexOf('Ronda 4.5');
    const block = html.slice(i, i + 4000);
    expect(block).toContain('.prop-card.expanded .prop-card-detail {');
    expect(block).toContain('display: grid;');
    expect(block).toContain('grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);');
    // el markup se reorganizó en 2 columnas (el contenido es el mismo)
    expect(js).toContain('prop-detail-main');
    expect(js).toContain('prop-detail-side');
  });

  test('al expandir se scrollea al detalle y respeta prefers-reduced-motion', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).toContain('scrollExpandedCardIntoView');
    expect(js).toContain('setCardExpanded');
    expect(js).toContain("(prefers-reduced-motion: reduce)");
    // el scroll se calcula contra el alto real del header sticky + la barra de tabs
    expect(js).toContain(".portal-header");
    expect(js).toContain(".tabs-bar");
  });

  test('en mobile la expandida vuelve a 1 columna (foto arriba, datos abajo)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const i = html.indexOf('Ronda 4.5');
    const block = html.slice(i, i + 6000);
    expect(block).toContain('.prop-card.expanded .prop-card-header { flex-direction: column; gap: 0; }');
    expect(block).toContain('.prop-card.expanded .prop-card-detail { grid-template-columns: minmax(0, 1fr); gap: 18px; }');
  });
});

test.describe('Portal del Propietario — ronda 5 (2026-12-13): rediseño COMPLETO del tab Exclusividad', () => {
  // ── HERO: un único número grande de días (antes 3 cajas meses/días/horas) ──
  test('el hero muestra UN número grande de días (ya no 3 cajas de countdown)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    const i = html.indexOf('RONDA 5');
    expect(i).toBeGreaterThan(-1);
    const block = html.slice(i, i + 12000);
    expect(block).toContain('.excl-clock-num {');
    expect(block).toContain('font-size: 54px;');
    expect(block).toContain('.excl-clock-label {');
    expect(block).toContain('.excl-clock--warn .excl-clock-num');
    expect(block).toContain('.excl-clock--danger .excl-clock-num');
    // el JS calcula el número grande (días / días desde que venció)
    expect(js).toContain('function exclCountdownBig(end, now)');
    expect(js).toContain('días restantes');
    expect(js).toContain('días desde que venció');
    // las 3 cajas viejas NO existen más
    expect(html).not.toContain('.excl-countdown');
    expect(html).not.toContain('.excl-countdown-item');
    expect(js).not.toContain('exclCountdownParts');
  });

  // ── KPIs: la variación va DENTRO de cada tarjeta (no un segundo grid) ──
  test('los KPIs llevan la variación vs. el período anterior integrada en la tarjeta', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    const i = html.indexOf('RONDA 5');
    const block = html.slice(i, i + 12000);
    expect(block).toContain('.excl-kpi-grid {');
    expect(block).toContain('.excl-kpi-delta {');
    expect(block).toContain('.excl-kpi-delta.up {');
    expect(block).toContain('.excl-kpi-delta.down {');
    expect(block).toContain('.excl-kpi-delta.flat {');
    expect(js).toContain('function exclKpiCard(label, icon, value, cls, prev)');
    expect(js).toContain('function exclDeltaSub(cur, prev)');
    expect(js).toContain('vs. período anterior');
    // el segundo grid que repetía los mismos números NO existe más
    expect(html).not.toContain('.excl-stats-grid');
    expect(html).not.toContain('.excl-deltas');
    expect(js).not.toContain('excl-delta-card');
  });

  // ── 2 COLUMNAS + portfolio en barras + hitos verticales ──
  test('el contenido va en 2 columnas (beneficios/timeline | portfolio/honorarios/hitos)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    const i = html.indexOf('RONDA 5');
    const block = html.slice(i, i + 12000);
    expect(block).toContain('.excl-cols {');
    expect(block).toContain('grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);');
    expect(js).toContain("'<div class=\"excl-cols\">'");
    expect(js).toContain("'<div class=\"excl-col\">'");
    // portfolio: barras con % (ya no dos "100%" sueltos)
    expect(block).toContain('.excl-share-track {');
    expect(block).toContain('.excl-share-fill {');
    expect(js).toContain('function exclShareRow(label, pct, detail)');
    // hitos verticales con estado (ya no chips)
    expect(block).toContain('.excl-hitos {');
    expect(block).toContain('.excl-hito-dot {');
    expect(js).toContain('excl-hito ');
    expect(html).not.toContain('.hitos-row');
    expect(html).not.toContain('.hito-chip');
    expect(html).not.toContain('.excl-share-card');
  });

  // ── BARRA DE ACCIONES + banda de renovación + empty state ──
  test('hay barra de acciones (WhatsApp + copiar + PDF) y banda de renovación', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    const i = html.indexOf('RONDA 5');
    const block = html.slice(i, i + 12000);
    expect(block).toContain('.excl-actions {');
    expect(block).toContain('.excl-actions-row {');
    expect(block).toContain('.quick-action--pdf {');
    expect(block).toContain('.excl-renew-band {');
    expect(block).toContain('.excl-renew-icon {');
    expect(block).toContain('.excl-renew-body {');
    expect(js).toContain('id="btnShareExcl"');
    expect(js).toContain('id="btnPrintExcl"');
    expect(js).toContain('Copiar resumen');
    expect(js).toContain('Descargar resumen');
    // empty state con hero (no un mensaje pelado)
    expect(block).toContain('.excl-empty-hero {');
    expect(block).toContain('.excl-hero-icon {');
    expect(js).toContain('Sin exclusividad activa');
    expect(js).toContain('Consultar por exclusividad');
  });

  // ── IMPRESIÓN: 1 columna y sin la barra de acciones ──
  test('el resumen imprimible sale a 1 columna y sin la barra de acciones', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    expect(html).toContain('body.print-excl-only .excl-cols,');
    expect(html).toContain('body.print-excl-only .excl-hero-grid { grid-template-columns: minmax(0, 1fr) !important; }');
    expect(html).toContain('body.print-excl-only .excl-actions-row { display: none !important; }');
  });

  // ── CSS estructural: el bloque Ronda 5 no puede romper las llaves ──
  test('el CSS del portal sigue estructuralmente sano (llaves balanceadas)', async ({ request }) => {
    const html = await (await request.get('/portal-propietario.html')).text();
    const blocks = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    for (let bi = 0; bi < blocks.length; bi++) {
      const css = blocks[bi]
        .replace(/\/\*[\s\S]*?\*\//g, '')      // comentarios
        .replace(/'[^'\n]*'/g, "''")             // strings simples
        .replace(/"[^"\n]*"/g, '""');            // strings dobles
      let depth = 0, min = 0;
      for (const ch of css) {
        if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth < min) min = depth; }
      }
      expect(depth, `bloque <style> ${bi + 1}: llaves sin cerrar`).toBe(0);
      expect(min, `bloque <style> ${bi + 1}: llave cerrada de más`).toBe(0);
    }
  });
});

test.describe('Portal del Propietario — ronda 7 (2026-12-17): KPI de portales real + "Pendientes" fuera', () => {
  // BUG reportado por el empleador (17/12/2026): el KPI "PORTALES DONDE ESTÁ
  // PUBLICADA" mostraba 1 con una propiedad publicada en 4 portales (nuestro
  // sitio + Mercado Libre + ZonaProp + La Voz). Causa raíz: contaba
  // PROPIEDADES (props.filter(isOnPortal).length), no portales.
  test('el KPI cuenta PORTALES (canales), no propiedades', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    expect(js).not.toContain('var nPortales = props.filter(isOnPortal).length;');
    expect(js).toContain('function portalesPublicados()');
    expect(js).toContain("out.push('sitio')");
    expect(js).toContain("out.push('ml')");
    expect(js).toContain("out.push('lavoz')");
    expect(js).toContain("out.push('rela')");
    // El resumen se arma en una FUNCIÓN: los links de La Voz/ZonaProp llegan
    // por RPC después del primer render (con un string fijo quedaría en 2).
    expect(js).toContain('function buildSummaryHtml()');
    expect(js).not.toContain('var summaryHtml =');
    expect(js).toContain('val: chs.length');
    // Y el KPI se refresca en el sitio al llegar los links (sin perder la
    // card que el dueño tiene expandida).
    expect(js).toContain('function refreshPortalesKpi()');
    expect(js).toContain('try { refreshPortalesKpi(); } catch (_) {}');
    // ML sólo cuenta si el item está vivo (nunca un cerrado).
    expect(js).toContain("p.ml_status !== 'closed'");
  });

  test('conductual: 1 propiedad publicada en los 4 portales → el KPI cuenta 4', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    const start = js.indexOf('var PORTAL_CANALES');
    const end = js.indexOf('/* ── Barra de resumen', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const code = js.slice(start, end);
    const props = [{ id: 'p1', is_published: true, ml_item_id: 'MLA2130894001', ml_status: 'active' }];
    const count = (links, ps) => new Function('props', 'PortalLinks', code + '\nreturn portalesPublicados();')(ps || props, links);
    // Caso real de producción: sitio + ML + La Voz + ZonaProp → 4 portales.
    const full = count({ lavoz: { p1: 'https://lavoz/x' }, rela: { p1: '60591820' } });
    expect(full).toEqual(['sitio', 'ml', 'lavoz', 'rela']);
    expect(full.length).toBe(4);
    // Antes de que lleguen los links: sólo sitio + ML (y se refresca después).
    expect(count({ lavoz: {}, rela: {} })).toEqual(['sitio', 'ml']);
    // ML cerrado no cuenta como portal.
    expect(count({ lavoz: {}, rela: {} }, [{ id: 'p1', is_published: false, ml_item_id: 'MLA1', ml_status: 'closed' }])).toEqual([]);
  });

  test('"Pendientes de tu parte": fuera del Inicio (contenido interno que puede ser indebido)', async ({ request }) => {
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    const html = await (await request.get('/portal-propietario.html')).text();
    const htmlSinComentarios = html.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(htmlSinComentarios).not.toContain('tasksSlot');
    expect(htmlSinComentarios).not.toContain('Pendientes de tu parte');
    expect(htmlSinComentarios).not.toContain('.task-check');
    expect(htmlSinComentarios).not.toContain('#tasksSection');
    expect(js).not.toContain('renderTasks');
    expect(js).not.toContain("supabase.rpc('portal_complete_task'");
    // La RPC y los datos NO se borran (reversible): sólo se dejó de mostrar.
  });

  test('copropietario (2026-12-18): token propio ve la propiedad con insignia, RPCs con scope titular+coprop', async ({ request }) => {
    const sql = await (await request.get('/supabase/migrations/20261218000001_property_co_owners_portal.sql')).text();
    const html = await (await request.get('/portal-propietario.html')).text();
    const js = await (await request.get('/assets/js/pages/portal-propietario-page.js')).text();
    const propJs = await (await request.get('/assets/js/admin-propiedades.js')).text();
    const crmJs = await (await request.get('/assets/js/admin-crm.js')).text();

    // Migración: tabla puente + RLS + RPCs de portal reescritas con alcance copropietario.
    const sqlLower = sql.toLowerCase();
    expect(sqlLower).toContain('create table if not exists public.property_co_owners');
    expect(sql).toContain('property_co_owners_property_owner_key');
    expect(sql).toContain('property_co_owners_owner_id_idx');
    expect(sql).toContain('property_co_owners_property_id_idx');
    expect(sqlLower).toContain('enable row level security');
    expect(sql).toContain('property_co_owners_select');
    expect(sql).toContain('property_co_owners_write');
    for (const fn of ['portal_get_portal_data(text)', 'portal_get_extra_data(text)', 'portal_get_portal_links(text)', 'portal_get_consultas(text)', 'portal_get_surveys(text)']) {
      expect(sql).toContain('REVOKE ALL ON FUNCTION public.' + fn + ' FROM PUBLIC');
      expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.' + fn + ' TO anon, authenticated, service_role');
    }
    // Alcance titular+copropietario (no solo owner_id titular) y marca is_owner.
    expect(sql).toMatch(/portal_get_portal_data[\s\S]*'is_owner'/);
    expect(sql).toMatch(/portal_get_portal_data[\s\S]*property_co_owners/);
    expect(sql).toMatch(/portal_get_extra_data[\s\S]*property_co_owners/);
    expect(sql).toMatch(/portal_get_portal_links[\s\S]*property_co_owners/);
    expect(sql).toMatch(/portal_get_consultas[\s\S]*property_co_owners/);
    expect(sql).toMatch(/portal_get_surveys[\s\S]*property_co_owners/);

    // Portal: insignia visible cuando la propiedad no es del titular del token.
    // (sin template HTML: el badge se renderiza inline desde JS según is_owner)
    expect(js).toContain('p.is_owner === false');
    expect(js).toContain('Copropietario');

    // Admin propiedades: carga/guarda copropietario (fail-soft) sin romper titular.
    expect(propJs).toContain('loadPropCoOwners');
    expect(propJs).toContain('savePropCoOwners');
    expect(propJs).toContain("from('property_co_owners')");
    expect(propJs.toLowerCase()).toContain('no se pudo');
    expect(propJs).toContain('copropietario');

    // CRM: lista copropiedades del owner (marcadas) pero no toca KPIs/alertas.
    expect(crmJs).toContain('_coOwner');
    expect(crmJs).toContain('copropietario');
    expect(crmJs).toContain("from('property_co_owners')");
  });

  test('copropietario fixes (2026-12-19): M1 carga fallida NO borra + B2 chip del titular se quita', async ({ request }) => {
    const propJs = await (await request.get('/assets/js/admin-propiedades.js')).text();

    // M1: flag de carga fallida. savePropCoOwners SE NIEGA a sincronizar en ese
    // estado — el diff contra [] borraba todos los copropietarios existentes.
    expect(propJs).toContain('_propCoOwnersLoadFailed = true');
    expect(propJs).toMatch(/async function savePropCoOwners[\s\S]{0,700}if \(_propCoOwnersLoadFailed\) return \{ ok: false, loadFailed: true \}/);
    // La UI distingue el caso: la propiedad se guardó, copropietarios NO tocados, recargar.
    expect(propJs).toContain('coOwnerLoadWarn');
    expect(propJs).toContain('NO se tocaron');
    // resetPropCoOwners también limpia el flag (alta nueva / duplicar).
    expect(propJs).toMatch(/function resetPropCoOwners\(\) \{[\s\S]{0,200}_propCoOwnersLoadFailed = false/);

    // B2: al cambiar el titular, si ya era copropietario se le quita el chip
    // (el titular no puede ser copropietario a la vez).
    expect(propJs).toMatch(/\$\('#propOwnerSelect'\), 'change'[\s\S]{0,800}filter\(c => String\(c\.owner_id\) !== titularId\)/);
    // Y loadPropCoOwners filtra filas redundantes (titular = copropietario):
    // el guardado siguiente las elimina (self-healing de datos históricos).
    expect(propJs).toMatch(/async function loadPropCoOwners[\s\S]{0,1600}String\(c\.owner_id\) !== titId/);
  });

  /* ── Ronda 2 de fixes (auditoría 19/12/2026): D1/S1/A1/T1/P1/I1/X1/G1 ── */

  test('copropietario fixes ronda 2 — estáticos: D1, I1, P1, T1, G1 en admin-propiedades.js', async ({ request }) => {
    const propJs = await (await request.get('/assets/js/admin-propiedades.js')).text();

    // D1: el flujo de duplicar CARGA los copropietarios de la propiedad original
    // (antes resetPropCoOwners los descartaba en la ficha nueva).
    expect(propJs).toMatch(/D1 \(2026-12-19\)[\s\S]{0,400}await loadPropCoOwners\(id\);/);

    // I1: owner inactivo → option deshabilitada en syncCoOwnerSelect + guarda
    // en el botón agregar (defensa en profundidad con toast claro).
    expect(propJs).toMatch(/const isInactive = \(opt\)/);
    expect(propJs).toMatch(/opt\.disabled = taken\.has\(String\(opt\.value\)\) \|\| isInactive\(opt\);/);
    expect(propJs).toContain('está INACTIVO');

    // P1: dentro de savePropCoOwners el INSERT va ANTES del DELETE (un fallo
    // posterior nunca puede perder copropietarios existentes).
    const fnStart = propJs.indexOf('async function savePropCoOwners');
    expect(fnStart).toBeGreaterThan(-1);
    const fnBody = propJs.slice(fnStart, fnStart + 3500);
    const insIdx = fnBody.indexOf('.insert(rows)');
    const delIdx = fnBody.indexOf('.delete()');
    expect(insIdx).toBeGreaterThan(-1);
    expect(delIdx).toBeGreaterThan(-1);
    expect(insIdx).toBeLessThan(delIdx);

    // T1: created_by en las filas nuevas + traza vía RPC dedicada best-effort.
    expect(propJs).toMatch(/role: 'copropietario', created_by: currentUser\?\.id \|\| null/);
    expect(propJs).toContain("rpc('log_property_co_owners_change'");
    expect(propJs).toMatch(/p_added: toAdd\.length \? toAdd : null/);
    expect(propJs).toMatch(/p_removed: toRemove\.length \? toRemove : null/);

    // G1: funciones expuestas para el test conductual (harness).
    expect(propJs).toContain('window.__BH.loadPropCoOwners = loadPropCoOwners;');
    expect(propJs).toContain('window.__BH.savePropCoOwners = savePropCoOwners;');
  });

  test('copropietario fixes ronda 2 — estáticos: S1, A1, X1 en admin-crm.js', async ({ request }) => {
    const crmJs = await (await request.get('/assets/js/admin-crm.js')).text();

    // S1: el orden por "propiedades" cuenta SOLO titulares (mismo criterio que
    // el KPI, que cuenta properties.owner_id y no la tabla puente).
    expect(crmJs).toMatch(/key === 'propiedades'[\s\S]{0,300}!p\._coOwner/);

    // A1: los brokers de propiedades COPROPIADAS no cuentan como agente del
    // owner (ownerAgentNames + renderOwnerAgentCell = 2 sitios).
    const a1 = crmJs.match(/if \(!p\._coOwner && p\.agent_id\) agentIds\.add\(p\.agent_id\);/g) || [];
    expect(a1.length).toBe(2);

    // X1: la query titular filtra la papelera server-side…
    expect(crmJs).toMatch(/\.is\('deleted_at', null\)\.in\('owner_id', chunk\)/);
    // …y la de copropiedades trae deleted_at en el embed y filtra en el cliente
    // (los filtros sobre embeds son frágiles entre versiones de PostgREST).
    expect(crmJs).toMatch(/agent_id, deleted_at\)/);
    expect(crmJs).toContain('if (!p || !oid || p.deleted_at) return;');
  });

  test('copropietario fixes ronda 2 — estáticos: migración T1 (RPC de auditoría)', async ({ request }) => {
    const sql = await (await request.get('/supabase/migrations/20261219000001_property_co_owners_audit.sql')).text();
    const sqlLower = sql.toLowerCase();
    expect(sqlLower).toContain('create or replace function public.log_property_co_owners_change');
    expect(sqlLower).toContain('security definer');
    expect(sqlLower).toContain("set search_path to ''");
    // Gate de permisos igual a la policy de escritura de property_co_owners.
    expect(sql).toContain('is_super_admin(v_user)');
    expect(sql).toContain("'broker'::public.user_role");
    expect(sql).toContain("RAISE EXCEPTION 'not_permitted'");
    // Traza al audit_log (action + module son NOT NULL en la tabla real).
    expect(sql).toContain('INSERT INTO public.audit_log');
    expect(sql).toContain("'property_co_owners_change'");
    expect(sql).toContain("'propiedades'");
    // Hardening de función nueva (AGENTS.md 2026-11-11): PUBLIC/anon sin EXECUTE.
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.log_property_co_owners_change(uuid, uuid[], uuid[]) FROM PUBLIC');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.log_property_co_owners_change(uuid, uuid[], uuid[]) FROM anon');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.log_property_co_owners_change(uuid, uuid[], uuid[]) TO authenticated, service_role');
  });

  test.describe('copropietario fixes ronda 2 — conductual (admin-propiedades.js real + fake-postgrest)', () => {
    const HARNESS = '/tests/helpers/prop-coowners-harness.html';
    const OWNER_B = 'bbbbbbbb-0000-0000-0000-000000000002';
    const OWNER_C = 'cccccccc-0000-0000-0000-000000000003';
    const PROP_P1 = 'eeeeeeee-0000-0000-0000-000000000005';

    async function boot(page) {
      await page.goto(HARNESS);
      await page.waitForFunction(() => window.__HARNESS_READY === true);
    }

    test('carga: el chip del copropietario existente se pinta con su nombre', async ({ page }) => {
      await boot(page);
      const html = await page.evaluate(async () => {
        await window.__BH.loadPropCoOwners(window.PROP_P1);
        return document.getElementById('propCoOwnersList').innerHTML;
      });
      expect(html).toContain('Bebo Coprop');
      expect(html).not.toContain('Sin copropietarios');
    });

    test('I1: la opción del owner inactivo está deshabilitada y forzarla no lo agrega', async ({ page }) => {
      await boot(page);
      const r = await page.evaluate(async () => {
        await window.__BH.loadPropCoOwners(window.PROP_P1);
        const sel = document.getElementById('propCoOwnerSelect');
        const optD = Array.from(sel.options).find(o => o.value === window.OWNER_D);
        const optC = Array.from(sel.options).find(o => o.value === window.OWNER_C);
        sel.value = window.OWNER_D; // aunque esté disabled: defensa en profundidad
        document.getElementById('btnAddCoOwner').click();
        return {
          disabledD: optD ? optD.disabled : null,
          disabledC: optC ? optC.disabled : null,
          toasts: window.__HARNESS_TOASTS.map(t => t.msg).join(' | '),
          chips: document.getElementById('propCoOwnersList').innerHTML,
        };
      });
      expect(r.disabledD).toBe(true);
      expect(r.disabledC).toBe(false);
      expect(r.toasts).toContain('INACTIVO');
      expect(r.chips).not.toContain('Dara');
    });

    test('P1+T1: quitar B y agregar C → INSERT antes que DELETE, created_by y traza de auditoría', async ({ page }) => {
      await boot(page);
      const r = await page.evaluate(async () => {
        await window.__BH.loadPropCoOwners(window.PROP_P1); // chips: [B]
        const removeBtn = document.querySelector('[data-remove-coowner]');
        const hadRemoveBtn = !!removeBtn;
        if (removeBtn) removeBtn.click();
        const sel = document.getElementById('propCoOwnerSelect');
        sel.value = window.OWNER_C;
        document.getElementById('btnAddCoOwner').click();
        const res = await window.__BH.savePropCoOwners(window.PROP_P1);
        const muts = window.__MUT_LOG.filter(e => e.table === 'property_co_owners');
        return {
          hadRemoveBtn,
          res,
          ops: muts.map(e => e.op),
          insertPayload: (muts.find(e => e.op === 'insert') || {}).payload || null,
          audit: window.__HARNESS_LOG.slice(),
          store: (window.__FAKE_PG.store().property_co_owners || []).map(x => x.owner_id),
        };
      });
      expect(r.hadRemoveBtn).toBe(true);
      expect(r.res.ok).toBe(true);
      // P1: el INSERT va ANTES del DELETE.
      expect(r.ops.indexOf('insert')).toBeGreaterThan(-1);
      expect(r.ops.indexOf('delete')).toBeGreaterThan(-1);
      expect(r.ops.indexOf('insert')).toBeLessThan(r.ops.indexOf('delete'));
      // T1: la fila nueva lleva created_by + role; la traza va a la RPC.
      expect(r.insertPayload[0].owner_id).toBe(OWNER_C);
      expect(r.insertPayload[0].created_by).toBe('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
      expect(r.insertPayload[0].role).toBe('copropietario');
      expect(r.audit.length).toBe(1);
      expect(r.audit[0].p_property_id).toBe(PROP_P1);
      expect(r.audit[0].p_added).toEqual([OWNER_C]);
      expect(r.audit[0].p_removed).toEqual([OWNER_B]);
      // Store final: B salió, C entró.
      expect(r.store).toEqual([OWNER_C]);
    });

    test('M1: con la carga fallida, savePropCoOwners SE NIEGA y no toca lo existente', async ({ page }) => {
      await boot(page);
      const r = await page.evaluate(async () => {
        const origFrom = window.supabaseClient.from.bind(window.supabaseClient);
        window.supabaseClient.from = function (tbl) {
          if (tbl === 'property_co_owners') {
            return {
              select() { return this; },
              eq() { return this; },
              order() { return this; },
              then(resolve, reject) {
                return Promise.resolve({ data: null, error: { message: 'boom simulado' } }).then(resolve, reject);
              },
            };
          }
          return origFrom(tbl);
        };
        await window.__BH.loadPropCoOwners(window.PROP_P1);
        window.supabaseClient.from = origFrom;
        const chips = document.getElementById('propCoOwnersList').innerHTML;
        const mutsBefore = window.__MUT_LOG.length;
        const auditBefore = window.__HARNESS_LOG.length;
        const res = await window.__BH.savePropCoOwners(window.PROP_P1);
        return {
          chips,
          res,
          newMuts: window.__MUT_LOG.slice(mutsBefore).map(e => e.table),
          newAudit: window.__HARNESS_LOG.length - auditBefore,
          store: (window.__FAKE_PG.store().property_co_owners || []).map(x => x.owner_id),
        };
      });
      expect(r.chips).toContain('Sin copropietarios');
      expect(r.res.ok).toBe(false);
      expect(r.res.loadFailed).toBe(true);
      expect(r.newMuts).toEqual([]);
      expect(r.newAudit).toBe(0);
      // La fila existente NO se tocó (antes del fix M1, el diff contra [] la BORRABA).
      expect(r.store).toEqual([OWNER_B]);
    });

    test('B2: cambiar el titular al copropietario existente quita su chip y el guardado elimina la fila redundante', async ({ page }) => {
      await boot(page);
      const r = await page.evaluate(async () => {
        await window.__BH.loadPropCoOwners(window.PROP_P1);
        const ownerSel = document.getElementById('propOwnerSelect');
        ownerSel.value = window.OWNER_B;
        ownerSel.dispatchEvent(new Event('change'));
        const chips = document.getElementById('propCoOwnersList').innerHTML;
        const toasts = window.__HARNESS_TOASTS.map(t => t.msg).join(' | ');
        const res = await window.__BH.savePropCoOwners(window.PROP_P1);
        return {
          chips,
          toasts,
          res,
          // El fake registra TAMBIÉN las lecturas (sin `op`): filtrar mutaciones.
          ops: window.__MUT_LOG.filter(e => e.table === 'property_co_owners' && e.op).map(e => e.op),
          audit: window.__HARNESS_LOG.slice(),
          store: (window.__FAKE_PG.store().property_co_owners || []).map(x => x.owner_id),
        };
      });
      expect(r.chips).toContain('Sin copropietarios');
      expect(r.toasts).toContain('ya estaba en la lista de copropietarios');
      expect(r.res.ok).toBe(true);
      expect(r.ops).toEqual(['delete']);
      expect(r.audit.length).toBe(1);
      expect(r.audit[0].p_removed).toEqual([OWNER_B]);
      expect(r.audit[0].p_added).toBe(null);
      expect(r.store).toEqual([]);
    });
  });
});
