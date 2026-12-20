import { createClient } from 'npm:@supabase/supabase-js@2';
import { jsonResponse, optionsResponse } from '../_shared/http.ts';

interface DigestConfig {
  brevo_api_key?: string;
  brevo_sender_email?: string;
  brevo_sender_name?: string;
  recipients?: string[];
  include_kpis?: boolean;
  include_rankings?: boolean;
  include_alerts?: boolean;
  include_trends?: boolean;
  include_unassigned?: boolean;
  dashboard_url?: string;
}

async function getConfig(supabase: ReturnType<typeof createClient>): Promise<DigestConfig> {
  const { data } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", "integrations")
    .single();

  const integrations = data?.value || {};

  return {
    brevo_api_key: Deno.env.get("BREVO_API_KEY") || integrations.brevo_api_key,
    brevo_sender_email: Deno.env.get("BREVO_SENDER_EMAIL") || integrations.brevo_sender_email || "noreply@bienenhaus.com.ar",
    brevo_sender_name: Deno.env.get("BREVO_SENDER_NAME") || integrations.brevo_sender_name || "Bienenhaus Supervisión",
    recipients: integrations.supervision_digest_recipients || [],
    include_kpis: integrations.supervision_digest_kpis ?? true,
    include_rankings: integrations.supervision_digest_rankings ?? true,
    include_alerts: integrations.supervision_digest_alerts ?? true,
    include_trends: integrations.supervision_digest_trends ?? true,
    include_unassigned: integrations.supervision_digest_unassigned ?? true,
    dashboard_url: Deno.env.get("DASHBOARD_URL") || "https://bienenhaus.com.ar/admin.html",
  };
}

async function sendBrevoEmail(
  config: DigestConfig,
  to: string[],
  subject: string,
  htmlContent: string,
  textContent: string
): Promise<{ success: boolean; error?: string; messageId?: string }> {
  if (!config.brevo_api_key) {
    return { success: false, error: "Brevo API key not configured" };
  }

  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": config.brevo_api_key,
        "Content-Type": "application/json",
        "Accept": "application/json",
      },
      body: JSON.stringify({
        sender: { email: config.brevo_sender_email, name: config.brevo_sender_name },
        to: to.map(email => ({ email })),
        subject,
        htmlContent,
        textContent,
      }),
    });

    const result = await res.json().catch(() => ({}));

    if (!res.ok) {
      /* El detalle de Brevo (puede traer internals) va a los logs; el error
         que se devuelve/audita es genérico + el status (no sensible). */
      console.error("supervision-digest Brevo error:", res.status, JSON.stringify(result).slice(0, 300));
      return { success: false, error: `Brevo error ${res.status}` };
    }

    return { success: true, messageId: result.messageId };
  } catch (err) {
    console.error("supervision-digest Brevo exception:", err);
    return { success: false, error: "Brevo exception" };
  }
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const NUM_FORMAT = new Intl.NumberFormat("es-AR");
function formatNumber(n: number): string {
  return NUM_FORMAT.format(n);
}

async function fetchDigestData(supabase: ReturnType<typeof createClient>) {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const now = new Date().toISOString();

  /* Agregación exacta server-side vía RPC (migración 20261015000003).
     La versión anterior traía audit_log/supervision_alerts con select("*"):
     PostgREST capa en 1000 filas (actionsTotal clavado en 1000; uniqueUsers 0
     por el sample oldest-first) y filtraba por a.severity — columna que
     audit_log no tiene (usa status: success|error + error_code), por eso
     Exitosas/Fallidas daban siempre 0. */
  const [statsRes, usersRes, ytPublishedRes, ytFailedRes, ytPendingRes, slaRes, channelsRes] = await Promise.all([
    supabase.rpc("supervision_digest_stats", { p_from: weekAgo, p_to: now } as any),
    supabase.from("profiles").select("id, full_name, email, role").eq("is_active", true),
    /* Contenido / YouTube: el digest también mira el módulo de contenido.
       head:true + count:exact → solo el número, sin traer filas. */
    supabase.from("social_posts").select("id", { count: "exact", head: true })
      .eq("platform", "youtube").eq("status", "published").gte("created_at", weekAgo),
    supabase.from("social_posts").select("id", { count: "exact", head: true })
      .eq("platform", "youtube").eq("status", "failed").gte("created_at", weekAgo),
    supabase.from("social_posts").select("id", { count: "exact", head: true })
      .eq("platform", "youtube").eq("status", "publishing"),
    /* SLA de primer contacto (migración 20261102000001): dónde muere el
       funnel comercial — leads contactados en <2h / 2-24h / >24h / nunca. */
    supabase.rpc("supervision_digest_contact_sla", { p_from: weekAgo, p_to: now } as any),
    /* Canales de captación (migración 20261103000001): dónde NACIERON los
       leads de la semana, por source y por UTM, con la semana previa
       como delta. Es la medición del cartel QR y del post de Google Business. */
    supabase.rpc("supervision_digest_lead_channels", { p_from: weekAgo, p_to: now } as any),
  ]);

  const stats = (statsRes.data || {}) as any;
  const profiles = (usersRes.data || []) as any[];
  const profileMap = new Map(profiles.map(u => [u.id, u]));
  const userNames: Record<string, string> = {};
  profiles.forEach(u => { userNames[u.id] = u.full_name || u.email || u.id; });

  const k = stats.kpis || {};
  const al = stats.alerts || {};

  const resolveUser = (uid: string): { name: string; email: string } => {
    const p = profileMap.get(uid);
    return { name: p?.full_name || p?.email || uid, email: p?.email || "" };
  };

  const topUsers: [string, any][] = (stats.byUser || []).map((u: any) => {
    const { name, email } = resolveUser(u.user_id);
    return [u.user_id, { count: u.count, name, email, errors: u.errors, sensitive: u.sensitive }];
  });

  const topModules: [string, any][] = (stats.byModule || []).map((m: any) =>
    [m.module, { count: m.count, errors: m.errors }]);

  const topErrors: [string, number][] = (stats.errorsByUser || []).map((u: any) => [u.user_id, u.count]);
  const topSensitive: [string, number][] = (stats.sensitiveByUser || []).map((u: any) => [u.user_id, u.count]);

  /* El HTML consume trends.dailyActivity como Record con labels es-AR.
     La serie viene por día ART desde la RPC. */
  const dailyActivity: Record<string, { total: number; errors: number; alerts: number }> = {};
  (stats.dailyActivity || []).forEach((d: any) => {
    const date = new Date(d.date + "T12:00:00Z");
    const dayKey = date.toLocaleDateString("es-AR", { weekday: "short", day: "2-digit", month: "short" });
    dailyActivity[dayKey] = { total: d.total, errors: d.errors, alerts: d.alerts };
  });

  const unassignedCritical = (al.unassignedCritical || []).map((a: any) => ({
    id: a.id,
    title: a.title,
    severity: a.severity,
    module: a.module,
    user: a.user,
    created: formatDateTime(a.created_at),
  }));

  return {
    period: {
      start: formatDate(weekAgo),
      end: formatDate(now),
      generated: formatDateTime(now),
    },
    kpis: {
      uniqueUsers: k.uniqueUsers ?? 0,
      actionsTotal: k.actionsTotal ?? 0,
      actionsToday: k.actionsToday ?? 0,
      successCount: k.successCount ?? 0,
      errorCount: k.errorCount ?? 0,
      sensitiveCount: k.sensitiveCount ?? 0,
      exportsCount: k.exportsCount ?? 0,
      bulkOpsCount: k.bulkOpsCount ?? 0,
      openAlerts: k.openAlerts ?? 0,
      criticalAlerts: k.criticalAlerts ?? 0,
      highAlerts: k.highAlerts ?? 0,
      unassignedAlerts: k.unassignedAlerts ?? 0,
    },
    rankings: {
      topUsers,
      topModules,
      topErrors,
      topSensitive,
    },
    alerts: {
      bySeverity: al.bySeverity || {},
      byModule: al.byModule || {},
      unassignedCritical,
    },
    trends: {
      dailyActivity,
    },
    /* Bloque Contenido (YouTube): publicados/fallidos en la semana + colgados. */
    contenido: {
      youtubePublished: ytPublishedRes.count || 0,
      youtubeFailed: ytFailedRes.count || 0,
      youtubePending: ytPendingRes.count || 0,
    },
    /* SLA de primer contacto (RPC supervision_digest_contact_sla). */
    contactSla: (slaRes.data || {}) as any,
    /* Canales de captación (RPC supervision_digest_lead_channels). */
    leadChannels: (channelsRes.data || {}) as any,
    userNames,
    meta: {
      totalAuditEvents: stats.meta?.totalAuditEvents ?? k.actionsTotal ?? 0,
      totalAlerts: stats.meta?.totalAlerts ?? 0,
    },
  };
}

function buildEmailHTML(data: any, config: DigestConfig): string {
  const d = data;
  const dashboardUrl = config.dashboard_url || "https://bienenhaus.com.ar/admin.html";
  const periodLabel = `${d.period.start} – ${d.period.end}`;

  const severityColors = {
    critical: "#EF4444",
    high: "#F97316",
    medium: "#FFB800",
    low: "#3B82F6",
    info: "#1FC8C3",
  };

  const kpiCards = d.kpis ? `
    <table role="presentation" style="width:100%;border-collapse:collapse;margin-bottom:24px;">
      <tr>
        <td style="width:20%;padding:8px;"><div style="background:#fafafa;border-radius:8px;padding:16px;text-align:center;border:1px solid #eee;"><div style="font-size:11px;color:#888;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;">Usuarios Activos</div><div style="font-size:24px;font-weight:700;color:#111;">${formatNumber(d.kpis.uniqueUsers)}</div></div></td>
        <td style="width:20%;padding:8px;"><div style="background:#fafafa;border-radius:8px;padding:16px;text-align:center;border:1px solid #eee;"><div style="font-size:11px;color:#888;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;">Acciones Totales</div><div style="font-size:24px;font-weight:700;color:#111;">${formatNumber(d.kpis.actionsTotal)}</div></div></td>
        <td style="width:20%;padding:8px;"><div style="background:#fafafa;border-radius:8px;padding:16px;text-align:center;border:1px solid #eee;"><div style="font-size:11px;color:#888;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;">Exitosas</div><div style="font-size:24px;font-weight:700;color:${severityColors.info};">${formatNumber(d.kpis.successCount)}</div></div></td>
        <td style="width:20%;padding:8px;"><div style="background:#fafafa;border-radius:8px;padding:16px;text-align:center;border:1px solid #eee;"><div style="font-size:11px;color:#888;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;">Fallidas</div><div style="font-size:24px;font-weight:700;color:${severityColors.critical};">${formatNumber(d.kpis.errorCount)}</div></div></td>
        <td style="width:20%;padding:8px;"><div style="background:#fafafa;border-radius:8px;padding:16px;text-align:center;border:1px solid #eee;"><div style="font-size:11px;color:#888;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;">Alertas Abiertas</div><div style="font-size:24px;font-weight:700;color:${severityColors.high};">${formatNumber(d.kpis.openAlerts)}</div></div></td>
      </tr>
    </table>
  ` : "";

  const rankingTable = (title: string, items: [string, any][], keyLabel: string, valueLabel: string, getValue: (v: any) => number, getLabel: (k: string, v: any) => string) => {
    if (!items.length) return "";
    return `
      <h3 style="margin:24px 0 12px;font-size:16px;color:#111;">${title}</h3>
      <table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="background:#f4f4f4;">
            <th style="padding:10px;text-align:left;border-bottom:2px solid #ddd;">${keyLabel}</th>
            <th style="padding:10px;text-align:right;border-bottom:2px solid #ddd;">${valueLabel}</th>
          </tr>
        </thead>
        <tbody>
          ${items.map(([key, val], i) => `
            <tr style="${i % 2 === 0 ? "background:#fafafa;" : ""}">
              <td style="padding:10px;border-bottom:1px solid #eee;">${i + 1}. ${getLabel(key, val)}</td>
              <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;font-weight:600;color:#111;">${formatNumber(getValue(val))}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    `;
  };

  const alertsTable = () => {
    if (!d.alerts?.bySeverity) return "";
    const total = Object.values(d.alerts.bySeverity).reduce((a: number, b: number) => a + b, 0);
    if (!total) return "";
    return `
      <h3 style="margin:24px 0 12px;font-size:16px;color:#111;">Alertas por Severidad</h3>
      <table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="background:#f4f4f4;">
            <th style="padding:10px;text-align:left;border-bottom:2px solid #ddd;">Severidad</th>
            <th style="padding:10px;text-align:right;border-bottom:2px solid #ddd;">Cantidad</th>
          </tr>
        </thead>
        <tbody>
          ${Object.entries(d.alerts.bySeverity).map(([sev, count]) => `
            <tr>
              <td style="padding:10px;border-bottom:1px solid #eee;"><span style="color:${severityColors[sev as keyof typeof severityColors] || "#111"};font-weight:600;">●</span> ${sev.charAt(0).toUpperCase() + sev.slice(1)}</td>
              <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;font-weight:600;">${formatNumber(count)}</td>
            </tr>
          `).join("")}
          <tr style="background:#f4f4f4;font-weight:700;">
            <td style="padding:10px;border-top:2px solid #ddd;">Total</td>
            <td style="padding:10px;text-align:right;border-top:2px solid #ddd;">${formatNumber(total)}</td>
          </tr>
        </tbody>
      </table>
    `;
  };

  const unassignedAlerts = () => {
    if (!d.alerts?.unassignedCritical?.length) return "";
    return `
      <h3 style="margin:24px 0 12px;font-size:16px;color:#111;">⚠️ Alertas Críticas/Alta Sin Asignar (${d.alerts.unassignedCritical.length})</h3>
      <table role="presentation" style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead>
          <tr style="background:#fef2f2;">
            <th style="padding:10px;text-align:left;border-bottom:2px solid #fecaca;">Alerta</th>
            <th style="padding:10px;text-align:center;border-bottom:2px solid #fecaca;">Severidad</th>
            <th style="padding:10px;text-align:left;border-bottom:2px solid #fecaca;">Módulo</th>
            <th style="padding:10px;text-align:left;border-bottom:2px solid #fecaca;">Usuario</th>
            <th style="padding:10px;text-align:center;border-bottom:2px solid #fecaca;">Creada</th>
          </tr>
        </thead>
        <tbody>
          ${d.alerts.unassignedCritical.map(a => `
            <tr style="border-bottom:1px solid #fecaca;">
              <td style="padding:10px;font-weight:500;color:#991b1b;">${a.title}</td>
              <td style="padding:10px;text-align:center;"><span style="background:${severityColors[a.severity as keyof typeof severityColors]};color:#fff;padding:2px 8px;border-radius:99px;font-size:10px;font-weight:600;">${a.severity.toUpperCase()}</span></td>
              <td style="padding:10px;color:#7f1d1d;">${a.module}</td>
              <td style="padding:10px;color:#7f1d1d;">${a.user}</td>
              <td style="padding:10px;text-align:center;color:#7f1d1d;font-size:11px;">${a.created}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
      <p style="margin-top:12px;text-align:center;"><a href="${dashboardUrl}#tab-supervision" style="display:inline-block;background:#EF4444;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;">Ver todas en Centro de Supervisión</a></p>
    `;
  };

  const trendChart = () => {
    if (!d.trends?.dailyActivity) return "";
    const days = Object.entries(d.trends.dailyActivity);
    const maxTotal = Math.max(...days.map(([, v]) => v.total));
    const maxErrors = Math.max(...days.map(([, v]) => v.errors));
    return `
      <h3 style="margin:24px 0 12px;font-size:16px;color:#111;">Tendencia Semanal (Actividad / Errores / Alertas)</h3>
      <table role="presentation" style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead>
          <tr style="background:#f4f4f4;">
            <th style="padding:10px;text-align:left;border-bottom:2px solid #ddd;">Día</th>
            <th style="padding:10px;text-align:center;border-bottom:2px solid #ddd;">Acciones</th>
            <th style="padding:10px;text-align:center;border-bottom:2px solid #ddd;">Errores</th>
            <th style="padding:10px;text-align:center;border-bottom:2px solid #ddd;">Alertas</th>
          </tr>
        </thead>
        <tbody>
          ${days.map(([day, v]) => `
            <tr style="${days.indexOf([day, v]) % 2 === 0 ? "background:#fafafa;" : ""}">
              <td style="padding:10px;border-bottom:1px solid #eee;font-weight:600;">${day}</td>
              <td style="padding:10px;text-align:center;border-bottom:1px solid #eee;">${formatNumber(v.total)}</td>
              <td style="padding:10px;text-align:center;border-bottom:1px solid #eee;color:${v.errors > 0 ? severityColors.critical : "#111"};">${formatNumber(v.errors)}</td>
              <td style="padding:10px;text-align:center;border-bottom:1px solid #eee;">${formatNumber(v.alerts)}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    `;
  };

  const contenidoBlock = () => {
    const c = d.contenido;
    if (!c) return "";
    const total = (c.youtubePublished || 0) + (c.youtubeFailed || 0);
    /* Si nunca se publicó contenido, el bloque solo informa: no es una alerta. */
    const alert = (c.youtubeFailed || 0) > 0;
    return `
      <h3 style="margin:24px 0 12px;font-size:16px;color:#111;">Contenido · YouTube</h3>
      <table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="background:#f4f4f4;">
            <th style="padding:10px;text-align:left;border-bottom:2px solid #ddd;">Métrica</th>
            <th style="padding:10px;text-align:right;border-bottom:2px solid #ddd;">Cantidad</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style="padding:10px;border-bottom:1px solid #eee;">Videos publicados (semana)</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;font-weight:600;color:#1FC8C3;">${formatNumber(c.youtubePublished || 0)}</td>
          </tr>
          <tr style="background:#fafafa;">
            <td style="padding:10px;border-bottom:1px solid #eee;">Videos fallidos (semana)</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;font-weight:600;color:${(c.youtubeFailed || 0) > 0 ? severityColors.critical : "#111"};">${formatNumber(c.youtubeFailed || 0)}</td>
          </tr>
          <tr>
            <td style="padding:10px;border-bottom:1px solid #eee;">Subidas en curso</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;font-weight:600;color:${(c.youtubePending || 0) > 0 ? severityColors.medium : "#111"};">${formatNumber(c.youtubePending || 0)}</td>
          </tr>
        </tbody>
      </table>
      ${alert
        ? `<p style="margin-top:10px;color:#991b1b;font-size:12px;">Hay ${formatNumber(c.youtubeFailed || 0)} publicación(es) fallida(s) — revisar el módulo Contenido (pestaña Historial) para reintentar.</p>`
        : ""}
      ${total === 0 ? `<p style="margin-top:10px;color:#888;font-size:12px;">Sin publicaciones de video en la semana.</p>` : ""}
    `;
  };

  /* SLA de primer contacto: dónde muere el funnel comercial (2026-11-02). */
  const contactSlaBlock = () => {
    const s = d.contactSla;
    if (!s || s.total === undefined) return "";
    const pct = (n: number) => (s.total > 0 ? Math.round((n / s.total) * 100) : 0);
    const median = s.medianHours != null
      ? (s.medianHours >= 48 ? (s.medianHours / 24).toFixed(1) + " días" : Number(s.medianHours).toFixed(1) + " h")
      : "—";
    const under2Color = pct(s.contactUnder2h) >= 50 ? "#1FC8C3" : (s.contactUnder2h > 0 ? severityColors.medium : severityColors.critical);
    return `
      <h3 style="margin:24px 0 12px;font-size:16px;color:#111;">Leads · SLA de primer contacto</h3>
      <table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="background:#f4f4f4;">
            <th style="padding:10px;text-align:left;border-bottom:2px solid #ddd;">Tiempo hasta el primer contacto</th>
            <th style="padding:10px;text-align:right;border-bottom:2px solid #ddd;">Leads</th>
            <th style="padding:10px;text-align:right;border-bottom:2px solid #ddd;">%</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style="padding:10px;border-bottom:1px solid #eee;">Menos de 2 horas <span style="color:#888;">(objetivo)</span></td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;font-weight:600;color:${under2Color};">${formatNumber(s.contactUnder2h || 0)}</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;font-weight:600;color:${under2Color};">${pct(s.contactUnder2h || 0)}%</td>
          </tr>
          <tr style="background:#fafafa;">
            <td style="padding:10px;border-bottom:1px solid #eee;">Entre 2 y 24 horas</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;">${formatNumber(s.contact2to24h || 0)}</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;">${pct(s.contact2to24h || 0)}%</td>
          </tr>
          <tr>
            <td style="padding:10px;border-bottom:1px solid #eee;">Después de 24 horas <span style="color:#888;">(se enfrían)</span></td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;font-weight:600;color:${(s.contactOver24h || 0) > 0 ? severityColors.medium : "#111"};">${formatNumber(s.contactOver24h || 0)}</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;">${pct(s.contactOver24h || 0)}%</td>
          </tr>
          <tr style="background:#fafafa;">
            <td style="padding:10px;border-bottom:1px solid #eee;">Nunca contactados</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;font-weight:600;color:${(s.neverContacted || 0) > 0 ? severityColors.critical : "#111"};">${formatNumber(s.neverContacted || 0)}</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;">${pct(s.neverContacted || 0)}%</td>
          </tr>
          <tr>
            <td style="padding:10px;border-bottom:1px solid #eee;">Mediana al primer contacto</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;font-weight:600;">${median}</td>
            <td style="padding:10px;border-bottom:1px solid #eee;"></td>
          </tr>
          <tr style="background:#fafafa;">
            <td style="padding:10px;border-bottom:1px solid #eee;">Mercado Libre: contactados en <2 h</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;font-weight:600;">${formatNumber(s.mlUnder2h || 0)} de ${formatNumber(s.mlTotal || 0)}</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;">${s.mlTotal > 0 ? Math.round(((s.mlUnder2h || 0) / s.mlTotal) * 100) : 0}%</td>
          </tr>
          <tr>
            <td style="padding:10px;">Backlog activo sin contacto >48 h <span style="color:#888;">(rescatable)</span></td>
            <td style="padding:10px;text-align:right;font-weight:600;color:${(s.untouchedStale || 0) > 0 ? severityColors.medium : "#111"};">${formatNumber(s.untouchedStale || 0)}</td>
            <td style="padding:10px;"></td>
          </tr>
        </tbody>
      </table>
      <p style="margin-top:10px;color:#888;font-size:12px;">Todo lead que entra solo (ML, tasación web, landing, YouTube) nace con la tarea "Primer contacto" de 2 h en la Agenda. La línea de base de esta métrica era 0% en <2 h.</p>
    `;
  };

  /* Canales de captación: dónde nacieron los leads de la semana (2026-11-03).
     El delta comparación contra la semana previa — si el canal es nuevo
     (sin previa) no invento flecha: primera señal en silencio. */
  const leadChannelsBlock = () => {
    const c = d.leadChannels;
    if (!c || (c.bySource || []).length === 0) return "";
    const SRC_LABEL: Record<string, string> = {
      ml: "Mercado Libre",
      landing_page: "Landing web",
      tasacion: "Tasación web",
      manual: "Alta manual",
      youtube: "YouTube",
      newsletter: "Newsletter",
      instagram: "Instagram",
      rela_zonaprop: "ZonaProp (RELA)",
      lavoz: "Clasificados La Voz",
    };
    const name = (s: any) => (s == null || s === "" ? "(sin origen)" : (SRC_LABEL[s] || s));
    const prevOf = (list: any[], key: string, val: any) => {
      const r = (list || []).find((x: any) => x[key] === val || ((x[key] == null || x[key] === "") && (val == null || val === "")));
      return r ? Number(r.n) : 0;
    };
    const delta = (n: number, p: number) => {
      if (!n && !p) return "";
      if (!p) return '<span style="color:#3B82F6;font-weight:600;">nuevo</span>';
      const dlt = n - p;
      if (dlt === 0) return '<span style="color:#999;">=</span>';
      return dlt > 0
        ? `<span style="color:#1FC8C3;font-weight:600;">▲ +${dlt}</span>`
        : `<span style="color:#EF4444;font-weight:600;">▼ ${dlt}</span>`;
    };
    const srcRows = (c.bySource || []).map((r: any) => {
      const p = prevOf(c.prevBySource, "source", r.source);
      return { label: name(r.source), n: Number(r.n), p };
    });
    const utmRows = (c.byUtm || []).slice(0, 8).map((r: any) => {
      const val = r.utm_source + "/" + (r.utm_campaign || "(sin campaña)");
      return { label: val, n: Number(r.n), p: prevOf(c.prevByUtm, "utm_source", r.utm_source) };
    });
    const row = (r: any) => `
          <tr>
            <td style="padding:10px;border-bottom:1px solid #eee;">${r.label}</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;font-weight:600;">${formatNumber(r.n)}</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;color:#777;">${r.p || "—"}</td>
            <td style="padding:10px;text-align:right;border-bottom:1px solid #eee;">${delta(r.n, r.p)}</td>
          </tr>`;
    const tableHead = `
        <thead>
          <tr style="background:#f4f4f4;">
            <th style="padding:10px;text-align:left;border-bottom:2px solid #ddd;">Canal</th>
            <th style="padding:10px;text-align:right;border-bottom:2px solid #ddd;">Esta semana</th>
            <th style="padding:10px;text-align:right;border-bottom:2px solid #ddd;">Semana previa</th>
            <th style="padding:10px;text-align:right;border-bottom:2px solid #ddd;">Δ</th>
          </tr>
        </thead>`;
    return `
      <h3 style="margin:24px 0 12px;font-size:16px;color:#111;">Leads · Canales de captación</h3>
      <table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px;">
        ${tableHead}
        <tbody>
          ${srcRows.map(row).join("")}
        </tbody>
      </table>
      ${utmRows.length ? `
      <table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px;margin-top:14px;">
        ${tableHead.replace("Canal", "Campaña (UTM)")}
        <tbody>
          ${utmRows.map(row).join("")}
        </tbody>
      </table>` : ""}
      <p style="margin-top:10px;color:#888;font-size:12px;">La atribución fina viene de las UTMs que persisten los formularios (cartel QR por propiedad, Google Business, landing). Mercado Libre no lleva UTM: cuenta por source=ml.</p>
    `;
  };

  const ctaButton = `<div style="text-align:center;margin-top:32px;"><a href="${dashboardUrl}#tab-supervision" style="display:inline-block;background:#1FC8C3;color:#fff;padding:14px 28px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px;">Ver Centro de Supervisión Completo</a></div>`;

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f4f4f4;">
  <div style="max-width:720px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <!-- Header -->
    <div style="background:#1FC8C3;padding:24px;text-align:center;">
      <div style="font-size:12px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:rgba(255,255,255,0.9);">BIENENHAUS SUPERVISIÓN</div>
      <div style="margin-top:8px;font-size:28px;font-weight:800;color:#fff;">Resumen Semanal</div>
      <div style="margin-top:4px;font-size:14px;color:rgba(255,255,255,0.8);">${d.period.start} – ${d.period.end}</div>
    </div>
    <!-- Body -->
    <div style="padding:32px;">
      <p style="margin:0 0 24px;color:#444;line-height:1.6;">Resumen de actividad, alertas y tendencias del Centro de Supervisión correspondiente a la semana del <strong>${d.period.start}</strong> al <strong>${d.period.end}</strong>.</p>

      ${kpiCards}

      ${d.rankings?.topUsers ? rankingTable(
        "Top 10 Usuarios por Actividad",
        d.rankings.topUsers,
        "Usuario",
        "Acciones",
        v => v.count,
        (k, v) => v.name
      ) : ""}

      ${d.rankings?.topModules ? rankingTable(
        "Top 10 Módulos por Actividad",
        d.rankings.topModules,
        "Módulo",
        "Acciones",
        v => v.count,
        (k, v) => k
      ) : ""}

      ${d.rankings?.topErrors ? rankingTable(
        "Top 10 Usuarios con Errores",
        d.rankings.topErrors,
        "Usuario",
        "Errores",
        v => v,
        (k, v) => d.userNames?.[k] || k
      ) : ""}

      ${d.rankings?.topSensitive ? rankingTable(
        "Top 10 Acciones Sensibles",
        d.rankings.topSensitive,
        "Usuario",
        "Sensibles",
        v => v,
        (k, v) => d.userNames?.[k] || k
      ) : ""}

      ${alertsTable()}

      ${unassignedAlerts()}

      ${trendChart()}

      ${contactSlaBlock()}

      ${leadChannelsBlock()}

      ${contenidoBlock()}

      ${ctaButton}
    </div>
    <!-- Footer -->
    <div style="background:#fafafa;padding:16px 24px;text-align:center;border-top:1px solid #eee;">
      <p style="margin:0;font-size:11px;color:#888;">Generado automáticamente el ${d.period.generated} · Bienenhaus Propiedades · Panel Administrativo</p>
    </div>
  </div>
</body>
</html>`;
}

function buildEmailText(data: any, config: DigestConfig): string {
  const d = data;
  const dashboardUrl = config.dashboard_url || "https://bienenhaus.com.ar/admin.html";

  return `
BIENENHAUS SUPERVISIÓN — Resumen Semanal
${"=".repeat(50)}

Período: ${d.period.start} – ${d.period.end}
Generado: ${d.period.generated}

KPIs PRINCIPALES
${"-".repeat(20)}
Usuarios activos: ${formatNumber(d.kpis.uniqueUsers)}
Acciones totales: ${formatNumber(d.kpis.actionsTotal)}
Acciones hoy: ${formatNumber(d.kpis.actionsToday)}
Exitosas: ${formatNumber(d.kpis.successCount)}
Fallidas: ${formatNumber(d.kpis.errorCount)}
Sensibles: ${formatNumber(d.kpis.sensitiveCount)}
Exportaciones: ${formatNumber(d.kpis.exportsCount)}
Ops. masivas: ${formatNumber(d.kpis.bulkOpsCount)}
Alertas abiertas: ${formatNumber(d.kpis.openAlerts)}
  Críticas: ${formatNumber(d.kpis.criticalAlerts)}
  Altas: ${formatNumber(d.kpis.highAlerts)}
Sin asignar: ${formatNumber(d.kpis.unassignedAlerts)}

TOP USUARIOS
${"-".repeat(20)}
${(d.rankings?.topUsers || []).map(([uid, v], i) => `${i + 1}. ${v.name}: ${formatNumber(v.count)} acciones (${v.errors} errores, ${v.sensitive} sensibles)`).join("\n")}

TOP MÓDULOS
${"-".repeat(20)}
${(d.rankings?.topModules || []).map(([mod, v], i) => `${i + 1}. ${mod}: ${formatNumber(v.count)} acciones (${v.errors} errores)`).join("\n")}

ALERTAS POR SEVERIDAD
${"-".repeat(20)}
${Object.entries(d.alerts?.bySeverity || {}).map(([sev, count]) => `${sev.toUpperCase()}: ${formatNumber(count)}`).join(" | ")}

ALERTAS SIN ASIGNAR (Críticas/Alta): ${formatNumber(d.kpis.unassignedAlerts)}

TENDENCIA SEMANAL
${"-".repeat(20)}
${Object.entries(d.trends?.dailyActivity || {}).map(([day, v]) => `${day}: ${formatNumber(v.total)} acciones, ${formatNumber(v.errors)} errores, ${formatNumber(v.alerts)} alertas`).join("\n")}

LEADS · SLA DE PRIMER CONTACTO
${"-".repeat(20)}
Leads nuevos (semana): ${formatNumber(d.contactSla?.total || 0)}
Contactados en <2 h: ${formatNumber(d.contactSla?.contactUnder2h || 0)}
Entre 2 y 24 h: ${formatNumber(d.contactSla?.contact2to24h || 0)}
Después de 24 h: ${formatNumber(d.contactSla?.contactOver24h || 0)}
Nunca contactados: ${formatNumber(d.contactSla?.neverContacted || 0)}
Mediana al primer contacto: ${d.contactSla?.medianHours != null ? Number(d.contactSla.medianHours).toFixed(1) + " h" : "—"}
Mercado Libre: ${formatNumber(d.contactSla?.mlUnder2h || 0)} de ${formatNumber(d.contactSla?.mlTotal || 0)} en <2 h
Backlog activo sin contacto >48 h: ${formatNumber(d.contactSla?.untouchedStale || 0)}

LEADS · CANALES DE CAPTACIÓN
${"-".repeat(20)}
${(() => {
  const SRC_LABEL: Record<string, string> = {
    ml: "Mercado Libre", landing_page: "Landing web", tasacion: "Tasación web",
    manual: "Alta manual", youtube: "YouTube", newsletter: "Newsletter", instagram: "Instagram",
    rela_zonaprop: "ZonaProp (RELA)", lavoz: "Clasificados La Voz",
  };
  const label = (s: any) => (s == null || s === "" ? "(sin origen)" : (SRC_LABEL[s] || s));
  const prevOf = (list: any[], key: string, val: any) => {
    const r = (list || []).find((x: any) => x[key] === val);
    return r ? Number(r.n) : 0;
  };
  const src = (d.leadChannels?.bySource || []).map((r: any) =>
    `${label(r.source)}: ${formatNumber(r.n)} (previa: ${formatNumber(prevOf(d.leadChannels?.prevBySource, "source", r.source))})`
  ).join("\n") || "(sin leads esta semana)";
  const utms = (d.leadChannels?.byUtm || []).map((r: any) =>
    `${r.utm_source}/${r.utm_campaign || "(sin campaña)"}: ${formatNumber(r.n)} (previa: ${formatNumber(prevOf(d.leadChannels?.prevByUtm, "utm_source", r.utm_source))})`
  ).join("\n") || "(sin leads con UTM declarado)";
  return src + "\n\nAtribución fina (UTM):\n" + utms;
})()}

CONTENIDO · YOUTUBE
${"-".repeat(20)}
Videos publicados (semana): ${formatNumber(d.contenido?.youtubePublished || 0)}
Videos fallidos (semana): ${formatNumber(d.contenido?.youtubeFailed || 0)}
Subidas en curso: ${formatNumber(d.contenido?.youtubePending || 0)}

Ver Centro de Supervisión: ${dashboardUrl}#tab-supervision

---
Bienenhaus Propiedades · Panel Administrativo
`;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return optionsResponse(req);
  }

  if (req.method !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' }, req);
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } }
  );

  /* Auth ESTRICTA (auditoría 20/12/2026, M2): SOLO x-sync-secret, fail-closed.
     Antes se aceptaba CUALQUIER request que trajera un header Authorization
     (aun sin validarlo) → la puerta era decorativa y el digest (KPIs + datos
     de leads) podía gatillarse desde fuera. El cron semanal
     (supervision-digest-weekly) ya manda x-sync-secret leído de
     zernio_config(key='sync_secret'). Fix histórico 2026-10-15: el cron armaba
     Authorization con una setting de app.settings inexistente (NULL en este
     proyecto) → 401 silencioso. */
  const syncSecret: string = await supabase
    .from("zernio_config")
    .select("value")
    .eq("key", "sync_secret")
    .maybeSingle()
    .then((r: any) => r.data?.value?.secret || "");
  if (!syncSecret || req.headers.get("x-sync-secret") !== syncSecret) {
    return jsonResponse(401, { error: 'No autorizado' }, req);
  }

  try {
    const config = await getConfig(supabase);

    if (!config.brevo_api_key) {
      return jsonResponse(500, { error: 'Brevo API key not configured' }, req);
    }

    const digestData = await fetchDigestData(supabase);

    /* Destinatarios: los de config (integrations.supervision_digest_recipients)
       o, si no hay, los super_admin activos. Se quitó el modo de prueba con
       casilla libre (auditoría 20/12/2026, M2): permitía redirigir el digest
       —con KPIs y datos de leads— a una dirección arbitraria. */
    let recipients = config.recipients;
    if (!recipients.length) {
      const { data: admins } = await supabase
        .from("profiles")
        .select("email")
        .eq("role", "super_admin")
        .eq("is_active", true);
      recipients = (admins || []).map(a => a.email).filter(Boolean);
    }

    if (!recipients.length) {
      return jsonResponse(400, { error: 'No recipients configured' }, req);
    }

    const subject = `[Bienenhaus Supervisión] Resumen Semanal ${digestData.period.start} – ${digestData.period.end}`;
    const html = buildEmailHTML(digestData, config);
    const text = buildEmailText(digestData, config);

    const result = await sendBrevoEmail(config, recipients, subject, html, text);

    await supabase.from("audit_log").insert({
      user_id: null,
      action: "supervision_digest_sent",
      module: "supervision",
      status: result.success ? "success" : "error",
      metadata: {
        recipients_count: recipients.length,
        period_start: digestData.period.start,
        period_end: digestData.period.end,
        message_id: result.messageId,
        error: result.error,
      },
    }).select().single();

    /* La respuesta NO lleva `kpis`: el digest ya envió el detalle por email y
       la respuesta al cron sólo necesita el resultado del envío (auditoría
       20/12/2026, M2 — minimizar datos en la respuesta). */
    return jsonResponse(200, {
      success: result.success,
      recipients: recipients.length,
      period: `${digestData.period.start} – ${digestData.period.end}`,
      error: result.error,
    }, req);
  } catch (err) {
    /* Detalle a los logs; al cliente mensaje genérico. */
    console.error("supervision-digest error:", err);
    return jsonResponse(500, { error: 'Error interno' }, req);
  }
});