// GUARD DE PERF — cargas del panel (04/12/2026).
//
// El dueño reportó el panel "medio lento al cargar las cosas". Diagnóstico:
// cascadas de queries secuenciales donde bastaba una tanda paralela:
//   · loadProperties: count → papelera → 5 queries → videoMap = 4 latencias
//     antes de pintar la tabla. Hoy: UNA Promise.all (8 promesas).
//   · loadLeads (CRM): count → clamp → query = 2 latencias. Hoy: paralelo con
//     clamp + re-pedido de la última página si quedó fuera de rango.
// Este guard falla si alguien vuelve a las cascadas.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const props = fs.readFileSync(path.join(ROOT, 'assets', 'js', 'admin-propiedades.js'), 'utf8');
const crm = fs.readFileSync(path.join(ROOT, 'assets', 'js', 'admin-crm.js'), 'utf8');

function bloque(src, desde, hasta) {
  const i = src.indexOf(desde);
  const j = hasta ? src.indexOf(hasta, i) : src.length;
  expect(i, 'no se encontró ' + desde).toBeGreaterThan(-1);
  if (hasta) expect(j, 'no se encontró ' + hasta).toBeGreaterThan(-1);
  return src.slice(i, j);
}

test.describe('PERF: cargas del panel sin cascadas de queries', () => {
  test('loadProperties: count, papelera, página y videoMap viajan en UNA Promise.all', () => {
    const b = bloque(props, 'async function loadProperties', 'function resetPropertyForm');
    /* Un solo await Promise.all en todo el flujo de carga de la lista. */
    const tandas = b.match(/await Promise\.all\(/g) || [];
    expect(tandas.length, 'loadProperties debe tener UNA sola tanda paralela').toBe(1);
    /* La tanda incluye count (head:true), papelera y el mapa de videos. */
    expect(b).toContain('loadPropVideoMap(client)');
    const tanda = b.slice(b.indexOf('await Promise.all('));
    expect(tanda).toContain("count: 'exact'");
    expect(tanda).toContain('.not(\'deleted_at\', \'is\', null)');
    /* El mapa de videos NO puede volver a ser un await secuencia aparte. */
    expect(b).not.toMatch(/await loadPropVideoMap/);
  });

  test('loadLeads: count y página en paralelo, con clamp + re-pedido', () => {
    const b = bloque(crm, 'async function loadLeads', 'function setKpiLabels');
    expect(b).toContain('buildLeadsQuery');
    expect(b).toContain('Promise.all([');
    /* El re-pedido de última página (clamp) usa el mismo builder, no duplica sort. */
    expect(b).toContain('r = await buildLeadsQuery()');
    /* Sin count secuencial previo a la tanda. */
    expect(b).not.toMatch(/await applyBaseFilters\(\s*db\(\)\.from\('leads'\)\.select\('id', \{ count/);
  });
});
