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
    // Pasada 2: el handler de Esc se quita en closePersonV2Modal (cerrar por X
    // o click-fuera no lo dejaba colgado) y doLink deshabilita el botón
    // CLICKEADO (pasado por el listener), no el primero del DOM.
    const close = js.slice(js.indexOf('function closePersonV2Modal'), js.indexOf('function renderPersonV2Modal'));
    expect(close).toContain('removeEventListener(\'keydown\', _persona2KeyHandler)');
    expect(fn).toContain('var doLink = async function (btn, pairStr, status, msg)');
    expect(fn).not.toMatch(/box\.querySelector\('\[data-pv2-vincular\], \[data-pv2-desvincular\], \[data-pv2-descartar\]'\)/);
    // El cambio de vista cierra el overlay de persona
    expect(js).toContain('closePersonV2Modal(); /* el overlay de persona no sobrevive al cambio de vista */');
  });

  test('migración 20261227000002: la ingesta siembra persona por TRIGGER (no rewiréa las 8 funciones)', () => {
    const sql = read('supabase/migrations/20261227000002_idea2_ingesta_persona.sql');
    expect(sql).toContain('CREATE TRIGGER trg_leads_persona_assign');
    expect(sql).toContain('CREATE TRIGGER trg_owners_persona_assign');
    expect(sql).toContain('BEFORE INSERT ON public.leads');
    expect(sql).toContain('BEFORE INSERT ON public.owners');
    // Normalizador espejo del JS: las reglas clave de normalizeArPhone
    expect(sql).toContain("d LIKE '549%'");
    expect(sql).toContain("rest LIKE '15%'");
    expect(sql).toContain('length(d) BETWEEN 8 AND 12');
    // Resolve: definer + search_path + grants (anon fuera)
    expect(sql).toMatch(/FUNCTION public\.personas_resolve\([\s\S]*?SECURITY DEFINER/);
    expect(sql).toMatch(/FUNCTION public\.personas_resolve\([\s\S]*?SET search_path = ''/);
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.personas_resolve(text, text, text, text, text) FROM PUBLIC, anon;');
    // fusionar_leads repunta la persona del duplicado al principal (paso 8.5)
    expect(sql).toContain('8.5) Idea 2');
    expect(sql).toMatch(/UPDATE public\.leads SET persona_id = v_persona WHERE id IN \(p_principal, p_duplicado\);/);
    // Relleno retroactivo conservador: SOLO filas sin persona (no fusiona duplicates viejos)
    expect(sql).toContain('WHERE l.persona_id IS NULL AND l.deleted_at IS NULL');
    expect(sql).toContain('WHERE o.persona_id IS NULL AND o.deleted_at IS NULL');
  });

  test('migración 20261227000003: la resolución de identidad es determinista', () => {
    const sql = read('supabase/migrations/20261227000003_idea2_resolve_determinista.sql');
    // Las 3 ramas de match llevan ORDER BY created_at (el hallazgo de auditoría
    // era el LIMIT 1 sin orden: con el backfill 1:1 puede haber 2 personas con
    // la misma key y el planner elegía al azar)
    const matches = sql.match(/ORDER BY p\.created_at/g) || [];
    expect(matches.length).toBe(3);
    expect(sql).toContain('SECURITY DEFINER');
  });

  test('admin-crm.js: normalizeArPhone conserva las reglas que el SQL espeja', () => {
    const js = read('assets/js/admin-crm.js');
    const fn = js.slice(js.indexOf('function normalizeArPhone('), js.indexOf('function waNumber('));
    expect(fn).toContain("d.indexOf('549') === 0");
    expect(fn).toContain("rest.indexOf('15') === 0");
    expect(fn).toContain('d.length < 8 || d.length > 12');
    // Vectores verificados 12/12 contra bh_norm_phone en producción el 27/12/2026
    // (procedencia: la comparación JS↔SQL corrió fuera de este spec estático)
  });

  test('migración 20261227000004: identidad redonda (preferido, nombre sin tildes, portal)', () => {
    const sql = read('supabase/migrations/20261227000004_idea2_identidad_completa.sql');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.bh_norm_name');
    expect(sql).toContain("'áéíóúüñàèìòùâêîôûçãõ'");
    // G2: el cruce teléfono+nombre compara nombres NORMALIZADOS
    expect(sql).toMatch(/public\.bh_norm_name\(p\.full_name\) = v_name/);
    // G1: el trigger pasa el contacto preferido desde la rama
    expect(sql).toContain('NEW.preferred_contact_method');
    expect(sql).toContain('NEW.preferred_contact);');
    expect(sql).toContain('SET preferred_contact = l.preferred_contact_method');
    expect(sql).toContain('SET preferred_contact = o.preferred_contact');
    // G3: portal_update_identity — definer + search_path + club por token + validaciones
    expect(sql).toMatch(/FUNCTION public\.portal_update_identity\([\s\S]*?SECURITY DEFINER/);
    expect(sql).toMatch(/FUNCTION public\.portal_update_identity\([\s\S]*?SET search_path = ''/);
    expect(sql).toContain("'token_invalido'");
    expect(sql).toContain("'email_invalido'");
    expect(sql).toContain("'dni_invalido'");
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.portal_update_identity(text, text, text, text) TO anon, service_role;');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.portal_update_identity(text, text, text, text) FROM PUBLIC, authenticated;');
    // trazas sin PII: acción + flags
    expect(sql).toContain("'portal_identity_update'");
  });

  test('portal: tarjeta "Mis datos de contacto" enmascara y usa el RPC del club por token', () => {
    const js = read('assets/js/pages/portal-propietario-page.js');
    expect(js).toContain('function renderIdentityCard');
    expect(js).toContain("rpc('portal_update_identity'");
    expect(js).toContain('function maskEmail');
    expect(js).toContain('function maskDni');
    // el link del portal es compartible: los valores actuales NUNCA completos
    expect(js).toContain('maskEmail(o.email)');
    expect(js).toContain('maskDni(o.dni_cuit)');
    expect(js).toContain('(vacío = conservar)');
  });

  test('admin-crm.js: la ficha de persona trae lo del enunciado (busca/presupuesto/notas/tareas/comisiones)', () => {
    const js = read('assets/js/admin-crm.js');
    const fn = js.slice(js.indexOf('async function openPersonV2Modal'), js.indexOf('function closePersonV2Modal'));
    expect(fn).toContain('preferred_zone');
    expect(fn).toContain('budget_usd');
    expect(fn).toContain('lead_tasks');
    const modal = js.slice(js.indexOf('function renderPersonV2Modal'), js.indexOf('/* -- Detector y vínculo'));
    expect(modal).toContain('Busca: ');
    expect(modal).toContain('Presupuesto: U$S ');
    expect(modal).toContain('comisiones: ');
    expect(modal).toContain('commission_sale');
  });

  test('migración 20261227000006: confirmar un vínculo unifica personas (RPC super_admin, idempotente, con traza)', () => {
    const sql = read('supabase/migrations/20261227000006_idea2_merge_on_confirm.sql');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.personas_link_merge');
    expect(sql).toMatch(/FUNCTION public\.personas_link_merge\([\s\S]*?SECURITY DEFINER/);
    expect(sql).toMatch(/FUNCTION public\.personas_link_merge\([\s\S]*?SET search_path = ''/);
    expect(sql).toContain('NOT public.is_super_admin(auth.uid())');
    expect(sql).toContain("'persona_link_merge'");
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.personas_link_merge(uuid, uuid) TO authenticated, service_role;');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.personas_link_merge(uuid, uuid) FROM PUBLIC, anon;');
    // Idempotente: si las ramas ya comparten persona → no-op
    expect(sql).toContain('IF v_lp = v_op THEN');
  });

  test('admin-crm.js: confirmar el vínculo llama al merge y la ficha enmascara lo bancario', () => {
    const js = read('assets/js/admin-crm.js');
    expect(js).toContain("db().rpc('personas_link_merge'");
    expect(js).toContain('bankMask');
    expect(js).toContain('cbu_cvu');
  });

  test('migración 20261228000001: la vista trae lead_id/owner_id para deduplicar la búsqueda', () => {
    const sql = read('supabase/migrations/20261228000001_idea2_busqueda_unica.sql');
    expect(sql).toContain('AS lead_id');
    expect(sql).toContain('AS owner_id');
    expect(sql).toContain('WITH (security_invoker = true)');
    expect(sql).toContain('GRANT SELECT ON public.personas_resumen TO authenticated, service_role;');
  });

  test('búsqueda global: UNA fila por persona (grupo personas + dedup de leads/owners)', () => {
    const js = read('assets/js/admin-app.js');
    expect(js).toContain("from('personas_resumen')");
    expect(js).toContain('personaLeadIds');
    expect(js).toContain('personaOwnerIds');
    expect(js).toMatch(/if \(personaLeadIds\.has\(l\.id\)\) continue;/);
    expect(js).toMatch(/if \(personaOwnerIds\.has\(o\.id\)\) continue;/);
    expect(js).toContain('window.BH_CRM.openPerson(p.id)');
  });

  test('enlaces inversos y estado vacío honesto del modo persona', () => {
    const crm = read('assets/js/admin-crm.js');
    expect(crm).toContain('openPerson: function (id)');
    expect(crm).toContain('crmPersonaBtn');
    expect(crm).toContain('La vista "Personas · Idea 2" es de gestión (super_admin)');
    // Etiquetado simétrico Idea 1 / Idea 2 (pedido del empleador 28/12/2026)
    expect(crm).toContain("'Personas · Idea 2 (registro madre)'");
    expect(crm).toContain("'Personas · Idea 1 (lista unificada)'");
    expect(read('admin.html')).toContain('Personas · Idea 1');
    expect(read('admin.html')).toContain('Personas · Idea 2');
    const prop = read('assets/js/admin-propietarios.js');
    expect(prop).toContain('data-persona-unified');
    expect(prop).toContain('Ver persona unificada');
    const html = read('admin.html');
    expect(html).toContain('data-view="persona"');
    expect(html).not.toMatch(/Persona única · trial/);
  });

  test('migración 20261228000002: identidad sin vacíos + merge manual de personas', () => {
    const sql = read('supabase/migrations/20261228000002_idea2_merge_manual_e_identidad.sql');
    expect(sql).toContain("NULLIF(email, '')");
    expect(sql).toContain('owners_no_empty_email');
    expect(sql).toContain('owners_no_empty_dni');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.personas_merge');
    expect(sql).toMatch(/FUNCTION public\.personas_merge\([\s\S]*?SECURITY DEFINER/);
    expect(sql).toContain('NOT public.is_super_admin(auth.uid())');
    expect(sql).toContain("'persona_merge'");
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.personas_merge(uuid, uuid) TO authenticated, service_role;');
  });

  test('KPI identidad incompleta + merge manual en la UI', () => {
    const js = read('assets/js/admin-crm.js');
    expect(js).toContain('_ownerIdentityFilter');
    expect(js).toContain("crmKpiProp: 'identidad'");
    expect(js).toContain("q0.or('email.is.null,dni_cuit.is.null')");
    expect(js).toContain('openPersonMergeModal');
    expect(js).toContain("rpc('personas_merge'");
    const prop = read('assets/js/admin-propietarios.js');
    expect(prop).toContain('validated.email || null');
    expect(prop).toContain('validated.dni_cuit || null');
  });

  test('migración 20261227000002: los triggers de ingesta siembran persona en ambas ramas', () => {
    const sql = read('supabase/migrations/20261227000002_idea2_ingesta_persona.sql');
    expect(sql).toContain('CREATE TRIGGER trg_leads_persona_assign');
    expect(sql).toContain('CREATE TRIGGER trg_owners_persona_assign');
    expect(sql).toContain('BEFORE INSERT ON public.leads');
    expect(sql).toContain('BEFORE INSERT ON public.owners');
    expect(sql).toContain('personas_assign_on_insert');
  });

  test('la caché de búsqueda global se invalida tras merge/vínculo/fusión', () => {
    const js = read('assets/js/admin-crm.js');
    expect(js).toContain('function bhInvalidateSearchCache()');
    /* El slice de runMergeSearch termina en el PRÓXIMO header de función
       (closePersonMergeModal se define ANTES, no después). */
    const mStart = js.indexOf('async function runMergeSearch');
    const cand = [js.indexOf('\nfunction ', mStart), js.indexOf('\nasync function ', mStart)].filter((i) => i > mStart);
    const merge = js.slice(mStart, cand.length ? Math.min.apply(null, cand) : js.length);
    expect(merge).toContain('bhInvalidateSearchCache();');
    const link = js.slice(js.indexOf('async function _setPersonaLink'), js.indexOf('/* Alta manual del lead'));
    expect(link).toContain('bhInvalidateSearchCache();');
    const fusion = js.slice(js.indexOf("rpc('fusionar_leads'"), js.indexOf("toast('Leads fusionados"));
    expect(fusion).toContain('bhInvalidateSearchCache();');
  });

  test('migración 20261228000003: la vista sin huérfanas + la fusión absorbe la persona', () => {
    const sql = read('supabase/migrations/20261228000003_idea2_huerfanas_y_fusion_absorbe.sql');
    // La vista exige al menos UNA rama viva (sin personas de 0/0 en lista/búsqueda)
    expect(sql).toContain('EXISTS (SELECT 1 FROM public.leads l WHERE l.persona_id = p.id AND l.deleted_at IS NULL)');
    expect(sql).toContain('EXISTS (SELECT 1 FROM public.owners o WHERE o.persona_id = p.id AND o.deleted_at IS NULL)');
    // La fusión soft-deleta la persona absorbida y lo traza (reversible)
    expect(sql).toContain('v_absorbida');
    expect(sql).toContain("'persona_absorbida'");
    expect(sql).toContain('UPDATE public.personas SET deleted_at = now() WHERE id = v_absorbida;');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.fusionar_leads');
    expect(sql).toContain('IS DISTINCT FROM v_persona');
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