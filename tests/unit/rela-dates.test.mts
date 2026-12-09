// Tests unitarios de las ventanas de fecha del polling de RELA.
//
// POR QUÉ: el 08/12/2026 el lead de Lucrecia (ZonaProp, tel. 3516 74-4170)
// NO entró al CRM y el empleador reportó "NO INGRESO AL CRM". Causa raíz
// medida contra la API real: el rango de /mensajes es [fromDate, toDate)
// → toDate es EXCLUSIVO. El poll pedía `toDate = hoy`, así que el día en
// curso NUNCA aparecía y el lead quedaba fuera hasta el día siguiente.
//
// Estos tests fijan la semántica que YA NO se puede romper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  relaDateParam,
  relaDateRange,
  relaServerRange,
  artDayStartMs,
  enVentanaRela,
  RELA_DATE_MARGIN_DAYS,
} from '../../supabase/functions/_shared/rela-dates.ts';

// 08/12/2026 23:50 ART = 09/12/2026 02:50 UTC  → el "día ART de hoy" es 08/12.
const HOY_ART = new Date('2026-12-09T02:50:00.000Z');
const DIA_ART = '20261208';

test('relaDateParam: formatea el día ART (UTC-3), no el UTC', () => {
  // 09/12 00:30 ART = 09/12 03:30 UTC → día ART 09/12
  assert.equal(relaDateParam(new Date('2026-12-09T03:30:00.000Z')), '20261209');
  // 08/12 23:30 ART = 09/12 02:30 UTC → día ART 08/12 (en UTC sería 09/12)
  assert.equal(relaDateParam(new Date('2026-12-09T02:30:00.000Z')), '20261208');
  // 08/12 00:30 ART = 08/12 03:30 UTC → día ART 08/12
  assert.equal(relaDateParam(new Date('2026-12-08T03:30:00.000Z')), '20261208');
});

test('la ventana EXACTA incluye el día en curso (el bug del 08/12)', () => {
  const r = relaDateRange(2, HOY_ART);
  // 08/12 23:50 ART → ventana [06/12, 09/12) (toDate exclusivo)
  assert.equal(r.fromDate, '20261206');
  assert.equal(r.toDate, '20261209');
  // El contacto de Lucrecia (08/12 12:41 ART) tiene que caer DENTRO.
  const desde = artDayStartMs(r.fromDate);
  const hasta = artDayStartMs(r.toDate);
  const lucrecia = Date.parse('2026-12-08T15:41:29.000Z');
  assert.equal(enVentanaRela(lucrecia, desde, hasta), true);
});

test('la ventana EXACTA es un superconjunto de la ventana vieja', () => {
  // La ventana vieja era [hoy-N, hoy) → dejaba el día en curso FUERA.
  const viejoDesde = artDayStartMs(relaDateParam(new Date(HOY_ART.getTime() - 2 * 86400000)));
  const viejoHasta = artDayStartMs(relaDateParam(HOY_ART));
  const nuevo = relaDateRange(2, HOY_ART);
  const nuevoDesde = artDayStartMs(nuevo.fromDate);
  const nuevoHasta = artDayStartMs(nuevo.toDate);
  // Nada que estaba antes se pierde.
  assert.ok(nuevoDesde <= viejoDesde, 'no se pierde el comienzo de la ventana vieja');
  assert.ok(nuevoHasta >= viejoHasta, 'no se pierde el final de la ventana vieja');
  // Y el día en curso ahora entra.
  const hoyArt = artDayStartMs(DIA_ART);
  assert.ok(hoyArt >= nuevoDesde && hoyArt < nuevoHasta, 'el día en curso tiene que estar dentro');
});

test('artDayStartMs: el inicio del día ART es 03:00 UTC (medianoche ART)', () => {
  const ms = artDayStartMs('20261208');
  assert.equal(new Date(ms).toISOString(), '2026-12-08T03:00:00.000Z');
  // La medianoche ART de ese día es las 00:00 UTC → restando el offset
  // de 3 h desde el inicio del día ART se vuelve a la medianoche UTC.
  assert.equal(new Date(ms - 3 * 3600000).toISOString(), '2026-12-08T00:00:00.000Z');
});

test('enVentanaRela: descarta lo que cae fuera y conserva lo que no tiene fecha', () => {
  const desde = artDayStartMs('20261208');
  const hasta = artDayStartMs('20261209');
  const dentro = Date.parse('2026-12-08T15:41:29.000Z');   // 08/12 12:41 ART
  const antes = Date.parse('2026-12-07T15:41:29.000Z');    // 07/12 12:41 ART
  const despues = Date.parse('2026-12-09T03:00:00.000Z');  // 09/12 00:00 ART (excluido)
  assert.equal(enVentanaRela(dentro, desde, hasta), true);
  assert.equal(enVentanaRela(antes, desde, hasta), false);
  assert.equal(enVentanaRela(despues, desde, hasta), false);
  // Sin fecha no se puede clasificar → se conserva (no se pierde un lead).
  assert.equal(enVentanaRela(null, desde, hasta), true);
  assert.equal(enVentanaRela(undefined, desde, hasta), true);
  assert.equal(enVentanaRela(0, desde, hasta), true);
  assert.equal(enVentanaRela('no-numero', desde, hasta), true);
});

test('el rango del SERVIDOR lleva margen por ambos lados', () => {
  const exacto = relaDateRange(2, HOY_ART);
  const server = relaServerRange(2, HOY_ART);
  const exDesde = artDayStartMs(exacto.fromDate);
  const exHasta = artDayStartMs(exacto.toDate);
  const svDesde = artDayStartMs(server.fromDate);
  const svHasta = artDayStartMs(server.toDate);
  // El rango del servidor contiene la ventana exacta (con holgura).
  assert.ok(svDesde <= exDesde);
  assert.ok(svHasta >= exHasta);
  assert.ok(svDesde < exDesde, 'debe abrir al menos 1 día antes');
  assert.ok(svHasta > exHasta, 'debe cerrar al menos 1 día después');
  assert.ok(RELA_DATE_MARGIN_DAYS >= 1);
});

test('la ventana se calcula en ART también para el rango del servidor', () => {
  // 08/12 23:50 ART, days=2, margen=2 → desde 04/12 y hasta 11/12 (ART).
  const server = relaServerRange(2, HOY_ART);
  assert.equal(server.fromDate, '20261204');
  assert.equal(server.toDate, '20261211');
});

test('días inválidos se normalizan (nunca 0 ni negativo)', () => {
  for (const d of [0, -5, NaN, undefined as unknown as number]) {
    const r = relaDateRange(d as number, HOY_ART);
    const desde = artDayStartMs(r.fromDate);
    const hasta = artDayStartMs(r.toDate);
    assert.ok(hasta > desde, `la ventana debe ser positiva para days=${d}`);
  }
  // El tope es 365 días.
  const r = relaDateRange(9999, HOY_ART);
  const dias = (artDayStartMs(r.toDate) - artDayStartMs(r.fromDate)) / 86400000;
  assert.ok(dias <= 367, `la ventana no debe exceder ~365 días (fue ${dias})`);
});
