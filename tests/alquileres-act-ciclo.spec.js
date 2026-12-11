// Guard behavioral del ciclo de actualización del alquiler (MOD-ACT v4).
// La regla la confirmó el empleador (audios 7, 9, 10 y 13 del 09/12/2026) y la
// planilla manuscrita: los bloques de N meses se anclan al INICIO DEL CONTRATO
// (p.ini) y la actualización se aplica al INICIO de cada bloque (k>=1) con los
// índices del bloque anterior, total compuesto, repitiendo el último índice
// publicado si falta. Colores: ROJO = bloque k-1 (da el alquiler vigente),
// AMARILLO = bloque k (se cobra ahora), AZUL = bloque k+1.
// Los casos vienen de producción (usuario 853541e0-…, diciembre 2026).
const { test, expect } = require('@playwright/test');

const IND = {
  '2026-02': '2.9', '2026-03': '3.38', '2026-04': '2.58', '2026-05': '2.15',
  '2026-06': '1.89', '2026-07': '2.11', '2026-08': '1.66', '2026-09': '1.93',
  '2026-10': '2.17', '2026-11': '2.17', '2026-12': '2.17', '2027-01': '2.17',
};
const P = over => Object.assign({
  id: 'p', cod: 'X-0', dir: 'dir', inq: '', prop: '', modo: '', alq: 400000, alqPrev: '', pend: false,
  act: 4, ini: '2026-01-01', fin: '', ultYM: '', ult: '', actYM: '', actTxt: '', actMan: false, actNt: true,
  actUndo: null, idx: {}, sv: {}, okM: {}, comprobantes: {}, notas: '',
}, over);

async function run(page, arg) {
  await page.goto('/tests/helpers/alquileres-act-ciclo-harness.html');
  const r = await page.evaluate(a => window.__RUN(a), arg);
  expect(r.err, JSON.stringify(r)).toBeUndefined();
  return r;
}

test.describe('alquileres — ciclo de actualización (regla del empleador, MOD-ACT v4)', () => {

  test('4-0 (audio 9): ROJO=Sep Oct Nov* 6,40% · AMARILLO=Dic Ene Feb · AZUL=Mar Abr May', async ({ page }) => {
    const r = await run(page, {
      mes: { m: 11, y: 2026 },
      ind: IND,
      props: [P({ cod: '4-0', act: 3, ini: '2026-03-01', ultYM: '2026-12', ult: '6.4% en Diciembre 2026', alq: 979717.93, alqPrev: 920700.75, idx: { '2026-11': { r: true } } })],
    });
    const f = r.filas[0];
    expect(f.due).toBe(false);
    expect(f.aplicado).toBe(true);
    // ROJO: la ventana de la actualización ya aplicada (el 6,40% que dio el alquiler vigente)
    expect(f.rojo).toEqual(['2026-09:1.93', '2026-10:2.17', '2026-11:2.17*']);
    expect(f.rojoTot).toBeCloseTo(6.4, 2);
    // el alquiler vigente de producción quedó en 979.717,93 con el ROJO aplicado
    expect(f.alq).toBe(979717.93);
    // AMARILLO: lo que se cobra ahora; AZUL: el siguiente
    expect(f.amarillo).toEqual(['2026-12:2.17', '2027-01:2.17', '2027-02']);
    expect(f.azul).toEqual(['2027-03', '2027-04', '2027-05']);
    // la próxima actualización (Mar 2027) usa el ciclo AMARILLO
    expect(f.prox).toBe('2027-03');
    expect(f.aplicable).toBe('prox');
    expect(f.amarilloTot).toBeCloseTo(4.39, 2);
  });

  test('5-1 (audio 10): ROJO=[May Jun Jul Ago] 8,04% aplicado en Sep; el AMARILLO da la actualización de Ene 2027', async ({ page }) => {
    const sep = await run(page, {
      mes: { m: 8, y: 2026 },
      ind: IND,
      props: [P({ cod: '5-1', act: 4, ini: '2026-05-01', ultYM: '', ult: '', alq: 400000 })],
    });
    let f = sep.filas[0];
    // en septiembre el ciclo vence: ROJO = May/Jun/Jul/Ago = 8,04%
    expect(f.due).toBe(true);
    expect(f.rojo).toEqual(['2026-05:2.15', '2026-06:1.89', '2026-07:2.11', '2026-08:1.66']);
    expect(f.rojoTot).toBeCloseTo(8.04, 2);
    expect(f.amarillo).toEqual(['2026-09:1.93', '2026-10:2.17', '2026-11:2.17', '2026-12:2.17']);

    // aplicado (el 400.000 pasó a 432.160 = +8,04% en producción)
    const oct = await run(page, {
      mes: { m: 9, y: 2026 },
      ind: IND,
      props: [P({ cod: '5-1', act: 4, ini: '2026-05-01', ultYM: '2026-09', ult: '8.04% en Septiembre 2026', alq: 432160, alqPrev: 400000 })],
    });
    f = oct.filas[0];
    expect(f.aplicado).toBe(true);
    expect(f.rojoTot).toBeCloseTo(8.04, 2);
    expect(f.prox).toBe('2027-01');
    expect(f.amarillo).toEqual(['2026-09:1.93', '2026-10:2.17', '2026-11:2.17', '2026-12:2.17']);
  });

  test('10-0 (audio 13): ini Sep 2026 → AMARILLO = Sep Oct Nov Dic; la actualización es en Ene 2027, no en Oct', async ({ page }) => {
    const r = await run(page, {
      mes: { m: 11, y: 2026 },
      ind: IND,
      props: [P({ cod: '10-0', act: 4, ini: '2026-09-01', alq: 210000 })],
    });
    const f = r.filas[0];
    expect(f.k).toBe(0);
    expect(f.due).toBe(false);
    expect(f.amarillo).toEqual(['2026-09:1.93', '2026-10:2.17', '2026-11:2.17', '2026-12:2.17']);
    expect(f.prox).toBe('2027-01');
    expect(f.r).toBe(1); // "MES PROXIMO CORRESPONDE ACTUALIZACION DEL ALQUILER"
  });

  test('3-0 (audio 9): AMARILLO = Dic Ene Feb; AZUL = Mar Abr May (la primera actualización es en Mar 2027)', async ({ page }) => {
    const r = await run(page, {
      mes: { m: 11, y: 2026 },
      ind: IND,
      props: [P({ cod: '3-0', act: 3, ini: '2026-12-01', alq: 550000 })],
    });
    const f = r.filas[0];
    expect(f.amarillo).toEqual(['2026-12:2.17', '2027-01:2.17', '2027-02']);
    expect(f.azul).toEqual(['2027-03', '2027-04', '2027-05']);
    expect(f.prox).toBe('2027-03');
  });

  test('2-0 (producción): alquiler vigente = ciclo ROJO aplicado en Oct (Jun Sep); el compuesto es sobre el alquiler vigente', async ({ page }) => {
    const r = await run(page, {
      mes: { m: 11, y: 2026 },
      ind: IND,
      props: [P({ cod: '2-0', act: 4, ini: '2026-02-01', ultYM: '2026-10', ult: '7.52% en Octubre 2026', alq: 397177.8, alqPrev: 369399, idx: { '2026-06': { v: '1.89' } } })],
    });
    const f = r.filas[0];
    expect(f.aplicado).toBe(true);
    expect(f.rojo).toEqual(['2026-06:1.89', '2026-07:2.11', '2026-08:1.66', '2026-09:1.93']);
    // el propio de la propiedad (idx['2026-06']) gana al índice general
    expect(f.rojo[0]).toContain('1.89');
    expect(f.prox).toBe('2027-02');
    expect(f.amarillo).toEqual(['2026-10:2.17', '2026-11:2.17', '2026-12:2.17', '2027-01:2.17']);
  });

  test('5-2: contrato que nunca actualizó NO exige aumento retroactivo (alquiler nuevo = alquiler actual)', async ({ page }) => {
    const r = await run(page, {
      mes: { m: 11, y: 2026 },
      ind: IND,
      props: [P({ cod: '5-2', act: 6, ini: '2024-01-01', alq: 740000 })],
    });
    const f = r.filas[0];
    expect(f.due).toBe(false);
    expect(f.vigente).toBe(false);
    expect(f.aplicable).toBe(null);
    expect(f.nuevo).toBe(740000);
  });

  test('atraso: ciclo vencido hace 1 mes → atrasado=1 y el texto de la notificación sale', async ({ page }) => {
    const r = await run(page, {
      mes: { m: 10, y: 2026 },
      ind: IND,
      props: [P({ cod: '9-0', act: 3, ini: '2026-04-01', ultYM: '2026-07', ult: '5% en Julio 2026', alq: 300000 })],
    });
    const f = r.filas[0];
    // ini Abr 2026, N=3: el bloque que empezó en Octubre 2026 todavía no está actualizado
    expect(f.due).toBe(true);
    expect(f.atrasado).toBe(1);
    expect(f.rojo).toEqual(['2026-07:2.11', '2026-08:1.66', '2026-09:1.93']);
    expect(f.texto).toContain('ACTUALIZACION TRIMESTRAL');
  });

  test('notificación (pedido del empleador, 11/12/2026): el texto de la orden muestra el ciclo AMARILLO, no el ROJO', async ({ page }) => {
    // 5-2 de la captura: trimestral, en Junio 2026 corresponde actualizar con el
    // ciclo ROJO (Mar/Abr/May). La notificación debe listar los meses AMARILLOS
    // (Jun/Jul/Ago), que son los que se toman para la actualización.
    const r = await run(page, {
      mes: { m: 5, y: 2026 }, // Junio 2026
      ind: { '2026-03': '3.81', '2026-04': '2.83', '2026-05': '2.47', '2026-06': '1.5', '2026-07': '1.6', '2026-08': '1.7' },
      props: [P({ cod: '5-2', act: 3, ini: '2025-06-01', ultYM: '2026-03', ult: 'x % en Marzo 2026', alq: 320710 })],
    });
    const f = r.filas[0];
    expect(f.due).toBe(true); // corresponde actualizar ahora (el ciclo ROJO da el compuesto 9,38%)
    expect(f.rojo).toEqual(['2026-03:3.81', '2026-04:2.83', '2026-05:2.47']);
    expect(f.rojoTot).toBeCloseTo(9.38, 2);
    // la notificación lista los AMARILLOS (Jun/Jul/Ago) y NO los ROJOS
    expect(f.texto).toContain('JUNIO 2026');
    expect(f.texto).toContain('JULIO 2026');
    expect(f.texto).toContain('AGOSTO 2026');
    expect(f.texto).not.toContain('MARZO 2026');
    // y su TOTAL ACUMULADO es el del ciclo AMARILLO (compuesto 1.5/1.6/1.7)
    expect(f.texto).toContain('TOTAL ACUMULADO 4,88 %');
  });

  test('aplicar actualiza el alquiler con el ciclo ROJO y congela la ventana aplicada', async ({ page }) => {
    await page.goto('/tests/helpers/alquileres-act-ciclo-harness.html');
    const res = await page.evaluate(() => {
      const out = {};
      S = { props: [JSON.parse(JSON.stringify({ cod: 'A-0', dir: 'dir', modo: '', alq: 500000, alqPrev: '', pend: false, act: 2, ini: '2026-08-01', fin: '', ultYM: '', ult: '', actYM: '', actTxt: '', actMan: false, actNt: true, actUndo: null, idx: {}, sv: {}, okM: {}, notas: '' }))], ind: { '2026-08': '10', '2026-09': '10' }, corr: {}, hist: {} };
      bhInitS(S); S.m = 9; S.y = 2026; // Octubre 2026
      const p = S.props[0], pl = actPlan(p);
      S.sel = p.id; // seleccionarla (cur())
      out.due = !!pl.due;
      out.rojo = actCalc(p, pl).c0.L.map(t => t.k);
      out.nuevoPrevisto = actNuevo(p, actCalc(p, pl));
      actAplicar(); // confirma (stub true)
      out.alq = p.alq;
      out.ultYM = p.ultYM;
      out.actYM = p.actYM;
      out.snapU = p.actSnap && p.actSnap.U;
      out.snapMeses = p.actSnap && Object.keys(p.actSnap.meses);
      out.snapTot = p.actSnap && p.actSnap.tot;
      // la ventana ROJA queda congelada aunque cambie el índice general de un mes pasado
      S.ind['2026-08'] = '55';
      out.rojoTrasCambio = actCalc(p, actPlan(p)).c0.L.map(t => t.eff);
      out.texto = p.actTxt;
      // y la notificación sale en la orden del mes
      out.ordenN = snapO(p).N;
      return out;
    });
    expect(res.due).toBe(true);
    expect(res.rojo).toEqual(['2026-08', '2026-09']);
    expect(res.nuevoPrevisto).toBe(605000); // 500.000 x 1,21
    expect(res.alq).toBe(605000);
    expect(res.ultYM).toBe('2026-10');
    expect(res.snapU).toBe(2026 * 12 + 9);
    expect(res.snapMeses).toEqual(['2026-08', '2026-09']);
    expect(res.snapTot).toBeCloseTo(21, 6);
    // la ventana ya aplicada NO se mueve aunque el índice del mes cambie después
    expect(res.rojoTrasCambio).toEqual([10, 10]);
    // Notificación (pedido del empleador, 11/12/2026): el texto que sale en la
    // orden muestra el ciclo AMARILLO (los meses que se toman para la
    // actualización), NO el ROJO recién aplicado. Aquí el AMARILLO = Oct/Nov 2026.
    expect(res.texto).toContain('ACTUALIZACION BIMESTRAL');
    expect(res.texto).toContain('OCTUBRE 2026');
    expect(res.texto).toContain('NOVIEMBRE 2026');
    expect(res.texto).not.toContain('AGOSTO 2026');
    expect(res.ordenN).toContain('ACTUALIZACION BIMESTRAL');
  });
});
