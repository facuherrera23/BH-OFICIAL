import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corsHeaders, jsonResponse, optionsResponse } from "../_shared/http.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return optionsResponse(req);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  /* Auth: x-sync-secret (compartido con zernio-sync/backup-snapshot, en
     zernio_config key='sync_secret'). Fix 2026-10-15: el cron armaba el
     Authorization desde vault('service_role_key') con guard WHERE EXISTS —
     el secret nunca existió → no-op silencioso: la liquidación mensual no
     corría (verify_jwt OFF y sin ningún gate en el endpoint). */
  const syncSecret: string = await supabase
    .from("zernio_config")
    .select("value")
    .eq("key", "sync_secret")
    .maybeSingle()
    .then((r: any) => r.data?.value?.secret || "");
  if (!syncSecret || req.headers.get("x-sync-secret") !== syncSecret) {
    return jsonResponse(401, { error: "No autorizado" }, req);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { period_start, period_end, broker_id, owner_id, force_regenerate } = body;

    // Default: mes anterior
    const now = new Date();
    const start = period_start ? new Date(period_start) : new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = period_end ? new Date(period_end) : new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);

    const startStr = start.toISOString().split("T")[0];
    const endStr = end.toISOString().split("T")[0];

    // Obtener comisiones pendientes en el período
    let query = supabase
      .from("commissions")
      .select("*")
      .eq("status", "pendiente")
      .gte("due_date", startStr)
      .lte("due_date", endStr);

    if (broker_id) query = query.eq("broker_id", broker_id);
    if (owner_id) query = query.eq("owner_id", owner_id);

    const { data: commissions, error } = await query;
    if (error) throw error;

    if (!commissions?.length) {
      return jsonResponse(200, { success: true, message: "No hay comisiones pendientes en el período", count: 0 }, req);
    }

    /* USD rate desde preferencias — AUDIT T3 #5 (31/12/2026): el fallback
       silencioso `|| 1000` podía liquidar con una cotización FALSA. Ahora:
       la cotización solo se exige si alguna fila necesita conversión
       USD→ARS (si todas las filas ya traen importe en ARS, no hace falta).
       Sin cotización válida → error claro, nunca un default inventado. */
    /* Una fila necesita la cotización cuando NO trae importe ARS (≠0 tras
       normalizar) pero sí USD (≠0) — el mismo criterio que grossRow abajo. */
    const numOr0 = (v: unknown): number => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };
    const needsRate = commissions.some((c: any) =>
      numOr0(c.commission_amount_ars) === 0 && numOr0(c.commission_amount_usd) !== 0
    );
    let usdRate = 0;
    if (needsRate) {
      const { data: settings, error: settingsErr } = await supabase
        .from("app_settings")
        .select("value")
        .eq("key", "preferences")
        .single();
      if (settingsErr) throw settingsErr;
      usdRate = Number(settings?.value?.usd_rate);
      if (!Number.isFinite(usdRate) || usdRate <= 0) {
        return jsonResponse(400, {
          success: false,
          error: "Falta la cotización USD: configurá app_settings preferences.usd_rate antes de liquidar (no se usa una cotización inventada)"
        }, req);
      }
    }

    // Agrupar por broker + owner
    const groups = new Map<string, typeof commissions>();
    for (const c of commissions) {
      const key = `${c.broker_id || "no-broker"}|${c.owner_id || "no-owner"}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(c);
    }

    const results = [];

    for (const [key, groupCommissions] of groups) {
      const [brokerKey, ownerKey] = key.split("|");
      const brokerId = brokerKey === "no-broker" ? null : brokerKey;
      const ownerIdGroup = ownerKey === "no-owner" ? null : ownerKey;

      /* Totales FILA POR FILA — AUDIT T3 #6 (31/12/2026): el patrón viejo
         `suma || fallback` era todo-o-nada: si solo algunas filas traían
         importe en ARS, las demás no se contaban (subcuento silencioso).
         Ahora cada fila aporta su ARS si lo tiene, si no USD × cotización,
         y el neto de cada fila es su net_amount_ars o (bruto - retenciones)
         de esa MISMA fila. */
      /* nz = "no-cero": NaN/null → 0, pero CONSERVA negativos (ajustes o
         devoluciones): el código viejo sumaba los importes tal cual, y este
         fix no debe cambiar esa semántica — solo la conversión por fila. */
      const nz = (v: unknown): number => {
        const n = Number(v);
        return Number.isFinite(n) ? n : 0;
      };
      const totals = groupCommissions.reduce((acc: any, c: any) => {
        const ars = nz(c.commission_amount_ars);
        const usd = nz(c.commission_amount_usd);
        const grossRow = ars !== 0 ? ars : (usd !== 0 ? Math.round(usd * usdRate) : 0);
        const iibb = nz(c.iibb_amount_ars);
        const ganancias = nz(c.ganancias_amount_ars);
        const netRow = nz(c.net_amount_ars) !== 0 ? nz(c.net_amount_ars) : (grossRow - iibb - ganancias);
        acc.grossUsd += usd;
        acc.grossArs += grossRow;
        acc.iibbArs += iibb;
        acc.gananciasArs += ganancias;
        acc.netArs += netRow;
        return acc;
      }, { grossUsd: 0, grossArs: 0, iibbArs: 0, gananciasArs: 0, netArs: 0 });
      const { grossUsd, grossArs, iibbArs, gananciasArs, netArs } = totals;

      /* Filtro de identidad de liquidación (sin UNIQUE constraint en la tabla:
         select→update/insert manual). AUDIT T3 #1 (31/12/2026): el owner_id
         NULO ahora se filtra con .is() igual que broker_id — antes un grupo
         sin propietario matcheaba las liquidaciones de TODOS los propietarios
         de ese broker+período (podía actualizar una fila ajena y, con
         force_regenerate, BORRARLAS todas). */
      const matchLiquidation = (q: any) => {
        q = q.eq("period_start", startStr).eq("period_end", endStr);
        q = brokerId ? q.eq("broker_id", brokerId) : q.is("broker_id", null);
        q = ownerIdGroup ? q.eq("owner_id", ownerIdGroup) : q.is("owner_id", null);
        return q;
      };

      let liquidationId: string;

      if (!force_regenerate) {
        /* AUDIT T3 #3/#4 (31/12/2026): errores chequeados en TODA operación,
           detección de duplicados (antes `.limit(1).maybeSingle()` elegía una
           al azar si había varias) y NO se pisan liquidaciones pagadas o con
           un estado fuera de los editables (borrador/confirmada). */
        const { data: existing, error: existingErr } = await matchLiquidation(
          supabase.from("commission_liquidations").select("id, status")
        ).limit(2);
        if (existingErr) throw existingErr;

        if (existing && existing.length > 1) {
          throw new Error(
            `Hay ${existing.length} liquidaciones duplicadas para ${startStr}..${endStr} broker=${brokerId ?? "null"} owner=${ownerIdGroup ?? "null"} — resolver manualmente antes de re-ejecutar (no se elige una al azar)`
          );
        }

        const row = existing?.[0];
        if (row) {
          if (!["borrador", "confirmada"].includes(row.status)) {
            // Pagada (o cualquier estado no editable): NO se toca. Las comisiones
            // pendientes de este grupo quedan reportadas para decisión del dueño.
            results.push({
              skipped: "liquidacion_no_editable",
              status: row.status,
              broker_id: brokerId,
              owner_id: ownerIdGroup,
              commission_count: groupCommissions.length
            });
            continue;
          }
          const { data: updated, error: updateErr } = await supabase
            .from("commission_liquidations")
            .update({
              gross_commission_usd: grossUsd,
              gross_amount_ars: grossArs,
              iibb_retention_ars: iibbArs,
              ganancias_retention_ars: gananciasArs,
              net_amount_ars: netArs,
              status: "confirmada",
              updated_at: new Date().toISOString()
            })
            .eq("id", row.id)
            .select()
            .single();
          if (updateErr) throw updateErr;
          liquidationId = updated.id;
        } else {
          // Crear nueva
          const { data: created, error: insertErr } = await supabase
            .from("commission_liquidations")
            .insert([{
              period_start: startStr,
              period_end: endStr,
              broker_id: brokerId,
              owner_id: ownerIdGroup,
              gross_commission_usd: grossUsd,
              gross_amount_ars: grossArs,
              iibb_retention_ars: iibbArs,
              ganancias_retention_ars: gananciasArs,
              net_amount_ars: netArs,
              status: "confirmada"
            }])
            .select()
            .single();
          if (insertErr) throw insertErr;
          liquidationId = created.id;
        }
      } else {
        /* Forzar regeneración: eliminar existentes del período y crear.
           AUDIT T3 #1/#2: el delete filtra por identidad COMPLETA (incluido
           owner NULL), chequea su error y NO borra liquidaciones pagadas. */
        const { error: deleteErr } = await matchLiquidation(
          supabase.from("commission_liquidations").delete().neq("status", "pagada")
        );
        if (deleteErr) throw deleteErr;
        const { data: created, error: insertErr } = await supabase
          .from("commission_liquidations")
          .insert([{
            period_start: startStr,
            period_end: endStr,
            broker_id: brokerId,
            owner_id: ownerIdGroup,
            gross_commission_usd: grossUsd,
            gross_amount_ars: grossArs,
            iibb_retention_ars: iibbArs,
            ganancias_retention_ars: gananciasArs,
            net_amount_ars: netArs,
            status: "confirmada"
          }])
          .select()
          .single();
        if (insertErr) throw insertErr;
        liquidationId = created.id;
      }

      // Actualizar comisiones vinculadas: liquidada + link a la liquidación
      // (AUDIT T3 #3: el error ahora se chequea — antes, si fallaba, la
      // liquidación quedaba creada con las comisiones siga en 'pendiente' y
      // la próxima corrida las contaba DOS veces).
      const { error: linkErr } = await supabase
        .from("commissions")
        .update({ status: "liquidada", liquidation_id: liquidationId })
        .in("id", groupCommissions.map((c: any) => c.id));
      if (linkErr) throw linkErr;

      results.push({
        liquidation_id: liquidationId,
        broker_id: brokerId,
        owner_id: ownerIdGroup,
        commission_count: groupCommissions.length,
        gross_usd: grossUsd,
        gross_ars: grossArs,
        iibb_ars: iibbArs,
        ganancias_ars: gananciasArs,
        net_ars: netArs
      });
    }

    return jsonResponse(200, { success: true, period: { start: startStr, end: endStr }, liquidations: results }, req);
  } catch (err) {
    console.error("monthly_commission_liquidation error:", err);
    return jsonResponse(500, { success: false, error: err.message }, req);
  }
});