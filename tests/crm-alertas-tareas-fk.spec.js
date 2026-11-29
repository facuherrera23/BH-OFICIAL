// Guard del fix FK de `crm-operacion-proactiva` (29/11/2026).
// Bug real: `supervision_alerts.assigned_to` apunta a auth.users, pero el cron
// escribía ahí un `agents.id` → FK 42P03 y 0 tareas convertidas. El guard es
// estático: verifica que el mapeo por `agents.profile_id` exista en las DOS
// RPCs y que `lead_tasks.assigned_to` siga usando agents.id (no se invierte).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const sql = read('supabase/migrations/20261129000004_alertas_tareas_fk_agentes.sql');
const codigo = sql.replace(/--.*$/gm, ''); // los comentarios cuentan el incidente; el CÓDIGO manda

test.describe('Fix FK alertas → tareas del cron de operación proactiva', () => {
  test('las dos RPCs conservan firma, SECURITY DEFINER y search_path fijo', () => {
    expect(codigo).toContain('CREATE OR REPLACE FUNCTION public.crm_alertas_a_tareas(');
    expect(codigo).toContain('CREATE OR REPLACE FUNCTION public.crm_escalar_tareas_vencidas(');
    expect((codigo.match(/p_dry_run boolean DEFAULT false/g) || []).length).toBe(2);
    expect((codigo.match(/SET search_path = ''/g) || []).length).toBe(2);
    expect((codigo.match(/IF NOT COALESCE\(p_dry_run, false\) THEN/g) || []).length).toBe(2);
  });

  test('la alerta NUNCA recibe un agents.id: se escribe el profile_id del agente', () => {
    // mapeo presente en la conversión de alertas
    expect(codigo).toContain('SELECT a.profile_id INTO v_agent_auth');
    expect(codigo).toContain('WHERE a.id = COALESCE((r.evidence ->> \'assigned_to\')::uuid, v_lead_agent)');
    expect(codigo).toContain('assigned_to = COALESCE(v_agent_auth, v_owner)');
    // fallback del escalado también pasa por profiles
    expect(codigo).toContain('ag.profile_id AS agente_auth');
    expect(codigo).toContain('COALESCE(v_owner, r.agente_auth)');
    // el join del nombre de agente va agents → profiles, no agents.id = profiles.id
    expect(codigo).toContain('LEFT JOIN public.agents ag ON ag.id = COALESCE(t.assigned_to, l.assigned_to)');
    expect(codigo).toContain('LEFT JOIN public.profiles pr ON pr.id = ag.profile_id');
    expect(codigo).not.toContain('LEFT JOIN public.profiles pr ON pr.id = COALESCE(t.assigned_to, l.assigned_to)');
    // la única asignación directa a alertas es la corregida
    const asignaciones = codigo.match(/assigned_to\s*=\s*[^,\n]+/g) || [];
    expect(asignaciones.some((s) => s.includes('COALESCE(r.task_agent, r.lead_agent)'))).toBe(false);
    expect(asignaciones.some((s) => s.includes("COALESCE((r.evidence ->> 'assigned_to')::uuid, v_lead_agent)"))).toBe(false);
  });

  test('lead_tasks.assigned_to sigue siendo agents.id (dueño de la tarea CRM)', () => {
    expect(codigo).toContain("'pendiente', v_due, COALESCE((r.evidence ->> 'assigned_to')::uuid, v_lead_agent)");
  });

  test('permisos intactos: sólo service_role, sin anon/authenticated', () => {
    for (const fn of ['crm_alertas_a_tareas', 'crm_escalar_tareas_vencidas']) {
      expect(codigo).toContain(`REVOKE ALL ON FUNCTION public.${fn}(integer, boolean) FROM PUBLIC, anon, authenticated;`);
      expect(codigo).toContain(`GRANT EXECUTE ON FUNCTION public.${fn}(integer, boolean) TO service_role;`);
      expect(codigo).not.toContain(`GRANT EXECUTE ON FUNCTION public.${fn}(integer, boolean) TO anon;`);
      expect(codigo).not.toContain(`GRANT EXECUTE ON FUNCTION public.${fn}(integer, boolean) TO authenticated;`);
    }
  });

  test('el cron no se re-schedulea: mismo nombre, misma hora, mismo SELECT', () => {
    expect(sql).not.toContain('cron.schedule(');
    expect(sql).not.toContain('cron.unschedule(');
    const cron = read('supabase/migrations/20261128000010_operacion_proactiva.sql');
    expect(cron).toContain("'30 14 * * *'");
    expect(cron).toContain('$$ SELECT public.crm_escalar_tareas_vencidas(), public.crm_alertas_a_tareas(); $$');
  });
});
