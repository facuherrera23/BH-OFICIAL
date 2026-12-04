// SALUD DEL INVENTARIO — detalle bajo demanda (2026-12-04).
//
// Bug del dueño: el botón "Ver detalles" es visible apenas se abre el tab,
// pero loadPropHealth corre al FINAL de loadProperties → clic antes de que
// resolviera dejaba el modal en "No se pudo calcular: sin datos" para siempre.
// Fix: el clic abre el modal al instante y RECALCULA la salud bajo demanda.
const { test, expect } = require('@playwright/test');

test.describe('Salud del inventario: detalle bajo demanda (harness)', () => {
  test('el clic calcula la salud aunque loadProperties no haya corrido (sin "sin datos")', async ({ page }) => {
    await page.goto('/tests/helpers/propiedades-zip-harness.html');
    await page.waitForFunction(() => window.__HARNESS_READY === true);

    /* SIN loadProperties previo: simula el clic antes de que el arranque
       llegue a loadPropHealth (_propHealth todavía null). */
    await page.locator('#propHealthDetailBtn').click();

    /* El detalle se llena SOLO cuando el recálculo bajo demanda resuelve. */
    await expect(page.locator('#propHealthDetail')).toContainText('propiedades publicadas', { timeout: 10000 });
    await expect(page.locator('#propHealthDetail')).not.toContainText('sin datos');
    /* Criterio del dueño (04/12/2026): video_url de YouTube cuenta como tour.
       DA-P0026 tiene video_url → NO aparece en "Sin video de tour";
       DA-P0027 no tiene → sí. La sección se apunta por data-health-section
       porque DA-P0026 también puede aparecer en "Sin coordenadas". */
    const sinVideo = page.locator('[data-health-section]', { hasText: 'Sin video de tour' });
    await expect(sinVideo).toContainText('DA-P0027', { timeout: 10000 });
    await expect(sinVideo).not.toContainText('DA-P0026', { timeout: 10000 });
    /* Y el resumen del panel también queda calculado. */
    await expect(page.locator('#propHealthBody')).not.toContainText('Calculando', { timeout: 10000 });
    await expect(page.locator('#propHealthBody')).toContainText('1 sin tour', { timeout: 10000 });
  });

  test('con fallo de red el detalle muestra el error real, no "sin datos"', async ({ page }) => {
    await page.goto('/tests/helpers/propiedades-zip-harness.html');
    await page.waitForFunction(() => window.__HARNESS_READY === true);
    await page.evaluate(async () => {
      /* El módulo capturó getAuthedClient al cargar: reasignarlo no afecta al
         closure. Se muta el OBJETO cliente que devuelve (el mismo que usa el
         módulo) para que from() explote → el catch del clic muestra el error. */
      const client = await window.__BH.getAuthedClient();
      client.from = () => { throw new Error('sin red'); };
    });
    await page.locator('#propHealthDetailBtn').click();
    /* El error va en un bloque con título y detalle en nodos separados. */
    await expect(page.locator('#propHealthDetail')).toContainText('No se pudo calcular', { timeout: 10000 });
    await expect(page.locator('#propHealthDetail')).toContainText('sin red', { timeout: 10000 });
  });
});
