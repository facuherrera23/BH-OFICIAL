// Guard del corte del eco ML y de la convergencia del sync (09/12/2026).
//
// La clase de bug: el sync empujaba un PUT a Mercado Libre cada 5 minutos por
// propiedad; ML respondía con una notificación 'items'; el webhook la
// reencolaba como un update; el sync volvía a empujar... El loop se
// autoalimentaba (2.880 PUTs/día, ~60k requests/día al API Gateway = el 80 %
// de la ingesta de logs) y dejaba la cola con 14k jobs.
// Además, al cortar el eco la cola queda vacía → el estado real de cada
// publicación tiene que verificarse contra ML (si no, el badge miente).
//
// Guards estáticos: el comportamiento en producción se verifica mirando
// ml_webhook_events / ml_sync_queue / captura_heartbeats en vivo.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const webhook = read('supabase/functions/ml-webhook/index.ts');
const sync = read('supabase/functions/ml-sync/index.ts');
const publish = read('supabase/functions/ml-publish/index.ts');
const migracion = read('supabase/migrations/20261209000005_ml_sync_convergencia.sql');
const alarmaPro = read('supabase/migrations/20261209000006_db_size_alarm_pro.sql');

test.describe('Eco ML cortado + sync convergente', () => {
  test('el webhook reconoce el eco de nuestro propio push y NO lo reencola', () => {
    expect(webhook).toContain('esEcoDeNuestroPush');
    expect(webhook).toContain('last_push_at');
    expect(webhook).toContain('ECO_PUSH_WINDOW_MS');
    // La notificación que llega dentro de la ventana del último push se
    // corta ANTES del ml_enqueue (si no, el loop se perpetúa).
    const eco = webhook.indexOf('esEcoDeNuestroPush(meta?.last_push_at, payload)');
    const enqueue = webhook.indexOf("supabase.rpc('ml_enqueue'", webhook.indexOf('async function handleItems'));
    expect(eco).toBeGreaterThan(-1);
    expect(enqueue).toBeGreaterThan(-1);
    expect(eco).toBeLessThan(enqueue);
  });

  test('el evento se registra con UN upsert (no SELECT+INSERT+UPDATE)', () => {
    // El camino viejo hacía 3 requests al gateway por evento.
    const fn = webhook.slice(webhook.indexOf('async function logWebhookEvent'));
    const cuerpo = fn.slice(0, fn.indexOf('\n}'));
    expect(cuerpo).toContain(".upsert(row, { onConflict: 'user_id,resource,topic,sent_at' })");
    expect(cuerpo).not.toContain(".select('id')");
    expect(cuerpo).not.toContain('.insert(row)');
  });

  test('ml-sync consulta el estado REAL de ML antes de decidir si empuja', () => {
    const update = sync.slice(sync.indexOf("if (operation === 'update')"));
    const get = update.indexOf('mlGetItem');
    const put = update.indexOf('mlUpdateItemValidated');
    expect(get).toBeGreaterThan(-1);
    expect(put).toBeGreaterThan(-1);
    expect(get).toBeLessThan(put); // el GET va ANTES del PUT
    expect(update).toContain('necesitaPush');
    expect(update).toContain("skipped: 'no_changes'");
  });

  test('ml-sync marca el push antes de llamar a ML (señal del eco)', () => {
    const update = sync.slice(sync.indexOf("if (operation === 'update')"));
    const marca = update.indexOf('last_push_at');
    const put = update.indexOf('mlUpdateItemValidated');
    expect(marca).toBeGreaterThan(-1);
    expect(marca).toBeLessThan(put);
    // ml-publish (el botón del panel) también marca su push.
    expect(publish).toContain('markLastPush');
    expect(publish).toContain('last_push_at');
  });

  test('la columna last_push_at y el barrido de estado están en la migración', () => {
    expect(migracion).toContain('ADD COLUMN IF NOT EXISTS last_push_at timestamptz');
    expect(migracion).toContain('ml-status-refresh-30min');
    expect(migracion).toContain('"action":"refresh"');
    // El cron usa el secreto en runtime (current_setting devuelve NULL aquí).
    expect(migracion).toContain('vault.decrypted_secrets');
    const codigo = migracion.replace(/--.*$/gm, ''); // los comentarios no son código
    expect(codigo).not.toContain('current_setting(');
  });

  test('el barrido de estado verifica contra ML y NO toca la señal del eco', () => {
    const refresh = sync.slice(
      sync.indexOf('async function refreshPublicaciones'),
      sync.indexOf('// Main Handler'),
    );
    expect(refresh).toContain('ml_status:');
    expect(refresh).toContain('ml_enqueue');
    // El barrido refresca el estado real y DEVUELVE las tres señales del
    // sync tal cual: las lee y las reescribe sin cambiarlas. (Un upsert con
    // missing=default las pisaría con NULL si no se las devolviera.)
    expect(refresh).toContain('last_sync_at: previo?.last_sync_at ?? null');
    expect(refresh).toContain('last_sync_status: previo?.last_sync_status ?? null');
    expect(refresh).toContain('last_push_at: previo?.last_push_at ?? null');
    expect(sync).toContain("if (body.action === 'refresh')");
  });

  test('ningún upsert de property_ml_meta pisa la marca del push con NULL', () => {
    // ⚠️ `supabase-js` manda `Prefer: missing=default` en los upserts ⇒ las
    // columnas OMITIDAS se pisan con NULL. Un upsert parcial de la marca del
    // push borraría status/price/permalink/last_sync_* (el estado real y la
    // señal de convergencia) ⇒ el badge volvería a mentir y el sync volvería
    // a empujar siempre (el loop).
    const upserts = (src) => {
      const out = [];
      let i = 0;
      while ((i = src.indexOf(".from('property_ml_meta')", i)) !== -1) {
        const rest = src.slice(i, i + 1600);
        const up = rest.indexOf('.upsert(');
        if (up !== -1) {
          // Se ignoran los comentarios: pueden inflar el payload y tapar la
          // línea que se quiere verificar.
          const payload = rest
            .slice(up, up + 1400)
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
          out.push(payload);
        }
        i += 10;
      }
      return out;
    };
    for (const [nombre, src] of [
      ['ml-sync', sync],
      ['ml-publish', publish],
    ]) {
      for (const payload of upserts(src)) {
        // El set literal debe traer la marca; la forma "spread" (`...meta`)
        // se acepta sólo si el objeto meta la incluye (verificado aparte).
        if (payload.includes('...meta')) continue;
        expect(
          payload,
          `${nombre}: hay un upsert de property_ml_meta que omite last_push_at (lo pisaría con NULL)`,
        ).toContain('last_push_at');
      }
    }
    expect(sync).toContain('last_push_at: outcome.lastPushAt ?? null');
    expect(publish).toContain('last_push_at: args.lastPushAt ?? null');
  });

  test('la marca del push se escribe con UPDATE/INSERT, nunca con un upsert parcial', () => {
    // Un upsert parcial de `last_push_at` borraría el estado real de la
    // publicación (status/price/permalink) ⇒ el badge mentiría.
    const fn = (src, nombre) => {
      const i = src.indexOf('async function markLastPush');
      expect(i, `${nombre} no tiene markLastPush`).toBeGreaterThan(-1);
      return src.slice(i, src.indexOf('\n}', i));
    };
    for (const [nombre, src] of [
      ['ml-sync', sync],
      ['ml-publish', publish],
    ]) {
      const cuerpo = fn(src, nombre);
      expect(cuerpo).not.toContain('.upsert(');
      expect(cuerpo).toContain('.update({');
      expect(cuerpo).toContain('.insert({');
    }
  });

  test('la alarma de tamaño de base está calibrada para el plan Pro', () => {
    expect(alarmaPro).toContain('p_warn_mb numeric DEFAULT 5000');
    expect(alarmaPro).toContain('p_crit_mb numeric DEFAULT 6500');
    expect(alarmaPro).toContain("'plan', 'pro'");
    expect(alarmaPro).toContain('limite_disco_mb');
    expect(alarmaPro).not.toContain('límite free: 500 MB');
    expect(alarmaPro).toContain("REVOKE ALL ON FUNCTION public.bh_check_db_size(numeric, numeric)");
    expect(alarmaPro).toContain(
      'GRANT EXECUTE ON FUNCTION public.bh_check_db_size(numeric, numeric) TO service_role;',
    );
  });
});
