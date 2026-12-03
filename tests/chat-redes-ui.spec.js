// Chat Redes — UI con datos REALES de producción (03/12/2026).
//
// Por qué existe: el dueño reportó "cuando entro a ver los mensajes no
// funciona". La causa raíz NO era la UI (era de datos: conversaciones sin
// mensajes). Este spec bloquea que el módulo renderiza la lista y abre una
// conversación mostrando sus mensajes con el dataset REAL de producción,
// así que si mañana se rompe el render (una columna, un helper, un null)
// el test lo detecta en vez del dueño.
//
// Harness: tests/helpers/chat-harness.html = admin.html real + fake-postgrest
// con los datos reales (17 conversaciones + mensajes) y sesión super_admin.
const { test, expect } = require('@playwright/test');

const HARNESS = '/tests/helpers/chat-harness.html';

test.describe('Chat Redes — UI con datos reales (harness, sin BD)', () => {
  test('la lista de conversaciones renderiza y al abrir una conversación se ven los mensajes', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => {
      // El fake de canal no implementa unsubscribe (limitación del harness,
      // no del módulo): se ignora explícitamente.
      if (!/unsubscribe is not a function/.test(e.message)) errors.push(e.message);
    });

    await page.goto(HARNESS, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__CHAT_FAKE_READY === true);
    await page.waitForTimeout(2000);

    // Entrar a Chat Redes desde el menú.
    await page.evaluate(() => {
      const item = document.querySelector('#sidebar .nav-item[data-tab="tab-chat-redes"]');
      if (item) item.click();
    });
    await page.waitForFunction(() => {
      const t = document.getElementById('chatConversationsList')?.textContent || '';
      return t.includes('Santiago Rubio');
    });

    const lista = await page.evaluate(() => document.getElementById('chatConversationsList').textContent);
    expect(lista).toContain('Santiago Rubio');
    expect(lista).toContain('Katherine Scheibengraf');

    // Abrir una conversación CON mensajes (nato_jaime17, 8 mensajes reales).
    await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#chatConversationsList .chat-conv-item'));
      const target = items.find((el) => (el.textContent || '').includes('nato_jaime17'));
      if (target) target.click();
    });
    await page.waitForFunction(() => {
      const t = document.getElementById('chatMessages')?.textContent || '';
      return t.includes('Agendame putito');
    });

    const mensajes = await page.evaluate(() => document.getElementById('chatMessages').textContent);
    expect(mensajes).toContain('Agendame putito');
    expect(mensajes).toContain('3513224181');

    // Sin errores de JS del módulo.
    expect(errors).toEqual([]);
  });

  test('una conversación sin mensajes muestra el estado vacío (no se rompe)', async ({ page }) => {
    await page.goto(HARNESS, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__CHAT_FAKE_READY === true);
    await page.waitForTimeout(2000);
    await page.evaluate(() => {
      const item = document.querySelector('#sidebar .nav-item[data-tab="tab-chat-redes"]');
      if (item) item.click();
    });
    await page.waitForFunction(() => (document.getElementById('chatConversationsList')?.textContent || '').includes('Santiago Rubio'));
    await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#chatConversationsList .chat-conv-item'));
      const target = items.find((el) => (el.textContent || '').includes('Santiago Rubio'));
      if (target) target.click();
    });
    // Esa conversación no tiene mensajes en el harness: estado vacío sano.
    await page.waitForFunction(() => (document.getElementById('chatMessages')?.textContent || '').includes('Sin mensajes aún'));
    expect(true).toBe(true);
  });
});
