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
    await page.waitForFunction(() => (document.getElementById('chatConversationsList')?.textContent || '').includes('Katherine Scheibengraf'));
    await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#chatConversationsList .chat-conv-item'));
      const target = items.find((el) => (el.textContent || '').includes('Katherine Scheibengraf'));
      if (target) target.click();
    });
    // Katherine NO tiene mensajes en el harness: estado vacío sano.
    await page.waitForFunction(() => (document.getElementById('chatMessages')?.textContent || '').includes('Sin mensajes aún'));
    expect(true).toBe(true);
  });

  test('chat de Santiago Rubio: la plantilla de IG se ve (no queda en blanco) y el composer está habilitado', async ({ page }) => {
    // Caso REAL del dueño (03/12/2026): el mensaje de Santiago es una plantilla
    // de IG (body vacío + texto en payload.generic.elements[].title). Antes
    // renderBody lo dejaba en blanco y el composer quedaba disabled por la
    // ventana de 24h → "no cargan los mensajes y no puedo escribir".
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

    // El texto de la plantilla TIENE que verse (no una burbuja vacía).
    await page.waitForFunction(() => (document.getElementById('chatMessages')?.textContent || '').includes('Eres asesor inmobiliario?'));
    const mensajes = await page.evaluate(() => document.getElementById('chatMessages').textContent);
    expect(mensajes).toContain('Eres asesor inmobiliario?');
    expect(mensajes).toContain('sorpresa para ti');

    // El composer está HABILITADO aunque la conversación sea vieja (>24h).
    const composer = await page.evaluate(() => ({
      textareaDisabled: document.getElementById('chatComposer')?.disabled,
      sendDisabled: document.getElementById('btnSendMessage')?.disabled,
      attachDisabled: document.getElementById('btnAttachFile')?.disabled,
      hint: document.getElementById('composerPlatformHint')?.textContent || '',
    }));
    expect(composer.textareaDisabled).toBe(false);
    expect(composer.sendDisabled).toBe(false);
    expect(composer.attachDisabled).toBe(false);
    // Y NO muestra el texto de bloqueo viejo (el fake no resuelve el join
    // `account:zernio_accounts`, así que el hint no trae la plataforma real).
    expect(composer.hint).not.toContain('no se puede responder');
  });

  test('los adjuntos de IG se renderizan como IMAGEN inline (no link "Adjunto") y el click abre el lightbox', async ({ page }) => {
    // Una imagen válida debe verse inline, y al hacer click abrirse el lightbox
    // dentro de la app (sin otra ventana).
    await page.goto(HARNESS, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__CHAT_FAKE_READY === true);
    await page.waitForTimeout(2000);
    await page.evaluate(() => {
      const item = document.querySelector('#sidebar .nav-item[data-tab="tab-chat-redes"]');
      if (item) item.click();
    });
    await page.waitForFunction(() => (document.getElementById('chatConversationsList')?.textContent || '').includes('Marcia Gabriela Calles'));
    await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#chatConversationsList .chat-conv-item'));
      const target = items.find((el) => (el.textContent || '').includes('Marcia Gabriela Calles'));
      if (target) target.click();
    });
    // La imagen válida se renderiza como <img> (no un link con clip).
    await page.waitForFunction(() => document.querySelector('#chatMessages img[data-att-url^="data:"]') !== null);
    const img = await page.evaluate(() => {
      const el = document.querySelector('#chatMessages img[data-att-url^="data:"]');
      return el ? el.getAttribute('src') : null;
    });
    expect(img).toContain('data:image/png');

    // Click → se abre el lightbox en la app (dispatch por JS: la imagen de
    // prueba es 1×1 y el click físico de Playwright es inestable).
    await page.evaluate(() => {
      const el = document.querySelector('#chatMessages img[data-att-url^="data:"]');
      if (el) el.click();
    });
    await page.waitForFunction(() => {
      const box = document.getElementById('chatLightbox');
      return box && box.style.display === 'flex';
    });
    const visible = await page.evaluate(() => document.getElementById('chatLightbox').style.display);
    expect(visible).toBe('flex');
  });

  test('un adjunto cuya URL está vencida y no existe en la plataforma muestra placeholder (no imagen rota)', async ({ page }) => {
    // El share de Marcia (lookaside 404) → refresco falla → placeholder.
    await page.goto(HARNESS, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__CHAT_FAKE_READY === true);
    await page.waitForTimeout(2000);
    await page.evaluate(() => {
      const item = document.querySelector('#sidebar .nav-item[data-tab="tab-chat-redes"]');
      if (item) item.click();
    });
    await page.waitForFunction(() => (document.getElementById('chatConversationsList')?.textContent || '').includes('Marcia Gabriela Calles'));
    await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#chatConversationsList .chat-conv-item'));
      const target = items.find((el) => (el.textContent || '').includes('Marcia Gabriela Calles'));
      if (target) target.click();
    });
    await page.waitForFunction(() => (document.getElementById('chatMessages')?.textContent || '').includes('Adjunto no disponible'));
    expect(true).toBe(true);
  });

  test('paginación: con más de 50 mensajes aparece "Cargar anteriores" y carga los más viejos', async ({ page }) => {
    // nato_jaime17 tiene 58 mensajes (3 reales + 55 generados): la primera
    // carga trae los últimos 50 y el botón debe traer los anteriores.
    await page.goto(HARNESS, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__CHAT_FAKE_READY === true);
    await page.waitForTimeout(2000);
    await page.evaluate(() => {
      const item = document.querySelector('#sidebar .nav-item[data-tab="tab-chat-redes"]');
      if (item) item.click();
    });
    await page.waitForFunction(() => (document.getElementById('chatConversationsList')?.textContent || '').includes('nato_jaime17'));
    await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#chatConversationsList .chat-conv-item'));
      const target = items.find((el) => (el.textContent || '').includes('nato_jaime17'));
      if (target) target.click();
    });
    // Aparece el botón de cargar anteriores (hay más de 50).
    await page.waitForFunction(() => document.getElementById('btnChatLoadOlder') !== null);
    const inicial = await page.evaluate(() => document.querySelectorAll('#chatMessages .chat-bubble').length);
    expect(inicial).toBe(50);

    await page.click('#btnChatLoadOlder');
    await page.waitForFunction((n) => document.querySelectorAll('#chatMessages .chat-bubble').length > n, inicial);
    const despues = await page.evaluate(() => document.querySelectorAll('#chatMessages .chat-bubble').length);
    expect(despues).toBeGreaterThan(inicial);
    // El mensaje más viejo real quedó cargado.
    const texto = await page.evaluate(() => document.getElementById('chatMessages').textContent);
    expect(texto).toContain('Mensaje histórico 1');
  });

  test('avatar del contacto en la lista y preview de ficha con link en el mensaje', async ({ page }) => {
    await page.goto(HARNESS, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__CHAT_FAKE_READY === true);
    await page.waitForTimeout(2000);
    await page.evaluate(() => {
      const item = document.querySelector('#sidebar .nav-item[data-tab="tab-chat-redes"]');
      if (item) item.click();
    });
    await page.waitForFunction(() => (document.getElementById('chatConversationsList')?.textContent || '').includes('Santiago Rubio'));

    // El avatar de Santiago se renderiza en la lista.
    const avatar = await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#chatConversationsList .chat-conv-item'));
      const target = items.find((el) => (el.textContent || '').includes('Santiago Rubio'));
      const img = target ? target.querySelector('img') : null;
      return img ? img.src.slice(0, 20) : null;
    });
    expect(avatar).toContain('data:image/png');

    // Abrir Santiago: el link a la ficha es clickeable y se arma el preview.
    await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#chatConversationsList .chat-conv-item'));
      const target = items.find((el) => (el.textContent || '').includes('Santiago Rubio'));
      if (target) target.click();
    });
    await page.waitForFunction(() => document.querySelector('#chatMessages a[href="/fichas/DA-P0011.html"]') !== null);
    const preview = await page.evaluate(() => {
      const card = document.querySelector('#chatMessages a[href="/fichas/DA-P0011.html"]');
      return card ? card.textContent : '';
    });
    expect(preview).toContain('Terreno El Cedrón');
  });

  test('cerrar conversación la saca de la bandeja de abiertas', async ({ page }) => {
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
    await page.waitForFunction(() => document.getElementById('btnChatClose') !== null);
    await page.evaluate(() => { document.getElementById('btnChatClose').click(); });
    // El botón abre el modal de confirmación real (showConfirmDialog): hay que
    // confirmarlo para que cierre.
    await page.waitForFunction(() => document.getElementById('confirmOk') !== null);
    await page.evaluate(() => { document.getElementById('confirmOk').click(); });
    await page.waitForFunction(() => {
      const t = document.getElementById('chatConversationsList')?.textContent || '';
      return !t.includes('Santiago Rubio');
    });
    const lista = await page.evaluate(() => document.getElementById('chatConversationsList').textContent);
    expect(lista).not.toContain('Santiago Rubio');
  });

  test('búsqueda dentro de la conversación filtra las burbujas por texto', async ({ page }) => {
    await page.goto(HARNESS, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__CHAT_FAKE_READY === true);
    await page.waitForTimeout(2000);
    await page.evaluate(() => {
      const item = document.querySelector('#sidebar .nav-item[data-tab="tab-chat-redes"]');
      if (item) item.click();
    });
    await page.waitForFunction(() => (document.getElementById('chatConversationsList')?.textContent || '').includes('nato_jaime17'));
    await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#chatConversationsList .chat-conv-item'));
      const target = items.find((el) => (el.textContent || '').includes('nato_jaime17'));
      if (target) target.click();
    });
    await page.waitForFunction(() => document.querySelectorAll('#chatMessages .chat-bubble').length > 0);
    const total = await page.evaluate(() => document.querySelectorAll('#chatMessages .chat-bubble').length);

    // Buscar un texto que solo está en UN mensaje → solo esa burbuja queda visible.
    // El input tiene un guard de autofill (readonly hasta enfocar): se setea el
    // valor por JS y se dispara el evento input (como haría el usuario).
    await page.evaluate(() => {
      const el = document.getElementById('chatMsgSearch');
      el.value = 'Agendame putito';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(500);
    const visibles = await page.evaluate(() => Array.from(document.querySelectorAll('#chatMessages .chat-bubble')).filter(b => b.style.display !== 'none').length);
    expect(visibles).toBeLessThan(total);

    // Limpiar la búsqueda → vuelven TODAS las burbujas cargadas a ser visibles.
    // (El infinite scroll puede haber cargado más mensajes al subir al input:
    // es el comportamiento deseado, así que no se exige un conteo fijo.)
    await page.evaluate(() => {
      const el = document.getElementById('chatMsgSearch');
      el.value = '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(500);
    const estado = await page.evaluate(() => {
      const bubbles = Array.from(document.querySelectorAll('#chatMessages .chat-bubble'));
      const visibles = bubbles.filter(b => b.style.display !== 'none').length;
      return { total: bubbles.length, visibles };
    });
    expect(estado.visibles).toBe(estado.total);
  });
});
