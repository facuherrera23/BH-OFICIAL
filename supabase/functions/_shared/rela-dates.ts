/* ============================================================
   RELA — ventanas de fecha del polling de contactos (módulo PURO)
   ============================================================

   Sin I/O: lo importan el motor de captación (_shared/rela-leads.ts)
   y los tests unitarios (tests/unit/rela-dates.test.mts).

   ── SEMÁNTICA REAL DEL API (verificada contra producción) ──
   Endpoint: GET /v1/inmobiliarias/{codigo}/mensajes
     ?fromDate=yyyyMMdd&toDate=yyyyMMdd&pageable.size=N&pageable.page=P

   El rango es [fromDate, toDate) → **toDate es EXCLUSIVO** y el API
   fecha los contactos por el día ART (UTC-3), no por UTC.

   Evidencia (medida el 08/12/2026 contra api-zp-open.navent.com):
     · fromDate=20261208&toDate=20261208 → 0 filas (toDate excluido)
     · fromDate=20261208&toDate=20261209 → trae el contacto del 08/12
     · fromDate=20261124&toDate=20261125 → trae el contacto del 24/11
       22:18 ART (= 25/11 01:18 UTC) → el día es ART, no UTC
     · fromDate=20261201 (sin toDate) → trae todo desde el 01/12
       (fromDate es INCLUSIVO y funciona como cota inferior sola)

   ⚠️ BUG REAL que esto arregla (08/12/2026): el poll pedía
   `toDate = hoy`, así que el día en curso NUNCA entraba y el lead de
   Lucrecia (08/12 12:41, DA-P0023) quedó fuera hasta el día siguiente
   → el empleador reportó "NO INGRESO AL CRM". El rango del servidor
   ahora lleva 1 día de margen por lado y el filtro DEFINITIVO es el
   de este módulo (día ART exacto), así el API puede mover su
   semántica sin que nos quedemos ciegos.
   ============================================================ */

/* Margen (en días) que se pide al servidor alrededor de la ventana
   exacta: absorbe un off-by-one en cualquiera de las dos cotas. */
export const RELA_DATE_MARGIN_DAYS = 2;

/* Formato estricto documentado: yyyyMMdd (o 'yyyyMMdd HH:mm:ss').
   Se calcula en ART (UTC-3) para que el día local coincida con el del
   panel y con el día con el que fecha el API. */
export function relaDateParam(date: Date): string {
  const art = new Date(date.getTime() - 3 * 3600_000);
  const y = art.getUTCFullYear();
  const m = String(art.getUTCMonth() + 1).padStart(2, '0');
  const d = String(art.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function clampDays(days: number): number {
  const d = Math.floor(Number(days));
  if (!Number.isFinite(d) || d < 1) return 1;
  return Math.min(365, d);
}

/* Ventana EXACTA que se quiere capturar (días ART, HOY INCLUIDO).
   fromDate inclusivo · toDate EXCLUSIVO (el API no incluye el toDate).
   Con days=2 y hoy=08/12 → [06/12 00:00, 09/12 00:00) ART: cubre el
   día en curso y TODOS los días previos que cubría la ventana vieja
   (que además dejaba hoy fuera). */
export function relaDateRange(
  days: number,
  now: Date = new Date(),
): { fromDate: string; toDate: string } {
  const d = clampDays(days);
  const desde = new Date(now.getTime() - d * 24 * 3600_000);
  return {
    fromDate: relaDateParam(desde),
    toDate: relaDateParam(new Date(now.getTime() + 24 * 3600_000)),
  };
}

/* Ventana que se PIDE al servidor: la exacta ± RELA_DATE_MARGIN_DAYS.
   El margen es la red de seguridad ante un cambio de semántica del
   filtro por fecha del API (exclusivo/inclusivo, UTC vs ART). */
export function relaServerRange(
  days: number,
  now: Date = new Date(),
): { fromDate: string; toDate: string } {
  const d = clampDays(days);
  const desde = new Date(now.getTime() - (d + RELA_DATE_MARGIN_DAYS) * 24 * 3600_000);
  const hasta = new Date(now.getTime() + (1 + RELA_DATE_MARGIN_DAYS) * 24 * 3600_000);
  return {
    fromDate: relaDateParam(desde),
    toDate: relaDateParam(hasta),
  };
}

/* Instante (epoch ms) del inicio del día ART de un parámetro yyyyMMdd.
   ART (UTC-3) arranca a las 03:00 UTC → de ahí el +3h. */
export function artDayStartMs(param: string): number {
  const y = Number(param.slice(0, 4));
  const m = Number(param.slice(4, 6));
  const d = Number(param.slice(6, 8));
  if (!y || !m || !d) return 0;
  return Date.UTC(y, m - 1, d) + 3 * 3600_000;
}

/* ¿El contacto cae dentro de la ventana ART exacta?
   - Sin `fecha` no se puede clasificar → se conserva (preferimos
     importar de más antes que perder un lead).
   - La comparación es en epoch ms: no depende de la zona horaria. */
export function enVentanaRela(
  fecha: number | string | null | undefined,
  desdeMs: number,
  hastaMs: number,
): boolean {
  const f = Number(fecha);
  if (!Number.isFinite(f) || f <= 0) return true;
  return f >= desdeMs && f < hastaMs;
}
