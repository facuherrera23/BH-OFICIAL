// ============================================================
// alquileres-contract-reminder — Vencimientos de contratos (P2, 2026-11-29)
// ============================================================
// Convierte los vencimientos de contratos del módulo "Administración de
// Alquileres" en tareas del CRM (owner_tasks), para que el agente vea la
// renovación en el expediente del propietario y reciba el recordatorio que ya
// existe (owner-tasks-reminder).
//
// Reglas de diseño:
//  · SÓLO administraciones activas: state.props > 0 y state.corr.n cargado
//    (mismo criterio que alquileres-month-reminder / alquileres_dashboard_kpis).
//    Así una fila de prueba no genera tareas.
//  · Ventana: vencimientos de 0 a 3 meses en ART (d = 0,1,2,3). d=0 entra
//    porque es el contrato que vence este mes: es el más urgente y en datos
//    reales hay 2 (3-0 y 5-2 con fin 2026-11-30).
//  · Due date: 09:00 ART del día de fin. owner_tasks_reminder avisa 24h antes.
//  · Dueño: la clave del propietario se deriva EXACTAMENTE como en el core
//    (`own(p)` = `cod.split(/[^0-9a-zA-Z]+/)[0]`) y se resuelve en
//    `state.ownerMap`. Sin mapeo → se omite con motivo, NUNCA se inventa un
//    owner_id. Owner inactivo → se omite (no genera alertas).
//  · Agente asignado: SOLO `owners.agent_id` si el agente está activo y no
//    borrado. Si es NULL (caso real de los owners mapeados), la tarea queda
//    sin asignar — es preferible a asignársela a un agente a ojo.
//  · Dedup: descripción exacta `Renovación contrato <cod> — vence <dd/mm/aaaa>`
//    + owner_id. El índice único parcial de la migración 20261129000002 es el
//    guard de carreras; acá se pre-filtra para no abortar el lote.
//  · dry_run:true calcula TODO contra producción y NO escribe owner_tasks NI
//    audit_log. Es el camino de verificación antes de habilitar el cron.
//
// Auth: x-sync-secret contra zernio_config(key='sync_secret') — el cron no
// manda JWT, por eso la función está en NO_VERIFY de deploy.yml y en
// CALLED_WITHOUT_JWT de tests/functions-deploy.spec.js.
// ============================================================

import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, jsonResponse, optionsResponse } from '../_shared/http.ts';

const PREFIX = 'Renovación contrato ';
const VENTANA_MESES = 3;
const MAX_CANDIDATOS = 500;
const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

interface StateRow {
  user_id: string;
  state: Record<string, unknown> | null;
}

interface OwnerRow {
  id: string;
  full_name: string | null;
  status: string | null;
  agent_id: string | null;
}

interface Candidate {
  owner_id: string;
  owner_nombre: string;
  user_id: string;
  cod: string;
  direccion: string;
  fin: string;
  diff_meses: number;
  descripcion: string;
  due_date: string;
  prioridad: string;
  assigned_to: string | null;
}

interface Omitido {
  user_id: string;
  cod: string;
  owner_key: string;
  motivo: string;
}

/** Hoy en ART (UTC-3), en YYYY-MM-DD — sin depender del locale del runtime. */
function hoyArt(now: Date): string {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const valor = (tipo: string) => partes.find((p) => p.type === tipo)?.value || '';
  return `${valor('year')}-${valor('month')}-${valor('day')}`;
}

/** Misma derivación que `own(p)` del core de alquileres. */
function ownerKey(cod: unknown): string {
  return String(cod ?? '').split(/[^0-9a-zA-Z]+/)[0];
}

/** Diferencia de meses (año/mes) entre `fin` (YYYY-MM-DD) y hoy (YYYY-MM-DD). */
function diffMeses(fin: string, hoy: string): number {
  const fy = Number(fin.slice(0, 4));
  const fm = Number(fin.slice(5, 7));
  const cy = Number(hoy.slice(0, 4));
  const cm = Number(hoy.slice(5, 7));
  if (![fy, fm, cy, cm].every(Number.isFinite)) return Number.NaN;
  return (fy * 12 + fm) - (cy * 12 + cm);
}

function fmtFin(fin: string): string {
  const dia = fin.slice(8, 10);
  const mes = Number(fin.slice(5, 7));
  const anio = fin.slice(0, 4);
  return `${dia}/${String(mes).padStart(2, '0')}/${anio} ${MESES[mes - 1] || ''}`.trim();
}

function descripcionTarea(cod: string, fin: string): string {
  return `${PREFIX}${cod} — vence ${fmtFin(fin)}`;
}

/** El vencimiento es laborable a primera hora en ART. */
function dueDate(fin: string): string {
  return `${fin}T09:00:00-03:00`;
}

function etiquetaMes(d: number): string {
  if (d === 0) return 'vence este mes';
  if (d === 1) return 'vence el mes próximo';
  return `vence en ${d} meses`;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return optionsResponse(req);
  if (req.method !== 'POST') return jsonResponse(405, { error: 'Method not allowed' }, req);

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } },
  );

  /* Cron → x-sync-secret (las current_setting('app.settings.*') son NULL en
     este proyecto: 4 crons muertos en 2026-10 por ese patrón). */
  const syncSecret: string = await supabase
    .from('zernio_config')
    .select('value')
    .eq('key', 'sync_secret')
    .maybeSingle()
    .then((r: any) => r.data?.value?.secret || '');
  if (!syncSecret || req.headers.get('x-sync-secret') !== syncSecret) {
    return jsonResponse(401, { error: 'No autorizado' }, req);
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
  } catch (_) {
    body = {};
  }
  const dryRun = body.dry_run === true;
  const hoy = hoyArt(new Date());

  try {
    const { data: rows, error: rowsErr } = await supabase
      .from('alquileres_state')
      .select('user_id, state');
    if (rowsErr) throw rowsErr;

    const omitidos: Omitido[] = [];
    const crudos: Array<Candidate & { owner_agent_id: string | null }> = [];
    let administracionesActivas = 0;
    let fueraVentana = 0;

    for (const row of (rows || []) as StateRow[]) {
      const st = (row.state || {}) as Record<string, any>;
      const props = st.props;
      if (!Array.isArray(props) || props.length === 0) continue;
      const nombre = String((st.corr || {}).n || '').trim();
      if (!nombre) continue; // fila de prueba / módulo sin configurar
      administracionesActivas++;

      const mapa = (st.ownerMap || {}) as Record<string, string>;

      for (const prop of props) {
        if (crudos.length >= MAX_CANDIDATOS) break;
        const p = (prop || {}) as Record<string, unknown>;
        const cod = String(p.cod ?? '').trim();
        const fin = String(p.fin ?? '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fin)) continue;

        const d = diffMeses(fin, hoy);
        if (!Number.isFinite(d) || d < 0 || d > VENTANA_MESES) {
          fueraVentana++;
          continue;
        }

        const key = ownerKey(cod);
        const ownerId = mapa[key];
        if (!ownerId || !/^[0-9a-f-]{36}$/i.test(ownerId)) {
          omitidos.push({ user_id: row.user_id, cod, owner_key: key, motivo: 'sin_owner_map' });
          continue;
        }

        crudos.push({
          owner_id: ownerId,
          owner_nombre: '',
          user_id: row.user_id,
          cod,
          direccion: String(p.dir ?? ''),
          fin,
          diff_meses: d,
          descripcion: descripcionTarea(cod, fin),
          due_date: dueDate(fin),
          prioridad: d <= 1 ? 'alta' : 'media',
          assigned_to: null,
          owner_agent_id: null,
        });
      }
    }

    /* Resuelve dueños y su agente real. Nunca se inventa un assigned_to. */
    const ownerIds = Array.from(new Set(crudos.map((c) => c.owner_id)));
    const owners = ownerIds.length
      ? (await supabase
          .from('owners')
          .select('id, full_name, status, agent_id')
          .in('id', ownerIds)).data || []
      : [];
    const ownerById = new Map((owners as OwnerRow[]).map((o) => [o.id, o]));

    const agentIds = Array.from(
      new Set(
        (owners as OwnerRow[])
          .filter((o) => o.status === 'activo' && o.agent_id)
          .map((o) => o.agent_id as string),
      ),
    );
    const agentesActivos = agentIds.length
      ? (await supabase
          .from('agents')
          .select('id')
          .in('id', agentIds)
          .eq('status', 'activo')
          .is('deleted_at', null)).data || []
      : [];
    const agentSet = new Set((agentesActivos as Array<{ id: string }>).map((a) => a.id));

    const { data: tareasPrevias, error: tareasErr } = await supabase
      .from('owner_tasks')
      .select('id, owner_id, description, status')
      .like('description', `${PREFIX}%`)
      .limit(5000);
    if (tareasErr) throw tareasErr;
    const yaExisten = new Set(
      ((tareasPrevias || []) as Array<{ owner_id: string; description: string }>).map(
        (t) => `${t.owner_id}|${t.description}`,
      ),
    );

    const crear: Candidate[] = [];
    let duplicados = 0;

    for (const c of crudos) {
      const owner = ownerById.get(c.owner_id);
      if (!owner || owner.status !== 'activo') {
        omitidos.push({
          user_id: c.user_id,
          cod: c.cod,
          owner_key: ownerKey(c.cod),
          motivo: owner ? `owner_${owner.status}` : 'owner_inexistente',
        });
        continue;
      }
      if (yaExisten.has(`${c.owner_id}|${c.descripcion}`)) {
        duplicados++;
        continue;
      }
      const { owner_agent_id, ...candidate } = c;
      crear.push({
        ...candidate,
        owner_nombre: owner.full_name || '',
        assigned_to: owner.agent_id && agentSet.has(owner.agent_id) ? owner.agent_id : null,
      });
    }

    const resumen = {
      ok: true,
      dry_run: dryRun,
      fecha_art: hoy,
      ventana_meses: `0..${VENTANA_MESES}`,
      checked: (rows || []).length,
      administraciones_activas: administracionesActivas,
      candidatos: crudos.length,
      fuera_ventana: fueraVentana,
      duplicados,
      a_crear: crear.length,
      crear,
      omitidos,
    };

    if (dryRun) return jsonResponse(200, resumen, req);

    let creadas = 0;
    const detalles: Array<{ cod: string; ok: boolean; error?: string }> = [];
    for (const t of crear) {
      const row = {
        owner_id: t.owner_id,
        type: 'alert',
        description: t.descripcion,
        due_date: t.due_date,
        status: 'pendiente',
        priority: t.prioridad,
        assigned_to: t.assigned_to,
        remind_before_minutes: 1440,
        created_by: null,
      };
      const { data: inserted, error: insErr } = await supabase
        .from('owner_tasks')
        .insert(row)
        .select('id')
        .single();
      if (insErr) {
        /* 23505 = otra corrida ganó la carrera por el índice único parcial. */
        const yaCreada = (insErr as any).code === '23505';
        detalles.push({ cod: t.cod, ok: yaCreada, error: yaCreada ? undefined : String(insErr.message || insErr) });
        if (yaCreada) duplicados++;
        continue;
      }
      creadas++;
      detalles.push({ cod: t.cod, ok: true });

      /* Traza best-effort: NUNCA puede tumbar la creación de la tarea. */
      try {
        await supabase.from('audit_log').insert({
          action: 'alq_contract_task',
          module: 'alquileres',
          table_name: 'owner_tasks',
          record_id: inserted?.id || null,
          status: 'success',
          metadata: {
            cod: t.cod,
            fin: t.fin,
            diff_meses: t.diff_meses,
            etiqueta: etiquetaMes(t.diff_meses),
            owner_id: t.owner_id,
            alquileres_user_id: t.user_id,
            due_date: t.due_date,
            assigned_to: t.assigned_to,
          },
        });
      } catch (e) {
        console.warn('[alq-contract-reminder] audit_log:', e);
      }
    }

    return jsonResponse(200, {
      ...resumen,
      creadas,
      detalles,
    }, req);
  } catch (e) {
    return jsonResponse(500, { error: String(e) }, req);
  }
});
