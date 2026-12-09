// ============================================================
// contact-submit — Único punto de entrada de leads públicos.
// Reemplaza al insert anónimo directo a `leads` (política revocada
// en la migración leads_crm_revamp_rls_scoring_notify).
// Defensas: rate limit por IP (5/h), honeypot, validación estricta,
// dedup por email o últimos 8 dígitos de teléfono (60 días).
// La notificación a admins sale del trigger DB -> notify-new-lead.
// ============================================================

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { jsonResponse, optionsResponse } from '../_shared/http.ts';
import { checkRateLimit } from '../_shared/rate-limit.ts';
import { ensureFirstContactTask } from '../_shared/firstContact.ts';
import { registrarIntentoCaptura } from '../_shared/captura-intento.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SERVICE_ROLE_KEY') ?? '';

type TipoCliente = 'propietario' | 'comprador' | 'inquilino' | 'inversor';
type OperationType = 'compra' | 'venta' | 'alquiler';
type PropertyType = 'casa' | 'departamento' | 'terreno' | 'local' | 'oficina' | 'galpon' | 'quinta' | 'ph' | 'otro';

interface ContactPayload {
  kind?: 'contact' | 'newsletter' | 'whatsapp';
  name?: string;
  email?: string;
  phone?: string;
  whatsapp?: string;
  message?: string;
  zone?: string;
  budget_usd?: number | string | null;
  property_type?: string;
  property_id?: string;
  property_code?: string;   // código de la ficha (DA-P0002) → se resuelve a UUID
  tipo_cliente?: string;
  operation_type?: string;
  page?: string;            // landing | ficha | tasacion
  path?: string;            // ruta del sitio (sin query)
  consent?: boolean;        // handoff de WhatsApp:checkbox de privacidad
  utm_source?: string;
  utm_campaign?: string;
  website?: string; // honeypot: si viene con contenido, es un bot
}

const TIPOS_CLIENTE: readonly TipoCliente[] = ['propietario', 'comprador', 'inquilino', 'inversor'];
const OPERATIONS: readonly OperationType[] = ['compra', 'venta', 'alquiler'];
const PROPERTY_TYPES: readonly PropertyType[] = ['casa', 'departamento', 'terreno', 'local', 'oficina', 'galpon', 'quinta', 'ph', 'otro'];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TEXT = 2000;

function clip(s: string, max = MAX_TEXT): string {
  return s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, ' ').trim().slice(0, max);
}

function inList<T extends string>(v: unknown, list: readonly T[]): T | null {
  return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : null;
}

function clientIp(req: Request): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    req.headers.get('x-real-ip') ??
    'unknown';
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return optionsResponse(req);
  if (req.method !== 'POST') return jsonResponse(405, { error: 'Método no permitido' }, req);

  const ip = clientIp(req);
  /* El user-agent NO se persiste: el ledger de intentos guarda conteos, no
     datos personales (la IP ya la usa el rate-limit). */

  /* LEDGER DE INTENTOS (blindaje de captación 09/12/2026): este canal NO
     tiene webhook ni ledger propio — si el insert del lead fallaba, el
     visitante veía un error y nadie más se enteraba nunca. Cada intento
     (éxito, duplicado, validación, rate-limit o error) queda registrado.
     NUNCA se guarda PII: sólo canal, resultado, página/ruta y códigos. */
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  /* El body se lee sobre un CLON para poder registrar el canal del intento
     incluso cuando el rate-limit lo rechaza (sabemos si fue el formulario
     normal, el handoff de WhatsApp o el newsletter). El original queda
     intacto por si hay que volver a leerlo. */
  let payload: ContactPayload | null = null;
  try {
    payload = (await req.clone().json()) as ContactPayload;
  } catch {
    payload = null;
  }

  const canal = payload?.kind === 'whatsapp' ? 'whatsapp'
    : payload?.kind === 'newsletter' ? 'newsletter'
    : 'web';
  const page = payload?.page ? String(payload.page).slice(0, 20) : null;
  const path = payload?.path ? String(payload.path).slice(0, 200) : null;
  const propertyCodeRaw = payload?.property_code ? String(payload.property_code).toUpperCase().slice(0, 20) : null;

  const ledger = (resultado: 'ok' | 'duplicado' | 'validacion' | 'rate_limit' | 'error' | 'ignorado',
                  extra: { leadId?: string | null; errorCode?: string | null; detalle?: string | null } = {}) =>
    registrarIntentoCaptura(supabase, {
      canal,
      resultado,
      leadId: extra.leadId ?? null,
      page,
      path,
      propertyCode: propertyCodeRaw,
      errorCode: extra.errorCode ?? null,
      detalle: extra.detalle ?? null,
    });

  const rl = await checkRateLimit('contact-submit', ip);
  if (!rl.allowed) {
    await ledger('rate_limit', { errorCode: 'rate_limit', detalle: `IP bloqueada (${rl.remaining} restantes)` });
    return jsonResponse(429, { error: 'Demasiados intentos. Probá más tarde.' }, req);
  }

  if (!payload) {
    await ledger('validacion', { errorCode: 'json_invalido' });
    return jsonResponse(400, { error: 'JSON inválido' }, req);
  }

  // Honeypot: responder éxito falso y no persistir nada
  if (payload.website && payload.website.trim() !== '') {
    await ledger('ignorado', { errorCode: 'honeypot' });
    return jsonResponse(200, { ok: true }, req);
  }

  const name = clip(String(payload.name ?? ''), 150);
  const email = clip(String(payload.email ?? ''), 200).toLowerCase();
  const phone = clip(String(payload.phone ?? ''), 40);
  const whatsapp = clip(String(payload.whatsapp ?? ''), 40);
  const message = clip(String(payload.message ?? ''));

  /* ------------------------------------------------------------------
     HANDOFF DE WHATSAPP (2026-11-18) — el cambio más grande del sitio:
     antes, TODO el contacto de la web se perdía en el chat de WhatsApp
     (las fichas tenían 1 link a wa.me, 0 teléfono y 0 formulario → ni un
     lead). Ahora el click a WhatsApp pide UN dato (el teléfono), crea el
     lead en el CRM con origen + propiedad, y después abre el chat.

     Diferencias con el formulario del landing:
       · NO exige email (el visitante dejó su teléfono: con eso alcanza).
       · NO exige nombre ni mensaje (se generan si no vienen).
       · EXIGE consentimiento explícito (checkbox de privacidad).
       · El origen es 'whatsapp' (NO 'landing_page') → el embudo por
         fuente separa "mandó el formulario" de "pidió que le escribamos".
     ------------------------------------------------------------------ */
  const isHandoff = payload.kind === 'whatsapp';
  if (isHandoff) {
    if (payload.consent !== true) {
      await ledger('validacion', { errorCode: 'sin_consentimiento' });
      return jsonResponse(400, { error: 'Necesitamos tu consentimiento para guardarte el teléfono.' }, req);
    }
    const telDigits = (phone || whatsapp).replace(/\D/g, '');
    if (telDigits.length < 8) {
      await ledger('validacion', { errorCode: 'telefono_invalido' });
      return jsonResponse(400, { error: 'Escribí un teléfono válido (mínimo 8 dígitos).' }, req);
    }
  }

  const isNewsletter = payload.kind === 'newsletter';
  if (!isNewsletter && !isHandoff) {
    if (!email || !EMAIL_RE.test(email)) {
      await ledger('validacion', { errorCode: 'email_invalido' });
      return jsonResponse(400, { error: 'Email inválido' }, req);
    }
    if (!name) {
      await ledger('validacion', { errorCode: 'sin_nombre' });
      return jsonResponse(400, { error: 'Falta el nombre' }, req);
    }
    if (!message) {
      await ledger('validacion', { errorCode: 'sin_mensaje' });
      return jsonResponse(400, { error: 'Falta el mensaje' }, req);
    }
  }
  if (isHandoff && email && !EMAIL_RE.test(email)) {
    // En el handoff el email es opcional: si viene roto se ignora, no se
    // rechaza la consulta (el teléfono es el dato que importa).
  }

  /* En el handoff el visitante puede mandar el teléfono en cualquiera de los
     dos campos → se unifica para que el dedup y el SLA works igual. */
  const telHandoff = isHandoff ? (phone || whatsapp) : phone;
  const waHandoff = isHandoff ? (phone || whatsapp) : whatsapp;

  /* Código de la ficha → UUID de la propiedad (server-side: el cliente solo
     conoce el código DA-P0002, que es lo que ve en la URL). */
  const codeRaw = clip(String(payload.property_code ?? ''), 20).toUpperCase();
  const propertyCode = /^[A-Z]{2}-P[0-9]{4}$/.test(codeRaw) ? codeRaw : null;

  // --- Dedup: misma persona consultando de nuevo en 60 días ---
  const dupFilters: string[] = [];
  const digits = telHandoff.replace(/\D/g, '');
  const wdigits = waHandoff.replace(/\D/g, '');
  if (digits.length >= 6) dupFilters.push(`phone.ilike.%${digits.slice(-8)}%`);
  if (wdigits.length >= 6 && wdigits !== digits) dupFilters.push(`whatsapp.ilike.%${wdigits.slice(-8)}%`);
  if (email) dupFilters.push(`email.ilike.${email}`);

  if (dupFilters.length) {
    const { data: dup } = await supabase
      .from('leads')
      .select('id')
      .or(dupFilters.join(','))
      .is('deleted_at', null)
      .gte('created_at', new Date(Date.now() - 60 * 86400000).toISOString())
      .limit(1)
      .maybeSingle();
    if (dup) {
      if (!isNewsletter) {
        await supabase.from('lead_activities').insert([{
          lead_id: dup.id,
          activity_type: 'note',
          title: isHandoff ? 'Consulta por WhatsApp (lead existente)' : 'Nueva consulta desde la web (lead existente)',
          description: message || `Consulta por WhatsApp${propertyCode ? ` · ${propertyCode}` : ''}`,
        }]);
        /* SLA de primer contacto: si el lead existente nunca fue contactado,
           esta nueva consulta arranca (o reconfirma) el reloj. */
        await ensureFirstContactTask(supabase, dup.id, { channelLabel: isHandoff ? 'whatsapp' : 'web' });
      }
      await ledger('duplicado', { leadId: dup.id });
      return jsonResponse(200, { ok: true, duplicate: true }, req);
    }
  }

  if (isNewsletter) {
    const { error: nlErr } = await supabase.from('leads').insert([{
      full_name: 'Suscriptor Newsletter',
      email,
      source: 'newsletter',
      stage: 'nuevo',
      notes: 'Suscripción al newsletter desde la landing page',
      /* FIX LEGAL 2026-10-23: registrar consentimiento también en newsletter */
      consent_at: new Date().toISOString(),
      /* ATRIBUCIÓN 2026-10-26: guardar la campaña que trajo al suscriptor */
      utm_source: clip(String(payload.utm_source ?? ''), 120) || null,
      utm_campaign: clip(String(payload.utm_campaign ?? ''), 120) || null,
    }]);
    if (nlErr) {
      console.error('[contact-submit] newsletter insert error:', nlErr);
      await ledger('error', { errorCode: 'newsletter_insert_error', detalle: nlErr.message });
      return jsonResponse(500, { error: 'No pudimos registrar tu suscripción. Probá de nuevo.' }, req);
    }
    await ledger('ok');
    return jsonResponse(200, { ok: true }, req);
  }

  const budgetRaw = payload.budget_usd;
  const budget = typeof budgetRaw === 'number'
    ? budgetRaw
    : parseFloat(String(budgetRaw ?? '').replace(/[^\d.]/g, ''));
  if (budgetRaw != null && budgetRaw !== '' && (!isFinite(budget) || budget < 0)) {
    await ledger('validacion', { errorCode: 'presupuesto_invalido' });
    return jsonResponse(400, { error: 'Presupuesto inválido' }, req);
  }

  const propertyId = typeof payload.property_id === 'string' && UUID_RE.test(payload.property_id)
    ? payload.property_id
    : null;

  /* Si vino el código de la ficha pero no el UUID → se resuelve acá (service
     role): el cliente (ficha) solo conoce el código que está en la URL. */
  let linkedPropertyId = propertyId;
  if (!linkedPropertyId && propertyCode) {
    const { data: prop } = await supabase
      .from('properties')
      .select('id')
      .eq('property_code', propertyCode)
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle();
    if (prop && prop.id) linkedPropertyId = prop.id;
  }

  /* Notas del handoff: si el visitante no escribió nada, se arma una línea
     con el origen (ficha + código / ruta) → el agente sabe de dónde vino. */
  const pageRaw = clip(String(payload.page ?? ''), 20);
  const pathRaw = clip(String(payload.path ?? ''), 200);
  let notes = message;
  if (isHandoff) {
    const bits: string[] = [];
    if (propertyCode) bits.push(`Propiedad ${propertyCode}`);
    if (pageRaw) bits.push(`Origen: ${pageRaw}`);
    if (pathRaw) bits.push(pathRaw);
    const extra = bits.length ? ` · ${bits.join(' · ')}` : '';
    notes = message
      ? `${message}${extra}`
      : `Consulta por WhatsApp${extra}`;
  }

  const record = {
    full_name: isHandoff ? (name || 'Consulta WhatsApp') : name,
    email: email && EMAIL_RE.test(email) ? email : null,
    phone: telHandoff || null,
    whatsapp: waHandoff || null,
    notes,
    preferred_zone: clip(String(payload.zone ?? ''), 120) || null,
    budget_usd: isFinite(budget) && budget > 0 ? budget : null,
    preferred_type: inList(payload.property_type, PROPERTY_TYPES),
    tipo_cliente: inList(payload.tipo_cliente, TIPOS_CLIENTE),
    operation_type: inList(payload.operation_type, OPERATIONS),
    property_id: linkedPropertyId,
    source: isHandoff ? 'whatsapp' : 'landing_page',
    stage: 'nuevo',
    /* FIX LEGAL 2026-10-23: registrar el timestamp del consentimiento del
       checkbox de privacidad (Ley 25.326 art. 5 — prueba de consentimiento).
       El landing ya envía el checkbox required; esto lo persiste.
       En el handoff el consentimiento es OBLIGATORIO (se validó arriba). */
    consent_at: new Date().toISOString(),
    utm_source: clip(String(payload.utm_source ?? ''), 120) || null,
    utm_campaign: clip(String(payload.utm_campaign ?? ''), 120) || null,
  };

  const { data: newLead, error } = await supabase.from('leads').insert([record]).select('id').single();
  if (error || !newLead) {
    console.error('[contact-submit] insert error:', error);
    /* ESTE es el punto de la pérdida en silencio: el visitante mandó su
       consulta y NO quedó lead. El ledger lo deja registrado para que la
       reconciliación lo detecte. */
    await ledger('error', { errorCode: 'lead_insert_error', detalle: error?.message });
    return jsonResponse(500, { error: 'No pudimos registrar tu consulta. Probá de nuevo.' }, req);
  }

  /* SLA de primer contacto (2026-11-02): el lead del landing nace con plazo —
     tarea "Primer contacto" en la Agenda + next_followup_at. Sin teléfono
     pero con email, la tarea sale con contact_type='email'. */
  if (newLead.id) {
    await ensureFirstContactTask(supabase, newLead.id, {
      channelLabel: isHandoff ? 'whatsapp' : 'web',
      phone: telHandoff || null,
    });
  }

  await ledger('ok', { leadId: newLead.id });
  return jsonResponse(200, { ok: true }, req);
});
