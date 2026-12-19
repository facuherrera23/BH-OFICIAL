// Guard de la AUDITORÍA GLOBAL del 19/12/2026 (todos los fixes de la ronda).
//
// Mata la regresión de cada hallazgo corregido:
//   M1 — Supervisión: las 6 stats van por RPC de agregación server-side
//        (bh_sup_*), nunca por select crudo de audit_log con .limit().
//   M2 — Diálogos nativos confirm()/prompt() como PRIMARIO prohibidos en los
//        8 módulos del panel (excepciones documentadas: fallbacks de clipboard
//        y la rama guard muerta de agenda).
//   M3 — XSS del modal "Asignar broker": full_name SIEMPRE con esc().
//   L2 — Dashboard (vencimientos de alquiler): cod/dir con esc().
//   B3 — tick-icon del chat con esc(m.status).
//   B1/B4 — los catches convertidos conservan su trazo (nada de catch mudo).
//   L1 — los exports/dedup/backup paginan con .range() (PostgREST capa a
//        1000: un .limit() grande era truncación silenciosa).
//   N1/N2 — el trío ML legacy (ml-api/ml-auth/ml-callback) NO vuelve al repo
//        ni a las listas del CI.
//   I2 — el TODO obsoleto de ml-import-listings (tabla locations fantasma)
//        no revive.
//
// Guard estático: lee el repo, NO toca la BD ni la red.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/* Quita comentarios de bloque y de línea para no tripear el sweep con los
   comentarios documentales que mencionan confirm(). */
function stripComments(src) {
  let out = src.replace(/\/\*[\s\S]*?\*\//g, ' ');
  out = out.split('\n').map((l) => (/^\s*\/\//.test(l) ? '' : l)).join('\n');
  return out;
}

test.describe('Auditoría global 19/12/2026 — guards de los fixes', () => {

  // ─────────────────────────── M1: Supervisión sin truncación ───────────────
  test('M1: admin-supervision.js usa las 6 RPCs bh_sup_* y no select crudo de audit_log en las stats', () => {
    const src = read('assets/js/admin-supervision.js');
    for (const rpc of [
      'bh_sup_today_stats', 'bh_sup_last_activity', 'bh_sup_user_summary',
      'bh_sup_week_comparison', 'bh_sup_top_entities', 'bh_sup_user_7day',
    ]) {
      expect(src.includes("rpc('" + rpc + "'"), `admin-supervision.js debe llamar a la RPC ${rpc}`).toBe(true);
    }
    // Las 6 funciones convertidas ya NO leen audit_log directamente:
    // ningún .from('audit_log') con .limit() de stats sobrevive (los feed
    // paginados con .range() del panel siguen siendo legítimos).
    const code = stripComments(src);
    const badStats = /from\('audit_log'\)[^;]*\.limit\((1000|2000|3000)\)/.test(code);
    expect(badStats, 'select crudo de audit_log con .limit() de stats — volver a M1').toBe(false);
    // computeActiveMs quedó muerta (la regla vive en el SQL: active_ms).
    expect(/function computeActiveMs/.test(code), 'computeActiveMs debe seguir eliminada (muerta)').toBe(false);
  });

  test('M1: las 3 migraciones de las RPCs tienen search_path fijo, gate y permisos', () => {
    for (const f of [
      '20261219000003_supervision_stats_rpcs.sql',
      '20261219000004_supervision_stats_rpcs_fix.sql',
      '20261219000005_supervision_last_activity_fix.sql',
    ]) {
      const sql = read(path.join('supabase', 'migrations', f));
      expect(sql.includes("SET search_path = ''"), f + ' debe fijar search_path').toBe(true);
      expect(sql.includes('is_super_admin(auth.uid())'), f + ' debe gatear con is_super_admin').toBe(true);
      expect(sql.includes('SECURITY DEFINER'), f + ' debe ser SECURITY DEFINER').toBe(true);
      if (f.endsWith('000003_supervision_stats_rpcs.sql')) {
        for (const role of ['PUBLIC', 'anon']) {
          expect(sql.includes('FROM PUBLIC, ' + role) || sql.includes('FROM ' + role), f + ' debe revocar ' + role).toBe(true);
        }
        expect(sql.includes('TO authenticated'), f + ' debe granting a authenticated').toBe(true);
      }
    }
  });

  // ─────────────────────────── M2: diálogos nativos ─────────────────────────
  /* Excepciones legítimas (documentadas en la auditoría): fallbacks de
     clipboard (prompt pre-cargado para copiar a mano cuando el portapapeles
     falla) y la rama guard MUELTA de agenda (`window.showConfirmDialog` está
     siempre expuesto, la ternera nunca cae al nativo). */
  const M2_EXCEPTIONS = [
    { file: 'assets/js/admin-agenda.js', snippet: "Copiá la dirección" },
    { file: 'assets/js/admin-agenda.js', snippet: 'Copiá la URL' },
    { file: 'assets/js/admin-agenda.js', snippet: 'Pasar el lead a Negociación' },
    { file: 'assets/js/admin-agentes.js', snippet: 'Copiá la URL' },
  ];

  test('M2: cero confirm()/prompt() nativos como primario en los 8 módulos del panel', () => {
    const files = [
      'assets/js/admin-tasaciones.js', 'assets/js/admin-propietarios.js',
      'assets/js/admin-agenda.js', 'assets/js/admin-cms.js',
      'assets/js/admin-portales.js', 'assets/js/admin-crm-tasks.js',
      'assets/js/admin-agentes.js', 'assets/js/admin-app.js',
    ];
    const violaciones = [];
    for (const rel of files) {
      const code = stripComments(read(rel));
      code.split('\n').forEach((l, i) => {
        // nativo: confirm(/prompt( sin punto delante (window.confirm queda afuera)
        const m = l.match(/(^|[^.\w])(confirm|prompt)\s*\(/);
        if (!m) return;
        if (/showConfirmDialog|showInputPrompt/.test(l)) return;
        const excepcionada = M2_EXCEPTIONS.some((e) => e.file === rel && l.includes(e.snippet));
        if (!excepcionada) violaciones.push(rel + ':' + (i + 1) + ': ' + l.trim().slice(0, 90));
      });
    }
    expect(violaciones, 'confirm()/prompt() nativo como primario (convención: showConfirmDialog/showInputPrompt del panel):\n' + violaciones.join('\n')).toEqual([]);
  });

  // ─────────────────── M3 + L2 + B3: escapes XSS ────────────────────────────
  test('M3: el modal Asignar broker escapa id y full_name', () => {
    const src = read('assets/js/admin-app.js');
    expect(src.includes('esc(a.full_name)'), 'full_name del broker debe ir con esc()').toBe(true);
    expect(src.includes('value="${esc(a.id)}"'), 'el value del option también').toBe(true);
    expect(src.includes('>${a.full_name}<'), 'la interpolación vieja sin esc() no puede volver').toBe(false);
  });

  test('L2: los vencimientos del dashboard escapan cod y dir', () => {
    const src = read('assets/js/admin-app.js');
    expect(src.includes('${esc(v.cod)} ${esc(v.dir)}')).toBe(true);
  });

  test('B3: el tick-icon del chat escapa el status', () => {
    const src = read('assets/js/admin-app.js');
    expect(src.includes("tick-icon ${esc(m.status || '')}")).toBe(true);
  });

  // ─────────────────── B1/B4: catches con trazo (nada mudo) ─────────────────
  test('B1/B4: los catches convertidos conservan su console trace', () => {
    const sup = read('assets/js/admin-supervision.js');
    expect(sup.includes("console.error('[sup] user summary:'")).toBe(true);
    expect(sup.includes("console.error('[sup] user 7day:'")).toBe(true);
    expect(sup.includes("console.error('[sup] exportUserActivity")).toBe(true);
    const app = read('assets/js/admin-app.js');
    expect(app.includes("logWarn('[chat] match lead↔conversación:'")).toBe(true);
    const agenda = read('assets/js/admin-agenda.js');
    expect(agenda.includes("console.warn('[agenda] marcado no_show")).toBe(true);
    const cont = read('assets/js/admin-contenido.js');
    for (const plat of ['IG', 'FB', 'TT']) {
      expect(cont.includes('[contenido] ' + plat + ': no se pudo marcar failed')).toBe(true);
    }
  });

  // ─────────────────── L1: paginación real donde PostgREST capa ─────────────
  test('L1: los exports y el dedup paginan con .range() (sin .limit() grande)', () => {
    const app = read('assets/js/admin-app.js');
    // exportLeadsCSV / exportPropertiesCSV / exportTasacionesCSV / leadsParaDedup
    const rangeLoops = (app.match(/\.range\(p \* 1000, p \* 1000 \+ 999\)/g) || []).length;
    expect(rangeLoops, 'se esperan 4 loops .range() (3 exports + dedup)').toBeGreaterThanOrEqual(4);
    // (sobre el código SIN comentarios: los documentales citan el literal viejo)
    expect(stripComments(app).includes('.limit(5000)'), 'el .limit(5000) viejo del export no puede volver').toBe(false);
    // caché de búsqueda: las entidades que crecen subieron al cap natural
    const cache = app.slice(app.indexOf('const requests = ['), app.indexOf('const requests = [') + 3200);
    expect(/properties'[\s\S]*?\.limit\(1000\)/.test(cache), 'caché: properties limit 1000').toBe(true);
    expect(/leads'[\s\S]*?\.limit\(1000\)/.test(cache), 'caché: leads limit 1000').toBe(true);
    const cont = read('assets/js/admin-contenido.js');
    expect(cont.includes('.range(p * 1000, p * 1000 + 999)'), 'backup social con .range()').toBe(true);
    expect(/backupSocialPostsJson[\s\S]{0,900}\.limit\(500\)/.test(stripComments(cont)), 'el .limit(500) del backup no puede volver').toBe(false);
  });

  // ─────────────────── N1/N2: trío ML legacy eliminado ──────────────────────
  test('N1/N2: ml-api, ml-auth y ml-callback no existen en el repo ni en las listas del CI', () => {
    for (const fn of ['ml-api', 'ml-auth', 'ml-callback']) {
      // chequea el index.ts (mismo criterio que functionDirs()): un directorio
      // vacío huérfano en Windows no es la función.
      expect(fs.existsSync(path.join(ROOT, 'supabase', 'functions', fn, 'index.ts')), fn + ' no debe volver al repo').toBe(false);
    }
    const yml = read('.github/workflows/deploy.yml');
    const noVerify = (yml.match(/NO_VERIFY=\(([^)]*)\)/) || [, ''])[1];
    for (const fn of ['ml-api', 'ml-auth', 'ml-callback']) {
      expect(noVerify.includes('"' + fn + '"'), fn + ' no debe estar en NO_VERIFY (zombie)').toBe(false);
    }
    const guard = read('tests/functions-deploy.spec.js');
    const mapa = guard.slice(guard.indexOf('CALLED_WITHOUT_JWT'), guard.indexOf('ALLOWED_EXCLUDED'));
    expect(mapa.includes("{ fn: 'ml-callback'"), 'ml-callback no debe volver al mapa de llamadores sin JWT').toBe(false);
  });

  // ─────────────────── I2: TODO obsoleto eliminado ──────────────────────────
  test('I2: el TODO de la tabla locations (fantasma) no revive en ml-import-listings', () => {
    const src = stripComments(read('supabase/functions/ml-import-listings/index.ts'));
    expect(src.includes('TODO: Match with locations table')).toBe(false);
  });
});
