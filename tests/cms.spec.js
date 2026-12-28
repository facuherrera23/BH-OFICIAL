// ============================================================
// Guards del módulo Sitio Web (CMS) — auditoría 28/12/2026
// ------------------------------------------------------------
// El módulo no tenía NI UN test. Esta pasada de auditoría encontró
// bugs reales que estos guards fijan para que no vuelvan:
//   · `ml_connected`/`ml_configured`/`currentUser`/`currentProfile` se leían
//     "naked" (viven en otros IIFEs / no existen en window) → ReferenceError
//     que el catch de loadConfig tragaba como "Error al cargar configuración"
//     (chips, sesión y completitud nunca renderizaban). Fuentes seguras:
//     `window.__BH.mlStatus()` y `window._bhCurrentProfile`.
//   · Vaciar una lista anidada no se podía guardar (`!items.length` saltaba
//     la lista: los items viejos quedaban en el sitio para siempre) y las
//     listas se reescribían en CADA guardado (aunque no se hubieran tocado).
//   · El reset global borraba LOS 12 registros y dejaba la tabla vacía hasta
//     un guardado manual (sitio público sin contenido en el ínterin).
//   · `urlFields` validaba `hero_video_url` pero el data-key real es
//     `hero_video` (el campo nunca se validaba).
//   · Glifos rotos ('? CMS reiniciado', 'Cloudinary ?', '? Ingresá…').
//   · `cmsPopulateNested` declarada DOS veces (la primera, muerta).
// ============================================================
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

test.describe('CMS — guards estáticos (auditoría 28/12/2026)', () => {
  test('admin-cms.js no lee identificadores que no existen en su scope', () => {
    const code = stripComments(read('assets/js/admin-cms.js'));
    for (const id of ['ml_connected', 'ml_configured']) {
      expect(code, 'referencia naked a ' + id).not.toMatch(new RegExp('\\b' + id + '\\b'));
    }
    // currentUser/currentProfile NO están en window: el global documentado es _bhCurrentProfile
    expect(code).not.toMatch(/\bcurrentUser\?/);
    expect(code).not.toMatch(/\bcurrentProfile\?/);
    expect(code).toContain('window._bhCurrentProfile');
    expect(code).toContain('window.__BH.mlStatus');
  });

  test('admin-portales.js expone el puente mlStatus (fuente única del estado ML)', () => {
    const p = read('assets/js/admin-portales.js');
    expect(p).toContain('window.__BH.mlStatus = function ()');
  });

  test('las listas anidadas: solo se guardan las tocadas y vaciarlas SÍ persiste', () => {
    const code = stripComments(read('assets/js/admin-cms.js'));
    // El viejo skip que impedía vaciar una lista ya no está
    expect(code).not.toContain('if (!items.length) continue;');
    // El gate es por contenedor dirty
    expect(code).toContain('_cmsDirtyFields.has(container)');
  });

  test('el reset global acota las 5 secciones con defaults y re-siembra', () => {
    const code = stripComments(read('assets/js/admin-cms.js'));
    expect(code).toContain('.in(\'section_key\', RESETTABLE)');
    expect(code).toContain('DEFAULT_CMS_CONTENT[k]');
    // Ya no borra con neq(id) global (eso vaciaba la tabla entera)
    expect(code).not.toContain(".neq('id', '00000000-0000-0000-0000-000000000000')");
  });

  test('validación de URLs usa los data-key reales y los glifos rotos fueron corregidos', () => {
    // Sin comentarios: el comentario del fix NOMBRA el key viejo y un guard
    // que matchee texto crudo lo castiga a él (trampa documentada el 13/12).
    const js = stripComments(read('assets/js/admin-cms.js'));
    expect(js).toContain("'hero_video'");
    expect(js).not.toContain("'hero_video_url'");
    expect(js).not.toContain('? CMS reiniciado');
    // El glifo roto real era el badge del preview; `BH_Cloudinary ? 'listo'`
    // es código sano y no debe disparar el guard.
    expect(js).not.toContain('Cloudinary ?</span>');
    expect(js).not.toContain('? Ingresá tu API Key primero');
  });

  test('cmsPopulateNested tiene UNA sola definición', () => {
    const js = read('assets/js/admin-cms.js');
    expect((js.match(/function cmsPopulateNested\(/g) || []).length).toBe(1);
  });

  test('el CMS no es visible para roles sin permiso de escritura: la pestaña está gateada a super_admin', () => {
    /* RLS de site_content y app_settings exigen role='super_admin' para
       INSERT/UPDATE/DELETE (verificado 28/12/2026 contra pg_policies de
       producción). Sin este gate, brokers/agents veían fields editables
       que daban 403 al guardar. Mismo patrón que tab-usuarios/tab-supervision. */
    const app = read('assets/js/admin-app.js');
    expect(app).toContain("['tab-usuarios', 'tab-supervision', 'tab-sitio-web']");
    expect(app).toContain("target === 'tab-sitio-web'");
  });

  test('admin.html tiene la pestaña del CMS y sus controles', async ({ request }) => {
    const html = await (await request.get('/admin.html')).text();
    for (const id of ['tab-sitio-web', 'cmsSaveBtn', 'cmsResetBtn', 'cmsPreviewBtn', 'cmsHeroBgFile', 'cmsHeroBgPreview', 'cms_hero_bg']) {
      expect(html, 'falta id=' + id).toContain('id="' + id + '"');
    }
  });

});