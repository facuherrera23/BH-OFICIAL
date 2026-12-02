# Email de seguimiento SP-61526 — BORRADOR para OK del dueño (02/12/2026)

> **Para**: jira@navent.atlassian.net (responder en el hilo existente)
> **Asunto exacto**: `SP-61526 Seguimiento: disponibilidad de créditos y callbacks en producción`
> **Firma**: Facundo Herrera Orquera — Bienenhaus Propiedades (CPI 1834) · inmobiliaria 30662083 · integración 20354
>
> Contexto: el hilo original pidió pack/créditos de producción, re-vincular la inmobiliaria y
> permiso de callbacks. Bryan Díaz respondió "Resuelta — Esperando por el cliente" (esperando la
> contratación del pack). Pasaron 3+ semanas sin respuesta al seguimiento del 09/11. Este borrador
> repasa el estado REAL verificado hoy y pide lo que falta por escrito.

---

Asunto: SP-61526 Seguimiento: disponibilidad de créditos y callbacks en producción

Hola Bryan:

Retomo el hilo SP-61526 (última respuesta nuestra del 09/11) para contarles cómo está la
integración hoy y cerrar los puntos que quedaron pendientes de su lado.

**Estado actual (verificado hoy):**

- La integración ya opera contra el ambiente de PRODUCCIÓN
  (`https://api-zp-open.navent.com`, inmobiliaria 30662083) y publica avisos desde nuestro CRM:
  6 publicaciones exitosas el 01 y 02 de diciembre.
- Hoy tenemos 29 avisos publicados y **3 avisos listos que no pudimos publicar por falta de
  disponibilidad en el plan SIMPLE** (el endpoint de disponibilidad reporta 0, y un intento del
  30/11 nos devolvió el error interno "ERR-0500 — Aviso invalido. Elige el tipo de transaccion",
  que entendemos es el modo en que la API reporta falta de créditos al intentar un alta).
- Los avisos que en noviembre estaban como "fantasmas" (ERR-0301) ya no nos generan problema:
  hoy están online y gestionables.

**Lo que necesitamos:**

1. **Confirmación del pack de producción**: ¿se activó? ¿Cuántos créditos hay disponibles hoy
   por plan (SIMPLE / DESTACADO / HOME) para la inmobiliaria 30662083?
2. **Regla de consumo**: ¿dar de baja un aviso y volver a publicarlo consume un crédito nuevo?
   ¿Las actualizaciones de avisos ya publicados consumen créditos? Con esto planeamos el orden
   de publicación sin quemar disponibilidad.
3. **Callbacks**: `PUT /v1/configuracion/callbacks` sigue respondiendo 500 "Access is denied".
   Necesitamos el permiso de administración de la integración para registrar el callback y
   recibir los leads de inmuebles en tiempo real (hoy lo cubrimos con polling cada 10 minutos).

Quedamos a la espera para avanzar con los 3 avisos pendientes y el registro del callback.
Si necesitan que reenvíe algún dato de la integración (IDs, app, usuario), avisame.

Gracias,
Facundo Herrera Orquera
Bienenhaus Propiedades — CPI 1834
inmobiliaria 30662083 · integración 20354
