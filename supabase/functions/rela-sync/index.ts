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
import { writeCapturaHeartbeat } from '../_shared/captura-heartbeat.ts';

type ListingRow = {
  id: string; property_id: string; codigo_aviso: string;
  status: string; payload_hash: string | null;
  auto_push_attempts: number | null;
  /* Campos que se COMPARAN para decidir si la fila cambió de verdad
     (15/12/2026): si nada significativo cambia, la fila NO se escribe. */
  id_aviso_navplat: number | null;
  remote_status: string | null;
  plan: string | null;
  last_error: string | null;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SERVICE_ROLE_KEY') ?? '';

/* AUTO-PUSH (2026-12-01): los UPDATE_PENDING cuyo aviso sigue ONLINE se
   reenvían solos en cada corrida. El dueño edita la propiedad en el CRM y el
   cambio llega a ZonaProp sin tocar el panel. Frenos duros (ver el bloque en
   el loop): nunca fantasmas ni OFFLINE (consumen crédito), dry_run/preview
   no tocan nada, tope por corrida + presupuesto de tiempo, y 3 fallos
   seguidos degradan la fila a ERROR (intervención manual). */
const AUTO_PUSH_MAX_PER_RUN = 8;
const AUTO_PUSH_MAX_ATTEMPTS = 3;
const AUTO_PUSH_BUDGET_MS = 60_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function enc(s: string): string { return encodeURIComponent(s); }

/* Comparación en tiempo constante (mismo patrón que rela-callbacks): la
   igualdad con `!==` filtra por longitud/timing y permitiría medir el
   secreto con suficientes muestras. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function auditRela(supabase: ReturnType<typeof createClient>, action: string, metadata: Record<string, unknown>, status: 'success' | 'error' = 'success') {
  return supabase.rpc('insert_audit_log', {
    p_user_id: null, p_role_snapshot: null, p_broker_id: null,
    p_action: action, p_module: 'rela',
    p_table_name: null, p_record_id: null,
    p_entity_type: null, p_entity_id: null, p_entity_label: null,
    p_old_data: null, p_new_data: null, p_changed_fields: null,
    p_metadata: metadata, p_status: status, p_error_code: null,
    p_ip: null, p_user_agent: null, p_session_id: null, p_request_id: crypto.randomUUID(),
  }).then(({ error }: { error: unknown }) => { if (error) console.error('[rela-sync][audit]', error); });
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
  if (!timingSafeEqual(req.headers.get('x-sync-secret') ?? '', secret)) {
    return json({ error: 'no autorizado' }, 401);
  }
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;

  /* HEARTBEAT (blindaje de captación): el cron puede "correr" sin que nadie
     entienda que NO hizo su trabajo (pg_cron marca succeeded porque lo que
     ejecutó fue el SELECT de net.http_post). El heartbeat deja señal de vida
     con el resultado REAL de la pasada de polledo. */
  const hb = (ok: boolean, detalle: Record<string, unknown>) =>
    writeCapturaHeartbeat(supabase, 'rela', { ok, ...detalle });

  const { data: cfgRow } = await supabase.from('rela_config').select('*').eq('id', true).maybeSingle();
  if (!cfgRow?.codigo_inmobiliaria) {
    await hb(false, { motivo: 'rela_config incompleta', ventana_dias: null });
    return json({ ok: false, skipped: true, reason: 'rela_config incompleta' });
  }
  /* DRY_RUN aplica SOLO a publicar avisos (gasta créditos). La lectura de
     contactos es gratuita y hoy es la ÚNICA vía viva de captación: el alta
     de callbacks en QuintoAndar responde 500 "Access is denied". Por eso el
     polling corre aunque dry_run siga activo. */

  const env = loadRelaEnv();
  if (!env) {
    await hb(false, { motivo: 'sin credenciales RELA', ventana_dias: null });
    return json({ ok: false, skipped: true, reason: 'sin credenciales RELA' });
  }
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

  /* HEARTBEAT: se escribe DESPUÉS del polledo y ANTES de reconciliar avisos.
     Lo que importa para la captación es que el poll haya corrido y qué
     encontró: si la función se cae después (auto-push, cobertura), la señal
     de vida de la captación ya está. `errores` cuenta los fallos de ingesta
     de contactos + el error de la API. */
  await hb(!contactsError, {
    ventana_dias: contactDays,
    encontrados: contacts?.total ?? 0,
    reingeridos: (contacts?.nuevos ?? 0) + (contacts?.consolidados ?? 0),
    errores: (contacts?.errores ?? 0) + (contactsError ? 1 : 0),
    detalle: {
      total: contacts?.total ?? 0,
      nuevos: contacts?.nuevos ?? 0,
      consolidados: contacts?.consolidados ?? 0,
      duplicados: contacts?.duplicados ?? 0,
      preview: contacts?.preview ?? body.preview === true,
      error: contactsError,
    },
  });

  /* El DRY_RUN sigue frenando la RECONCILIACIÓN de avisos (no gasta nada,
     pero no hay listings publicados mientras tanto). */
  let listings: ListingRow[] = [];
  if (!cfgRow.dry_run) {
    const { data: rows } = await supabase
      .from('rela_listings')
      .select('id, property_id, codigo_aviso, status, payload_hash, auto_push_attempts, id_aviso_navplat, remote_status, plan, last_error')
      .in('status', ['PUBLISHED', 'UPDATE_PENDING', 'ERROR']);
    listings = (rows ?? []) as ListingRow[];
  }

  const results: Array<Record<string, unknown>> = [];
  /* Presupuesto del auto-push: cuenta desde el inicio del loop de avisos.
     Con tope de 8 y ~60s de presupuesto, la corrida entera (contactos +
     reconciliación + pushes) queda holgada dentro del wall clock del plan
     free; lo que no entra, entra en la corrida siguiente (10 min). */
  const pushDeadline = Date.now() + AUTO_PUSH_BUDGET_MS;
  let autoPushEnviados = 0;
  let autoPushFallos = 0;
  const autopush: Array<Record<string, unknown>> = [];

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
      // Razón de validación cuando la propiedad dejó de ser publicable
      // (auditoría 1/12: antes la fila volvía a PUBLISHED y el motivo se
      // perdía — el panel se veía verde con contenido desactualizado).
      let validacionFallida: string | null = null;
      /* Payload canónico del CRM (sólo queda seteado si la propiedad valida):
         con él se computa el hash del drift Y se arma el PUT del auto-push. */
      let payloadCanonico: ReturnType<typeof mapPropertyToRela> | null = null;
      let hashCanonico: string | null = null;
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
            payloadCanonico = mapPropertyToRela(prop as BhProperty, {
              codigoInmobiliaria: cfgRow.codigo_inmobiliaria,
              plan: cfgRow.plan_default,
              contactoNombre: cfgRow.contacto_nombre,
              contactoEmail: cfgRow.contacto_email,
              contactoTelefono: cfgRow.contacto_telefono,
              catalogMapping: cfgRow.catalog_mapping,
              tipoPropiedadMap: cfgRow.tipo_propiedad_map,
              ubicacionMap: cfgRow.ubicacion_map,
            });
            hashCanonico = hashPayload(payloadCanonico);
            /* Drift local → remoto.
               `payload_hash` NULL = el aviso NUNCA se publicó con nuestro
               mapper (entró por el panel/import de RELA o la fila la creó la
               cobertura): no hay baseline con el que comparar, así que el
               aviso está online pero su contenido NO es el que mandaría el
               CRM → también hay que republicar. */
            drift = hashCanonico !== l.payload_hash;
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
          } else {
            /* La propiedad dejó de validar (p. ej. le borraron el precio o las
               fotos): el drift NO es computable. Antes la fila volvía a
               PUBLISHED ("al día") y el problema quedaba invisible. Ahora un
               UPDATE_PENDING NO se degrada (se perdería el trabajo pendiente)
               y el motivo queda en last_error, visible en el panel. */
            validacionFallida = errors.join(' | ');
            entry.validacion = validacionFallida;
            if (l.status === 'UPDATE_PENDING') newStatus = 'UPDATE_PENDING';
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

      /* UPDATE SOLO SI CAMBIÓ ALGO (15/12/2026 — ingesta de logs).
         Antes esta fila se escribía SIEMPRE (`last_sync_at` + `remote_snapshot`),
         aunque no hubiera cambiado nada: 25 UPDATEs por corrida × 144
         corridas/día = 3.600 escrituras/día. `rela_listings` está publicada en
         `supabase_realtime` ⇒ cada UPDATE emitía un evento que el panel
         amplificaba en ~17 recargas COMPLETAS de loadProperties() por ráfaga
         (≈92k requests/día del navegador = el 79% de edge_logs).
         Ahora sólo se escribe si cambia un campo SIGNIFICATIVO (estado,
         código remoto, plan, error o contador de auto-push).
         · `last_sync_at` por fila es ruido: el heartbeat GLOBAL vive en
           `rela_config.last_sync_at` (se actualiza siempre, al final de la
           corrida) y es el que muestra el panel ("Última sync").
         · `remote_snapshot` es un espejo de depuración que nadie lee en el
           panel (grep: sólo escrituras) ⇒ se refresca junto con el cambio
           real, no en cada corrida. */
      const patch: Record<string, unknown> = {};
      const norm = (v: unknown) => (v === undefined ? null : v);
      const setIfChanged = (col: string, value: unknown, current: unknown) => {
        if (norm(value) !== norm(current)) patch[col] = value;
      };
      setIfChanged('codigo_aviso', remoto.codigo, l.codigo_aviso);
      setIfChanged('id_aviso_navplat', remoto.idAviso ?? (aviso?.idAviso as number) ?? null, l.id_aviso_navplat);
      setIfChanged('remote_status', remoteStatus, l.remote_status);
      if (planRemoto) setIfChanged('plan', planRemoto, l.plan);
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
      // Y si la propiedad dejó de validar, ese motivo ES el error que hay
      // que ver (no se limpia: validacionFallida no es null).
      if (remoto.online && !pendiente) {
        setIfChanged('last_error', validacionFallida, l.last_error);
        // El contador del auto-push se rearma cuando el aviso está al día
        // (online y sin drift): un episodio de fallos viejo no debe bloquear
        // el próximo cambio real.
        setIfChanged('auto_push_attempts', 0, l.auto_push_attempts);
      }
      if (newStatus) setIfChanged('status', newStatus, l.status);
      if (Object.keys(patch).length > 0) {
        patch.remote_snapshot = aviso;
        patch.last_sync_at = new Date().toISOString();
        await supabase.from('rela_listings').update(patch).eq('id', l.id);
        entry.updated = true;
      } else {
        entry.updated = false;
      }

      /* AUTO-PUSH (2026-12-01): el aviso online con drift se reenvía SOLO
         desde acá. `pendiente` ya implica: aviso ONLINE, gestionado por el
         CRM (codigoRemotoEsNuestro) y con validación OK (si no, no hay hash).
         Frenos adicionales, en orden:
         · NUNCA un fantasma (`remoto.zombie`): revivirlo consume 1 crédito →
           ese caso queda para el botón del panel, que pide confirmación.
         · Nada en dry_run (el select de arriba ya vino vacío) ni en corridas
           preview (import histórico del dueño).
         · Tope por corrida y presupuesto de tiempo: el cron corre cada
           10 min, lo que no entra acá entra en la corrida siguiente.
         · 3 intentos fallidos seguidos → ERROR: deja de reintentarse solo y
           el motivo queda visible en el panel (el botón "Actualizar" rearma
           el contador al tener éxito).
         Las protecciones del PUT son las mismas del botón manual
         (rela-proxy): plan real del aviso (no degradar DESTACADO/HOME),
         características sólo-RELA conservadas y guard de fotos (el PUT
         reemplaza la lista completa: si RELA tiene MÁS fotos que el CRM, no
         se toca nada). */
      if (
        pendiente && remoto.online && !remoto.zombie && payloadCanonico && hashCanonico
        && body.preview !== true
        && (l.auto_push_attempts ?? 0) < AUTO_PUSH_MAX_ATTEMPTS
        && autoPushEnviados < AUTO_PUSH_MAX_PER_RUN
        && Date.now() < pushDeadline
      ) {
        autoPushEnviados += 1;
        try {
          const fotosCrm = Array.isArray((payloadCanonico.multimedia as { imagenes?: unknown[] } | undefined)?.imagenes)
            ? (payloadCanonico.multimedia as { imagenes: unknown[] }).imagenes.length
            : 0;
          const fotosRemotasRaw = (aviso?.multimedia as { imagenes?: Array<{ urlImagenOriginal?: string | null }> } | undefined)?.imagenes;
          const fotosRemotas = Array.isArray(fotosRemotasRaw)
            ? fotosRemotasRaw.filter((f) => String(f?.urlImagenOriginal || '').trim() !== '').length
            : 0;
          if (aviso && fotosRemotas > fotosCrm) {
            /* Guard de fotos: no se puede comparar un aviso sin detalle
               (aviso null → fotosRemotas 0 → pasa); con detalle y MÁS fotos
               en RELA, se omite SIN contar intento (no es un error
               transitorio: falta cargar fotos en el CRM). Queda
               UPDATE_PENDING con el motivo en last_error. */
            const mensaje = `Auto-push omitido: el aviso en RELA tiene ${fotosRemotas} fotos y la propiedad ${fotosCrm}. Actualizarlo eliminaría fotos: cargá las fotos en el CRM o actualizá a mano desde el panel.`;
            /* Sólo se escribe si el motivo es NUEVO: el mismo mensaje cada
               corrida era otro UPDATE no-op (otra ráfaga de realtime). */
            if (l.last_error !== mensaje) {
              await supabase.from('rela_listings').update({
                last_error: mensaje, last_sync_at: new Date().toISOString(),
              }).eq('id', l.id);
            }
            entry.autopush = 'omitido_fotos';
            autopush.push({ codigo_aviso: remoto.codigo, resultado: 'omitido_fotos', fotos_remotas: fotosRemotas, fotos_crm: fotosCrm });
          } else {
            const payload = JSON.parse(JSON.stringify(payloadCanonico)) as NonNullable<typeof payloadCanonico>;
            if (planRemoto && planRemoto !== payload.publicacion.tipoDePublicacion) {
              payload.publicacion.tipoDePublicacion = planRemoto;
            }
            const caracRemotas = Array.isArray(aviso?.caracteristicas)
              ? (aviso!.caracteristicas as Array<{ id: string | number; valor: string }>)
                .map((c) => ({ id: String(c.id), valor: String(c.valor ?? '') }))
              : [];
            if (caracRemotas.length) {
              const idsNuestras = new Set((payload.caracteristicas || []).map((c) => String(c.id)));
              const extra = caracRemotas.filter((c) => !idsNuestras.has(String(c.id)));
              if (extra.length) payload.caracteristicas = [...(payload.caracteristicas || []), ...extra];
            }
            const remotePayload = remoto.origen === 'codigo_remoto'
              ? { ...payload, codigoAviso: remoto.codigo }
              : payload;
            const resp = (await client.request('PUT', `/v1/inmobiliarias/${enc(cfgRow.codigo_inmobiliaria)}/avisos/${enc(remoto.codigo)}`, remotePayload)) as Record<string, unknown> | Array<Record<string, unknown>>;
            const arr = (Array.isArray(resp) ? resp[0] : resp) as Record<string, unknown> | undefined;
            const relaErrors = (arr?.errors as unknown[]) || [];
            const warnings = (arr?.warnings as unknown[]) || [];
            const remoteStatus = (arr?.estado as string) || null;
            const idAviso = (arr?.idAviso as number) ?? remoto.idAviso;
            const failed = relaErrors.length > 0 || arr?.error === true;
            const published = !failed && remoteStatus === 'ONLINE';
            const errorText = (relaErrors as Array<{ messageCode?: string; messageText?: string }>)
              .map((e) => `${e.messageCode}: ${e.messageText}`)
              .join(' | ');
            if (failed) {
              const intentos = (l.auto_push_attempts ?? 0) + 1;
              await supabase.from('rela_listings').update({
                status: intentos >= AUTO_PUSH_MAX_ATTEMPTS ? 'ERROR' : 'UPDATE_PENDING',
                auto_push_attempts: intentos,
                last_error: errorText || 'RELA rechazó la actualización automática',
                last_warnings: warnings,
                remote_status: remoteStatus, id_aviso_navplat: idAviso,
                remote_snapshot: arr, last_sync_at: new Date().toISOString(),
              }).eq('id', l.id);
              autoPushFallos += 1;
              entry.autopush = 'error';
              autopush.push({ codigo_aviso: remoto.codigo, resultado: 'error', intentos, error: errorText });
              await auditRela(supabase, 'rela_autopush_error', {
                property_id: l.property_id, codigo_aviso: remoto.codigo,
                intentos, error: errorText,
              }, 'error');
            } else {
              await supabase.from('rela_listings').update({
                status: published ? 'PUBLISHED' : 'UPDATE_PENDING',
                remote_status: remoteStatus, id_aviso_navplat: idAviso,
                last_warnings: warnings, last_error: null,
                /* El hash se graba SOLO si RELA aceptó (mismo criterio que el
                   botón manual): un rechazo deja el drift visible para el
                   próximo intento. */
                payload_hash: hashCanonico,
                auto_push_attempts: 0,
                remote_snapshot: arr, last_sync_at: new Date().toISOString(),
              }).eq('id', l.id);
              entry.autopush = 'enviado';
              autopush.push({ codigo_aviso: remoto.codigo, resultado: published ? 'online' : (remoteStatus ?? 'sin estado') });
              await auditRela(supabase, 'rela_autopush', {
                property_id: l.property_id, codigo_aviso: remoto.codigo,
                remote_status: remoteStatus, warnings: warnings.length,
              });
            }
          }
        } catch (err) {
          const intentos = (l.auto_push_attempts ?? 0) + 1;
          const message = String((err as Error)?.message ?? err).slice(0, 500);
          await supabase.from('rela_listings').update({
            status: intentos >= AUTO_PUSH_MAX_ATTEMPTS ? 'ERROR' : 'UPDATE_PENDING',
            auto_push_attempts: intentos,
            last_error: `Auto-push: ${message}`,
            last_sync_at: new Date().toISOString(),
          }).eq('id', l.id);
          autoPushFallos += 1;
          entry.autopush = 'error';
          autopush.push({ codigo_aviso: remoto.codigo, resultado: 'error', intentos, error: message });
          await auditRela(supabase, 'rela_autopush_error', {
            property_id: l.property_id, codigo_aviso: remoto.codigo, intentos, error: message,
          }, 'error');
        }
      }
    } catch (err) {
      entry.error = (err as Error).message;
      /* Sólo se escribe si el error es NUEVO (mismo motivo ⇒ no-op). */
      if (l.last_error !== (err as Error).message) {
        await supabase.from('rela_listings').update({ last_error: (err as Error).message }).eq('id', l.id);
      }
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
    autopush,
    ...(autoPushEnviados || autoPushFallos
      ? { autopush_resumen: { enviados: autoPushEnviados, fallos: autoPushFallos } }
      : {}),
    cobertura,
    online_avisos: online.length,
    ...(onlineError ? { online_error: onlineError } : {}),
    ...(cfgRow.dry_run ? { skipped: 'DRY_RUN: avisos no reconciliados (contactos sí importados)' } : {}),
  });
});
