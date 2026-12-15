// RELA / ZonaProp — refresco automático del panel cuando cambia un aviso.
// Guards estáticos + behavioral (sin BD ni red): el realtime del admin debe
// suscribirse a rela_listings y, ante un cambio, refrescar Propiedades, el
// panel de Portales → RELA y los badges.
//
// POR QUÉ: antes había que recargar la pestaña para ver el botón "Publicar en
// RELA" o los contadores después de un publish/update/unpublish.

const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'assets', 'js', 'admin-app.js'), 'utf8');
const PORTALES_SRC = fs.readFileSync(path.join(ROOT, 'assets', 'js', 'admin-portales.js'), 'utf8');
const MIGRATION = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '20261124000001_rela_listings_realtime.sql'), 'utf8');

function matchingBrace(src, openIdx) {
  let depth = 0, quote = null, inLine = false, inBlock = false;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i], nx = src[i + 1];
    if (inLine) { if (ch === '\n') inLine = false; continue; }
    if (inBlock) { if (ch === '*' && nx === '/') { inBlock = false; i++; } continue; }
    if (quote) { if (ch === '\\') { i++; continue; } if (ch === quote) quote = null; continue; }
    if (ch === '/' && nx === '/') { inLine = true; i++; continue; }
    if (ch === '/' && nx === '*') { inBlock = true; i++; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return i; }
  }
  throw new Error('No se pudo balancear el bloque desde ' + openIdx);
}
function extractFunction(src, name) {
  const m = new RegExp('function\\s+' + name + '\\s*\\(').exec(src);
  if (!m) throw new Error('No se encontró la función ' + name);
  const open = src.indexOf('{', m.index);
  return src.slice(m.index, matchingBrace(src, open) + 1);
}
function extractAssignedFunction(src, marker) {
  const idx = src.indexOf(marker);
  if (idx < 0) throw new Error('No se encontró: ' + marker);
  const open = src.indexOf('{', idx);
  return src.slice(idx, matchingBrace(src, open) + 1);
}

const REALTIME_CODE = extractFunction(APP_SRC, 'setupCoreRealtime');
const REFRESH_CODE = extractAssignedFunction(PORTALES_SRC, 'window.adminApp.refreshRelaPanel = function');

test.describe('RELA realtime — guards estáticos', () => {
  test('rela_listings está en la lista de tablas del canal core', () => {
    const tables = REALTIME_CODE.match(/const tables = \[[^\]]+\]/);
    expect(tables).not.toBeNull();
    expect(tables[0]).toContain("'rela_listings'");
  });

  test('el handler de rela_listings refresca propiedades, panel y badges', () => {
    const marker = "case 'rela_listings':";
    expect(REALTIME_CODE).toContain(marker);
    const bloque = REALTIME_CODE.slice(REALTIME_CODE.indexOf(marker), REALTIME_CODE.indexOf("break;", REALTIME_CODE.indexOf(marker)));
    expect(bloque).toContain('debouncedPropertiesRefresh()');
    expect(bloque).toContain('window.adminApp.refreshRelaPanel');
    expect(bloque).toContain('scheduleBadgeRefresh()');
  });

  test('refreshRelaPanel existe, tiene debounce y no redibuja un panel oculto', () => {
    expect(REFRESH_CODE).toContain('clearTimeout(_relaRefreshTimer)');
    expect(REFRESH_CODE).toContain('setTimeout(');
    expect(REFRESH_CODE).toContain('getClientRects()');
    expect(REFRESH_CODE).toContain('loadRelaPanel()');
    // Conserva el resultado de un preflight/import que el usuario esté leyendo.
    expect(REFRESH_CODE).toContain('preflightHtml');
    expect(REFRESH_CODE).toContain('contactsHtml');
  });

  test('la migración publica rela_listings en supabase_realtime (idempotente)', () => {
    expect(MIGRATION).toContain('pg_publication_tables');
    expect(MIGRATION).toContain('alter publication supabase_realtime add table public.rela_listings');
    expect(MIGRATION).toContain('if not exists');
  });
});

/* ------------------------------------------------------------
   THROTTLE DEL REFRESCO DE PROPIEDADES (15/12/2026)
   El bloque PROPS-REFRESH:START se evalúa en aislamiento para
   comprobar la coalescencia real (la que el debounce de 400 ms no
   lograba: los eventos llegan espaciados ~500 ms).
   ------------------------------------------------------------ */
const PROPS_START = '/* PROPS-REFRESH:START';
const PROPS_END = '/* PROPS-REFRESH:END';

test.describe('throttle del refresco de Propiedades (defensa en profundidad)', () => {
  test('el bloque del throttle existe en admin-app.js', () => {
    expect(APP_SRC).toContain(PROPS_START);
    expect(APP_SRC).toContain(PROPS_END);
    expect(APP_SRC).toContain('const PROPERTIES_REFRESH_MS = 3000;');
    /* el debounce viejo de 400 ms fue reemplazado */
    expect(APP_SRC).not.toMatch(/_propertiesRefreshTimer\s*=\s*setTimeout\([^)]*400/);
  });

  test('el handler pide el refresco por el puente (no lo ejecuta directo)', () => {
    expect(REALTIME_CODE).toContain('window.__BH.schedulePropertiesRefresh');
  });

  test('coalesce: 5 pedidos seguidos ⇒ 1 refresco inmediato + 1 trailing', async ({ page }) => {
    const r = await page.evaluate((block) => {
      window.logError = window.logError || function () {};
      window.__BH = { loadProperties: function () { window.__CALLS = (window.__CALLS || 0) + 1; } };
      window.currentSection = 'tab-propiedades';
      window.__CALLS = 0;
      const api = new Function(block + '\nreturn { schedulePropertiesRefresh };')();
      for (let i = 0; i < 5; i++) api.schedulePropertiesRefresh();
      return { calls: window.__CALLS };
    }, APP_SRC.slice(APP_SRC.indexOf(PROPS_START), APP_SRC.indexOf(PROPS_END)));
    /* Leading edge: 1 sola recarga inmediata (no 5) */
    expect(r.calls).toBe(1);
    await page.waitForTimeout(3200);
    const after = await page.evaluate(() => window.__CALLS);
    /* Trailing: a los 3 s una recarga más (y ninguna más) */
    expect(after).toBe(2);
  });

  test('no refresca si el usuario no está en la tab Propiedades', async ({ page }) => {
    const r = await page.evaluate((block) => {
      window.logError = window.logError || function () {};
      window.__BH = { loadProperties: function () { window.__CALLS2 = (window.__CALLS2 || 0) + 1; } };
      window.currentSection = 'tab-leads';
      window.__CALLS2 = 0;
      const api = new Function(block + '\nreturn { schedulePropertiesRefresh };')();
      api.schedulePropertiesRefresh();
      return { calls: window.__CALLS2 };
    }, APP_SRC.slice(APP_SRC.indexOf(PROPS_START), APP_SRC.indexOf(PROPS_END)));
    expect(r.calls).toBe(0);
  });

  test('no refresca con la pestaña oculta y recupera al volver (catch-up)', async ({ page }) => {
    await page.evaluate((block) => {
      window.logError = window.logError || function () {};
      window.__BH = { loadProperties: function () { window.__CALLS3 = (window.__CALLS3 || 0) + 1; } };
      window.currentSection = 'tab-propiedades';
      window.__CALLS3 = 0;
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      window.__api = new Function(block + '\nreturn { schedulePropertiesRefresh };')();
      window.__api.schedulePropertiesRefresh();
    }, APP_SRC.slice(APP_SRC.indexOf(PROPS_START), APP_SRC.indexOf(PROPS_END)));
    const oculto = await page.evaluate(() => window.__CALLS3);
    expect(oculto).toBe(0);
    const visible = await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      return window.__CALLS3;
    });
    expect(visible).toBe(1);
  });
});

test.describe('RELA realtime — handler real', () => {
  test('un cambio en rela_listings dispara los tres refrescos (sin tocar filas del CRM)', async ({ page }) => {
    const res = await page.evaluate((code) => {
      window.__CORE_STUBS = [];
      const stub = (name) => function () { window.__CORE_STUBS.push(name); };
      window._coreRealtimeChannel = null;
      window.invalidateSearchCache = function () {};
      window.invalidateFichaCache = function () {};
      window.upsertPropertyRow = stub('upsertPropertyRow');
      window.upsertVisitRow = stub('upsertVisitRow');
      window.removeVisitRow = stub('removeVisitRow');
      window.upsertLeadCard = stub('upsertLeadCard');
      window.removeLeadCard = stub('removeLeadCard');
      window.populateBrokerFilters = stub('populateBrokerFilters');
      window.upsertAgentRow = stub('upsertAgentRow');
      window.removeAgentRow = stub('removeAgentRow');
      window.upsertOwnerRow = stub('upsertOwnerRow');
      window.removeOwnerRow = stub('removeOwnerRow');
      window.editingOwnerId = null;
      window.loadOwnerTasks = stub('loadOwnerTasks');
      window.upsertTasacionRow = stub('upsertTasacionRow');
      window.removeTasacionRow = stub('removeTasacionRow');
      window.scheduleBadgeRefresh = stub('scheduleBadgeRefresh');
      window.handleRealtimeStatus = function () {};
      /* El refresco de Propiedades pasa por el THROTTLE (bloque
         PROPS-REFRESH:START): el handler pide el refresco, no lo ejecuta.
         El throttle vive en el IIFE y se expone por window.__BH. */
      window.schedulePropertiesRefresh = stub('schedulePropertiesRefresh');
      window.__BH = {
        loadProperties: stub('loadProperties'),
        schedulePropertiesRefresh: window.schedulePropertiesRefresh,
      };
      window.adminApp = { refreshRelaPanel: stub('refreshRelaPanel') };

      let handler = null;
      window.supabaseClient = {
        channel: function () {
          return {
            on: function (evt, filter, h) { handler = h; return this; },
            subscribe: function () { return this; },
            unsubscribe: function () {}
          };
        }
      };
      const setup = new Function(code + '\nreturn setupCoreRealtime;')();
      setup();
      if (!handler) return { error: 'no se registró el handler' };
      handler({ table: 'rela_listings', eventType: 'UPDATE', new: { id: 'x', status: 'PUBLISHED' }, old: {} });
      return { stubs: window.__CORE_STUBS.slice() };
    }, REALTIME_CODE);

    expect(res.error).toBeUndefined();
    await page.waitForTimeout(900);
    const stubs = await page.evaluate(() => window.__CORE_STUBS.slice());
    expect(stubs).toContain('refreshRelaPanel');
    expect(stubs).toContain('schedulePropertiesRefresh');
    expect(stubs).toContain('scheduleBadgeRefresh');
    expect(stubs).not.toContain('upsertPropertyRow');
  });
});
