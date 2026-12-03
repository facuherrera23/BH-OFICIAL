/* Fake con datos REALES de producción (17 conv + mensajes reales). */
(function () {
  var UID = '853541e0-39b0-4fb0-800f-0a77c84e3870';
  window.__HARNESS_LOG = [];
  var client = window.__FAKE_PG.install({
    profiles: [{ id: UID, email: 'dueno@test.com', role: 'super_admin', is_active: true, full_name: 'Dueño Test' }],
    agents: [],
    leads: [],
    zernio_accounts: [
      { zernio_account_id: '6a97509777555aae01b84674', platform: 'facebook', username: 'Bienenhaus.prop', status: 'connected' },
      { zernio_account_id: '6a974dc277555aae01b793f6', platform: 'instagram', username: 'bienenhaus.prop', status: 'connected' }
    ],
    zernio_conversations: [{"id":"1160417593151222","account_id":"6a974dc277555aae01b793f6","contact_name":"Santiago Rubio","contact_handle":"santirubiov","platform":"instagram","last_message_at":"2026-11-29T15:26:15Z","last_message_preview":"Eres asesor inmobiliario?\n\nSi lo eres o te interesa serlo has click aqui abajo, que tengo una sorpresa para ti 👇","unread_count":0,"status":"open"},{"id":"1979263352767618","account_id":"6a974dc277555aae01b793f6","contact_name":"Instagram User","contact_handle":"","platform":"instagram","last_message_at":"2026-10-20T17:19:56Z","last_message_preview":"[Attachment]","unread_count":0,"status":"open"},{"id":"2106219063599847","account_id":"6a974dc277555aae01b793f6","contact_name":"Katherine Scheibengraf","contact_handle":"katherinescheibengraf","platform":"instagram","last_message_at":"2026-10-11T21:31:18Z","last_message_preview":"Feliz diaaaaa","unread_count":0,"status":"open"},{"id":"4461450247458468","account_id":"6a974dc277555aae01b793f6","contact_name":"Marcia Gabriela Calles","contact_handle":"marciagabrielacalles","platform":"instagram","last_message_at":"2026-09-25T19:18:00Z","last_message_preview":"[Attachment]","unread_count":0,"status":"open"},{"id":"2079955609302734","account_id":"6a974dc277555aae01b793f6","contact_name":"Instagram User","contact_handle":"","platform":"instagram","last_message_at":"2026-09-16T02:22:28Z","last_message_preview":"😍","unread_count":0,"status":"open"},{"id":"1290094000854987","account_id":"6a974dc277555aae01b793f6","contact_name":"helmut.s63","contact_handle":"helmut.s63","platform":"instagram","last_message_at":"2026-09-05T19:04:29Z","last_message_preview":"😂","unread_count":0,"status":"open"},{"id":"1776369963689351","account_id":"6a974dc277555aae01b793f6","contact_name":"aldi.arguello","contact_handle":"aldi.arguello","platform":"instagram","last_message_at":"2026-08-21T21:24:33Z","last_message_preview":"No tienen elástico ya","unread_count":0,"status":"open"},{"id":"2025005624837584","account_id":"6a974dc277555aae01b793f6","contact_name":"arruaandres","contact_handle":"arruaandres","platform":"instagram","last_message_at":"2026-08-10T04:01:51Z","last_message_preview":"Hola! Este es un mensaje automático...","unread_count":0,"status":"open"},{"id":"1138290355190118","account_id":"6a974dc277555aae01b793f6","contact_name":"lara_coorem","contact_handle":"lara_coorem","platform":"instagram","last_message_at":"2026-07-20T17:25:28Z","last_message_preview":"[Attachment]","unread_count":0,"status":"open"},{"id":"1103532682361294","account_id":"6a974dc277555aae01b793f6","contact_name":"yax.media","contact_handle":"yax.media","platform":"instagram","last_message_at":"2026-06-22T10:59:58Z","last_message_preview":"Holaa, todo bien? te llegó mi mensaje?","unread_count":0,"status":"open"},{"id":"2245085139605667","account_id":"6a974dc277555aae01b793f6","contact_name":"kariicooreman","contact_handle":"kariicooreman","platform":"instagram","last_message_at":"2026-06-20T19:25:21Z","last_message_preview":"[Attachment]","unread_count":0,"status":"open"},{"id":"1086848397113469","account_id":"6a974dc277555aae01b793f6","contact_name":"daniloarbo","contact_handle":"daniloarbo","platform":"instagram","last_message_at":"2026-04-29T21:16:57Z","last_message_preview":"[Attachment]","unread_count":0,"status":"open"},{"id":"1107325608574434","account_id":"6a974dc277555aae01b793f6","contact_name":"helmutscheibengraf","contact_handle":"helmutscheibengraf","platform":"instagram","last_message_at":"2026-04-29T21:16:56Z","last_message_preview":"[Attachment]","unread_count":0,"status":"open"},{"id":"1997720084520119","account_id":"6a974dc277555aae01b793f6","contact_name":"maxigordillo1905","contact_handle":"maxigordillo1905","platform":"instagram","last_message_at":"2025-10-18T16:08:22Z","last_message_preview":"[Attachment]","unread_count":0,"status":"open"},{"id":"2370888470323276","account_id":"6a974dc277555aae01b793f6","contact_name":"nato_jaime17","contact_handle":"nato_jaime17","platform":"instagram","last_message_at":"2025-08-31T18:22:24Z","last_message_preview":"Agendame putito","unread_count":0,"status":"open"},{"id":"1617865036725059","account_id":"6a974dc277555aae01b793f6","contact_name":"maxii.barros","contact_handle":"maxii.barros","platform":"instagram","last_message_at":"2025-08-04T17:14:44Z","last_message_preview":"[Attachment]","unread_count":0,"status":"open"},{"id":"2069522063667185","account_id":"6a974dc277555aae01b793f6","contact_name":"marisol_gallo_andaluz","contact_handle":"marisol_gallo_andaluz","platform":"instagram","last_message_at":"2024-11-16T18:53:02Z","last_message_preview":"[Attachment]","unread_count":0,"status":"open"}],
    zernio_messages: [{"id":"m-real-1","conversation_id":"2370888470323276","direction":"in","body":"Esas fotos las tengo en video jajajajaa","attachment":null,"status":"received","occurred_at":"2025-08-31T18:22:07Z"},{"id":"m-real-2","conversation_id":"2370888470323276","direction":"in","body":"3513224181","attachment":null,"status":"received","occurred_at":"2025-08-31T18:22:17Z"},{"id":"m-real-3","conversation_id":"2370888470323276","direction":"in","body":"Agendame putito","attachment":null,"status":"received","occurred_at":"2025-08-31T18:22:24Z"},{"id":"m-real-4","conversation_id":"1776369963689351","direction":"out","body":"Una tanga me hace falta 🤭","attachment":null,"status":"delivered","occurred_at":"2026-08-21T18:24:29Z"},{"id":"m-real-5","conversation_id":"1776369963689351","direction":"in","body":"No tienen elástico ya","attachment":null,"status":"delivered","occurred_at":"2026-08-21T21:24:33Z"},{"id":"m-real-6","conversation_id":"4461450247458468","direction":"in","body":"","attachment":{"url":"https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=18134851132655931","type":"share","originalType":"story_mention"},"status":"received","occurred_at":"2026-09-25T19:18:00Z"},{"id":"e028791f-198f-47be-92c5-9436422b812c","conversation_id":"1160417593151222","direction":"in","body":"","attachment":{"type":"template","payload":{"generic":{"elements":[{"title":"Eres asesor inmobiliario?\n\nSi lo eres o te interesa serlo has click aqui abajo, que tengo una sorpresa para ti 👇","buttons":[{"type":"postback","title":"¡Sí, mándamela!","payload":"ACT::a66298f0d95c09b33b11bfdaf8107d4f"}]}]}}},"status":"received","occurred_at":"2026-11-29T15:26:15Z"}],
    properties: [], owners: [], owner_tasks: [], lead_tasks: [], visits: [], tasaciones: []
  }, window.__HARNESS_LOG, { mutate: true });
  // 55 mensajes extra para nato_jaime17 → fuerza la paginación (CHAT_PAGE_SIZE=50).
  (function () {
    var store = window.__FAKE_PG.store();
    for (var i = 1; i <= 55; i++) {
      store.zernio_messages.push({
        id: 'gen-' + i, conversation_id: '2370888470323276',
        direction: i % 2 ? 'in' : 'out', body: 'Mensaje histórico ' + i,
        attachment: null, status: 'received',
        occurred_at: new Date(Date.UTC(2025, 7, 31, 18, 0, 0) + i * 60000).toISOString()
      });
    }
    // Una imagen VÁLIDA (png 1x1 en data URL) para probar render + lightbox.
    store.zernio_messages.push({
      id: 'img-valida', conversation_id: '4461450247458468', direction: 'in',
      body: 'Mirá esta foto',
      attachment: { type: 'image', url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' },
      status: 'received', occurred_at: '2026-09-25T19:20:00Z'
    });
    // Un link a una ficha propia para probar linkify + preview.
    store.zernio_messages.push({
      id: 'msg-ficha', conversation_id: '1160417593151222', direction: 'in',
      body: 'Te paso la ficha: https://bienenhaus.com.ar/fichas/DA-P0011.html',
      attachment: null, status: 'received', occurred_at: '2026-11-29T15:30:00Z'
    });
    // Avatar para Santiago (probar el render de la foto).
    store.zernio_conversations[0].contact_avatar = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    // Una propiedad para el preview de la ficha.
    store.properties = [{ id: 'p1', property_code: 'DA-P0011', title: 'Terreno El Cedrón', price_usd: 8500, price_currency: 'USD', image_urls: ['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='] }];
  })();

  client.auth.getSession = function () {
    return Promise.resolve({ data: { session: { user: { id: UID, email: 'dueno@test.com' }, access_token: 'fake-jwt' }, error: null } });
  };
  client.auth.signOut = function () { return Promise.resolve({ error: null }); };
  window.supabaseClient = client;
  if (window.supabase) window.supabase.createClient = function () { return client; };
  window.__CHAT_FAKE_READY = true;
})();
