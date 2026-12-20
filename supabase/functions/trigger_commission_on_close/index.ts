import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { jsonResponse, optionsResponse } from "../_shared/http.ts";
import { registrarEnvio } from "../_shared/envios.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return optionsResponse(req);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  /* Auth estricta (auditoría 20/12/2026, C1): esta función GENERA comisiones
     y estaba en NO_VERIFY sin ninguna puerta → cualquiera en internet podía
     hacer POST. El trigger de properties (migración 20261220000001) manda
     x-sync-secret leído de zernio_config; acá se valida fail-closed:
     sin secret configurado o header incorrecto → 401. */
  const { data: secretRow } = await supabase
    .from("zernio_config")
    .select("value")
    .eq("key", "sync_secret")
    .maybeSingle();
  const syncSecret = secretRow?.value?.secret || "";
  if (!syncSecret || req.headers.get("x-sync-secret") !== syncSecret) {
    return jsonResponse(401, { success: false, error: "No autorizado" }, req);
  }

  try {
    const body = await req.json();
    const { record } = body; // trigger DB sobre properties: { record: fila properties }

    if (!record || !["vendido", "alquilado"].includes(record.status)) {
      return jsonResponse(200, { skipped: "not closed" }, req);
    }

    const propertyId = record.id;
    if (!propertyId) {
      return jsonResponse(200, { skipped: "no property" }, req);
    }

    // Deduplicación: ya existe comisión para esta propiedad
    // (commissions no tiene lead_id en el schema actual)
    const { data: existing } = await supabase
      .from("commissions")
      .select("id")
      .eq("property_id", propertyId)
      .limit(1)
      .maybeSingle();

    if (existing) {
      return jsonResponse(200, { skipped: "already exists" }, req);
    }

    // Propiedad vinculada al lead (consulta directa: evita el embedding en array)
    const { data: property, error: propertyErr } = await supabase
      .from("properties")
      .select("*")
      .eq("id", propertyId)
      .single();

    if (propertyErr || !property) {
      return jsonResponse(200, { skipped: "property not found" }, req);
    }

    const owner = property.owner_id ? await getOwner(supabase, property.owner_id) : null;
    const broker = record.agent_id ? await getBroker(supabase, record.agent_id) : null;

    if (!owner) {
      return jsonResponse(200, { skipped: "no owner" }, req);
    }

    // Calcular comisión según el tipo de cierre (status de la propiedad)
    const isRental = record.status === "alquilado";
    const baseUsd = property.price_usd || 0; // alquiler: mensual; venta: total
    const commissionRate = isRental ? (owner.commission_rent || 4.0) : (owner.commission_sale || 3.0);
    const commissionAmountUsd = Number((baseUsd * commissionRate / 100).toFixed(2));

    // USD rate desde preferencias (app_settings.preferences.usd_rate)
    const { data: preferences } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "preferences")
      .single();
    const usdRate = preferences?.value?.usd_rate || 1000;

    const commissionAmountArs = Math.round(commissionAmountUsd * usdRate);
    const iibbRate = 3.5; // % IIBB estándar
    const gananciasRate = 0; // owners no registra situación fiscal; default 0
    const iibbAmountArs = Math.round(commissionAmountArs * iibbRate / 100);
    const gananciasAmountArs = Math.round(commissionAmountArs * gananciasRate / 100);
    const netAmountArs = commissionAmountArs - iibbAmountArs - gananciasAmountArs;

    const commission = {
      owner_id: owner.id,
      property_id: property.id,
      broker_id: broker?.id || null,
      operation_type: isRental ? "alquiler" : "venta",
      commission_amount_usd: commissionAmountUsd,
      commission_amount_ars: commissionAmountArs,
      iibb_rate: iibbRate,
      iibb_amount_ars: iibbAmountArs,
      ganancias_rate: gananciasRate,
      ganancias_amount_ars: gananciasAmountArs,
      net_amount_ars: netAmountArs,
      status: "pendiente",
      due_date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split("T")[0]
    };

    const { data: inserted, error } = await supabase
      .from("commissions")
      .insert([commission])
      .select()
      .single();

    if (error) {
      /* 23505 = unique_violation sobre commissions_property_id_key (índice
         único de la migración 20261220000001): el SELECT de arriba y este
         INSERT corrieron en paralelo y otra corrida ya creó la comisión. El
         dedup pasa a ser ATÓMICO en la DB — no es un error, se salta. */
      if ((error as { code?: string }).code === "23505") {
        return jsonResponse(200, { skipped: "already exists" }, req);
      }
      throw error;
    }

    // Notificar al broker si existe
    if (broker?.email) {
      await notifyBrokerCommission(supabase, broker, inserted, owner, property);
    }

    // Timeline en owner_timeline_entries (tabla real, ya no owners.notes JSON)
    await supabase.from("owner_timeline_entries").insert({
      owner_id: owner.id,
      type: "commission",
      text: `Comisión generada: USD ${commissionAmountUsd.toLocaleString("es-AR", { minimumFractionDigits: 2 })} por ${isRental ? "alquiler" : "venta"} de ${property.title}`
    });

    return jsonResponse(200, { success: true, commission_id: inserted.id }, req);
  } catch (err) {
    /* El detalle va a los logs (edge_logs); al cliente sólo un mensaje
       genérico — err.message puede traer nombres de tablas/columnas. */
    console.error("trigger_commission_on_close error:", err);
    return jsonResponse(500, { success: false, error: "Error interno" }, req);
  }
});

async function getOwner(supabase: any, ownerId: string) {
  const { data } = await supabase.from("owners").select("*").eq("id", ownerId).single();
  return data;
}

async function getBroker(supabase: any, brokerId: string) {
  const { data } = await supabase.from("agents").select("*").eq("id", brokerId).single();
  if (!data) return data;
  /* `agents.email` es una copia y puede estar mal (medido 27/11/2026: el de
     Facundo terminaba en `.gmail.con` → el aviso de comisión se perdía en
     silencio). Si el email del agente no es usable, se usa el del PERFIL
     (que es la fuente real del login). */
  if (!data.email || !String(data.email).includes("@")) {
    if (data.profile_id) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("email")
        .eq("id", data.profile_id)
        .maybeSingle();
      if (profile?.email && String(profile.email).includes("@")) {
        data.email = profile.email;
      }
    }
  }
  return data;
}

async function notifyBrokerCommission(supabase: any, broker: any, commission: any, owner: any, property: any) {
  try {
    const { data: settings } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "integrations")
      .single();

    // Brevo key: env var primero (patrón manage-users), fallback integrations.brevo_api_key
    const brevoKey = Deno.env.get("BREVO_API_KEY") || settings?.value?.brevo_api_key;
    if (!brevoKey || !broker.email) return;

    const html = `
      <div style="font-family: Inter, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #1a1a2e;">💰 Nueva Comisión Generada</h2>
        <p>Hola <strong>${broker.full_name}</strong>,</p>
        <p>Se ha generado una nueva comisión por el cierre de una operación:</p>
        <ul>
          <li><strong>Propiedad:</strong> ${property.title} (${property.code})</li>
          <li><strong>Propietario:</strong> ${owner.full_name}</li>
          <li><strong>Operación:</strong> ${commission.operation_type === "venta" ? "Venta" : "Alquiler"}</li>
          <li><strong>Monto Comisión:</strong> USD ${commission.commission_amount_usd.toLocaleString("es-AR", { minimumFractionDigits: 2 })}</li>
        </ul>
        <p>La comisión estará disponible para liquidación el próximo mes.</p>
      </div>
    `;

    const asunto = `💰 Nueva comisión: ${property.title}`;
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-key": brevoKey },
      body: JSON.stringify({
        sender: { name: "BIENENHAUS", email: "noreply@bienenhaus.com.ar" },
        to: [{ email: broker.email, name: broker.full_name }],
        subject: asunto,
        htmlContent: html
      })
    });

    /* Traza del envío (P0-4): una fila en `crm_envios` por comisión avisada.
       El trigger de la tabla auto-resuelve la alerta `crm_email_broken`. */
    await registrarEnvio(supabase, {
      origen: "commission",
      estado: res.ok ? "enviado" : "error",
      canal: "email",
      agente_id: broker.id ?? null,
      destinatario: broker.email,
      asunto,
      proveedor: "brevo",
      error: res.ok ? null : `Brevo ${res.status}: ${(await res.text()).slice(0, 800)}`,
      metadata: {
        commission_id: commission.id,
        property_id: property.id,
        operation_type: commission.operation_type,
        amount_usd: commission.commission_amount_usd,
      },
    });
  } catch (e) { console.error("Broker notify failed:", e); }
}