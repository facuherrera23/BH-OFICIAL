// ============================================================
// Guards de las correcciones de la auditoría 31/12/2026 (T1/T3/T5/T7/T8)
// ------------------------------------------------------------
// Cada test fija un fix REAL verificado en código (y en T4/T1 el estado
// de producción, chequeado con SQL de solo lectura). Si alguien reintroduce
// el patrón viejo, este spec falla.
//
//   T1: ningún literal de secreto en migraciones/functions (el scrub de
//       20261010000001/2 reemplazó los literales por siembra pgcrypto +
//       lectura runtime). ROTAR el sync_secret sigue pendiente (acción
//       del dueño) — este guard evita que el literal VUELVA al repo.
//   T3: monthly_commission_liquidation — filtro owner NULL, detección de
//       duplicados, errores chequeados, sin rate silencioso, conversión
//       fila por fila, liquidaciones no editables intactas.
//   T5: notify-new-lead — idempotencia por lead (crm_envios), rate-limit
//       fail-open, anti-replay de leads antiguos. Y sigue SIN verify_jwt
//       (el trigger pg_net lo llama sin JWT: ON = 401 silencioso).
//   T7: admin.html no vuelve a listar r.ldngts.com (entrada CSP muerta).
//   T8: las copias de esc() escapan el apóstrofe (o delegan en BHUtils).
// ============================================================
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
/* Código SIN comentarios: los comentarios de los fixes NOMBRAN los patrones
   vetados (`|| 1000`, `.limit(1).maybeSingle()`, `suma || fallback`) y un
   guard que matchee texto crudo se castiga a sí mismo (trampa documentada
   el 13/12 y el 28/12). Solo usar en archivos sin URLs con `//` en strings. */
const readCode = (p) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

test.describe('Auditoría 31/12/2026 — correcciones', () => {

  // ---------- T1: sin literales de secretos en el repo ----------
  test('T1: ningún literal largo de secreto en migraciones ni functions', () => {
    const dirs = ['supabase/migrations', 'supabase/functions'];
    const offenders = [];
    const patterns = [
      /x-sync-secret['"]?\s*[:=,]\s*['"][A-Za-z0-9_\-]{24,}['"]/g,
      /"secret"\s*:\s*"[A-Za-z0-9_\-]{24,}"/g,
      /'secret'\s*,\s*'[A-Za-z0-9_\-]{24,}'/g,
    ];
    function walk(dir) {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!/\.(sql|ts)$/.test(e.name)) continue;
        const s = fs.readFileSync(path.join(ROOT, p), 'utf8');
        for (const re of patterns) {
          const m = s.match(re);
          if (m) offenders.push(p + ': ' + m[0].slice(0, 24) + '…');
        }
      }
    }
    dirs.forEach(walk);
    expect(offenders, 'literal de secreto en el repo:\n' + offenders.join('\n')).toEqual([]);
  });

  test('T1: la migración de zernio-sync siembra aleatorio y el cron lee en runtime', () => {
    const m = read('supabase/migrations/20261010000001_zernio_sync_cron.sql');
    expect(m).toContain('encode(extensions.gen_random_bytes(32)');
    expect(m).toContain('ON CONFLICT (key) DO NOTHING');
    // El original hacía DO UPDATE, que PISABA el secret en cada re-ejecución
    expect(m).not.toContain('DO UPDATE SET value = EXCLUDED.value');
    expect(m).toContain("SELECT value->>'secret' FROM public.zernio_config WHERE key = 'sync_secret'");
  });

  // ---------- T3: liquidación mensual ----------
  test('T3: la liquidación filtra owner NULL y detecta duplicados', () => {
    const f = readCode('supabase/functions/monthly_commission_liquidation/index.ts');
    // Espejo del tratamiento de broker_id: owner NULL se filtra con .is()
    expect(f).toContain('q.is("owner_id", null)');
    // Duplicados: se rehúsa elegir al azar (.limit(1).maybeSingle() viejo).
    // Regex con \s* porque el archivo es CRLF (un \n literal no matcheaba).
    expect(f).toContain('liquidaciones duplicadas');
    expect(f).not.toMatch(/\.limit\(1\)\s*\.maybeSingle\(\)/);
    expect(f).toContain('.limit(2)');
  });

  test('T3: todos los errores se chequean y no hay rate silencioso', () => {
    /* Sin comentarios: el comentario del fix NOMBRA el patrón vetado
       (`|| 1000`) y un guard que matchee texto crudo lo castiga a él
       (trampa documentada el 13/12 y el 28/12). El archivo no tiene URLs
       con `//`, así que el strip es seguro acá. */
    const f = readCode('supabase/functions/monthly_commission_liquidation/index.ts');
    for (const chk of ['if (settingsErr) throw', 'if (existingErr) throw',
      'if (updateErr) throw', 'if (insertErr) throw', 'if (deleteErr) throw', 'if (linkErr) throw']) {
      expect(f, 'falta chequeo: ' + chk).toContain(chk);
    }
    // El fallback `|| 1000` inventaba una cotización falsa
    expect(f).not.toContain('|| 1000');
    expect(f).toContain('preferences.usd_rate');
  });

  test('T3: conversión fila por fila y liquidaciones no editables intactas', () => {
    const f = readCode('supabase/functions/monthly_commission_liquidation/index.ts');
    // El `suma || fallback` todo-o-nada subcontaba filas mixtas ARS/USD
    expect(f).not.toMatch(/reduce\(\(sum: number, c: any\) => sum \+ \(c\.commission_amount_ars \|\| 0\)/);
    // Conversión por fila con helper que CONSERVA negativos (ajustes/devoluciones)
    expect(f).toContain('const nz =');
    expect(f).toContain('ars !== 0 ? ars :');
    // Estados no editables (pagada/desconocidos) NO se pisan ni se borran
    expect(f).toContain('["borrador", "confirmada"].includes(row.status)');
    expect(f).toContain('.neq("status", "pagada")');
    expect(f).toContain('liquidacion_no_editable');
  });

  // ---------- T5: notify-new-lead ----------
  test('T5: idempotencia por lead + anti-replay + rate-limit fail-open', () => {
    const f = read('supabase/functions/notify-new-lead/index.ts');
    // Un envío exitoso por lead (crm_envios origen+lead_id estado='enviado')
    expect(f).toContain(".eq('origen', 'notify_new_lead')");
    expect(f).toContain(".eq('estado', 'enviado')");
    expect(f).toContain('ya_notificado');
    // Leads antiguos: replay rechazado (umbral 30 días)
    expect(f).toContain('MAX_LEAD_AGE_MS');
    expect(f).toContain('lead_antiguo');
    // Rate-limit por IP con fail-open (perder el aviso es peor que un duplicado)
    expect(f).toContain("checkRateLimit('notify-new-lead', clientIp, true)");
  });

  test('T5: el módulo compartido tiene failOpen y la config de notify-new-lead', () => {
    const rl = read('supabase/functions/_shared/rate-limit.ts');
    expect(rl).toContain('failOpen = false');
    expect(rl).toContain('if (failOpen) return { allowed: true, remaining: -1 };');
    expect(rl).toContain("'notify-new-lead': { requests: 10, windowMs: 60_000 }");
    // Default intacto: los llamadores existentes siguen fail-closed
    expect(rl).toContain('// FAIL-CLOSED: ante error de DB denegamos');
  });

  test('T5: notify-new-lead SIGUE en NO_VERIFY (el trigger pg_net no manda JWT)', () => {
    // Activar verify_jwt = 401 silencioso = los emails de lead nuevo mueren
    // (incidente documentado 2026-11-11). tests/functions-deploy.spec.js
    // valida la lista completa; este test la fija para esta función.
    const yml = read('.github/workflows/deploy.yml');
    const noVerify = yml.match(/NO_VERIFY=\(([\s\S]*?)\)/)[1];
    expect(noVerify).toContain('"notify-new-lead"');
  });

  // ---------- T7: CSP del panel ----------
  test('T7: r.ldngts.com ya no está en la CSP de admin.html (entrada muerta)', () => {
    const html = read('admin.html');
    expect(html).not.toContain('ldngts');
  });

  // ---------- T9: PII de terceros en docs versionados ----------
  test('T9: ningún email personal ni teléfono neto en docs versionados', () => {
    /* Solo archivos VERSIONADOS (git ls-files): docs/backups/ y los borradores
       untracked son locales (gitignore) y no viajan al repo. Allowlist: emails
       de la empresa y casillas departamentales de vendors públicos (la
       integracion@ar.quintoandar.com de la doc de RELA es contacto B2B
       publicado por el propio vendor — no es PII de clientes). */
    const { execFileSync } = require('child_process');
    const files = execFileSync('git', ['ls-files', 'docs'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n').map((s) => s.trim()).filter((f) => /\.(md|sql|json|txt)$/i.test(f));
    expect(files.length, 'git ls-files docs no devolvió archivos').toBeGreaterThan(10);

    const ALLOWED = /bienenhaus|osissdev|danilo\.arbo|hfacundo|navent|quintoandar|mercadolibre|zonaprop|roomix|noreply@|no-reply@|example\.com/i;
    const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
    /* Teléfonos estrictos: 10 dígitos netos con prefijo argentino válido, o
       internacional (54 + 10). Límites de dígitos: fechas (8), IDs de
       migración (14), rangos de línea (4) y timestamps NO matchean
       (verificado en la inspección estructural del 31/12). */
    const PHONE_RE = /(?<!\d)(?:(?:\+|00)54[\s.-]?9[\s.-]?)?(?:11|2\d|3\d)(?:[\s.-]?\d{2,4}){2,3}(?!\d)/g;
    const PHONE_INTL_RE = /(?<!\d)(?:\+?54)(?:[\s.-]?)?(?:11|2\d|3\d)(?:[\s.-]?\d{2,4}){2,4}(?!\d)/g;

    const offenders = [];
    for (const f of files) {
      const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
      for (const m of s.match(EMAIL_RE) || []) {
        if (!ALLOWED.test(m)) offenders.push(f + ': email ' + m.split('@')[0].slice(0, 2) + '***@' + m.split('@')[1]);
      }
      for (const m of s.match(PHONE_RE) || []) {
        const d = m.replace(/\D/g, '');
        if (d.length === 10) offenders.push(f + ': teléfono ' + d.slice(0, 2) + '******' + d.slice(-2));
      }
      for (const m of s.match(PHONE_INTL_RE) || []) {
        const d = m.replace(/\D/g, '').replace(/^54/, '');
        if (d.length === 10) offenders.push(f + ': teléfono intl ' + d.slice(0, 2) + '******' + d.slice(-2));
      }
    }
    expect(offenders, 'PII de terceros en docs versionados (anonimizar):\n' + offenders.join('\n')).toEqual([]);
  });

  // ---------- T4: migración RLS de dinero (APLICADA el 31/12/2026) ----------
  test('T4: la migración de hardening existe, está marcada APLICADA y no contiene el patrón permisivo', () => {
    const f = 'supabase/migrations/20261231000001_rls_hardening_money_tables.sql';
    expect(fs.existsSync(path.join(ROOT, f)), 'falta la migración T4').toBe(true);
    const s = read(f);
    expect(s).toContain('APLICADA el 31/12/2026');
    // Versión registrada en supabase_migrations.schema_migrations al aplicarla
    expect(s).toContain('20261231100104');
    /* Sin comentarios SQL (`--`): el bloque de REVERSIÓN comentado
       nombra el patrón permisivo a propósito (es la reversión documentada)
       y el guard no debe castigarse a sí mismo — misma trampa que los
       comentarios de T3. El código SQL real (sin comentarios) no debe
       contener el patrón. */
    const code = s.replace(/--[^\n]*/g, '');
    expect(code).not.toMatch(/USING \(true\) WITH CHECK \(true\)/);
    // DROP de las 10 políticas permisivas de producción (31/12/2026)
    for (const pol of ['"commissions_auth"', '"commission_liquidations_auth"', '"commission_payments_auth"',
      'owner_notifications_select', 'owner_notifications_insert', '"document_requirements_auth"',
      '"owner_tasks_auth"', '"owner_timeline_entries_auth"', 'property_documents_admin_all',
      'property_documents_auth_all']) {
      expect(s, 'falta DROP de ' + pol).toContain(pol);
    }
    // owner_portal_tokens NO se toca (ya está corregida desde septiembre)
    expect(s).not.toContain('owner_portal_tokens_staff_all ON');
  });

  // ---------- T8: escapes HTML ----------
  test('T8: las 8 copias de esc() escapan el apóstrofe o delegan en BHUtils', () => {
    const files = [
      'assets/js/admin-app.js',
      'assets/js/admin-crm-tasks.js',
      'assets/js/admin-crm.js',
      'assets/js/admin-supervision.js',
      'assets/js/alquileres-core.js',
      'assets/js/social-inbox.js',
      'assets/js/utils.js',
      'assets/js/yt-seo-score.js',
    ];
    for (const f of files) {
      const s = read(f);
      // Cada copia debe escapar el apóstrofe directamente o delegar en la canónica BHUtils
      const delega = s.includes('BHUtils.esc');
      const escapaApostrofe = s.includes("&#39;");
      expect(delega || escapaApostrofe,
        f + ': esc() ni delega en BHUtils ni escapa el apóstrofe').toBe(true);
    }
  });

  test('T8: admin-supervision delega en BHUtils con fallback completo', () => {
    const s = read('assets/js/admin-supervision.js');
    expect(s).toContain('window.BHUtils');
    const m = s.match(/function esc\(s\) \{[\s\S]*?\n  \}/);
    expect(m, 'no se encontró la definición de esc()').toBeTruthy();
    expect(m[0]).toContain("&#39;");
  });
});
