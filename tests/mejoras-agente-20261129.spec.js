// Guards de las 3 mejoras de agente aplicadas el 2026-11-29:
//   P3 — alta de lead sin duplicados (normaliza teléfono con BH_CRM + email)
//   P6 — matchmaking explicable (desglose numérico + qué falta)
//   P9 — salud del inventario (solo lectura, 3 señales reales)
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const app = read('assets/js/admin-app.js');
const crm = read('assets/js/admin-crm.js');
const props = read('assets/js/admin-propiedades.js');
const html = read('admin.html');
const css = read('assets/css/admin.css');

test.describe('P3 — alta de lead sin duplicados', () => {
  test('reutiliza normalizeArPhone del CRM y compara email + phone/whatsapp', () => {
    expect(crm).toContain('normalizeArPhone: normalizeArPhone');
    expect(app).toContain('window.BH_CRM && window.BH_CRM.normalizeArPhone');
    expect(app).toContain("return String(v || '').trim().toLowerCase();");
    expect(app).toContain('leadNormPhone(lead.phone) === n || leadNormPhone(lead.whatsapp) === n');
    expect(app).toContain("motivos.push('email')");
    expect(app).toContain("motivos.push('teléfono')");
  });

  test('no fusiona automáticamente: el agente elige con showConfirmDialog', () => {
    expect(app).toContain("confirmText: 'Ir al existente'");
    expect(app).toContain("cancelText: 'Crear igual'");
    expect(app).toContain('"Crear igual" sigue con el INSERT');
    expect(app).toContain("confirmText: 'Recuperar'");
    expect(app).toContain("cancelText: 'Crear nuevo'");
    expect(app).not.toMatch(/\bconfirm\('Prospecto ya existente/);
  });

  test('el check es no bloqueante ante error de red/RLS', () => {
    expect(app).toContain('console.warn(\'[dup-check]\', qerr.message);');
    expect(app).toContain('NO bloqueamos el alta');
  });
});

test.describe('P6 — matchmaking explicable', () => {
  test('cada criterio registra su puntos y se muestra el desglose', () => {
    expect(crm).toContain('var breakdown = [];');
    expect(crm).toContain("breakdown.push('Zona +30')");
    expect(crm).toContain("breakdown.push('Presupuesto +30')");
    expect(crm).toContain("breakdown.push('Tipo +20')");
    expect(crm).toContain("breakdown.push('Ambientes +20')");
    expect(crm).toContain("m.breakdown.map(esc).join(' · ')");
    expect(crm).toContain("' pts</span>'");
  });

  test('informa qué preferencia no sumó puntos', () => {
    expect(crm).toContain('var faltan = [];');
    expect(crm).toContain("faltan.push('zona')");
    expect(crm).toContain("faltan.push('presupuesto')");
    expect(crm).toContain("faltan.push('tipo')");
    expect(crm).toContain("faltan.push('ambientes')");
    expect(crm).toContain("crm-suggest-faltan");
    expect(css).toContain('.crm-suggest-faltan{');
  });
});

test.describe('P9 — salud del inventario (solo lectura)', () => {
  test('el panel existe en admin.html y el modal cierra por JS (CSP)', () => {
    expect(html).toContain('id="propHealthPanel"');
    expect(html).toContain('id="propHealthBody"');
    expect(html).toContain('id="propHealthDetailBtn"');
    expect(html).toContain('id="propHealthModal"');
    expect(html).toContain('data-close-modal="propHealthModal"');
    /* El modal vive en la sección MODALES a nivel body, NO dentro del tab:
       el fadeIn de .tab-module.is-active deja un transform persistente (forwards)
       que convierte al tab en containing block de position:fixed y el modal
       quedaba confinado/al scrolls fuera de vista (bug reportado por el dueño). */
    const modales = html.indexOf('============================================================MODALES');
    const saludModal = html.indexOf('id="propHealthModal"');
    expect(modales).toBeGreaterThan(-1);
    expect(saludModal).toBeGreaterThan(modales);
    /* El modal usa el patrón del panel (.admin-modal > .modal-box). Un <dialog>
       sin showModal() queda invisible: fue el bug reportado por el dueño. */
    expect(html).not.toMatch(/<dialog[^>]*id="propHealthModal"|<dialog[^>]*class="modal-box"/);
    expect(html).toMatch(/id="propHealthModal"[\s\S]{0,160}<div class="modal-box"/);
    expect(props).toContain("openModal('propHealthModal')");
    expect(props).toContain("closeModal('propHealthModal')");
    expect(props).toContain("on($('#propHealthDetailBtn'), 'click'");
    expect(props).toContain("on($('#propHealthModal'), 'click'");
    expect(html).not.toMatch(/onclick=/);
  });

  test('mide las 3 señales reales, sin escribir y sin .limit() en KPIs', () => {
    expect(props).toContain("async function loadPropHealth(client)");
    expect(props).toContain(".select('id, property_code, latitude, longitude, video_url')");
    expect(props).toContain(".eq('is_published', true).is('deleted_at', null)");
    /* Con tour = social_posts público O video_url de la propia propiedad
       (la landing y el portal lo muestran): el criterio viejo ignoraba
       video_url y reportaba "sin tour" a propiedades con video visible. */
    expect(props).toContain("/youtube\\.com|youtu\\.be|vimeo\\.com/i.test(String(p.video_url || ''))");
    expect(props).toContain("m.youtube_privacy || c.privacy");
    expect(props).toContain("priv === 'public'");
    expect(props).toContain("from('ml_listings').select('property_id, ml_status')");
    expect(props).toContain("from('property_ml_meta').select('property_id, status')");
    expect(props).toContain('ml_divergentes');
    // El bloque NO contiene escrituras.
    const inicio = props.indexOf('async function loadPropHealth(client)');
    const fin = props.indexOf('function renderPropHealth(h)');
    expect(props.slice(inicio, fin)).not.toMatch(/\.insert\(|\.update\(|\.delete\(|\.upsert\(/);
    expect(props.slice(inicio, fin)).not.toContain('.limit(');
  });

  test('se calcula sobre TODAS las publicadas, no sobre la página visible', () => {
    expect(props).toContain('loadPropHealth(client).then(renderPropHealth)');
    const render = props.indexOf('loadPropHealth(client).then(renderPropHealth)');
    const page = props.indexOf('const pageInfo =');
    expect(render).toBeGreaterThan(page);
  });

  test('el detalle escapa todo antes de innerHTML', () => {
    const ini = props.indexOf('function propHealthDetailHtml(h)');
    const fin = props.indexOf("on($('#propHealthDetailBtn')");
    expect(props.slice(ini, fin)).not.toMatch(/\.innerHTML\s*=\s*[^;]*\$\{/);
    expect(props.slice(ini, fin)).toContain('esc(');
  });
});
