// Chip "Sin primer contacto" — bandeja de trabajo del SLA (auditoría 2026-12-02).
//
// POR QUÉ: la auditoría encontró 23 leads abiertos que nadie contactó nunca
// (RELA nacía sin tarea ni plazo; ver tests/rela-contacts-poll.spec.js y
// docs/auditoria/rela-sla-backfill-20261202.sql). El badge de Bandeja ya los
// cuenta (4º componente de mi_bandeja en get_sidebar_badge_counts), pero no
// había NINGUNA forma de verlos como lista para trabajarlos. Este chip agrega
// el filtro (last_contacted_at IS NULL, abiertos, cualquier origen) con el
// conteo global dentro del propio chip.
//
// Tests ESTÁTICOS: leen los archivos del repo (no tocan la BD).
// Test CONDUCTUAL: corre admin-crm.js REAL en el navegador contra un cliente
// Supabase falso (tests/helpers/crm-no-contact-harness.html) — no toca producción.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HARNESS = '/tests/helpers/crm-no-contact-harness.html';

const crmSrc = fs.readFileSync(path.join(ROOT, 'assets', 'js', 'admin-crm.js'), 'utf8');
const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');

test.describe('Chip "Sin primer contacto" — guards estáticos', () => {
  test('admin.html tiene el wrap del chip junto al de ML', () => {
    expect(adminHtml).toContain('id="crmNoContactWrap"');
  });

  test('el filtro: abiertos + last_contacted_at NULL (cualquier origen)', () => {
    expect(crmSrc).toContain('var _noContactFilter = false;');
    // El corte es sobre el PRIMER CONTACTO, no sobre el stage.
    expect(crmSrc).toContain("q = q.is('last_contacted_at', null)");
    // Nunca incluye etapas terminales (labels REALES del enum lead_stage).
    const bloque = crmSrc.slice(crmSrc.indexOf('if (_noContactFilter) {'));
    expect(bloque.slice(0, 400)).toContain('not(\'stage\', \'in\', \'("cerrado_ganado","cerrado_perdido")\')');
  });

  test('el chip se crea por JS y reusa la clase del chip ML (sin CSS nuevo)', () => {
    expect(crmSrc).toContain("id=\"crmNoContactFilter\"");
    expect(crmSrc).toContain('Sin primer contacto');
    expect(crmSrc).toContain('id="crmNoContactCount"');
    expect(crmSrc).toContain('crm-followup-chip');
  });

  test('el conteo del chip es GLOBAL y se oculta en 0 (salvo si está activo)', () => {
    const i = crmSrc.indexOf('function refreshNoContactCount');
    const bloque = crmSrc.slice(i, crmSrc.indexOf('function pintarBadgeBandeja'));
    // Head count (barato) — mismo patrón que el conteo de la lista.
    expect(bloque).toContain("{ count: 'exact', head: true }");
    // Global: NO filtra por source ni hereda los demás selects.
    expect(bloque).not.toContain("eq('source'");
    expect(bloque).not.toContain('crmOriginFilter');
    expect(bloque).toContain("is('deleted_at', null)");
    // En 0 se oculta — salvo que el filtro esté activo.
    expect(bloque).toContain('(n || _noContactFilter)');
  });

  test('se llama desde loadLeads y se oculta en el modo propietarios', () => {
    expect(crmSrc).toContain('refreshNoContactCount(); /* contador del chip "Sin primer contacto" */');
    expect(crmSrc).toContain("'crmMlUntouchedWrap', 'crmNoContactWrap'");
  });
});

test.describe('Chip "Sin primer contacto" — comportamiento (harness, sin BD)', () => {
  async function boot(page) {
    await page.goto(HARNESS);
    await page.waitForFunction(() => window.__HARNESS_READY === true);
    await page.evaluate(() => { window.initCrm(); });
  }

  test('el chip nace con el conteo global (1 lead sin primer contacto)', async ({ page }) => {
    await boot(page);
    await page.waitForFunction(() => {
      var el = document.getElementById('crmNoContactCount');
      return el && el.textContent.indexOf('1') !== -1;
    });
    const chip = await page.evaluate(() => ({
      visible: document.getElementById('crmNoContactWrap').style.display !== 'none',
      texto: document.getElementById('crmNoContactCount').textContent,
    }));
    expect(chip.visible).toBe(true);
    expect(chip.texto).toBe(' (1)');
  });

  test('al activarlo lista SOLO los leads nunca contactados y filtra en la query', async ({ page }) => {
    await boot(page);
    await page.waitForFunction(() => (document.querySelector('#crmLeadList')?.textContent || '').length > 0);
    await page.evaluate(() => {
      var chk = document.getElementById('crmNoContactFilter');
      chk.checked = true;
      chk.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(() => {
      var html = document.getElementById('crmLeadList').textContent || '';
      return html.indexOf('Lead RELA Sin Contacto') !== -1;
    });
    const state = await page.evaluate(() => {
      var html = document.getElementById('crmLeadList').textContent || '';
      var leadsQueries = window.__HARNESS_LOG.filter(function (e) { return e.table === 'leads'; });
      var conFiltro = leadsQueries.filter(function (e) {
        return (e.filters || []).some(function (f) {
          return f.t === 'is' && f.col === 'last_contacted_at' && (f.val === null || f.val === 'null');
        });
      });
      return { html: html, conFiltro: conFiltro.length > 0 };
    });
    // El lead nunca contactado está; los contactados y el terminal NO.
    expect(state.html).toContain('Lead RELA Sin Contacto');
    expect(state.html).not.toContain('Lead Ya Contactado');
    expect(state.html).not.toContain('Lead Nuevo Ya Contactado');
    expect(state.html).not.toContain('Lead Perdido');
    // Y la query que lo genera filtra last_contacted_at IS NULL.
    expect(state.conFiltro).toBe(true);
  });
});
