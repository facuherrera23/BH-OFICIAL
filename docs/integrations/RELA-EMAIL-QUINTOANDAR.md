# Email de seguimiento a QuintoAndar — RELA (ZonaProp)

> **Estado actual (1/12/2026):** la integración ya funciona en **PRODUCCIÓN**.
> La API, el binding, los catálogos y la publicación de avisos están resueltos y
> verificados con 30 avisos online. Lo único que falta son **créditos**.
>
> Este documento tiene **2 partes**:
> 1. el email de **pedido de créditos** (el que hay que mandar ahora);
> 2. el **histórico** del email anterior (9/11, contexto del hilo `SP-61526`),
>    que ya no aplica porque la integración quedó funcionando.

---

## 1. Email para mandar ahora — pedido de 3 créditos SIMPLE

> **Para:** `jira@navent.atlassian.net`
> **Copia:** `integracion@ar.quintoandar.com`
> **Asunto (exacto, para no romper el hilo):**
> `SP-61526 Fwd: Solicitud de créditos SIMPLE para publicación de avisos`
>
> **Firma: Facundo Herrera Orquera** (responsable de la integración), no el titular.
> Copiar desde "---" hasta el final.

---

Hola Bryan / equipo de integraciones de QuintoAndar:

Les escribo como continuación del ticket **SP-61526** (correo del 9/11 a esta
dirección, con copia a integracion@ar.quintoandar.com).

Les escribo porque **la integración ya está funcionando en producción** y sólo
nos falta un detalle: **créditos SIMPLE para publicar 3 avisos que tenemos
listos y verificados**.

Somos **Bienenhaus Propiedades**, inmobiliaria de Córdoba, Argentina.

**Datos de la integración:**

| Dato | Valor |
|---|---|
| Inmobiliaria | Bienenhaus Propiedades |
| `codigoInmobiliaria` | `30662083` |
| Integración RELA | `20354` |
| Ambiente | **Producción** (`https://api-zp-open.navent.com`) |
| Avisos online hoy | **30** (publicados y verificados por nuestra API) |

## Lo que ya está resuelto y funcionando

- **Vinculación y pack:** `GET /v1/inmobiliarias/30662083/disponibilidad`
  responde 200; la cuenta está `bloqueada: false`.
- **Publicación:** publicamos avisos con `PUT /v1/inmobiliarias/30662083/avisos/{codigo}`
  y quedan online (`publicacion: SIMPLE`, `fechaOnline` seteada, 0 errores).
  El flujo que usamos es **resolver → asociar (`/avisos/{codigo}/asociar/{idAviso}`)
  → PUT**, y ya publicamos **30 avisos** por ese camino sin incidencias.
- **Actualización:** el `PUT` actualiza precio, título, fotos y características
  sobre el mismo `idAviso` sin volver a consumir créditos.
- **Catálogos y zonas:** los 3 zonas que no figuraban (Loma del Tigre, La
  Alfonsina y San Javier del Lago) ya están mapeadas, así que no necesitamos
  nada de ese lado.
- **Consultas:** como no pudimos registrar callbacks, seguimos con
  `GET /v1/inmobiliarias/30662083/mensajes` (polling). Funciona.

## Lo que necesitamos

**Créditos SIMPLE para publicar 3 avisos.**

Hoy la cuenta tiene **0 créditos SIMPLE** (y 0 DESTACADO / 0 HOME). Publicar
un aviso nuevo consume **1 crédito SIMPLE**, y tenemos **3 propiedades** que
ya están cargadas, con fotos, precio, ubicación y características validadas
por nuestra API:

- `DA-P0027` — Terreno en esquina, Valle de Calamuchita
- `PR-P0001` — Departamento en venta, 2 dormitorios
- `HS-P0003` — Departamento de 3 dormitorios, centro

Por lo tanto necesitamos **3 créditos SIMPLE** para dejarlas publicadas.
Si el pack comercial no permite agregar créditos sueltos, nos sirve que nos
confirmen cuál es la vía para reponer saldo de publicación en producción.

No necesitamos nada más: la integración, las credenciales y el binding están
funcionando. Con los 3 créditos publicamos esas 3 propiedades y les
confirmamos el resultado.

Quedamos atentos a su respuesta.

¡Muchas gracias!

**Facundo Herrera Orquera**
Bienenhaus Propiedades — Córdoba, Argentina

---

## 2. Histórico — email del 9/11 (contexto del hilo, ya resuelto)

> Este email se conservan sólo como contexto del hilo `SP-61526`. **No hay que
> mandarlo**: en el momento de enviarlo la API de sandbox estaba caída (521) y
> faltaban las credenciales de producción. Ambos puntos ya están resueltos
> (sandbox volvió; la integración quedó operando en producción con el mismo
> `codigoInmobiliaria` `30662083`).

Hola Bryan / equipo de integraciones de QuintoAndar:

Les escribo como continuación del ticket **SP-61526** (correo enviado el 9/11 a
esta dirección, con copia a integracion@ar.quintoandar.com). Llevamos 13 días
sin respuesta y necesitamos destrabar la integración de nuestro CRM propio con
ZonaProp. Somos **Bienenhaus Propiedades**, inmobiliaria de Córdoba, Argentina.

**Datos de la integración:**

| Dato | Valor |
|---|---|
| Inmobiliaria | Bienenhaus Propiedades |
| `codigoInmobiliaria` | `30662083` |
| Integración RELA | `20354` |
| `role` | `zp` |
| Ambiente actual | Sandbox (`https://api-zp-sandbox-open.navent.com`) |

## Lo que ya está resuelto (no hace falta que lo revisen)

- **Vinculación:** `GET /v1/inmobiliarias` → 200, `total: 1`, inmobiliaria
  `30662083`, `bloqueada: false`. `GET /v1/inmobiliarias/30662083/disponibilidad`
  → 200 con `SIMPLE: 11`, `DESTACADO: 2`, `HOME: 0` (13 créditos en sandbox).
- **Catálogo/zonas:** las 3 zonas que no figuraban (Loma del Tigre, La Alfonsina
  y San Javier del Lago) se mapearon a Villa Carlos Paz con el barrio real en la
  descripción. Ya no necesitamos los `idUbicacion`.
- **Captación de consultas:** como no pudimos registrar callbacks, pasamos a
  `GET /v1/inmobiliarias/30662083/mensajes` (polling cada 10 min). Ya trajo
  contactos reales al CRM. El teléfono de contacto del aviso es
  `+5493516379651`.

## Lo que necesitamos (4 puntos)

**1. La API de sandbox está caída (HTTP 521).**

`https://api-zp-sandbox-open.navent.com` responde **521 "Web server is down"**
incluso en la raíz. Ya pasó del 7 al 9/11 y volvió el 21/11; hoy sigue caída
(verificado el 22/11). ¿Hay una fecha estimada de restablecimiento o un host
alternativo de sandbox? Sin esto no podemos correr el alta de los avisos ni
confirmar el aviso de prueba que tenemos autorizado.

**2. Permiso para configurar callbacks.**

`PUT /v1/configuracion/callbacks` responde
`500 {"code":"error_inesperado","message":"Access is denied"}`.

¿Pueden habilitar el permiso de administración de callbacks para la integración
`20354`? La URL a registrar es:

```
https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/rela-callbacks
```

Si el polling es la vía que recomiendan, también nos sirve que lo confirmen por
escrito para dejar de pedirlo.

**3. Credenciales del ambiente de producción.**

Necesitamos `client_id` y `client_secret` de producción. Los de sandbox darían
`invalid_token` en `https://api-zp-open.navent.com` (host que sí responde).
¿Es ese el endpoint correcto y el `role` sigue siendo `zp`?

**4. Pack/créditos de producción.**

En el mensaje del 10/9 nos indicaron que la cuenta no tenía créditos en
producción y que Sandbox era espejo de producción. Hoy sandbox muestra 13
créditos, pero para publicar en el sitio real necesitamos saber si el pack ya
está activo y cuántos avisos permite.

En cuanto tengamos API + credenciales, publicamos **un solo aviso de prueba** y
les confirmamos el resultado antes de seguir con el resto del inventario.

Quedamos atentos a su respuesta. Si necesitan algún dato adicional, decinoslo.

¡Muchas gracias!

**Facundo Herrera Orquera**
Bienenhaus Propiedades — Córdoba, Argentina
