// Guard de regresión: el panel lateral del lead tiene que ABRIR.
//
// CONTEXTO (bug real en producción, 2026-11-27):
//   El usuario reportó "Error al cargar prospecto: suggestHtml is not
//   defined" al abrir cualquier lead. La causa: el commit a4065e9 (tarjeta
//   de "siguiente mejor acción") reemplazó `var suggestHtml = '';` por dos
//   líneas nuevas y OLVIDÓ la declaración. admin-crm.js corre dentro de una
//   IIFE con 'use strict', así que la asignación sin `var` a un
//   identificador no declarado (y su lectura posterior) es un
//   ReferenceError en runtime → el panel NUNCA abría.
//
//   Lo que este guard atrapa (y los guards de texto NO):
//   · node --check sólo valida sintaxis: el archivo estaba sintácticamente
//     perfecto.
//   · Los tests estáticos buscaban strings: `suggestHtml` seguía apareciendo
//     en el archivo, sólo que sin declarar.
//   · El bug se Manifesto SÓLO cuando renderSide() corría de verdad.
//
// Este spec es CONDUCTUAL: corre el admin-crm.js REAL en Chromium contra
// un cliente Supabase falso (tests/helpers/crm-lead-panel-harness.html).
// No toca la base real ni producción.
//
// Además incluye un guard ESTÁTtico con el análisis real de scopes (acorn,
// el parser de V8) para barrer TODOS los assets/js y detectar la misma
// clase de bug (asignación a un identificador no declarado) antes de que
// llegue a producción.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const HARNESS = '/tests/helpers/crm-lead-panel-harness.html';
const CRM = path.join(ROOT, 'assets', 'js', 'admin-crm.js');
const crmSrc = fs.readFileSync(CRM, 'utf8');

test.describe('CRM — el panel del lead abre (guard de ReferenceError)', () => {
  async function boot(page) {
    const errores = [];
    page.on('pageerror', (e) => errores.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errores.push('console: ' + m.text()); });
    await page.goto(HARNESS);
    await page.waitForFunction(() => window.__HARNESS_READY === true);
    await page.evaluate(() => { window.initCrm(); });
    return errores;
  }

  test('abrir un lead SIN coincidencias de propiedades renderiza el panel', async ({ page }) => {
    const errores = await boot(page);
    await page.evaluate(() => {
      window.BH_CRM.open('11111111-1111-1111-1111-111111111111');
    });
    // El panel tiene que dejar el estado "Cargando..." y mostrar el lead.
    await page.waitForFunction(() => {
      const p = document.getElementById('crmSidePanel');
      return !!p && p.innerHTML.indexOf('Lead Sin Sugerencias') !== -1;
    }, { timeout: 10000 });

    const estado = await page.evaluate(() => {
      const p = document.getElementById('crmSidePanel');
      return {
        abierto: p.classList.contains('open'),
        len: p.innerHTML.length,
        texto: p.textContent,
        toast: document.getElementById('toastText') ? document.getElementById('toastText').textContent : ''
      };
    });
    expect(estado.abierto).toBe(true);
    expect(estado.len).toBeGreaterThan(500);
    expect(estado.texto).toContain('Lead Sin Sugerencias');
    // El error del bug real: el toast de "Error al cargar prospecto".
    expect(estado.toast).not.toContain('Error al cargar prospecto');
    expect(estado.toast).not.toContain('is not defined');
    // Y ningún error de JS en la consola.
    expect(errores).toEqual([]);
  });

  test('abrir un lead CON coincidencias de propiedades renderiza las sugerencias', async ({ page }) => {
    const errores = await boot(page);
    await page.evaluate(() => {
      window.BH_CRM.open('22222222-2222-2222-2222-222222222222');
    });
    await page.waitForFunction(() => {
      const p = document.getElementById('crmSidePanel');
      return !!p && p.innerHTML.indexOf('Lead Con Sugerencias') !== -1;
    }, { timeout: 10000 });

    const estado = await page.evaluate(() => {
      const p = document.getElementById('crmSidePanel');
      return {
        len: p.innerHTML.length,
        texto: p.textContent,
        toast: document.getElementById('toastText') ? document.getElementById('toastText').textContent : ''
      };
    });
    expect(estado.len).toBeGreaterThan(500);
    expect(estado.texto).toContain('Lead Con Sugerencias');
    // La rama de sugerencias tiene que haber corrido (si no, el `var` de
    // suggestHtml no se está usando y el bug vuelve).
    expect(estado.texto).toContain('Propiedades Sugeridas');
    expect(estado.toast).not.toContain('is not defined');
    expect(errores).toEqual([]);
  });

  test('SEGUIMIENTO: tareas + actividad + visitas en el mismo feed y el filtro funciona', async ({ page }) => {
    // 1/12 — pedido del empleador: "Historial" y "Tareas" ya NO son dos cajas
    // separadas. Un solo listado "Seguimiento" con los tres tipos de ítem y
    // filtro Todo / Tareas / Actividad. Este test corre el módulo REAL y
    // verifica el comportamiento (no sólo que el string exista).
    const errores = await boot(page);
    // CSS real del panel: el filtro oculta por regla, no por JS.
    await page.addStyleTag({ path: path.join(ROOT, 'assets', 'css', 'admin.css') });
    await page.evaluate(() => {
      window.BH_CRM.open('22222222-2222-2222-2222-222222222222');
    });
    await page.waitForFunction(() => {
      const p = document.getElementById('crmSidePanel');
      return !!p && p.innerHTML.indexOf('Lead Con Sugerencias') !== -1;
    }, { timeout: 10000 });

    await page.click('#crmSidePanel [data-crm-tab="tasks"]');
    await page.waitForTimeout(200);

    const inicial = await page.evaluate(() => {
      const p = document.getElementById('crmSidePanel');
      const feed = p.querySelector('#crmTab-tasks .crm-timeline--seguimiento');
      const items = feed ? Array.from(feed.querySelectorAll('.crm-interaction')) : [];
      return {
        titulo: (p.querySelector('.crm-seg-title') || {}).textContent || '',
        tab: (p.querySelector('[data-crm-tab="tasks"]') || {}).textContent || '',
        items: items.length,
        tareas: feed ? feed.querySelectorAll('.crm-tl-task').length : 0,
        visitas: feed ? feed.querySelectorAll('.crm-tl-visit').length : 0,
        // actividad = ítems que no son tarea ni visita
        actividad: items.filter((el) => !el.classList.contains('crm-tl-task') && !el.classList.contains('crm-tl-visit')).length,
        texto: feed ? feed.textContent : '',
        chips: Array.from(p.querySelectorAll('.crm-seg-chip')).map((c) => c.textContent.trim()),
        badges: Array.from(p.querySelectorAll('.crm-seg-badge')).map((c) => c.textContent.trim()),
        tabBadge: (() => { const b = p.querySelector('#crmTabSegBadge'); return b ? { txt: b.textContent, visible: b.style.display !== 'none' } : null; })(),
        // Una sola columna/box (sin las dos columnas de antes)
        cols: p.querySelectorAll('#crmTab-tasks .crm-tasks-col').length
      };
    });

    expect(inicial.titulo).toContain('Seguimiento');
    expect(inicial.tab).toContain('Seguimiento');
    expect(inicial.chips).toEqual(['Todo', 'Tareas', 'Actividad']);
    expect(inicial.cols).toBe(1);
    // Los tres tipos conviven en el mismo feed.
    expect(inicial.tareas).toBe(1);
    expect(inicial.visitas).toBe(1);
    expect(inicial.actividad).toBe(2);
    expect(inicial.items).toBe(4);
    expect(inicial.texto).toContain('Llamar a seguir');
    expect(inicial.texto).toContain('Visita: Completada');
    expect(inicial.texto).toContain('Llamada realizada');
    // Badges + contador de la pestaña (1 tarea abierta).
    expect(inicial.badges[0]).toBe('1 tarea abierta');
    expect(inicial.badges[1]).toBe('2 registros');
    expect(inicial.tabBadge).toEqual({ txt: '1', visible: true });

    // Filtro "Tareas": sólo tareas visibles.
    await page.click('#crmSidePanel [data-seg-filter="tareas"]');
    await page.waitForTimeout(120);
    const enTareas = await page.evaluate(() => {
      const feed = document.querySelector('#crmSidePanel .crm-timeline--seguimiento');
      const visibles = Array.from(feed.querySelectorAll('.crm-interaction')).filter((el) => getComputedStyle(el).display !== 'none');
      return { clase: feed.className, visibles: visibles.length, soloTareas: visibles.every((el) => el.classList.contains('crm-tl-task')) };
    });
    expect(enTareas.clase).toContain('f-tareas');
    expect(enTareas.visibles).toBe(1);
    expect(enTareas.soloTareas).toBe(true);

    // Filtro "Actividad": sólo historial/visitas visibles.
    await page.click('#crmSidePanel [data-seg-filter="actividad"]');
    await page.waitForTimeout(120);
    const enActividad = await page.evaluate(() => {
      const feed = document.querySelector('#crmSidePanel .crm-timeline--seguimiento');
      const visibles = Array.from(feed.querySelectorAll('.crm-interaction')).filter((el) => getComputedStyle(el).display !== 'none');
      return { clase: feed.className, visibles: visibles.length, sinTareas: visibles.every((el) => !el.classList.contains('crm-tl-task')) };
    });
    expect(enActividad.clase).toContain('f-actividad');
    expect(enActividad.visibles).toBe(3);
    expect(enActividad.sinTareas).toBe(true);

    // Volver a "Todo" restaura los 4.
    await page.click('#crmSidePanel [data-seg-filter="todo"]');
    await page.waitForTimeout(120);
    const todos = await page.evaluate(() => {
      const feed = document.querySelector('#crmSidePanel .crm-timeline--seguimiento');
      return Array.from(feed.querySelectorAll('.crm-interaction')).filter((el) => getComputedStyle(el).display !== 'none').length;
    });
    expect(todos).toBe(4);
    expect(errores).toEqual([]);
  });

  test('SEGUIMIENTO: el follow-up vencido cancelado NO aparece en el feed del lead', async ({ page }) => {
    // 16/12/2026 — El dueño: "tengo que ingresar a dos gestiones a darle
    // completado" (Stefano). La causa: el cron `crm-operacion-proactiva`
    // creaba una tarea auto-generada "Follow-up vencido: <nombre>" que
    // DUPLICABA la gestión real del lead. Ahora esas tareas se cancelan y
    // no se muestran: el lead queda con UNA sola gestión (la real, que ya
    // aparece en rojo como vencida).
    const errores = await boot(page);
    await page.evaluate(() => {
      window.BH_CRM.open('22222222-2222-2222-2222-222222222222');
    });
    await page.waitForFunction(() => {
      const p = document.getElementById('crmSidePanel');
      return !!p && p.innerHTML.indexOf('Lead Con Sugerencias') !== -1;
    }, { timeout: 10000 });
    await page.click('#crmSidePanel [data-crm-tab="tasks"]');
    await page.waitForTimeout(200);

    const estado = await page.evaluate(() => {
      const p = document.getElementById('crmSidePanel');
      const feed = p.querySelector('#crmTab-tasks .crm-timeline--seguimiento');
      return {
        texto: feed ? feed.textContent : '',
        tareas: feed ? feed.querySelectorAll('.crm-tl-task').length : 0,
        titulos: feed ? Array.from(feed.querySelectorAll('.crm-tl-task-head strong')).map((e) => e.textContent.trim()) : [],
        badge: (p.querySelector('#crmSegTareasBadge') || {}).textContent || ''
      };
    });

    // La tarea real sigue visible…
    expect(estado.titulos).toEqual(['Llamar a seguir']);
    expect(estado.texto).toContain('Llamar a seguir');
    // …y el follow-up vencido cancelado NO (ni como tarea ni como texto).
    expect(estado.texto).not.toContain('Follow-up vencido');
    expect(estado.tareas).toBe(1);
    expect(estado.badge).toContain('1 tarea abierta');
    expect(errores).toEqual([]);
  });

  test('SEGUIMIENTO: la nota "Tarea escalada automáticamente" NO aparece en el feed', async ({ page }) => {
    // 17/12/2026 — El escalado (>7 días) insertaba una nota por lead:
    // medido, 24 notas en 14 leads = justamente las "actividades de cosas
    // vencidas" que pidió quitar el empleador. La nota NO se borra (queda en
    // la base como historial) pero el feed la oculta: el timeline muestra la
    // gestión real, no el ruido de lo que venció.
    const errores = await boot(page);
    await page.evaluate(() => {
      window.BH_CRM.open('22222222-2222-2222-2222-222222222222');
    });
    await page.waitForFunction(() => {
      const p = document.getElementById('crmSidePanel');
      return !!p && p.innerHTML.indexOf('Lead Con Sugerencias') !== -1;
    }, { timeout: 10000 });
    await page.click('#crmSidePanel [data-crm-tab="tasks"]');
    await page.waitForTimeout(200);

    const estado = await page.evaluate(() => {
      const p = document.getElementById('crmSidePanel');
      const feed = p.querySelector('#crmTab-tasks .crm-timeline--seguimiento');
      return {
        texto: feed ? feed.textContent : '',
        // las actividades que SÍ se ven (2 en el fixture: llamada + etapa)
        actividad: feed
          ? Array.from(feed.querySelectorAll('.crm-interaction')).filter((el) =>
              !el.classList.contains('crm-tl-task') && !el.classList.contains('crm-tl-visit')).length
          : 0,
        registros: (p.querySelector('#crmSegHistBadge') || {}).textContent || ''
      };
    });

    expect(estado.texto).not.toContain('Tarea escalada automáticamente');
    expect(estado.actividad).toBe(2);
    // El contador de registros cuenta lo que SE VE (no la nota oculta).
    expect(estado.registros).toContain('2 registros');
    expect(errores).toEqual([]);
  });

  test('guard estático: todo identificador asignado está declarado en su scope', async () => {
    // Análisis real de scopes con acorn (el parser de V8, incluido en Node).
    // Detecta la clase de bug del 2026-11-27 en TODOS los assets/js, no sólo
    // en admin-crm.js. Se salta si el Node no expone acorn (--expose-internals).
    const script = path.join(__dirname, 'helpers', 'audit-undeclared.cjs');
    let salida;
    let stderr = '';
    try {
      const res = execFileSync(process.execPath, ['--expose-internals', script, path.join(ROOT, 'assets', 'js')], {
        encoding: 'utf8',
        maxBuffer: 20 * 1024 * 1024,
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      salida = res;
    } catch (e) {
      stderr = String(e.stderr || '');
      salida = String(e.stdout || '');
      if (stderr.includes('NO_ACORN')) {
        test.skip(true, 'este Node no expone acorn internamente: se omite el barrido');
        return;
      }
      if (!salida.trim()) throw e;
    }
    // El auditor escribe sólo el JSON en stdout (los avisos van a stderr).
    const json = salida.trim().slice(salida.indexOf('['));
    const hallazgos = JSON.parse(json);
    // 0 hallazgos esperados: cada línea es "archivo:linea:col ident".
    expect(hallazgos, 'identificadores asignados sin declarar (ReferenceError en strict mode):\n' +
      hallazgos.map((h) => h.archivo + ':' + h.linea + ' → ' + h.ident).join('\n') + '\n' + stderr)
      .toEqual([]);
  });

  test('guard estático: renderSide declara suggestHtml antes de usarlo', async () => {
    // Red de seguridad explícita para el caso exacto del bug: si alguien
    // vuelve a tocar renderSide(), la declaración de suggestHtml tiene que
    // seguir ahí (es la línea que se perdió en a4065e9) y tiene que estar
    // ANTES de la primera asignación.
    const bloque = crmSrc.slice(crmSrc.indexOf('function renderSide('));
    const fin = bloque.indexOf('\nfunction ');
    const fn = fin > 0 ? bloque.slice(0, fin) : bloque;

    const decl = fn.search(/\b(?:var|let|const)\s+suggestHtml\s*=/);
    expect(decl, 'renderSide tiene que declarar suggestHtml (var/let/const)').toBeGreaterThan(-1);

    const uso = fn.search(/\bsuggestHtml\s*=(?!=)/);
    expect(uso, 'la asignación a suggestHtml tiene que existir').toBeGreaterThan(-1);
    expect(decl, 'la declaración de suggestHtml tiene que preceder a su uso').toBeLessThan(uso);
  });

  test('el diálogo de traspaso se ve ENCIMA del panel del lead (z-index)', () => {
    // Bug real (reporte del dueño 1/12): el overlay del handoff usaba
    // z-index 10070 (heredado de la bandeja), pero .crm-side-panel usa
    // var(--z-modal) = 100000 → el diálogo se cargaba DEBAJO del panel y no
    // se veía hasta cerrarlo. Mismo patrón modal-sobre-modal que
    // admin-propietarios.js: 100010.
    const i = crmSrc.indexOf('function openHandoff(');
    expect(i, 'openHandoff existe').toBeGreaterThan(-1);
    const fn = crmSrc.slice(i, crmSrc.indexOf('\nasync function ', i) > 0 ? crmSrc.indexOf('\nasync function ', i) : crmSrc.length);
    const m = fn.match(/z-index:(\d+)/);
    expect(m, 'openHandoff define un z-index explícito').toBeTruthy();
    expect(Number(m[1]), 'el overlay del traspaso tiene que quedar por encima de --z-modal (100000)').toBeGreaterThan(100000);
  });
});

// ---------------------------------------------------------------------------
// Encuestas de visita: requieren visita COMPLETADA (1/12, pedido del dueño:
// "¿cómo vas a responder una encuesta de algo que no viste?"). Tres capas:
// funnel (sendSurveyForProperty) → UI (botones) → DB (trigger). El label del
// enum visit_status es 'completada' (verificado con enum_range; NO inventar).
// ---------------------------------------------------------------------------
test.describe('CRM — la encuesta requiere visita completada', () => {
  test('el funnel valida la visita completada ANTES de crear el token', () => {
    // El chequeo vive en el helper visitaCompletada (compartido con el reset).
    const iH = crmSrc.indexOf('async function visitaCompletada(');
    expect(iH).toBeGreaterThan(-1);
    const helper = crmSrc.slice(iH, crmSrc.indexOf('\n}', iH));
    expect(helper).toContain(".eq('status', 'completada')");
    const iFn = crmSrc.indexOf('async function sendSurveyForProperty(');
    expect(iFn).toBeGreaterThan(-1);
    const fn = crmSrc.slice(iFn, crmSrc.indexOf('\n/* Actualiza el estado del chip', iFn));
    const iCheck = fn.indexOf('visitaCompletada(');
    const iToken = fn.indexOf('ensureSurveyToken(');
    expect(iCheck, 'el funnel consulta el helper de visita completada').toBeGreaterThan(-1);
    expect(iToken).toBeGreaterThan(iCheck);
    // Si no hay visita, NO se crea nada y NO se abre WhatsApp (popup cerrado).
    expect(fn).toContain('Esta propiedad no tiene visita completada');
    expect(fn).toContain('popup.close()');
  });

  test('el reset no recrea el botón sin su propia visita completada', () => {
    // "Reiniciar" existe para la SEGUNDA visita: si aún no está completada,
    // en vez del botón va el chip "Sin visita" (mismo helper que el funnel).
    const iFn = crmSrc.indexOf('async function resetSurveyForProperty(');
    expect(iFn).toBeGreaterThan(-1);
    const fn = crmSrc.slice(iFn, crmSrc.indexOf('\nfunction bindSurveyActions', iFn));
    expect(fn).toContain('visitaCompletada(lead.id, propId)');
    expect(fn).toContain('data-survey-sin-visita');
    expect(fn).toContain('cerrá la segunda visita');
  });

  test('SEGUIMIENTO: historial + tareas unificados en un solo feed (1/12)', () => {
    // Pedido del empleador: no más dos cajas separadas. Un solo feed a ancho
    // completo llamado "Seguimiento", con el nombre visible (icono + badge de
    // tareas abiertas en la pestaña) y filtro Todo / Tareas / Actividad.
    expect(crmSrc).toContain('<i class="fas fa-stream"></i> Seguimiento');
    expect(crmSrc).toContain('id="crmTabSegBadge"');
    // Ya no existen las dos columnas con títulos separados.
    expect(crmSrc).not.toContain('crm-timeline--historial');
    expect(crmSrc).not.toContain("crm-timeline--cards");
    // Un solo feed que une TODO (actividades + visitas + tareas).
    expect(crmSrc).toContain('var segHtml = buildUnifiedTimeline(activities, visits, tasks, lead.id)');
    expect(crmSrc).toContain('crm-timeline--seguimiento');
    // Filtro por clase del contenedor (sobrevive a los re-renders).
    expect(crmSrc).toContain('data-seg-filter="todo"');
    expect(crmSrc).toContain('function aplicarSegFiltro');
    expect(crmSrc).toContain('function bindSegFiltros');
    // Los dos refrescos de antes reconstruyen el MISMO feed.
    expect(crmSrc).toContain('async function refreshSeguimiento(leadId, panel)');
    expect(crmSrc).toContain('async function refreshTasksInPanel(leadId, panel) { return refreshSeguimiento(leadId, panel); }');
    expect(crmSrc).toContain('async function refreshTimelineInPanel(leadId, panel) { return refreshSeguimiento(leadId, panel); }');
  });

  test('el botón "Encuesta" por_property se ofrece con visita completada, con encuesta activa O con visita abierta', () => {
    // El render del botón lleva data-prop-id; el selector de updateSurveyChip no.
    const i = crmSrc.indexOf('data-survey-action="send" data-prop-id=');
    expect(i, 'el render del botón Encuesta existe').toBeGreaterThan(-1);
    const bloque = crmSrc.slice(crmSrc.lastIndexOf('var svBtn = \'\';', i), i);
    expect(bloque).toContain("v.status === 'completada'");
    // Reenviar sigue disponible si ya existía una encuesta activa (sv).
    expect(bloque).toContain('visitoEsta || sv');
    // 16/12/2026: también con una visita ABIERTA (el botón resuelve el paso
    // que faltaba: cerrarla y mandar la encuesta en el mismo clic).
    expect(bloque).toContain('abiertaEsta');
    // Y sin visita no desaparece sin explicación: chip tenue "Sin visita".
    expect(crmSrc.slice(i, i + 800)).toContain('Sin visita');
  });

  test('el picker de Contacto muestra TODAS las vinculadas con su estado de visita', () => {
    // Antes el picker sólo offered las visitadas y el handler tiraba un toast
    // de error sin ofrecer acción ("Ninguna propiedad vinculada tiene visita
    // completada…") → el agente no tenía salida desde el lead (16/12/2026).
    expect(crmSrc).toContain('function bindContactActions(panel, lead, firstProp, props, visits)');
    expect(crmSrc).not.toContain('var visitadas = (props || []).filter');
    expect(crmSrc).not.toContain('Ninguna propiedad vinculada tiene visita completada');
    expect(crmSrc).toContain('showSurveyPropertyPicker(lead, props, panel, visits)');
    // El picker muestra el estado de cada propiedad (completada / abierta / sin visita).
    expect(crmSrc).toContain('visita completada');
    expect(crmSrc).toContain('visita sin cerrar');
    expect(crmSrc).toContain('sin visita');
  });

  test('la DB aplica la regla igual (trigger BEFORE INSERT en la migración)', () => {
    const mig = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '20261201000003_survey_requiere_visita_completada.sql'), 'utf8');
    expect(mig).toContain('CREATE TRIGGER trg_visit_surveys_completed_visit');
    expect(mig).toContain("v.status = 'completada'");
    expect(mig).toContain('SET search_path = \'\'');
    // Convención del repo: sin EXECUTE público en funciones nuevas.
    expect(mig).toContain('REVOKE ALL ON FUNCTION public.visit_surveys_require_completed_visit() FROM PUBLIC, anon, authenticated');
    expect(mig).not.toMatch(/DELETE\s+FROM/i);
    expect(mig).not.toMatch(/DROP\s+TABLE/i);
  });
});
