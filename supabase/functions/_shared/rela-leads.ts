/* ============================================================
   RELA → CRM: captación de contactos/leads (código compartido)

   Dos caminos alimentan el mismo ledger y el mismo motor de leads:
   1) rela-callbacks: RELA empuja eventos CONTACTO (cuando se registren).
   2) rela-sync / rela-contacts: polling de
      GET /v1/inmobiliarias/{codigo}/mensajes?fromDate&toDate
      (documentado en el Swagger oficial api-zp.open.navent.com).

   El canal de callbacks está caído del lado de QuintoAndar (PUT
   /v1/configuracion/callbacks → 500 "Access is denied"), así que el
   polling es la red de seguridad que hace que ZonaProp SÍ traiga leads.

   Reglas duras (heredadas de rela-callbacks / ML):
   - TODA consulta entra al CRM, con o sin identidad.
   - Dedupe por identidad (email o últimos 10 dígitos del teléfono) sobre
     leads de source='rela_zonaprop', nunca sobre etapas terminales.
     Los labels del enum lead_stage son REALES: inventar uno revienta
     con 22P02 en runtime y la query vuelve data:null en silencio.
   - Dedupe de evento por UNIQUE(rela_webhook_events.event_id), con el
     prefijo 'poll:' para no colisionar con los idEvento del callback.
   - El mensaje se traza en notes; la propiedad adicional se vincula en
     lead_properties sin crear otra fila en leads.
   - ⚠️ EL RANGO DE FECHAS DE LA API ES [fromDate, toDate) — toDate es
     EXCLUSIVO (verificado contra api-zp-open.navent.com el 08/12/2026:
     fromDate=20261208&toDate=20261208 → 0 filas; fromDate=20261201&
     toDate=20261209 → trae el contacto del 08/12; fromDate=20261208&
     toDate=20261209 → trae el contacto del 08/12). Con toDate = hoy el
     poll NUNCA veía los contactos del día en curso: el lead de Lucrecia
     (08/12 12:41, DA-P0023) quedó fuera hasta el día siguiente y el
     empleador reportó "NO INGRESO AL CRM". Por eso `toDate` es el día
     SIGUIENTE (la ventana cubre hoy + los `days` días previos) y, si el
     rango vuelve vacío, hay un fallback sin rango que filtra por fecha
     en el cliente (si la API vuelve a cambiar la semántica, no nos
     quedamos ciegos).
   ============================================================ */

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { ensureFirstContactTask } from './firstContact.ts';
import {
  relaDateParam,
  relaDateRange,
  relaServerRange,
  artDayStartMs,
  enVentanaRela,
} from './rela-dates.ts';

export {
  relaDateParam,
  relaDateRange,
  relaServerRange,
  artDayStartMs,
  enVentanaRela,
} from './rela-dates.ts';

type Db = SupabaseClient;

export const RELA_TERMINAL_STAGES_EXCL = '("cerrado_ganado","cerrado_perdido")';
export const RELA_ANON_NAME = 'Contacto RELA (anónimo)';
export const RELA_CONTACT_LABEL = 'Contacto Zonaprop · RELA';

export interface RelaContact {
  id?: number | string | null;
  idMensaje?: number | string | null;
  idContacto?: number | string | null;
  idAvisoNavplat?: number | string | null;
  codigoAviso?: string | null;
  nombre?: string | null;
  email?: string | null;
  telefono?: string | null;
  textoMensaje?: string | null;
  fecha?: number | string | null;
  idContactoAccion?: number | null;
  [key: string]: unknown;
}

export interface IngestResult {
  lead_id: string;
  created: boolean;
  consolidated: boolean;
}

/* Cliente mínimo para no acoplar este módulo a la implementación HTTP.
   RelaClient (../_shared/rela.ts) cumple esta interfaz. */
export interface RelaRequestClient {
  request<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
}

export async function resolveRelaProperty(
  supabase: Db,
  referencia: string | null,
  idAvisoNavplat?: number | string | null,
): Promise<{ propertyId: string | null; agentId: string | null }> {
  let propertyId: string | null = null;

  if (idAvisoNavplat != null && String(idAvisoNavplat) !== '') {
    const { data } = await supabase
      .from('rela_listings')
      .select('property_id')
      .eq('id_aviso_navplat', Number(idAvisoNavplat))
      .maybeSingle();
    propertyId = (data?.property_id as string | undefined) ?? null;
  }
  if (!propertyId && referencia) {
    const { data } = await supabase
      .from('rela_listings')
      .select('property_id')
      .eq('codigo_aviso', referencia)
      .maybeSingle();
    propertyId = (data?.property_id as string | undefined) ?? null;
  }
  /* Fallback: RELA a veces reporta la clave interna del panel
     (codigoAviso = property_code) aunque el aviso no figure en listings. */
  if (!propertyId && referencia) {
    const { data } = await supabase
      .from('properties')
      .select('id')
      .eq('property_code', referencia)
      .is('deleted_at', null)
      .maybeSingle();
    propertyId = (data?.id as string | undefined) ?? null;
  }
  if (!propertyId) return { propertyId: null, agentId: null };

  const { data: prop } = await supabase
    .from('properties')
    .select('agent_id')
    .eq('id', propertyId)
    .maybeSingle();
  return { propertyId, agentId: (prop?.agent_id as string | undefined) ?? null };
}

export async function findConsolidableRelaLead(
  supabase: Db,
  email: string | null,
  phone: string | null,
) {
  const filters: string[] = [];
  if (email) filters.push(`email.eq.${email}`);
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length >= 10) filters.push(`phone.ilike.%${digits.slice(-10)}%`);
  if (!filters.length) return null;
  const { data, error } = await supabase
    .from('leads')
    .select('id, full_name, email, phone, whatsapp, notes, stage, property_id')
    .eq('source', 'rela_zonaprop')
    .is('deleted_at', null)
    .not('stage', 'in', RELA_TERMINAL_STAGES_EXCL)
    .or(filters.join(','))
    .order('created_at', { ascending: true }) /* el lead canónico es el primero */
    .limit(1)
    .maybeSingle();
  if (error) console.error('[rela-leads] findConsolidableRelaLead query error', error);
  return (data ?? null) as Record<string, unknown> | null;
}

async function mergeRelaEventIntoLead(
  supabase: Db,
  leadId: string,
  opts: {
    email: string | null; phone: string | null; name: string | null;
    propertyId: string | null; noteLabel: string; noteText: string; propertyContext: string;
  },
): Promise<boolean> {
  const { data: lead } = await supabase
    .from('leads')
    .select('id, full_name, email, phone, whatsapp, notes, property_id')
    .eq('id', leadId)
    .maybeSingle();
  if (!lead) return false;

  const patch: Record<string, string> = {};
  if (!lead.email && opts.email) patch.email = opts.email;
  if (!lead.phone && opts.phone) patch.phone = opts.phone;
  if (!lead.whatsapp && opts.phone) patch.whatsapp = opts.phone;
  if (String(lead.full_name || '').startsWith('Contacto RELA') && opts.name) patch.full_name = opts.name;

  const pieces: string[] = [];
  const labelLine = `[${opts.noteLabel}] ${opts.noteText || ''}`.trim();
  if (labelLine.length > opts.noteLabel.length + 2) pieces.push(labelLine);
  if (opts.propertyContext) pieces.push(opts.propertyContext.trim());
  const extra = pieces.filter(Boolean).join('\n');
  const notes = (lead.notes as string) || '';
  if (extra && !notes.includes(extra.substring(0, 60))) {
    patch.notes = notes ? notes + '\n' + extra : extra;
  }
  if (Object.keys(patch).length) {
    await supabase.from('leads').update(patch).eq('id', leadId);
  }

  /* La fila en `lead_properties` es lo que usa el PANEL del lead (pestaña
     Propiedades, botón "Encuesta", link a la ficha). Antes sólo se insertaba
     cuando la propiedad era DISTINTA de `leads.property_id` ⇒ en el caso
     normal (la misma propiedad) NUNCA se vinculaba: 37 de los 42 leads con
     property_id quedaron sin fila (ML 22/22, RELA 14/18) y el panel decía
     "Sin propiedades vinculadas" (bug real medido el 16/12/2026).
     Ahora se vincula siempre que no exista la fila. */
  if (opts.propertyId) {
    const { data: link } = await supabase
      .from('lead_properties')
      .select('lead_id, property_id')
      .eq('lead_id', leadId)
      .eq('property_id', opts.propertyId)
      .maybeSingle();
    if (!link) {
      await supabase.from('lead_properties').insert({
        lead_id: leadId,
        property_id: opts.propertyId,
        created_at: new Date().toISOString(),
      });
    }
  }
  return true;
}

/* Punto único de entrada: crea o consolida el lead a partir de un contacto.
   Equivalente al handleContact del callback, pero reutilizable por el poll.

   SLA de primer contacto (auditoría 2026-12-02): este es el ÚNICO punto de
   ingesta de RELA (callbacks, poll del cron y botón del panel pasan por acá).
   Todo lead creado o re-contactado arranca el reloj igual que ML/web/redes:
   lead_task "Primer contacto" (120 min) + next_followup_at. Antes los leads
   RELA nacían sin plazo y el motor de alertas los ignoraba por diseño
   (mismo patrón que se corrigió para ML el 2026-11-02). Best-effort: si falla,
   el lead igual entra (ensureFirstContactTask no lanza). */
export async function ingestRelaContact(
  supabase: Db,
  opts: {
    nombre: string | null;
    email: string | null;
    phone: string | null;
    mensaje: string | null;
    referencia: string | null;
    idAvisoNavplat?: number | string | null;
  },
): Promise<IngestResult> {
  const email = opts.email ? String(opts.email).trim().toLowerCase() : null;
  const phone = opts.phone ? String(opts.phone).trim() : null;
  const mensaje = opts.mensaje ? String(opts.mensaje).trim() : null;
  const nombre = opts.nombre ? String(opts.nombre).trim() : '';
  const referencia = opts.referencia || null;

  const { propertyId, agentId } = await resolveRelaProperty(
    supabase, referencia, opts.idAvisoNavplat,
  );
  const propContext = referencia ? `\nAviso Zonaprop: ${referencia}` : '';

  if (nombre || email || phone) {
    const existing = await findConsolidableRelaLead(supabase, email, phone);
    if (existing) {
      const ok = await mergeRelaEventIntoLead(supabase, String(existing.id), {
        email, phone, name: nombre || null, propertyId,
        noteLabel: RELA_CONTACT_LABEL,
        noteText: mensaje || 'Interesado vía contacto de Zonaprop',
        propertyContext: propContext,
      });
      /* Re-contacto: si el lead nunca fue contactado, esta consulta reinicia
         el reloj del SLA (mismo criterio que contact-submit/ml-webhook).
         assigned_to NO se pasa: el helper lo relee del lead real (el reparto
         puede haberlo cambiado respecto del agente de la propiedad). */
      await ensureFirstContactTask(supabase, String(existing.id), {
        phone,
        channelLabel: 'ZonaProp',
      });
      return { lead_id: String(existing.id), created: false, consolidated: ok };
    }
  }

  const { data: lead, error } = await supabase
    .from('leads')
    .insert({
      full_name: nombre || RELA_ANON_NAME,
      email,
      phone,
      whatsapp: phone || null,
      notes: `[${RELA_CONTACT_LABEL}] ${mensaje || 'Interesado vía contacto de Zonaprop'}${propContext}`,
      source: 'rela_zonaprop',
      stage: 'nuevo',
      property_id: propertyId,
      assigned_to: agentId ?? undefined,
    })
    .select('id')
    .single();
  if (error) throw error;
  /* La propiedad consultada queda VINCULADA al lead (fila en lead_properties):
     el panel del lead la lee de ahí (pestaña Propiedades, botón "Encuesta",
     link a la ficha). Antes sólo se guardaba en `leads.property_id` ⇒ el
     panel decía "Sin propiedades vinculadas" (bug real medido el 16/12/2026).
     Best-effort: si falla, el lead ya está creado y el merge lo reintenta. */
  if (propertyId) {
    try {
      await supabase.from('lead_properties').insert({
        lead_id: String(lead.id),
        property_id: propertyId,
        created_at: new Date().toISOString(),
      });
    } catch (e) { /* vinculación best-effort */ }
  }
  /* SLA: el lead RELA nace con tarea "Primer contacto" (120 min) y
     next_followup_at. Igual que ML/web/redes. Best-effort (no lanza). */
  await ensureFirstContactTask(supabase, String(lead.id), {
    phone,
    channelLabel: 'ZonaProp',
  });
  return { lead_id: String(lead.id), created: true, consolidated: false };
}

/* ── Las ventanas de fecha viven en _shared/rela-dates.ts (módulo puro,
   testeado en tests/unit/rela-dates.test.mts). Ver ese archivo para la
   semántica REAL del API (toDate EXCLUSIVO, días en ART) y el bug del
   08/12/2026 que corrigió. ── */

export interface PullResult {
  total: number;
  nuevos: number;
  consolidados: number;
  duplicados: number;
  errores: number;
  preview: boolean;
  dias: number;
  detalles: Array<Record<string, unknown>>;
}

/* Trae una página de /mensajes con el rango indicado (o SIN rango cuando
   fromDate/toDate vienen en null). Devuelve las filas crudas + el total. */
async function fetchRelaContactPage(
  client: RelaRequestClient,
  codigoInmobiliaria: string,
  fromDate: string | null,
  toDate: string | null,
  page: number,
  pageSize: number,
): Promise<{ rows: RelaContact[]; total: number }> {
  const q = [
    ...(fromDate ? [`fromDate=${fromDate}`] : []),
    ...(toDate ? [`toDate=${toDate}`] : []),
    `pageable.size=${pageSize}`,
    `pageable.page=${page}`,
  ].join('&');
  const resp = await client.request<{
    content?: RelaContact[]; total?: number; number?: number;
  }>('GET', `/v1/inmobiliarias/${encodeURIComponent(codigoInmobiliaria)}/mensajes?${q}`);
  const rows = Array.isArray(resp?.content) ? resp.content : [];
  return { rows, total: Number(resp?.total ?? rows.length) };
}

/* Una pasada de polling: pagina /mensajes con el rango dado.
   Devuelve las filas crudas (sin trimar) y el total informs por el API. */
async function pullRelaContactRows(
  client: RelaRequestClient,
  codigoInmobiliaria: string,
  fromDate: string | null,
  toDate: string | null,
  pageSize: number,
): Promise<{ rows: RelaContact[]; total: number }> {
  const rows: RelaContact[] = [];
  let total = 0;
  for (let page = 0; page < 50; page++) {
    const r = await fetchRelaContactPage(
      client, codigoInmobiliaria, fromDate, toDate, page, pageSize,
    );
    if (page === 0) total = r.total;
    for (const m of r.rows) rows.push(m);
    if (!r.rows.length || rows.length >= total) break;
  }
  return { rows, total };
}

/* Polling paginado + dedupe en el ledger. `preview` Consulta y clasifica
   SIN escribir: permite mostrar al dueño cuántos leads se crearían antes
   de ejecutar la importación real de los contactos históricos. */
export async function pullRelaContacts(
  supabase: Db,
  client: RelaRequestClient,
  codigoInmobiliaria: string,
  days: number,
  preview = false,
): Promise<PullResult> {
  /* Ventana EXACTA que queremos (días ART, hoy incluido).
     ⚠️ toDate es EXCLUSIVO (el rango es [fromDate, toDate)): con toDate = hoy
     el poll NUNCA veía los contactos del día en curso (incidente real
     08/12/2026: el lead de Lucrecia, del 08/12 12:41, no entró al CRM hasta
     el día siguiente y el empleador reportó "NO INGRESO AL CRM"). */
  const { fromDate, toDate } = relaDateRange(days);
  /* Límites EXACTOS de la ventana en milisegundos epoch (día ART): el
     filtro por fecha del servidor puede cambiar, el nuestro no. */
  const ventanaDesde = artDayStartMs(fromDate);
  const ventanaHasta = artDayStartMs(toDate);
  /* Al servidor le pedimos la ventana ± margen: así, si el API cambia la
     semántica de toDate (exclusivo/inclusivo) o fecha en UTC, el margen
     absorbe la diferencia y el filtro final de abajo recorta lo que sobra. */
  const server = relaServerRange(days);
  const pageSize = 100;
  const result: PullResult = {
    total: 0, nuevos: 0, consolidados: 0, duplicados: 0,
    errores: 0, preview, dias: days, detalles: [],
  };

  const primera = await pullRelaContactRows(
    client, codigoInmobiliaria, server.fromDate, server.toDate, pageSize,
  );
  result.total = primera.total;
  /* Guardar el contacto COMPLETO: el loop de abajo necesita telefono,
     textoMensaje, idMensaje/idContacto e idAvisoNavplat. Recortar acá a
     5 campos hacía que el dedupe por teléfono y el mensaje en notes
     llegaran siempre NULL (bug detectado antes del primer deploy). */
  for (const m of primera.rows) result.detalles.push({ ...m });

  /* RED DE SEGURIDAD: si el rango server-side vuelve vacío, el filtro de
     fechas de la API puede haber cambiado de semántica (o estar roto) y
     nos dejaríamos ciegos (justo lo que pasó el 08/12). En ese caso se
     consulta SIN rango y se filtra acá por la ventana ART. */
  if (!result.detalles.length) {
    const sinRango = await pullRelaContactRows(
      client, codigoInmobiliaria, null, null, pageSize,
    );
    for (const m of sinRango.rows) result.detalles.push({ ...m });
    result.total = sinRango.total;
    console.warn(
      '[rela-leads] /mensajes con rango volvió vacío: se reintenta SIN rango y se filtra por fecha ART',
      { fromDate, toDate, filas: sinRango.rows.length },
    );
  }

  /* Filtro final por ventana ART (servidor generoso o con otra semántica:
     el único que decide es el cliente). Sin `fecha` no se puede clasificar →
     se conserva (preferimos importar de más antes que perder un lead). */
  const enVentana = result.detalles.filter((raw) =>
    enVentanaRela((raw as RelaContact).fecha, ventanaDesde, ventanaHasta),
  );
  result.detalles = enVentana;
  result.total = enVentana.length;

  for (const raw of result.detalles) {
    /* El spread de arriba pierde el tipo RelaContact: lo recuperamos acá
       para que telefono/idAvisoNavplat no sean `unknown` (deno check). */
    const m = raw as RelaContact;
    /* El `id` del mensaje es la única clave estable: idMensaje es NULL en
       los contactos por WhatsApp (la mayoría). */
    const rawId = m.id ?? m.idMensaje ?? m.idContacto;
    const eventId = `poll:${rawId ?? 'sin-id'}`;
    const email = m.email ? String(m.email).trim().toLowerCase() : null;
    const phone = m.telefono ? String(m.telefono).trim() : null;

    const { data: ya } = await supabase
      .from('rela_webhook_events')
      .select('id, lead_id')
      .eq('event_id', eventId)
      .maybeSingle();
    if (ya) { result.duplicados++; continue; }

    if (preview) {
      const existing = await findConsolidableRelaLead(supabase, email, phone);
      if (existing) result.consolidados++; else result.nuevos++;
      continue;
    }

    const { data: ev, error: insErr } = await supabase
      .from('rela_webhook_events')
      .insert({
        event_id: eventId,
        tipo_evento: 'CONTACTO_POLL',
        codigo_inmobiliaria: codigoInmobiliaria,
        referencia: m.codigoAviso ? String(m.codigoAviso) : null,
        id_aviso_navplat: m.idAvisoNavplat ? Number(m.idAvisoNavplat) : null,
        payload: { ...m, origen: 'poll' },
      })
      .select('id')
      .maybeSingle();
    if (insErr) {
      if (insErr.code === '23505') { result.duplicados++; continue; }
      result.errores++;
      console.error('[rela-leads] insert evento poll', insErr);
      continue;
    }
    try {
      const r = await ingestRelaContact(supabase, {
        nombre: m.nombre ? String(m.nombre) : null,
        email,
        phone,
        mensaje: m.textoMensaje ? String(m.textoMensaje) : null,
        referencia: m.codigoAviso ? String(m.codigoAviso) : null,
        idAvisoNavplat: m.idAvisoNavplat,
      });
      if (r.created) result.nuevos++; else result.consolidados++;
      await supabase.from('rela_webhook_events').update({
        processed: true,
        processed_at: new Date().toISOString(),
        lead_id: r.lead_id,
      }).eq('id', String(ev?.id));
    } catch (err) {
      result.errores++;
      console.error('[rela-leads] ingest contacto poll', eventId, err);
      /* El claim (UNIQUE event_id) es lo que evita duplicados, pero si el
         ingest falla la fila queda TRABADA para siempre: el próximo poll la
         salta por el event_id y el lead nunca se crea (auditoría 1/12, P2).
         Copia del payload a audit_log (nada se borra sin copia) + borrado de
         la fila: el contacto sigue existiendo en /mensajes de RELA, así que
         el poll de los próximos 10 min lo vuelve a reclamar y reintentar. */
      await supabase.rpc('insert_audit_log', {
        p_user_id: null, p_role_snapshot: null, p_broker_id: null,
        p_action: 'rela_poll_ingest_error', p_module: 'rela',
        p_table_name: 'rela_webhook_events', p_record_id: String(ev?.id) || null,
        p_entity_type: null, p_entity_id: null, p_entity_label: null,
        p_old_data: null, p_new_data: null, p_changed_fields: null,
        p_metadata: {
          event_id: eventId,
          error: String((err as Error).message).slice(0, 500),
          payload: m as unknown as Record<string, unknown>,
        },
        p_status: 'error', p_error_code: null,
        p_ip: null, p_user_agent: null, p_session_id: null, p_request_id: crypto.randomUUID(),
      }).then(({ error }: { error: unknown }) => { if (error) console.error('[rela-leads][audit]', error); });
      await supabase.from('rela_webhook_events').delete().eq('id', String(ev?.id));
    }
  }
  return result;
}
