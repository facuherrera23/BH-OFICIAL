// ============================================================
// notify-new-lead — Aviso por email cuando entra un lead nuevo.
// La dispara el trigger trg_leads_notify_insert (pg_net) con
// body { lead_id }. La función re-lee el lead con service role:
// si no existe no se envía nada (nada que spoofear sin un UUID real).
// Email vía Brevo (mismo patrón que el resto del proyecto).
// verify_jwt: false (la llamada viene de pg_net, sin JWT).
// ============================================================

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { jsonResponse, optionsResponse } from '../_shared/http.ts';
import { registrarEnvio } from '../_shared/envios.ts';
import { checkRateLimit } from '../_shared/rate-limit.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SERVICE_ROLE_KEY') ?? '';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return optionsResponse(req);
  if (req.method !== 'POST') return jsonResponse(405, { error: 'Método no permitido' }, req);

  /* AUDIT T5 (31/12/2026): la función corre SIN JWT (la llama el trigger vía
     pg_net) y antes NO tenía límite de peticiones: con un lead_id válido se
     reenviaba el correo cuantas veces se quisiera (spam a los admins + cuota
     de Brevo agotada = avisos reales perdidos). Rate-limit por IP como
     disincentivo — FAIL-OPEN a propósito: si rate_limit_logs falla, la
     notificación de un lead NO puede perderse. La traba real es la
     idempotencia por lead (crm_envios) más abajo. */
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? req.headers.get('x-real-ip') ?? 'unknown';
  const rl = await checkRateLimit('notify-new-lead', clientIp, true);
  if (!rl.allowed) {
    return jsonResponse(429, { error: 'Demasiadas notificaciones; intentá en ' + (rl.retryAfter ?? 60) + 's' }, req);
  }

  const body = await req.json().catch(() => ({})) as { lead_id?: string };
  const leadId = body.lead_id ?? '';
  if (!UUID_RE.test(leadId)) return jsonResponse(400, { error: 'lead_id inválido' }, req);

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  const { data: lead, error } = await supabase
    .from('leads')
    .select('id, full_name, email, phone, whatsapp, source, preferred_zone, budget_usd, notes, stage, created_at')
    .eq('id', leadId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error || !lead) return jsonResponse(404, { error: 'Lead no encontrado' }, req);

  /* AUDIT T5 #idempotencia (31/12/2026): UN envío exitoso por lead. Si
     crm_envios ya tiene un 'enviado' para este origen+lead, la llamada se
     responde sin reenviar (el trigger dispara una vez por INSERT; cualquier
     llamada repetida con el mismo lead_id es replay/spam). Los envíos
     FALLIDOS ('error') SÍ pueden reintentarse. Fail-open: si la lectura
     falla, se envía igual (perder el aviso es peor que un duplicado
     eventual). Limitación conocida: dos llamadas simultáneas perfectas
     podrían colarse ambas — cerrarla del todo requiere un índice único
     parcial en crm_envios (migración, pendiente de aprobación del dueño). */
  const { data: yaEnviado, error: enviosErr } = await supabase
    .from('crm_envios')
    .select('id')
    .eq('origen', 'notify_new_lead')
    .eq('lead_id', leadId)
    .eq('estado', 'enviado')
    .limit(1)
    .maybeSingle();
  if (!enviosErr && yaEnviado) {
    return jsonResponse(200, { ok: true, skipped: 'ya_notificado', lead_id: leadId }, req);
  }
  if (enviosErr) {
    console.error('[notify-new-lead] no se pudo chequear idempotencia (fail-open):', enviosErr.message);
  }

  /* AUDIT T5 #anti-replay (31/12/2026): rechazar leads ANTIGUOS. El trigger
     dispara al INSERT (created_at ≈ now); una llamada con un lead de hace
     más de 30 días es un replay o un disparo manual viejo. Umbral generoso
     para no bloquear ningún flujo legítimo. */
  const leadAgeMs = Date.now() - new Date(lead.created_at).getTime();
  const MAX_LEAD_AGE_MS = 30 * 24 * 60 * 60 * 1000;
  if (Number.isFinite(leadAgeMs) && leadAgeMs > MAX_LEAD_AGE_MS) {
    const ageDays = Math.floor(leadAgeMs / 86400000);
    await registrarEnvio(supabase, {
      origen: 'notify_new_lead', /* MISMO origen (guion bajo) que el resto de
                                    los registros de esta función y el que
                                    busca el chequeo de idempotencia */
      estado: 'omitido',
      lead_id: leadId,
      asunto: `Nuevo lead: ${lead.full_name} (${lead.source ?? 'web'})`,
      error: 'lead demasiado antiguo (replay rechazado)',
      metadata: { lead_age_days: ageDays, lead_stage: lead.stage, lead_source: lead.source },
    });
    return jsonResponse(200, { skipped: 'lead_antiguo', age_days: ageDays }, req);
  }

  /* 2026-12-01: los leads de ZonaProp (RELA) NO generan email.
     Decisión del dueño: "no quiero mandar mas correos si no es necesario".
     Una consulta de ZonaProp deja nombre/teléfono y aviso de origen: el
     lead entra al CRM para que el agente lo trabaje, pero el aviso por
     correo es ruido (y llegaban en oleadas, uno por mensaje).
     Se deja traza en `crm_envios` (estado 'omitido') para que el silencio
     sea auditable y no parezca que el envío se rompió. */
  const SIN_EMAIL_SOURCES = ['rela_zonaprop'];
  const leadSource = String(lead.source ?? '');
  if (SIN_EMAIL_SOURCES.includes(leadSource)) {
    await registrarEnvio(supabase, {
      origen: 'notify_new_lead',
      estado: 'omitido',
      lead_id: leadId,
      asunto: `Nuevo lead: ${lead.full_name} (${leadSource})`,
      error: 'sin email por origen (decisión del dueño)',
      metadata: { lead_stage: lead.stage, lead_source: leadSource, omitido_por: 'source_sin_email' },
    });
    return jsonResponse(200, { skipped: 'sin email por origen', source: leadSource }, req);
  }

  // Destinatarios: super_admins activos
  const { data: admins } = await supabase
    .from('profiles')
    .select('email')
    .eq('role', 'super_admin')
    .eq('is_active', true);
  const recipients = (admins || []).map(a => a.email).filter(e => typeof e === 'string' && e.includes('@'));
  if (!recipients.length) {
    await registrarEnvio(supabase, {
      origen: 'notify_new_lead',
      estado: 'omitido',
      lead_id: leadId,
      asunto: `Nuevo lead: ${lead.full_name} (${lead.source ?? 'web'})`,
      error: 'sin destinatarios (ningún super_admin activo con email)',
      metadata: { lead_stage: lead.stage, lead_source: lead.source },
    });
    return jsonResponse(200, { skipped: 'sin destinatarios' }, req);
  }

  let brevoKey = Deno.env.get('BREVO_API_KEY') ?? '';
  if (!brevoKey) {
    const { data: settings } = await supabase
      .from('app_settings').select('value').eq('key', 'integrations').maybeSingle();
    brevoKey = (settings?.value as Record<string, string> | null)?.brevo_api_key ?? '';
  }
  const resendKey = Deno.env.get('RESEND_API_KEY') ?? '';
  if (!brevoKey && !resendKey) {
    /* Traza del envío fallido (P0-4): el trigger de `crm_envios` abre la
       alerta `crm_email_broken` (una por día) y la auto-resuelve con el
       primer envío OK. Antes esta alerta se acumulaba para siempre. */
    await registrarEnvio(supabase, {
      origen: 'notify_new_lead',
      estado: 'error',
      lead_id: leadId,
      asunto: `Nuevo lead: ${lead.full_name} (${lead.source ?? 'web'})`,
      destinatario: recipients.join(', '),
      proveedor: 'ninguno',
      error: 'sin API key de email (Brevo/Resend)',
      metadata: { lead_stage: lead.stage, lead_source: lead.source },
    });
    return jsonResponse(200, { skipped: 'sin API key de email (Brevo/Resend)' }, req);
  }

  const rows: Array<[string, string]> = [
    ['Nombre', esc(lead.full_name)],
    ['Email', esc(lead.email || '—')],
    ['Teléfono', esc(lead.phone || lead.whatsapp || '—')],
    ['Origen', esc(lead.source || '—')],
    ['Zona', esc(lead.preferred_zone || '—')],
    ['Presupuesto', lead.budget_usd ? 'USD ' + Number(lead.budget_usd).toLocaleString('es-AR') : '—'],
  ];
  const html = `
    <div style="font-family: Inter, sans-serif; max-width: 600px; margin: 0 auto;">
      <h2 style="color: #1a1a2e;">Nuevo prospecto en el CRM</h2>
      <table cellpadding="6" style="border-collapse: collapse;">
        ${rows.map(([k, v]) => `<tr><td style="color:#666;"><strong>${k}</strong></td><td>${v}</td></tr>`).join('')}
      </table>
      ${lead.notes ? `<p style="background:#f5f5f5;padding:12px;border-radius:8px;">${esc(lead.notes).replace(/\n/g, '<br>')}</p>` : ''}
      <p style="margin-top:16px;">
        <a href="https://bienenhaus.com.ar/admin.html#tab-leads"
           style="background:#c9a96e;color:#141414;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:700;">
          Abrir en el panel
        </a>
      </p>
    </div>`;

  const subject = `Nuevo lead: ${lead.full_name} (${lead.source ?? 'web'})`;
  const proveedor = brevoKey ? 'brevo' : 'resend';
  let sendRes: Response;
  if (brevoKey) {
    sendRes = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': brevoKey },
      body: JSON.stringify({
        sender: { name: 'BIENENHAUS CRM', email: 'noreply@bienenhaus.com.ar' },
        to: recipients.map(email => ({ email })),
        subject,
        htmlContent: html,
      }),
    });
  } else {
    sendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${resendKey}` },
      body: JSON.stringify({
        from: 'BIENENHAUS CRM <no-reply@bienenhaus.com.ar>',
        to: recipients,
        subject,
        html,
      }),
    });
  }
  if (!sendRes.ok) {
    const txt = await sendRes.text();
    console.error('[notify-new-lead] email provider error:', txt);
    await registrarEnvio(supabase, {
      origen: 'notify_new_lead',
      estado: 'error',
      lead_id: leadId,
      asunto: subject,
      destinatario: recipients.join(', '),
      proveedor,
      error: `${sendRes.status}: ${txt}`.slice(0, 900),
      metadata: { lead_stage: lead.stage, lead_source: lead.source, destinatarios: recipients.length },
    });
    return jsonResponse(502, { error: 'Falló el envío de email' }, req);
  }

  /* Traza del envío OK (P0-4). El trigger auto-resuelve la alerta
     `crm_email_broken` abierta: "están caídas" deja de ser cierto. */
  await registrarEnvio(supabase, {
    origen: 'notify_new_lead',
    estado: 'enviado',
    lead_id: leadId,
    asunto: subject,
    destinatario: recipients.join(', '),
    proveedor,
    metadata: {
      lead_stage: lead.stage,
      lead_source: lead.source,
      destinatarios: recipients.length,
    },
  });

  return jsonResponse(200, { ok: true, notified: recipients.length }, req);
});
