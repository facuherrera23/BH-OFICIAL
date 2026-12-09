// ============================================================
// captura-heartbeat — "el barrido pasó y esto fue lo que pasó"
// ============================================================
// POR QUÉ EXISTE (blindaje de captación, 09/12/2026):
//   El incidente del 08/12/2026 mostró que un cron puede "correr" sin que
//   nadie entienda que NO hizo su trabajo: pg_cron marca succeeded porque lo
//   que ejecutó fue el SELECT de net.http_post, y la edge function puede
//   fallar por dentro sin que el cron lo note (bh_check_cron_health mira
//   cron.job_run_details.status='failed' y no ve nada).
//
//   La defensa NO es mirar si el cron corrió, sino si el barrido dejó
//   SIGNAL DE VIDA con el resultado real. Eso es el heartbeat.
//
// QUÉ ES:
//   Una fila por canal en `captura_heartbeats` (crecimiento CERO). Cada
//   barrido escribe:
//     · ultima_pasada_at    → cuándo corrió (aunque haya fallado)
//     · ultima_pasada_ok    → si esa pasada terminó bien
//     · ultima_pasada_ok_at → cuándo fue la última pasada BUENA
//     · ventana_dias        → cuánto abarrió
//     · encontrados/reingeridos/errores → el resultado, no un "ok" vacío
//
//   La alarma de dead-man (bh_check_captacion_reconciliacion) avisa cuando un
//   canal no deja señal de vida dentro de su umbral, o cuando su última
//   pasada fue mala y no tiene una buena reciente.
//
// REGLA: el heartbeat NUNCA debe hacer fallar al barrido. Si la escritura
// falla, se loguea y se sigue (el barrido ya hizo su trabajo; que el panel
// lo muestre es otra cosa).
// ============================================================

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

/* OJO (tipos): el cliente se tipa como `any` a propósito. Este módulo lo
   usan funciones que importan supabase-js desde `jsr:` (ml-vis-sweep) y
   desde `npm:` (rela-sync, ml-questions-sweep): las DOS clases
   `SupabaseClient` son incompatibles para TypeScript (la de npm declara
   `supabaseUrl` como protected) aunque el runtime sea idéntico. Mismo
   criterio que `_shared/firstContact.ts`. */
export type ClienteSupabase = any;

export interface CapturaHeartbeatResultado {
  /** Ventana que abarrió el barrido, en días (null si no aplica). */
  ventana_dias?: number | null;
  /** Registros/consultas encontrados en la FUENTE. */
  encontrados?: number;
  /** Reinyectados al webhook (ML) o importados/consolidados (RELA). */
  reingeridos?: number;
  /** Errores de la pasada. */
  errores?: number;
  /** Detalle libre. Sin PII: sólo conteos y códigos. */
  detalle?: Record<string, unknown>;
  /** false = la pasada corrió pero no pudo terminar bien. */
  ok?: boolean;
}

/**
 * Escribe el heartbeat de un canal. Nunca lanza: un fallo acá no puede
 * tumbar el barrido (el trabajo importante ya se hizo).
 * @returns true si el heartbeat quedó escrito.
 */
export async function writeCapturaHeartbeat(
  supabase: ClienteSupabase,
  canal: string,
  resultado: CapturaHeartbeatResultado = {},
): Promise<boolean> {
  const ok = resultado.ok !== false;
  const ahora = new Date().toISOString();

  /* `ultima_pasada_ok_at` sólo avanza cuando la pasada fue BUENA: si el
     barrido viene fallando hace 3 vueltas, la alarma lo tiene que notar.
     Por eso, en una pasada mala hay que conservar el valor anterior: se
     lee primero (PostgREST hace UPSERT sólo de las columnas del payload,
     pero no dependemos de ese detalle para no perder el dato). */
  let ultimaOkAt: string | null = null;
  if (ok) {
    ultimaOkAt = ahora;
  } else {
    try {
      const { data: prev } = await supabase
        .from('captura_heartbeats')
        .select('ultima_pasada_ok_at')
        .eq('canal', canal)
        .maybeSingle();
      ultimaOkAt = (prev?.ultima_pasada_ok_at as string | null) ?? null;
    } catch {
      ultimaOkAt = null;
    }
  }

  try {
    const { error } = await supabase
      .from('captura_heartbeats')
      .upsert(
        {
          canal,
          ultima_pasada_at: ahora,
          ultima_pasada_ok: ok,
          ultima_pasada_ok_at: ultimaOkAt,
          ventana_dias: resultado.ventana_dias ?? null,
          encontrados: resultado.encontrados ?? 0,
          reingeridos: resultado.reingeridos ?? 0,
          errores: resultado.errores ?? 0,
          detalle: resultado.detalle ?? {},
          updated_at: ahora,
        },
        { onConflict: 'canal' },
      );
    if (error) {
      console.error('[captura-heartbeat] no se pudo escribir', canal, error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[captura-heartbeat] excepción al escribir', canal, (err as Error)?.message);
    return false;
  }
}
