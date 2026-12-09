// ============================================================
// captura-intento — LEDGER de intentos de captación (web / tasación)
// ============================================================
// POR QUÉ EXISTE (blindaje de captación, 09/12/2026):
//   Los canales con webhook (ML, RELA, Meta) tienen un LEDGER: el evento
//   queda registrado y se puede reconciliar contra los leads.
//   Los canales SIN webhook (el formulario del landing, la solicitud de
//   tasación) NO tenían NADA: si el insert del lead fallaba, el visitante
//   veía un error y nadie más se enteraba nunca. Eso es una pérdida EN
//   SILENCIO — el peor modo de perder un lead.
//
//   Este helper registra CADA intento (éxito, duplicado, validación,
//   rate-limit o error) en `audit_log` con action='captura_intento'.
//   El contraste "intento OK pero sin lead" / "muchos intentos con error"
//   es lo que avisa de que el formulario se rompió.
//
// PRIVACIDAD: NO se guarda PII. Ni nombre, ni email, ni teléfono, ni
//   mensaje, NI IP, NI user-agent. Sólo: canal, resultado, página/ruta,
//   código de propiedad, un código de error y conteos. El PII vive en
//   `leads`, que tiene sus propias RLS; este ledger es de conteos.
//   ⚠️ La IP NO se persiste acá (a diferencia de otras tablas del sistema):
//   la tabla `rate_limit_logs` ya la guarda para el rate-limit, y guardar la
//   IP de cada intento de formulario sumaría dato personal sin valor
//   diagnóstico (el dueño no necesita saber QUIÉN intentó: necesita saber
//   CUÁNTOS intentos se perdieron). Mismo criterio que la ingesta de RELA,
//   que también pasa `p_ip: null, p_user_agent: null`.
//
// REGLA: el ledger NUNCA puede tumbar el envío del formulario. Si la
//   escritura falla, se loguea y se sigue (el lead ya se creó, o ya se
//   perdió — el ledger no va a cambiar eso, sólo a dejarlo registrado).
// ============================================================

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

/* OJO (tipos): el cliente se tipa como `any` a propósito. Este módulo lo
   usan funciones que importan supabase-js desde `jsr:` y otras desde `npm:`:
   las DOS clases `SupabaseClient` son estructuralmente incompatibles para
   TypeScript (la de npm declara `supabaseUrl` como protected), y el type
   check rompe aunque el runtime sea idéntico. Mismo criterio que
   `_shared/firstContact.ts`, que ya se usa desde ambos mundos. */
export type ClienteSupabase = any;

export type ResultadoIntento =
  | 'ok'            /* lead creado */
  | 'duplicado'     /* el lead ya existía (se le agrego la actividad) */
  | 'validacion'    /* 400: datos incompletos / invalidos */
  | 'rate_limit'    /* 429: demasiados intentos desde la misma IP */
  | 'error'         /* 500: fallo la persistencia (ACA ESTA LA PERDIDA) */
  | 'ignorado';     /* honeypot / bot: no se persiste nada (no cuenta) */

export interface IntentoParams {
  /** Canal: 'web' | 'whatsapp' | 'newsletter' | 'tasacion' */
  canal: string;
  resultado: ResultadoIntento;
  /** UUID del lead (si se creó o ya existía). */
  leadId?: string | null;
  /** Pagina del sitio: landing | ficha | tasacion | ... */
  page?: string | null;
  /** Ruta (sin query). */
  path?: string | null;
  /** Codigo de propiedad (DA-P0002): NO es PII y sirve para medir. */
  propertyCode?: string | null;
  /** Codigo de error estable (no el mensaje crudo de Postgres). */
  errorCode?: string | null;
  /** Detalle libre. Se sanea: se quitan emails y telefonos. */
  detalle?: string | null;
}

/** Quita PII de un texto libre: emails y secuencias de digitos (telefonos). */
export function sinPII(s: string): string {
    return s
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
        .replace(/\+?\d[\d\s().-]{5,}\d/g, '[tel]')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200);
}

/**
 * Registra el intento en el ledger (audit_log, action='captura_intento').
 * NUNCA lanza: un fallo aca no puede impedir crear el lead.
 * @returns true si el intento quedo registrado.
 */
export async function registrarIntentoCaptura(
    supabase: ClienteSupabase,
    params: IntentoParams,
): Promise<boolean> {
    try {
        const metadata: Record<string, unknown> = {
            canal: params.canal,
            resultado: params.resultado,
            page: params.page ?? null,
            path: params.path ?? null,
            property_code: params.propertyCode ?? null,
        };
        if (params.detalle) metadata.detalle = sinPII(params.detalle);

        const { error } = await supabase.rpc('insert_audit_log', {
            p_action: 'captura_intento',
            p_module: 'captacion',
            p_table_name: 'leads',
            p_record_id: params.leadId ?? null,
            p_entity_type: params.leadId ? 'lead' : 'captura_intento',
            p_entity_id: params.leadId ?? null,
            p_metadata: metadata,
            p_status: params.resultado === 'error' ? 'error' : 'success',
            p_error_code: params.errorCode ?? null,
            /* Sin IP ni user-agent: el ledger es de conteos (ver cabecera). */
            p_ip: null,
            p_user_agent: null,
        });
        if (error) {
            console.error('[captura-intento] no se pudo registrar', params.canal, error.message);
            return false;
        }
        return true;
    } catch (err) {
        console.error('[captura-intento] excepcion al registrar', params.canal, (err as Error)?.message);
        return false;
    }
}
