// ENCUESTAS POR ENCUESTA, NO POR LEAD (29/11/2026).
//
// Caso real: un lead con dos visitas (DA-P0009 y DA-P0007) terminó con UNA
// nota de cierre para las dos, tareas con el token de la otra encuesta y el
// cierre automático marcando como completadas las tareas de ambas. La causa
// estaba en tres `WHERE lead_id = ...` y en el `b.*` de `cierre_de_dia`,
// que tomaba la propiedad del lead en vez de la de cada encuesta.
//
// Los guards son estáticos sobre la migración; la propia migración lleva un
// DO de verificación que falla en voz alta si la definición no quedó como
// se espera (incluido el guard de alcance BH-SCOPE-GUARD).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const sql = read('supabase/migrations/20261128000018_survey_por_encuesta.sql');
const scope = read('supabase/migrations/20261128000017_rpc_scope_guard.sql');
const cierreOriginal = read('supabase/migrations/20261128000013_cierre_de_dia.sql');

const bloque = (nombre) => {
  // Hay DOS copias: la vieja dentro de `$old$` y la nueva dentro de `$new$`.
  // El guard tiene que mirar la que se va a ejecutar.
  const from = sql.lastIndexOf(nombre + ' AS (');
  expect(from, 'bloque ' + nombre).toBeGreaterThan(-1);
  const to = sql.indexOf('  ),', from);
  expect(to, 'cierre del bloque ' + nombre).toBeGreaterThan(from);
  return sql.slice(from, to);
};

test.describe('Encuestas — recordatorios y cierre por encuesta', () => {
  test('la firma y los permisos de survey_pending_reminders no cambian', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.survey_pending_reminders(p_dry_run boolean DEFAULT false)');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.survey_pending_reminders(boolean) FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.survey_pending_reminders(boolean) TO service_role;');
    expect(sql).not.toMatch(/DROP\s+FUNCTION/i);
  });

  test('el contador de recordatorios distingue encuestas por token', () => {
    const fn = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.survey_pending_reminders'), sql.indexOf('REVOKE ALL ON FUNCTION public.survey_pending_reminders'));
    const count = fn.slice(fn.indexOf('SELECT count(*) INTO v_nr'), fn.indexOf('v_edad :='));
    expect(count).toContain("t.title LIKE 'Encuesta sin responder%'");
    expect(count).toContain("t.description LIKE '%token=' || v_token || '%'");
    expect(count).toContain('t.created_at >= r.created_at');
    // La condición vieja (sólo lead + fecha) desaparece: la token va antes de la fecha.
    expect(count).not.toMatch(/lead_id[\s\S]*?created_at >= r\.created_at;\s*\n\s*\n\s*v_edad/);
  });

  test('el cierre de 7 días sólo cierra las tareas de ESA encuesta', () => {
    const fn = sql.slice(sql.indexOf('ELSIF v_nr >= 2'), sql.indexOf('END LOOP;'));
    const update = fn.slice(fn.indexOf('UPDATE public.lead_tasks'), fn.indexOf('SELECT round(avg('));
    expect(update).toContain("description LIKE '%token=' || v_token || '%'");
    expect(update).toContain("status IN ('pendiente', 'en_progreso')");
    // La nota lleva el survey_id y el dedup es por él: dos encuestas => dos notas.
    expect(fn).toContain("' · Encuesta ' || r.survey_id::text");
    expect(fn).toContain("la.description LIKE '%' || r.survey_id::text || '%'");
    expect(fn).not.toContain('la.created_at > r.created_at');
    expect(fn).toContain('Score: ');
  });

  test('cierre_de_dia usa la propiedad de la encuesta, no la del lead', () => {
    const q = bloque('encuestas_q');
    expect(q).toContain('LEFT JOIN public.properties pr ON pr.id = vs.property_id AND pr.deleted_at IS NULL');
    expect(q).toContain('pr.id AS property_id, pr.title AS prop, pr.property_code');
    expect(q).not.toContain('b.*');
    expect(q).toContain("la.description LIKE '%token=' || vs.token::text || '%'");
    expect(q).not.toContain('la.created_at >= vs.created_at');
    expect(q).toContain("vs.created_at < now() - interval '48 hours'");
    expect(q).toContain('b.en_scope');
    // El front necesita estos campos para armar la fila y el botón.
    ['lead_id', 'nombre', 'telefono', 'stage', 'created_at', 'link', 'price_usd', 'price_currency'].forEach((k) => {
      expect(q).toContain(k);
    });
  });

  test('el parche de cierre_de_dia conserva alcance, firma y grants', () => {
    expect(sql).toContain("strpos(v_def, '-- BH-SCOPE-GUARD') = 0");
    expect(sql).toContain("RAISE EXCEPTION 'cierre_de_dia sin guard de alcance: no se parchea'");
    expect(sql).toContain("pg_get_functiondef('public.cierre_de_dia(uuid,boolean)'::regprocedure)::text");
    expect(sql).toContain('EXECUTE v_def;');
    // CREATE OR REPLACE no toca ACL: la migración NO revoke/granta cierre_de_dia
    // (los grants viven en la 20261128000013 y siguen vigentes).
    expect(sql).not.toMatch(/(REVOKE|GRANT)[^\n;]*cierre_de_dia/);
    expect(cierreOriginal).toContain('GRANT EXECUTE ON FUNCTION public.cierre_de_dia(uuid, boolean) TO authenticated, service_role;');
    // El guard de la migración anterior sigue vigente y no se re-escribe a mano.
    expect(scope).toContain('BH-SCOPE-GUARD');
    expect(cierreOriginal).toContain('CREATE OR REPLACE FUNCTION public.cierre_de_dia(');
  });

  test('no hay borrado de datos ni cambio de cron', () => {
    const ejecutable = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    // Sólo las escrituras dentro de las funciones (definiciones), nunca un
    // DELETE/UPDATE suelto sobre visit_surveys/lead_tasks/lead_activities.
    expect(ejecutable).not.toMatch(/^\s*(DELETE|TRUNCATE|DROP)\s+(FROM\s+)?public\./im);
    expect(ejecutable).not.toMatch(/cron\.(unschedule|schedule)/);
    expect(sql).toContain('Cero UPDATE/DELETE sobre datos existentes');
  });

  test('la migración verifica el resultado y falla en voz alta', () => {
    expect(sql).toContain("RAISE EXCEPTION 'Verificacion fallida en cierre_de_dia'");
    expect(sql).toContain("RAISE EXCEPTION 'Verificacion fallida en survey_pending_reminders'");
    expect(sql).toContain("LEFT JOIN public.properties pr ON pr.id = vs.property_id");
    expect(sql).toContain("r.survey_id::text");
  });
});
