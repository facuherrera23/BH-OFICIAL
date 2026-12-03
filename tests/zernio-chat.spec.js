// Chat Redes / Zernio — diagnóstico y auto-curación del sync (03/12/2026).
//
// POR QUÉ: el dueño reportó "cuando entro a ver los mensajes no funciona".
// La auditoría probó que la UI renderiza bien (harness con datos reales) y
// que la RLS/schema están sanos. El problema real era de DATOS: el cron solo
// traía mensajes de conversaciones con actividad NUEVA, así que las
// conversaciones importadas antes quedaban VACÍAS para siempre ("Sin
// mensajes aún"). Además el botón "Sincronizar" devolvía 500 (transitorio:
// el upsert con los datos actuales de Zernio funciona — verificado con el
// modo diagnose).
//
// Guards ESTÁTICOS sobre el código del sync (no tocan la BD ni Zernio).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const SYNC = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', 'zernio-sync', 'index.ts'), 'utf8');

test.describe('Chat Redes — sync Zernio (diagnóstico y auto-curación)', () => {
  test('el cron auto-cura conversaciones VACÍAS aunque no hayan cambiado', () => {
    // Sin esto, una conversación importada sin mensajes quedaba vacía para
    // siempre: el "no funciona" del módulo era de DATOS, no de UI.
    expect(SYNC).toContain('convsConMensajes');
    expect(SYNC).toContain('const vacia = !convsConMensajes.has(conv.id)');
    // La condición NO puede volver a ser solo `if (!changed) continue`.
    expect(SYNC).toContain('if (!changed && !vacia) continue;');
    // Limitada a 3 por corrida (wall clock del plan free).
    expect(SYNC).toContain('backfills >= 3');
  });

  test('modo backfill_messages: trae mensajes de TODAS las conversaciones (dedup)', () => {
    expect(SYNC).toContain("body.action === 'backfill_messages'");
    expect(SYNC).toContain('syncConversationMessages(apiKey, payload)');
    // Tope por corrida para no pasar el wall clock.
    expect(SYNC).toContain('Number(body.limit ?? 25)');
  });

  test('modo diagnose: devuelve la respuesta CRUDA de Zernio + prueba de upsert', () => {
    // Es lo que permitió probar que el 500 del backfill era transitorio (el
    // upsert con los datos actuales de Zernio funciona).
    expect(SYNC).toContain("body.action === 'diagnose'");
    expect(SYNC).toContain('first_conversation_raw');
    expect(SYNC).toContain('upsert_probe');
    expect(SYNC).toContain('updatedTime_tipo');
  });

  test('modo diagnose_messages: devuelve los mensajes crudos de una conversación', () => {
    expect(SYNC).toContain("body.action === 'diagnose_messages'");
    expect(SYNC).toContain('/messages?');
  });

  test('la API key y el secret NUNCA salen del servidor (auth por x-sync-secret)', () => {
    expect(SYNC).toContain("req.headers.get('x-sync-secret')");
    expect(SYNC).toContain("getConfig('sync_secret')");
    // La key se lee de env o de zernio_config server-side.
    expect(SYNC).toContain("Deno.env.get('ZERNIO_API_KEY')");
    expect(SYNC).toContain("getConfig('api_key')");
  });
});
