// ============================================================
// rela-sync — Reconciliación programada (cron / invocación manual)
// 0) Polling de CONTACTOS: GET /v1/inmobiliarias/{codigo}/mensajes → leads.
//    Es la única captación viva mientras los callbacks estén denied.
// 1) Por cada listing PUBLISHED/UPDATE_PENDING: consulta el aviso en
//    RELA y alinea remote_status.
// 2) Recalcula el hash del payload: si la propiedad cambió y el aviso
//    está publicado, marca UPDATE_PENDING (la re-publicación la dispara
//    un usuario desde el panel — RELA consume créditos por plan).
// Se invoca como función verify_jwt OFF con header x-sync-secret (el mismo
// compartido de zernio_config, patrón backup-snapshot/zernio-sync) — ver la
// migración de scheduling pendiente en docs/integrations/RELA.md.
// ============================================================

import { createClient } from 'npm:@supabase/supabase-js@2';
import { loadRelaEnv, RelaClient, listOnlineAvisos, resolveAviso } from '../_shared/rela.ts';
import { BhProperty, hashPayload, mapPropertyToRela, validateForRela } from '../_shared/rela.mapper.ts';
import { pullRelaContacts } from '../_shared/rela-leads.ts';

type ListingRow = {
  id: string; property_id: string; codigo_aviso: string;
  status: string; payload_hash: string | null;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SERVICE_ROLE_KEY') ?? '';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 });

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  // Fail-closed con el patrón de los crons que funcionan (backup-snapshot,
  // zernio-sync, ml-vis-sweep): el secret vive en zernio_config(key='sync_secret')
  // y pg_cron lo lee en runtime. (Antes era env CRON_SECRET — el patrón que ya
  // rompió 3 crons de este proyecto por secret inexistente / mal seteado.)
  const { data: secretRow } = await supabase.from('zernio_config').select('value').eq('key', 'sync_secret').maybeSingle();
  const secret = (secretRow?.value?.secret) || '';
  if (!secret) {
    console.error('[rela-sync] sync_secret no configurado (zernio_config)');
    return json({ error: 'rela-sync no configurado (falta sync_secret)' }, 503);
  }
  if (req.headers.get('x-sync-secret') !== secret) {
    return json({ error: 'no autorizado' }, 401);
  }
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;

  const { data: cfgRow } = await supabase.from('rela_config').select('*').eq('id', true).maybeSingle();
  if (!cfgRow?.codigo_inmobiliaria) {
    return json({ ok: false, skipped: true, reason: 'rela_config incompleta' });
  }
  /* DRY_RUN aplica SOLO a publicar avisos (gasta créditos). La lectura de
     contactos es gratuita y hoy es la ÚNICA vía viva de captación: el alta
     de callbacks en QuintoAndar responde 500 "Access is denied". Por eso el
     polling corre aunque dry_run siga activo. */

  const env = loadRelaEnv();
  if (!env) return json({ ok: false, skipped: true, reason: 'sin credenciales RELA' });
  env.baseUrl = cfgRow.base_url || env.baseUrl;
  env.role = cfgRow.role || env.role;
  const client = new RelaClient(supabase, env);

  /* Captación: polling de contactos de ZonaProp. Es la vía viva hoy — los
     callbacks no se pueden registrar (500 Access is denied del lado de
     QuintoAndar). `preview` clasifica sin escribir, para importar el
     histórico con OK del dueño.
     FAIL-SOFT: la API de sandbox cae seguido (HTTP 521 de Cloudflare,
     incidente 2026-11-21). Un 521 NO debe tumbar toda la función con 500:
     el cron seguiría reintentando cada 10 min sin traza accionable. Se
     devuelve `degraded:true` con el motivo para que se vea en logs/panel. */
  const contactDays = Math.max(1, Math.min(365, Number(body.days ?? 2) || 2));
  type ContactsResult = Awaited<ReturnType<typeof pullRelaContacts>>;
  let contacts: ContactsResult | null = null;
  let contactsError: string | null = null;
  try {
    contacts = await pullRelaContacts(
      supabase, client, cfgRow.codigo_inmobiliaria, contactDays, body.preview === true,
    );
  } catch (err) {
    contactsError = String((err as Error)?.message ?? err).slice(0, 500);
    console.error('[rela-sync] polling de contactos falló (API RELA caída?)', contactsError);
  }

  /* El DRY_RUN sigue frenando la RECONCILIACIÓN de avisos (no gasta nada,
     pero no hay listings publicados mientras tanto). */
  let listings: ListingRow[] = [];
  if (!cfgRow.dry_run) {
    const { data: rows } = await supabase
      .from('rela_listings')
      .select('id, property_id, codigo_aviso, status, payload_hash')
      .in('status', ['PUBLISHED', 'UPDATE_PENDING', 'ERROR']);
    listings = (rows ?? []) as ListingRow[];
  }

  const results: Array<Record<string, unknown>> = [];

  /* El resumen de avisos ONLINE se trae UNA vez por corrida y se comparte
     entre el loop de avisos y la cobertura. Antes cada aviso repetía el GET
     del mismo payload (13 GET pesados) y las últimas llamadas morían por
     rate-limit: la cobertura se abortaba entera y los avisos online sin
     fila local quedaban "pendientes" (riesgo de publicar un duplicado). */
  let online: Array<Record<string, unknown>> = [];
  let onlineError: string | null = null;
  try {
    online = await listOnlineAvisos(client, cfgRow.codigo_inmobiliaria);
  } catch (err) {
    onlineError = (err as Error).message;
  }

  for (const l of listings) {
    const entry: Record<string, unknown> = { codigo_aviso: l.codigo_aviso };
    try {
      // 1) Estado remoto. El aviso puede estar con el código de RELA
      //    (numérico) y no con el nuestro: se resuelve por claveInterna.
      //    `online` sale del resumen de avisos online (fuente de verdad).
      const remoto = await resolveAviso(client, cfgRow.codigo_inmobiliaria, String(l.codigo_aviso), { asociar: false, online });
      entry.origen = remoto.origen;
      entry.remote_codigo = remoto.codigo;

      let aviso: Record<string, unknown> | null = null;
      if (remoto.origen === 'asociado' || remoto.origen === 'codigo_remoto') {
        aviso = (await client.getAviso(cfgRow.codigo_inmobiliaria, remoto.codigo)) as Record<string, unknown>;
      } else if (remoto.origen === 'sin_asociar' && remoto.idAviso) {
        // Sin codigoAviso propio: se consulta por idAvisoNavplat.
        try {
          aviso = (await client.getAviso(cfgRow.codigo_inmobiliaria, String(remoto.idAviso))) as Record<string, unknown>;
        } catch { /* sin detalle: alcanza con el resumen */ }
      }
      /* OJO: el `estado` que devuelve el GET de RELA es 'PROCESADO' tanto para
         un aviso online como para uno sin publicación (publicacion:null). La
         fuente de verdad de "está online" es el resumen de avisos online. */
      const remoteStatus: string | null = remoto.online
        ? 'ONLINE'
        : (remoto.origen === 'nuevo' ? null : 'OFFLINE');
      entry.remote_status = remoteStatus;
      entry.remote_estado_api = (aviso?.estado as string) ?? null;

      // 2) Drift local → relist si cambió el payload
      const { data: prop } = await supabase
        .from('properties')
        .select('id, property_code, title, description, property_type, status, zone, address, price_usd, price_currency, area_m2, surface_covered, surface_total, rooms, bedrooms, bathrooms, garage_spaces, year_built, image_urls, video_url')
        .eq('id', l.property_id)
        .is('deleted_at', null)
        .maybeSingle();

      let newStatus: string | null = null;
      // `drift` = el aviso online NO tiene el payload que manda el CRM.
      let drift = false;
      // `pendiente` = hay que republicar este aviso (estado UPDATE_PENDING).
      let pendiente = false;
      if (remoto.online) {
        newStatus = 'PUBLISHED';
        if (prop) {
          const errors = validateForRela(prop as BhProperty, {
            codigoInmobiliaria: cfgRow.codigo_inmobiliaria,
            plan: cfgRow.plan_default,
            contactoNombre: cfgRow.contacto_nombre,
            contactoEmail: cfgRow.contacto_email,
            contactoTelefono: cfgRow.contacto_telefono,
            catalogMapping: cfgRow.catalog_mapping,
            tipoPropiedadMap: cfgRow.tipo_propiedad_map,
            ubicacionMap: cfgRow.ubicacion_map,
          });
          if (errors.length === 0) {
            const hash = hashPayload(mapPropertyToRela(prop as BhProperty, {
              codigoInmobiliaria: cfgRow.codigo_inmobiliaria,
              plan: cfgRow.plan_default,
              contactoNombre: cfgRow.contacto_nombre,
              contactoEmail: cfgRow.contacto_email,
              contactoTelefono: cfgRow.contacto_telefono,
              catalogMapping: cfgRow.catalog_mapping,
              tipoPropiedadMap: cfgRow.tipo_propiedad_map,
              ubicacionMap: cfgRow.ubicacion_map,
            }));
            /* Drift local → remoto.
               `payload_hash` NULL = el aviso NUNCA se publicó con nuestro
               mapper (entró por el panel/import de RELA o la fila la creó la
               cobertura): no hay baseline con el que comparar, así que el
               aviso está online pero su contenido NO es el que mandaría el
               CRM → también hay que republicar. */
            drift = hash !== l.payload_hash;
            entry.payload_changed = drift;
            entry.payload_origen = l.payload_hash == null ? 'nunca_publicado' : 'hash_guardado';
            /* Un aviso IMPORTADO por RELA (tiene código propio numérico, tipo
               2460042) se publica con el contenido de RELA/GVAmax y el CRM
               es sólo un espejo: ahí el drift no implica republicar (el
               panel lo actualiza a mano si hace falta). Sólo se marca como
               pendiente cuando el código remoto es NUESTRO código de
               propiedad → ese aviso lo gestiona el CRM. */
            const codigoRemotoEsNuestro = prop.property_code
              ? remoto.codigo === String(prop.property_code)
              : true;
            entry.payload_gestionado = codigoRemotoEsNuestro;
            /* Un UPDATE_PENDING con drift SIGUE siendo UPDATE_PENDING.
               Antes esta condición sólo miraba `status === 'PUBLISHED'`:
               el sync degradaba el estado a PUBLISHED en la corrida
               siguiente y volvía a marcarlo en la otra (flip-flop cada
               10 min, el panel nunca se estabilizaba). El drift manda,
               venga el estado que venga. */
            pendiente = drift && codigoRemotoEsNuestro;
            if (pendiente) newStatus = 'UPDATE_PENDING';
          }
        }
      } else if (remoto.origen !== 'nuevo') {
        // El aviso existe pero NO está online (publicación caída o dada de baja).
        newStatus = 'UNPUBLISHED';
      } else {
        // No existe en RELA: vuelve a la cola de publicación.
        newStatus = 'PENDING';
      }

      /* El plan REAL del aviso (DESTACADO/HOME/SIMPLE). La config tiene
         `plan_default=SIMPLE` y el panel muestra esta columna en la tabla:
         sin refrescarla, los 10 avisos DESTACADO y el HOME aparecían como
         "SIMPLE" (información incorrecta para el dueño). */
      const planRemoto = (aviso?.publicacion as { tipoDePublicacion?: string } | undefined)?.tipoDePublicacion;

      await supabase.from('rela_listings').update({
        codigo_aviso: remoto.codigo,
        id_aviso_navplat: remoto.idAviso ?? (aviso?.idAviso as number) ?? null,
        remote_status: remoteStatus,
        remote_snapshot: aviso,
        last_sync_at: new Date().toISOString(),
        ...(planRemoto ? { plan: planRemoto } : {}),
        // Si el aviso está ONLINE y NO hay drift, se borra el `last_error`
        // viejo: si no, el panel muestra "ERR-0500..." en avisos que están
        // publicados (el error venía del GET por nuestro código, que RELA
        // responde 500 cuando el aviso real tiene otro código).
        // OJO: se limpia con `remoto.online` y NO con `newStatus ===
        // 'PUBLISHED'`: un aviso online con el payload desactualizado queda
        // UPDATE_PENDING y su error viejo también hay que borrarlo.
        // Con drift NO se limpia: el error de una republicación fallida es
        // justo lo que hay que ver en el panel (el aviso sigue online, pero
        // su contenido NO es el del CRM → hay que reintentar).
        ...(remoto.online && !pendiente ? { last_error: null } : {}),
        ...(newStatus ? { status: newStatus } : {}),
      }).eq('id', l.id);
    } catch (err) {
      entry.error = (err as Error).message;
      await supabase.from('rela_listings').update({ last_error: (err as Error).message }).eq('id', l.id);
    }
    results.push(entry);
  }

  /* COBERTURA: los avisos que YA están online en RELA pero no tienen fila en
     `rela_listings` (entrados por el panel o el import XML de RELA). Sin la
     fila, el panel los muestra como "pendientes" y el dueño puede publicar un
     duplicado. Se crean las filas faltantes y se alinean las que existen. */
  const cobertura: Array<Record<string, unknown>> = [];
  try {
    const onlineAvisos = online;
    const claves = Array.from(new Set(onlineAvisos.map((x) => String(x.claveInterna ?? '').trim()).filter(Boolean)));
    if (claves.length) {
      const { data: props } = await supabase
        .from('properties')
        .select('id, property_code')
        .in('property_code', claves)
        .is('deleted_at', null);
      for (const p of props ?? []) {
        const hit = onlineAvisos.find((x) => String(x.claveInterna ?? '').trim() === p.property_code);
        if (!hit) continue;
        const codigo = hit.codigoAviso ? String(hit.codigoAviso) : String(p.property_code);
        const idAviso = hit.idAvisoNavplat != null ? Number(hit.idAvisoNavplat) : null;
        const { data: existing } = await supabase.from('rela_listings').select('id, codigo_aviso, status').eq('property_id', p.id).maybeSingle();
        if (existing) {
          /* La cobertura NO pisa un UPDATE_PENDING ni un ERROR: el aviso está
             online pero el payload local cambió (hay que re-publicar con el
             mapper nuevo) o la última republicación falló. Pasarlo a
             PUBLISHED escondería ese trabajo pendiente. */
          const statusFinal = (existing.status === 'UPDATE_PENDING' || existing.status === 'ERROR')
            ? existing.status
            : 'PUBLISHED';
          if (existing.codigo_aviso !== codigo || existing.status !== statusFinal) {
            await supabase.from('rela_listings').update({
              codigo_aviso: codigo, id_aviso_navplat: idAviso,
              remote_status: 'ONLINE', status: statusFinal, last_sync_at: new Date().toISOString(),
              ...(existing.status !== 'UPDATE_PENDING' && existing.status !== 'ERROR' ? { last_error: null } : {}),
            }).eq('property_id', p.id);
            cobertura.push({ property_code: p.property_code, codigo_aviso: codigo, status: statusFinal, accion: 'alineada' });
          }
          continue;
        }
        // Fila nueva: se trae el aviso completo para el snapshot.
        let aviso: Record<string, unknown> | null = null;
        try {
          aviso = (await client.getAviso(cfgRow.codigo_inmobiliaria, codigo)) as Record<string, unknown>;
        } catch { /* sin codigoAviso no hay detalle por código */ }
        const { data: ins } = await supabase.from('rela_listings').insert({
          property_id: p.id, codigo_aviso: codigo, status: 'PUBLISHED', remote_status: 'ONLINE',
          id_aviso_navplat: idAviso, plan: cfgRow.plan_default,
          published_at: new Date().toISOString(), last_sync_at: new Date().toISOString(),
          remote_snapshot: aviso ?? hit,
        }).select('id').maybeSingle();
        cobertura.push({ property_code: p.property_code, codigo_aviso: codigo, id_aviso_navplat: idAviso, accion: ins ? 'creada' : 'error' });
      }
    }
  } catch (err) {
    cobertura.push({ error: (err as Error).message });
  }

  await supabase.from('rela_config').update({
    last_sync_at: new Date().toISOString(),
    ...(contacts && !contacts.preview ? { last_error: null } : {}),
    ...(contactsError ? { last_error: contactsError } : {}),
  }).eq('id', true);
  return json({
    ok: true,
    ...(contactsError
      ? { degraded: true, contacts_error: contactsError }
      : { contacts }),
    processed: results.length,
    results,
    cobertura,
    online_avisos: online.length,
    ...(onlineError ? { online_error: onlineError } : {}),
    ...(cfgRow.dry_run ? { skipped: 'DRY_RUN: avisos no reconciliados (contactos sí importados)' } : {}),
  });
});
