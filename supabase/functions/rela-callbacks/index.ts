// ============================================================
// rela-callbacks — Receptor de callbacks Open RELA (verify_jwt OFF)
// Doc: sección "5. Callbacks" de https://open-classifieds.notion.site/arg/rela/
//  - RELA envía POST con body JSON y header Authorization (o el key
//    configurado) con el valor autorizado por PUT /v1/configuracion/callbacks.
//  - RELA acepta cualquier 2xx/3xx; reintenta por 72hs ante error/timeout.
//  - Respondemos SIEMPRE rápido (el procesamiento pesado es barato aquí:
//    inserts idempotentes; si falla, el evento queda con processed=false +
//    process_error visible en el panel — el contacto no se pierde: el poll
//    de rela-sync lo vuelve a traer desde /mensajes).
// Idempotencia: dedupe exacto por idEvento (UNIQUE en rela_webhook_events).
// Dedup de leads (2026-10-29, patrón ML): la misma persona no crea leads
// duplicados — se consolida en el lead existente (fields vacíos rellenan,
// propiedad extra queda en lead_properties, mensaje trazado en notes).
// ============================================================

import { createClient } from 'npm:@supabase/supabase-js@2';
import { checkRateLimit } from '../_shared/rate-limit.ts';
import { ingestRelaContact } from '../_shared/rela-leads.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SERVICE_ROLE_KEY') ?? '';
const CALLBACK_SECRET = Deno.env.get('RELA_CALLBACK_SECRET') ?? '';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  // Rate limit compartido (_shared/rate-limit.ts): misma key y mismo límite (120/min)
  // que el limiter local que reemplaza. Cambio intencional: ante error de DB ahora
  // es fail-closed (429); es seguro porque RELA reintenta callbacks por 72hs.
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  const rl = await checkRateLimit('rela-callbacks', ip);
  if (!rl.allowed) return json({ error: 'rate_limited', retry_after: rl.retryAfter ?? 60 }, 429);

  // Autenticación: RELA envía el valor configurado en Authorization (doc 5).
  if (!CALLBACK_SECRET) {
    console.error('[rela-callbacks] RELA_CALLBACK_SECRET no configurado');
    return json({ error: 'callback no configurado' }, 503);
  }
  const received = req.headers.get('authorization') ?? '';
  const expected = `Bearer ${CALLBACK_SECRET}`;
  if (!timingSafeEqual(received, expected)) {
    return json({ error: 'no autorizado' }, 401);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'JSON inválido' }, 400);
  }

  const eventId = String(body.idEvento ?? body.eventId ?? '');
  const tipoEvento = String(body.tipoEvento ?? body.eventType ?? '');
  if (!eventId || !tipoEvento) return json({ error: 'payload incompleto: faltan idEvento/tipoEvento' }, 400);

  // Dedupe exacto: INSERT; si viola UNIQUE(event_id) → ya procesado / en proceso
  const { data: inserted, error: insErr } = await supabase
    .from('rela_webhook_events')
    .insert({
      event_id: eventId,
      tipo_evento: tipoEvento,
      codigo_inmobiliaria: body.codigoInmobiliaria ?? null,
      referencia: body.referencia ?? body.reference ?? null,
      id_aviso_navplat: body.idNavplat ?? null,
      payload: body,
    })
    .select('id')
    .maybeSingle();

  if (insErr) {
    if (insErr.code === '23505') return json({ ok: true, deduplicated: true });
    console.error('[rela-callbacks] insert error', insErr);
    return json({ error: 'error interno' }, 500);
  }

  const eventRowId = inserted?.id as string;

  try {
    await processEvent(supabase, body, eventRowId);
    await supabase
      .from('rela_webhook_events')
      .update({ processed: true, processed_at: new Date().toISOString() })
      .eq('id', eventRowId);
  } catch (err) {
    console.error('[rela-callbacks] process error', eventId, err);
    await supabase
      .from('rela_webhook_events')
      .update({ process_error: (err as Error).message?.slice(0, 1000) })
      .eq('id', eventRowId);
    // Respondemos 200 igual: el evento quedó persistido con process_error y es
    // visible en el panel (events_list). Devolver 5xx haría que RELA reintente
    // y duplique trabajo; el contacto no se pierde igual: el poll de rela-sync
    // lo vuelve a traer desde /mensajes y crea su propio evento de poll.
  }

  return json({ ok: true });
});

async function processEvent(
  supabase: ReturnType<typeof createClient>,
  body: Record<string, unknown>,
  eventRowId: string,
): Promise<void> {
  const tipoEvento = String(body.tipoEvento ?? body.eventType ?? '');

  if (tipoEvento === 'CONTACTO' || tipoEvento === 'CONTACTO_MENSAJE') {
    await handleContact(supabase, body, eventRowId);
    return;
  }

  if (tipoEvento === 'AVISO_ESTADO_PUBLICACION' || tipoEvento === 'AVISO_ACTIVIDAD') {
    const referencia = String(body.referencia ?? body.codigoAviso ?? '');
    if (!referencia) return;
    const remoteStatus = tipoEvento === 'AVISO_ESTADO_PUBLICACION' ? String(body.estado ?? '') : null;
    await supabase
      .from('rela_listings')
      .update({
        last_sync_at: new Date().toISOString(),
        ...(remoteStatus ? { remote_status: remoteStatus } : {}),
      })
      .eq('codigo_aviso', referencia);
    return;
  }

  if (tipoEvento === 'AVISO_CALIDAD') {
    const referencia = String(body.referencia ?? body.codigoAviso ?? '');
    if (!referencia) return;
    const pct = Number(body.porcentajeCalidad ?? body.qualityPercentage ?? NaN);
    const status = String(body.status ?? '');
    const note = `Calidad RELA: ${Number.isNaN(pct) ? '—' : pct + '%'} (${status})`;
    await supabase
      .from('rela_listings')
      .update({ last_error: status === 'ERROR' ? note : null, last_warnings: { calidad: { pct, status } }, last_sync_at: new Date().toISOString() })
      .eq('codigo_aviso', referencia);
    return;
  }

  // CREDITO y desconocidos: sólo se persisten (se analizan desde el panel).
}

async function handleContact(
  supabase: ReturnType<typeof createClient>,
  body: Record<string, unknown>,
  eventRowId: string,
): Promise<void> {
  const referencia = String(body.referencia ?? body.reference ?? body.codigoAviso ?? '');
  const r = await ingestRelaContact(supabase, {
    nombre: String(body.nombre ?? body.name ?? ''),
    email: String(body.email ?? body.mail ?? ''),
    phone: String(body.telefono ?? body.phone ?? body.celular ?? ''),
    mensaje: String(body.mensaje ?? body.message ?? body.comentarios ?? ''),
    referencia,
    idAvisoNavplat: (body.idNavplat ?? body.idAvisoNavplat) as number | string | null | undefined,
  });
  await supabase.from('rela_webhook_events').update({ lead_id: r.lead_id }).eq('id', eventRowId);
}
