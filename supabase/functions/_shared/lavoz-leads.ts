/* ============================================================
   lavoz-leads — La Voz → CRM: ingesta de consultas (código compartido)

   POR QUÉ EXISTE (investigación 2026-12-14):
   La Voz NO tiene API ni carga masiva (verificado: sin API en FAQ/Términos/
   sitemap, el único JSON del front es /api/auth/me, y el portal está detrás
   de Cloudflare Turnstile). Peor todavía: **NO linkifica las URLs de la
   descripción** — se comprobó contra un aviso de otro anunciante con
   "http:www.krainmobiliaria.com.ar" en el texto: la URL aparece como TEXTO
   plano, sin <a href>. Por eso NO existe un "link de captura" como en el
   sitio: una URL en la descripción no lleva a nadie a ningún lado.

   El canal REAL de las consultas es el bloque "Contactar al Anunciante" de
   La Voz, que renderiza botones "Whatsapp" y "Teléfono" con los datos del
   anunciante (seller_phone / seller_whatsapp / seller_mail) y un mensaje
   precargado con el aviso. O sea: la consulta llega a un WhatsApp/email y
   NUNCA entra sola al CRM.

   Este módulo es el ÚNICO punto de ingesta de consultas de La Voz: crea o
   consolida el lead, lo vincula a la propiedad, deja la nota en el timeline
   y arranca el SLA de primer contacto (mismo patrón que RELA y que el
   handoff de WhatsApp del sitio).

   REGLAS:
   - Dedupe por identidad (email o últimos 10 dígitos del teléfono) sobre
     leads NO terminales. Primero se busca uno del MISMO canal (source=
     'lavoz'); si no hay, se busca en cualquier canal (la misma persona no
     puede quedar con dos leads: el de La Voz se consolida en el que ya
     existe y queda trazado en su timeline).
   - La propiedad se resuelve por: código interno (DA-P0023), id de la fila
     de la voz_listings, o el id numérico del aviso en La Voz (5676473 —
     sale del link pegado en el mensaje de WhatsApp).
   - La etapa inicial es 'nuevo' (label REAL del enum lead_stage) y el
     origen es 'lavoz' (origen canónico del admin).
   ============================================================ */

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { ensureFirstContactTask } from './firstContact.ts';

type Db = SupabaseClient;

export const LAVOZ_CONTACT_LABEL = 'Consulta de La Voz';
export const LAVOZ_ANON_NAME = 'Consulta La Voz (anónimo)';
/** Etapas terminales REALES del enum lead_stage (nunca inventar labels). */
export const LAVOZ_TERMINAL_STAGES_EXCL = '("cerrado_ganado","cerrado_perdido")';

export interface LavozContactInput {
  nombre?: string | null;
  email?: string | null;
  phone?: string | null;
  mensaje?: string | null;
  /** Código interno de la propiedad (DA-P0023). */
  propertyCode?: string | null;
  /** Id de la fila de la voz_listings (el aviso preparado). */
  listingId?: string | null;
  /** Id numérico del aviso en La Voz (sale del link pegado). */
  adId?: string | number | null;
  /** Texto libre (mensaje de WhatsApp/email): se busca código o link. */
  texto?: string | null;
}

export interface LavozIngestResult {
  lead_id: string;
  created: boolean;
  consolidated: boolean;
  property_id: string | null;
  property_code: string | null;
}

/* ── Detección de referencias dentro de un texto pegado ───────────────── */

/** Código interno de la propiedad (DA-P0023) que aparece en el texto. */
export function detectarCodigoLavoz(texto: string | null | undefined): string | null {
  const m = String(texto || '').match(/\b([A-Z]{2}-P\d{4})\b/i);
  return m ? m[1].toUpperCase() : null;
}

/**
 * Id numérico del aviso de La Voz que aparece en el texto.
 * Acepta el link real (/avisos/inmuebles/casa/5676473/slug) y la forma
 * escrita ("aviso 5676473", "n° 5676473").
 */
export function detectarAdIdLavoz(texto: string | null | undefined): string | null {
  const t = String(texto || '');
  /* El link real tiene VARIOS segmentos antes del id:
     /avisos/inmuebles/casa/5676473/slug-del-aviso */
  const link = t.match(/lavoz\.com\.ar\/avisos\/(?:[a-z0-9-]+\/)+(\d{5,})/i)
    || t.match(/\/avisos\/(?:[a-z0-9-]+\/)+(\d{5,})/i);
  if (link) return link[1];
  const escrito = t.match(/\b(?:aviso|avisos|n[°ºo])\s*#?\s*(\d{5,})\b/i);
  return escrito ? escrito[1] : null;
}

/* ── Resolución de la propiedad ───────────────────────────────────────── */

export interface LavozPropertyRef {
  propertyId: string | null;
  propertyCode: string | null;
  agentId: string | null;
}

export async function resolveLavozProperty(
  supabase: Db,
  input: LavozContactInput,
): Promise<LavozPropertyRef> {
  let propertyId: string | null = null;
  let propertyCode: string | null = null;

  const codigo = String(input.propertyCode || '').trim().toUpperCase();
  const adId = input.adId != null && String(input.adId).trim() !== ''
    ? String(input.adId).trim()
    : null;
  const texto = [input.texto, input.mensaje].filter(Boolean).join('\n');
  const codigoDetectado = /^[A-Z]{2}-P\d{4}$/.test(codigo)
    ? codigo
    : detectarCodigoLavoz(texto);
  const adIdDetectado = adId || detectarAdIdLavoz(texto);

  /* 1) La fila del aviso (la que preparó el CRM): trae property_id y el
   *    código de la propiedad en el payload. */
  if (!propertyId && input.listingId) {
    const { data } = await supabase
      .from('lavoz_listings')
      .select('property_id, payload')
      .eq('id', String(input.listingId))
      .maybeSingle();
    if (data?.property_id) {
      propertyId = String(data.property_id);
      const code = (data.payload as { property_code?: string } | null)?.property_code;
      if (code) propertyCode = String(code);
    }
  }

  /* 2) Código interno de la propiedad. */
  if (!propertyId && codigoDetectado) {
    const { data } = await supabase
      .from('properties')
      .select('id, property_code')
      .eq('property_code', codigoDetectado)
      .is('deleted_at', null)
      .maybeSingle();
    if (data?.id) {
      propertyId = String(data.id);
      propertyCode = String(data.property_code || codigoDetectado);
    }
  }

  /* 3) Id numérico del aviso de La Voz (sale del link del mensaje). */
  if (!propertyId && adIdDetectado) {
    const patron = '%/' + adIdDetectado + '/%';
    const { data } = await supabase
      .from('lavoz_listings')
      .select('property_id, payload')
      .like('ad_url', patron)
      .limit(1)
      .maybeSingle();
    if (data?.property_id) {
      propertyId = String(data.property_id);
      const code = (data.payload as { property_code?: string } | null)?.property_code;
      if (code) propertyCode = String(code);
    }
  }

  if (!propertyId) return { propertyId: null, propertyCode: null, agentId: null };

  /* El broker de la propiedad es el agente natural del lead. */
  const { data: prop } = await supabase
    .from('properties')
    .select('agent_id, property_code')
    .eq('id', propertyId)
    .maybeSingle();
  if (prop?.property_code) propertyCode = String(prop.property_code);

  return {
    propertyId,
    propertyCode,
    agentId: (prop?.agent_id as string | undefined) ?? null,
  };
}

/* ── Dedupe ───────────────────────────────────────────────────────────── */

/**
 * Lead consolidable: primero del MISMO canal (source='lavoz'); si no hay,
 * de cualquier canal (la persona ya existe en el CRM → la consulta se
 * pega a ese lead en vez de duplicarlo).
 * Nunca sobre etapas terminales (cerrado_ganado / cerrado_perdido).
 */
export async function findConsolidableLavozLead(
  supabase: Db,
  email: string | null,
  phone: string | null,
) {
  const filters: string[] = [];
  if (email) filters.push(`email.eq.${email}`);
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length >= 10) filters.push(`phone.ilike.%${digits.slice(-10)}%`);
  if (!filters.length) return null;

  const base = () => supabase
    .from('leads')
    .select('id, full_name, email, phone, whatsapp, notes, stage, property_id, source')
    .is('deleted_at', null)
    .not('stage', 'in', LAVOZ_TERMINAL_STAGES_EXCL)
    .or(filters.join(','));

  const { data, error } = await base().eq('source', 'lavoz')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) console.error('[lavoz-leads] findConsolidable (lavoz) query error', error);
  if (data) return data as Record<string, unknown>;

  /* Misma persona, otro canal (web, ML, RELA...): se consolida igual. */
  const { data: otro, error: errorOtro } = await base()
    .gte('created_at', new Date(Date.now() - 60 * 86400000).toISOString())
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (errorOtro) console.error('[lavoz-leads] findConsolidable (otros canales) query error', errorOtro);
  return (otro ?? null) as Record<string, unknown> | null;
}

/* ── Ingesta ──────────────────────────────────────────────────────────── */

/**
 * Punto ÚNICO de entrada de una consulta de La Voz.
 * Crea el lead o consolida el existente, vincula la propiedad, deja la
 * nota en el timeline y arranca el SLA de primer contacto.
 */
export async function ingestLavozContact(
  supabase: Db,
  input: LavozContactInput,
): Promise<LavozIngestResult> {
  const nombre = String(input.nombre || '').trim();
  const email = String(input.email || '').trim().toLowerCase() || null;
  const phone = String(input.phone || '').trim() || null;
  const mensaje = String(input.mensaje || '').trim() || null;

  const { propertyId, propertyCode, agentId } = await resolveLavozProperty(supabase, input);
  const refTexto = propertyCode ? `Aviso ${propertyCode}` : 'Aviso de La Voz';

  if (nombre || email || phone) {
    const existing = await findConsolidableLavozLead(supabase, email, phone);
    if (existing) {
      const leadId = String(existing.id);
      const patch: Record<string, string> = {};
      if (!existing.email && email) patch.email = email;
      if (!existing.phone && phone) patch.phone = phone;
      if (!existing.whatsapp && phone) patch.whatsapp = phone;
      if (String(existing.full_name || '').startsWith('Consulta La Voz') && nombre) {
        patch.full_name = nombre;
      }
      if (Object.keys(patch).length) {
        await supabase.from('leads').update(patch).eq('id', leadId);
      }
      /* La nota va SIEMPRE al timeline: es la traza de la consulta. */
      await supabase.from('lead_activities').insert({
        lead_id: leadId,
        activity_type: 'note',
        title: `${LAVOZ_CONTACT_LABEL} · ${refTexto}`,
        description: mensaje || `Consulta recibida por La Voz (${refTexto})`,
      });
      /* Si el lead no tenía esta propiedad, se vincula (lead_properties). */
      if (propertyId && propertyId !== existing.property_id) {
        const { data: link } = await supabase
          .from('lead_properties')
          .select('lead_id, property_id')
          .eq('lead_id', leadId)
          .eq('property_id', propertyId)
          .maybeSingle();
        if (!link) {
          await supabase.from('lead_properties').insert({
            lead_id: leadId,
            property_id: propertyId,
            created_at: new Date().toISOString(),
          });
        }
      }
      await ensureFirstContactTask(supabase, leadId, { phone, channelLabel: 'La Voz' });
      return {
        lead_id: leadId,
        created: false,
        consolidated: true,
        property_id: propertyId,
        property_code: propertyCode,
      };
    }
  }

  const record: Record<string, unknown> = {
    full_name: nombre || LAVOZ_ANON_NAME,
    email,
    phone,
    whatsapp: phone,
    notes: `[${LAVOZ_CONTACT_LABEL}] ${mensaje || 'Consulta recibida por La Voz'} · ${refTexto}`,
    source: 'lavoz',
    stage: 'nuevo',
    property_id: propertyId,
  };
  if (agentId) record.assigned_to = agentId;

  const { data: lead, error } = await supabase
    .from('leads')
    .insert(record)
    .select('id')
    .single();
  if (error) throw error;

  const leadId = String(lead.id);
  await supabase.from('lead_activities').insert({
    lead_id: leadId,
    activity_type: 'note',
    title: `${LAVOZ_CONTACT_LABEL} · ${refTexto}`,
    description: mensaje || `Consulta recibida por La Voz (${refTexto})`,
  });
  await ensureFirstContactTask(supabase, leadId, { phone, channelLabel: 'La Voz' });

  return {
    lead_id: leadId,
    created: true,
    consolidated: false,
    property_id: propertyId,
    property_code: propertyCode,
  };
}
