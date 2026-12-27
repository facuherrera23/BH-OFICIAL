// ============================================================
// Guards del trial Idea 2 (27/12/2026) — registro madre por persona
// ------------------------------------------------------------
// La Idea 2 (Opción B del análisis del 14/12: tabla `personas` + FK nullable
// `persona_id` en leads/owners) convive EN PARALELO con la Idea 1 para que el
// empleador decida cuál se queda. Estos guards protegen las reglas que hacen
// segura la convivencia:
//   · la migración es ADITIVA y reversible (nada de DROP/DELETE/TRUNCATE);
//   · la RLS de `personas` es sólo super_admin (el trial no expone identidades
//     a brokers) y la vista es security_invoker (patrón obligatorio de la Idea 1);
//   · el backfill es idempotente (NOT EXISTS) y no fusiona cruces solo;
//   · el modo 'persona' del CRM tiene sus guards de modo, búsqueda C1, KPI
//     neutros y dispatch del realtime; el loader de la vista NO escribe nunca;
//   · el vínculo de persona reusa persona_links con confirmación humana (nunca
//     automático y nunca confirm() nativo como primario — patrón M2);
//   · el prerrequisito de captura (email + DNI obligatorios en el form de
//     propietario) sigue en su lugar.
// ============================================================
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test.describe('Idea 2 (trial) — registro madre por persona', () => {
  test('migración 20261227000001: aditiva, RLS super_admin, vista security_invoker, backfill idempotente', () => {
    const sql = read('supabase/migrations/20261227000001_idea2_personas_maestras.sql');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.personas');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS persona_id uuid REFERENCES public.personas(id)');
    expect(sql).toContain('WITH (security_invoker = true)');
    // RLS conservadora: sólo super_admin (SELECT/INSERT/UPDATE)
    expect(sql.match(/public\.is_super_admin\(\(select auth\.uid\(\)\)\)/g).length).toBeGreaterThanOrEqual(3);
    // Backfill idempotente: NOT EXISTS por origin_ref (puede re-correrse)
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM public.personas p WHERE p.origin_ref');
    // Reversibilidad documentada en el propio archivo
    expect(sql).toContain('DROP VIEW IF EXISTS public.personas_resumen');
    // Nada destructivo: el trial no toca datos de negocio. Se comparan SOLO
    // las instrucciones (el comentario de reversibilidad del propio archivo
    // NOMBRA los DROP del rollback — un guard que escree texto crudo lo castiga).
    const sqlSinComentarios = sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
    expect(sqlSinComentarios).not.toMatch(/DROP TABLE|DROP COLUMN|DELETE FROM|TRUNCATE/i);
  });

  test('admin.html: 4° segmento del switch + captura obligatoria de email/DNI en el form de propietario', () => {
    const html = read('admin.html');
    expect(html).toContain('data-view="persona"');
    const start = html.indexOf('id="ownerForm"');
    expect(start).toBeGreaterThan(0);
    const ownerForm = html.slice(start, start + 8000);
    expect(ownerForm).toMatch(/name="dni_cuit"[^>]*\brequired\b/);
    expect(ownerForm).toMatch(/name="email"[^>]*\brequired\b/);
  });

  test('admin-crm.js: modo persona con guards de modo, búsqueda C1, KPI neutros y dispatch del realtime', () => {
    const js = read('assets/js/admin-crm.js');
    expect(js).toContain("if (_viewMode !== 'persona' || _persona2Busy) return;");
    expect(js).toMatch(/replace\(\/\[%\]\/g, ' '\)\.replace\(\/\[,\(\)\]\/g, ' '\)/);
    expect(js).toContain("if (_viewMode === 'persona') return {};");
    expect(js).toContain("_viewMode === 'persona' ? loadPersonasV2()");
    expect(js).toContain("savedMode === 'persona'");
    // El loader de la vista de sólo lectura nunca escribe
    const loader = js.slice(js.indexOf('async function loadPersonasV2'), js.indexOf('function renderPersonasV2'));
    expect(loader).not.toMatch(/\.insert\(|\.update\(|\.upsert\(|\.delete\(/);
  });

  test('admin-crm.js: el vínculo de persona reusa persona_links con confirmación humana (nunca automático)', () => {
    const js = read('assets/js/admin-crm.js');
    const fn = js.slice(js.indexOf('function renderPersonV2Modal'), js.indexOf('/* -- Detector y vínculo'));
    expect(fn).toContain('_setPersonaLink(');
    // Confirmación del panel como primario; confirm() nativo sólo fallback tras guard (patrón M2)
    expect(fn).toMatch(/typeof window\.__BH\.showConfirmDialog === 'function'/);
    // Los datos van escapados (nombre, notas, códigos)
    expect(fn).toContain('esc(p.full_name');
    expect(fn).toContain('escAttr(l.id)');
    expect(fn).toContain('escAttr(o.id)');
  });

  test('README y AGENTS documentan el trial, su RLS y su reversibilidad', () => {
    const md = read('README.md');
    expect(md).toContain('personas_resumen');
    expect(md).toContain('Idea 2 (trial)');
    expect(md).toMatch(/DROP VIEW personas_resumen/);
    const ag = read('AGENTS.md');
    expect(ag).toContain('Idea 2 (trial 27/12/2026)');
    expect(ag).toContain('idea2-personas.spec.js');
  });
});