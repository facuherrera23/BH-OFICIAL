# Integración Open RELA Argentina (ZonaProp — Grupo QuintoAndar)

> Fuente oficial: https://open-classifieds.notion.site/arg/rela/
> Credenciales: se solicitan a **integracion@ar.quintoandar.com**.

## Hallazgos verificados en sandbox (2026-08-31)

- **Las credenciales "User/Password" que entrega QuintoAndar son el client_id/client_secret** de la API (`bienenhaus` / `…`). El login devuelve token con `expires_in` ≈ 10 años.
- **Los endpoints bajo `/v1/inmobiliarias/{codigo}/…` rechazan el header `Authorization: Bearer`** (`invalid_token`) y **requieren el query param `?access_token=`** (como en la doc vieja). El cliente envía ambos.
- Inmobiliaria de sandbox: `codigoInmobiliaria = 30662083` ("Bienenhaus Propiedades").
- **La inmobiliaria de sandbox no tiene créditos** (`disponibilidad` devuelve `{"disponibles":[]}`) → todo PUT de aviso responde `ERR-0501 "La empresa no tiene productos disponibles"` y queda OFFLINE. Pedir a soporte que asigne créditos de prueba.
- Catálogos AR reales: `CFT1` ambientes, `CFT2` dormitorios, `CFT3` baños, `CFT4` medio baño/toilette, `CFT5` antigüedad, `CFT6` expensas, `CFT7` cochera, `CFT100` superficie total, `CFT101` superficie cubierta. Tipos: casa=1, departamento=2, oficina=4, local=5, galpón=8, quinta vacacional=11, terreno=26.
- Con esos valores cargados, un PUT de aviso de prueba se procesó correctamente (warnings solamente).
- IDs de barrio (`V1-D-…`) también son aceptados como `idUbicacion` (verificado con Obrero).
- Callback → CRM verificado end-to-end: evento `CONTACTO_MENSAJE` con auth correcta crea `lead`
  (source `rela_zonaprop`, stage `nuevo`, vinculado a `properties.property_code` vía `referencia`);
  el replay del mismo `idEvento` responde `deduplicated:true` sin duplicar el lead.
- **Bugs pre-existentes encontrados y corregidos durante estas pruebas** (migraciones
  `20260902000004` y `20260902000005`): `audit_trigger_fn` rompía TODO insert en tablas
  auditadas (leads incluidos) por cast `name→text`, y `audit_log_integrity_fn` rompía todo
  insert en `audit_log` por `search_path=''` sin tablas calificadas.
- ~~Único bloqueo pendiente: el sandbox no tiene créditos (`ERR-0501`), pedido por email a QuintoAndar.~~ **RESUELTO 2026-11-19**: `GET /disponibilidad` devuelve 200 con `SIMPLE:11` + `DESTACADO:2` = 13 créditos (ver "Estado 2026-11-19" más abajo).
- Pruebas con usuario real (JWT de panel): `status`, `dry_run` sobre propiedad real, `publish`
  end-to-end (la API creó el aviso, lo procesó y devolvió `ERR-0501`; BH persistió listing
  con `status=ERROR`, `id_aviso_navplat` y warnings), `reconcile` (devolvió estado remoto
  `PROCESADO` — estado adicional no documentado; la UI lo muestra tal cual), `stock` y
  `catalogs_sync` (5 catálogos cacheados). RBAC verificado: rol `broker` recibe 403 al
  publicar; sólo `super_admin` escribe.
- Nota de estado remoto: RELA puede responder `estado: "PROCESADO"` al consultar un aviso
  creado; se persiste crudo en `remote_status`. **2026-11-24**: los 11 avisos publicados
  en sandbox devuelven `PROCESADO` y `GET …/avisos/online/resumen` responde `200` con
  `total: 0`, pese a que los 11 `PUT` fueron aceptados y descontaron 11 créditos.
  No sabemos si `PROCESADO` equivale a "visible en ZonaProp": se preguntó a
  QuintoAndar en el hilo SP-61526. Hasta la respuesta, **la reconciliación se hace
  con `GET aviso` por código** y no se asume que `total: 0` signifique "falló".
- Planes existentes: `SIMPLE`, `HOME`, `DESTACADO`, `GRATIS`, `EXCLUSIVE`, `EXCLUSIVE_II`, `ALQUILER_SIMPLE` y variantes `DESARROLLOS_*`. Operaciones: `VENTA`, `ALQUILER`, `ALQUILER_TEMPORAL`. Monedas: `USD`, `ARS`.

## Estado 2026-11-22 — API caída, monitor propio y salida a producción preparada

> ⚠️ **HISTÓRICO**: esta sección describía el estado del 22/11. **El 30/11 la
> producción quedó ACTIVADA y verificada** (ver la sección "Estado 2026-11-30"
> al final del doc). `dry_run=false`, `environment='production'`,
> `base_url=https://api-zp-open.navent.com`. El checklist de abajo ya se
> ejecutó por completo.

- **API sandbox: HTTP 521 otra vez** (verificado con `net.http_get` a `/` y en
  `rela_config.last_error` a las 10:10 UTC). El host de **producción**
  (`https://api-zp-open.navent.com`) sí responde 200 en `/`, pero el token de
  sandbox da `invalid_token` ahí: los tokens son por ambiente. Token local
  vigente hasta 2036 → descartado como causa.
- **No se puede "levantar" la API desde BH**: el 521 es infraestructura de
  Navent/Cloudflare. La palanca es el ticket **SP-61526** (13 días sin respuesta
  del 9/11), ahora con un correo de seguimiento listo en
  [`RELA-EMAIL-QUINTOANDAR.md`](./RELA-EMAIL-QUINTOANDAR.md) que pide: fecha de
  vuelta del sandbox, permiso de callbacks, credenciales de producción y
  confirmación de pack/créditos.
- **✅ Monitor automático**: migración `20261122000001_rela_api_health_alert.sql`
  extendió `bh_check_captacion_health()` con la alarma **`rela_api_down`**. Se
  abre cuando `rela_config.last_error` está presente (el cron fail-soft la
  escribe en cada 521) y **se auto-resuelve** cuando `rela-sync` la limpia tras
  una corrida exitosa. Usa el cron existente `bh-captacion-health-hourly` (`:20`),
  sin nueva edge function ni nuevo cron. Verificado en producción: al invocar la
  función se abrió 1 alerta `high` con el 521 en la descripción; permisos
  anon ✗ / authenticated ✗ / service_role ✓. El **auto-cierre** se verificó con
  un probe en transacción (simuló `last_error=NULL` → `alerts_resolved=1`,
  hace rollback) sin tocar la alerta real, que sigue abierta.
- **Preparado el cambio a producción** (sin ejecutar: faltan credenciales): ver
  checklist abajo. `dry_run` sigue en `true` y `callbacks_enabled` en `false`.

### Checklist: pasar RELA a producción (preparado, NO ejecutado)

Requiere que QuintoAndar envíe `client_id`/`client_secret` de producción y
confirme el pack. Orden estricto:

1. Setear secrets de la edge function (uno por línea, **nunca commitearlos**):

   ```bash
   supabase secrets set \
     RELA_CLIENT_ID=<id_produccion> \
     RELA_CLIENT_SECRET=<secret_produccion> \
     RELA_BASE_URL=https://api-zp-open.navent.com \
     RELA_ROLE=zp --project-ref rnldqiwwzhjnurkguihu
   ```

2. Confirmar el login con esos secrets antes de tocar la config (un 401 acá
   significa que las credenciales no son de producción).
3. Apuntar la config: `update rela_config set base_url='https://api-zp-open.navent.com', role='zp' where id=true;`
   El token cacheado en `rela_tokens` es de sandbox: el cliente RELA re-hace el
   login ante `invalid_token` y lo reemplaza. **No borrar la fila a mano.**
4. Verificar con `rela_portal_status()` y el botón **Stock** del panel (debe
   mostrar créditos de producción, no los 13 del sandbox).
5. Recién entonces, con OK del dueño: correr `preview` de contactos, publicar
   **1 aviso de prueba** y verificarlo en ZonaProp. Sacar `dry_run` después.
6. Si la API de producción tampoco habilita callbacks, el polling `/mensajes`
   sigue siendo la vía de captación (no depende del ambiente).

## Arquitectura

RELA vive como integración desacoplada: no comparte código con Mercado Libre
(`ml-*`) ni Zernio. Capas:

| Capa | Dónde | Responsabilidad |
|---|---|---|
| Mapper puro | `supabase/functions/_shared/rela.mapper.ts` | property BH → payload RELA, validación, hash. Sin I/O: lo usan Deno y los tests de Node |
| Cliente API | `supabase/functions/_shared/rela.ts` | login/token cache, GET/PUT/DELETE con retry y re-login en 401 (versión de referencia; las funciones deployadas llevan la lógica inline porque el deploy MCP no empaqueta `_shared`) |
| Proxy admin | `supabase/functions/rela-proxy/index.ts` | Todas las acciones del panel (verify_jwt ON, escritura restringida a `super_admin`/`admin`) |
| Callbacks | `supabase/functions/rela-callbacks/index.ts` | Webhook RELA → CRM (verify_jwt OFF, auth por header, dedupe por `idEvento`) |
| Sync cron | `supabase/functions/rela-sync/index.ts` | Reconciliación + detección de cambios por hash |
| DB | migración `20260902000003_rela_integration` | `rela_config`, `rela_tokens`, `rela_listings`, `rela_catalog_cache`, `rela_webhook_events` + RPC `rela_portal_status()` |
| UI | `assets/js/admin-app.js` (sección 13C) + `admin.html` | Panel RELA en tab Portales, acciones por propiedad, modal de configuración |

## Ambientes y endpoints (documentados)

| Ambiente | URL base | Parámetro `role` |
|---|---|---|
| Sandbox AR/UY | `https://api-zp-sandbox-open.navent.com` | `zp` |
| Producción AR | pendiente: QuintoAndar la entrega con las credenciales de producción (**REQUIRES_CONFIRMATION**) | `zp` |

Endpoints usados (todos documentados en la sección API de la doc):

| Acción | Endpoint |
|---|---|
| Login (token) | `POST /v1/application/login?grant_type=client_credentials&client_id=…&client_secret=…` |
| Inmobiliarias | `GET /v1/inmobiliarias` |
| Stock/créditos | `GET /v1/inmobiliarias/{codigo}/disponibilidad` |
| Publicar/actualizar | `PUT /v1/inmobiliarias/{codigo}/avisos/{codigoAviso}` (upsert) |
| Consultar aviso | `GET /v1/inmobiliarias/{codigo}/avisos/{codigoAviso}` (la doc 2.5.2 lo tipea como "PUT"; tomado como GET — **REQUIRES_CONFIRMATION**) |
| Baja (offline) | `DELETE /v1/inmobiliarias/{codigo}/avisos/{codigoAviso}` |
| Asociar aviso al CRM | `PUT /v1/inmobiliarias/{codigo}/avisos/{codigoAviso}/asociar/{idAviso}` |
| Ubicaciones | `GET /v1/ubicaciones`, `GET /v1/ubicaciones/{id}` |
| Catálogos | `GET /v1/tipopropiedades`, `/{id}/subtipos`, `/{id}/caracteristicas`, `GET /v1/publicacion/planes`, `GET /v1/operaciones`, `GET /v1/monedas` |
| Config callbacks | `PUT /v1/configuracion/callbacks`, `GET /v1/configuracion/callbacks` |

**REQUIRES_CONFIRMATION** (presentes en el menú de la doc como capacidades, sin
endpoint explícito en las páginas renderizadas): resumen de avisos online de
clásicos — **2026-11-24: confirmado que existe** `GET /v1/inmobiliarias/{codigo}/avisos/online/resumen`
(responde `200`, `{number:0,size:0,total:0,content:[]}`) pero **su semántica sigue
sin confirmar** (ver nota de `PROCESADO` arriba; existe para desarrollos:
`GET …/desarrollos/online/resumen`),
suscripción/baja de eventos de callback, calidad de aviso/inmobiliaria por API,
polling de contactos. Hasta confirmarlos, la reconciliación se hace por
`GET aviso` uno a uno y la calidad llega vía callback `AVISO_CALIDAD`.

## Autenticación

- `client_id`/`client_secret` → env vars de Edge Functions (nunca en DB ni frontend).
- El token se cachea en `rela_tokens` (solo service_role) con margen de 5 min
  antes de `expires_in`; ante 401 se re-obtiene una vez y se reintenta la call.
- `rela-callbacks` valida `Authorization: Bearer <RELA_CALLBACK_SECRET>` con
  comparación timing-safe; el mismo valor se registra en RELA vía
  `PUT /v1/configuracion/callbacks`.

## Variables de entorno (secrets de Supabase Edge Functions)

| Variable | Uso |
|---|---|
| `RELA_CLIENT_ID` | client_id de Open RELA |
| `RELA_CLIENT_SECRET` | client_secret de Open RELA |
| `RELA_CALLBACK_SECRET` | token que RELA enviará en los callbacks (lo elegimos nosotros) |
| `RELA_BASE_URL` | override opcional de base URL (por defecto sandbox AR) |
| `RELA_ROLE` | `zp` por defecto |

Cargarlas: `supabase secrets set RELA_CLIENT_ID=… RELA_CLIENT_SECRET=… RELA_CALLBACK_SECRET=… --project-ref rnldqiwwzhjnurkguihu`

## Errores (doc 2.6)

La API devuelve arrays `errors`/`warnings`/`informacion`. Reglas implementadas:

- `errors` no vacío o `error:true` → la publicación falla: listing → `ERROR`,
  mensaje `CODIGO: texto` guardado en `last_error` y mostrado en el panel.
- Warnings se guardan en `last_warnings` (no bloquean).
- Sin créditos: pre-check con `disponibilidad` (evita ERR-0502); si RELA igual
  responde ERR-0502 queda como ERROR sin retry.
- Retries con backoff (1s/3s/9s) solo para red/408/429/5xx. Jamás se reintenta
  400/401(post-refresh)/403/422.

## Validación pre-publicación (errores en español, accionables)

Título (≤80), descripción (≥50), tipo de propiedad mapeado, zona mapeada a
`idUbicacion`, estado venta/alquiler, precio > 0, moneda USD/ARS, superficie,
fotos con URL http(s). Todo esto corre también en **DRY_RUN**.

## DRY-RUN

`rela_config.dry_run = true` (default) → las acciones `publish/update/unpublish`
devuelven el payload completo y hash **sin tocar la API**. Se apaga desde
Portales → RELA → Configurar, solo cuando los mapeos estén completos.

## Callbacks → CRM

| Evento | Acción |
|---|---|
| `CONTACTO`, `CONTACTO_MENSAJE` | Inserta lead (`source='rela_zonaprop'`, `stage='nuevo'`, `property_id` resuelto por `referencia` = `codigo_aviso`) |
| `AVISO_ESTADO_PUBLICACION` | Actualiza `remote_status` del listing |
| `AVISO_ACTIVIDAD` | Marca `last_sync_at` (detalle vía reconcile) |
| `AVISO_CALIDAD` | Guarda % y estado en `last_warnings.calidad`; ERROR de calidad → `last_error` |
| `CREDITO` | Persistido (análisis manual) |

Idempotencia: `rela_webhook_events.event_id` UNIQUE → un duplicado responde
200 `{deduplicated:true}` sin re-procesar. RELA reintenta 72 hs solo si
respondemos 4xx/5xx; por eso errores internos de proceso responden 200 y quedan
`processed=false` para revisión.

**Auditoría schema completa (2026-11-08, antes de que llegue el primer evento)**:
comparadas TODAS las columnas de `.from()/insert/update` de
`rela-{callbacks,sync,proxy}` + `_shared/rela.ts` contra
`information_schema.columns` → **0 faltantes** (columnas y tablas). El bug real
que dio la auditoría: la exclusión de stages terminales de la consolidación de
leads usaba labels **inventados** del enum `lead_stage` (`cerrado_vendido`,
`vendido`, `descartado`) → el filtro explotaba con `22P02` en runtime, la query
devolvía vacía y el lead se duplicaba en silencio (mismo bug nacido en ML).
Labels reales: `nuevo, contactado, calificado, visita_agendada,
visita_realizada, negociacion, cerrado_ganado, cerrado_perdido`. Fix en
rela-callbacks + ml-webhook (`757f64f`) + guard `tests/stage-enum-contract.spec.js`.
El informe de los duplicados históricos que dejó el bug en producción:
`docs/leads-duplicados-2026-11-08.md` (solo lectura; fusión = decisión del dueño).

## Despliegue

```powershell
# desde la raíz del repo, con el CLI ya autenticado:
supabase functions deploy rela-proxy --project-ref rnldqiwwzhjnurkguihu
supabase functions deploy rela-callbacks --no-verify-jwt --project-ref rnldqiwwzhjnurkguihu
supabase functions deploy rela-sync --no-verify-jwt --project-ref rnldqiwwzhjnurkguihu
supabase secrets set RELA_CLIENT_ID=... RELA_CLIENT_SECRET=... RELA_CALLBACK_SECRET=... --project-ref rnldqiwwzhjnurkguihu
```

## Activación paso a paso (con credenciales)

1. Pedir credenciales a integracion@ar.quintoandar.com (ambiente sandbox primero).
2. `supabase secrets set` de las 3 variables.
3. Asociar la inmobiliaria con el botón “Login” de Open (doc sección 9) usando
   `integrador` + código interno; anotar el `codigoInmobiliaria` resultante.
4. En Portales → RELA → Configurar: cargar código inmobiliaria, plan, contacto,
   ambiente. Dejar DRY-RUN activo.
5. Botón **Catálogos**: sincroniza ubicaciones/tipos/planes/operaciones/monedas
   (quedan en `rela_catalog_cache`).
6. Completar los 3 mapeos JSON (características, tipos, ubicaciones) con los IDs
   reales del catálogo.
7. En una propiedad → DRY-run publicar: verificar payload.
8. Apagar DRY-RUN → publicación real de prueba en sandbox.
9. Configurar callbacks (acción `callbacks_config_set` desde backend o PUT
   manual con token) apuntando a `https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/rela-callbacks`.
10. Pase a producción: email a QuintoAndar → nuevas credenciales + base URL de
    producción (`RELA_BASE_URL` o `rela_config.base_url`) y `environment=production`.

## Troubleshooting

| Síntoma | Causa probable |
|---|---|
| 401 en todas las llamadas | token vencido o credenciales de otro ambiente; se re-obtiene solo, si persiste revisar `RELA_CLIENT_*` |
| ERR-0502 | sin créditos del plan; revisar Stock o contratar plan |
| ERR-0501 | el plan elegido no está contratado por la inmobiliaria |
| Listing `BLOCKED` | validación local: ver `last_error` (lista los faltantes) |
| Callbacks 503 | falta `RELA_CALLBACK_SECRET` |
| Aviso va a OFFLINE tras XML | si se habilita XML y el aviso no está en el archivo, RELA lo baja (doc XML); no mezclar XML parcial con API |

## Estado 2026-10-29 (diagnóstico post "API Premium" de Zonaprop)

- **Bloqueo único que impide publicar**: binding roto del lado de QuintoAndar —
  `GET /v1/inmobiliarias/30662083/disponibilidad` → `409 "La inmobiliaria [30662083]
  no pertenece a la integracion 20354"`, y `GET /v1/inmobiliarias` → `{"total":0}`
  (ninguna inmobiliaria vinculada a la integración). El 31/08 el binding existía
  (la API rechazaba por créditos, no por binding). Requiere acción de soporte:
  re-vincular inmobiliaria + confirmar si con el Premium viene entorno/base URL de
  producción. Los tokens/credenciales guardados SÍ sirven (catálogos 200).
- **Role param** (`?role=`) no influye en el binding: mismo 409 con `zp`, `zp2`,
  `rap`, `ri`, sin role. Catalogos OK con `role=zp`.
- `GET /v1/configuracion/callbacks` → `500 Access is denied`: falta permiso de
  administración de la integración (pedirlo a soporte junto con el binding).
- **Mapeo de ubicaciones ampliado 5 → 17 zonas** (rela_config.ubicacion_map),
  siempre con `idUbicacion` verificado en el árbol real de la API (provincia
  Córdoba `V1-B-7` → localidades `V1-C-*` → barrios `V1-D-*`). Corrección
  importante: `san vicente` apuntaba a la LOCALIDAD homónima de otro departamento
  (`V1-C-1002274`); ahora apunta al barrio de Córdoba ciudad (`V1-D-1177319`,
  "San Vicente,Córdoba,Córdoba"). El Cedrón (12 propiedades) quedó mapeado dentro
  de "Villa Ciudad Parque Los Reartes" (`V1-D-1202118`). Sin mapeo exacto (parajes
  que Zonaprop no cataloga): Loma del Tigre, La Alfonsina, San Javier del Lago —
  mapear a mano desde el panel si hace falta.
- **Barrido de validación del stock** (dry_run sobre las 45 propiedades activas):
  **27 pasan toda la validación** (aviso armado, hash listo, `would_be: create`),
  **18 BLOCKED** con motivo exacto en `rela_listings` (vendidas, sin precio, fotos o
  descripcion faltante o zona sin mapear). El barrido llena `rela_listings` con
  el estado real por propiedad — se ve en Portales → RELA.
- **Dedup de leads en `rela-callbacks` implementado (v41)**: patrón ML portado —
  `handleContact` busca lead consolidable por email/últimos-10-dígitos de teléfono
  (`source='rela_zonaprop'`, excluye etapas terminales). Si existe: rellena campos
  vacíos, vincula propiedad extra en `lead_properties`, traza el mensaje en notes
  con anti-duplicado por subcadena, actualiza `rela_webhook_events.lead_id`; NO
  crea lead duplicado. Sin identidad: fila anónima nueva (`Contacto RELA (anónimo)`),
  igual que la regla ML del dueño. Los leads nuevos entran asignados al `agent_id`
  de la propiedad (patrón ML 2026-10-19). Deployado vía MCP (compilación verificada,
  401 correcto sin credenciales); el CI lo re-deploya igual en el próximo push.
- `full_bathrooms` en `properties` está vacío en TODA la base: el aviso RELA sale
  sin baños cuando `bathrooms=0` (ej. DA-P0018). Es dato del CRM, no bug del mapper.
- Verificación rápida del binding cuando soporte responda: acción `stock` del
  panel (Portales → RELA) — 200 = listo para publicar; 409 = seguir esperando.

## Auditoría E2E 2026-10-29 (publish / update / unpublish, defectos corregidos)

Ruta completa verificada contra la DB: `rela-proxy` → `rela_listings` (enum
`rela_listing_status`: PENDING, SYNCING, PUBLISHED, UPDATE_PENDING, UPDATING,
UNPUBLISHED, ERROR, BLOCKED — todos los estados escritos por el código existen),
`rela_config`, `rela_tokens`, `rela_catalog_cache`, `rela_webhook_events`,
columnas de `properties` usadas por el mapper (todas reales), grants de
`rela_portal_status` / `insert_audit_log` (service_role ✓, authenticated ✓ en la
primera), RLS y policies. Panel: badges + botones publish/update/unpublish en la
tabla de propiedades (`#propertiesTableBody`, delegación en admin-tasaciones.js),
modal de config que escribe `rela_config` con policy super_admin,
`Sincronizar Todo` → reconcile manual.

- **CORREGIDO (bug de seguridad)**: `rela-sync` estaba en NO_VERIFY (verify_jwt
  OFF) y su gate era `if (secret && mismatch)` — con `CRON_SECRET` vacío quedaba
  un endpoint de reconciliación SIN auth (verificado: 200 anónimo). Ahora es
  fail-closed: sin secret → 503; secret erróneo → 401.
- **ALINEADO al patrón de los crons que funcionan (2026-11-08)**: `rela-sync`
  ya NO busca `CRON_SECRET` en env (el patrón que rompió 3 crons de este
  proyecto por secret inexistente / mal seteado). Ahora valida `x-sync-secret`
  contra `zernio_config(key='sync_secret')` — el mismo secret que ya usan
  backup-snapshot, zernio-sync y ml-vis-sweep (verificado en crons verdes).
  Verificado en producción: probe anónimo → **401 no autorizado** (antes 503).
  Para programar su cron en el go-live: `net.http_post` con URL hardcodeada de
  `${SUPABASE_URL}/functions/v1/rela-sync` + header `x-sync-secret` leído en
  runtime (patrón de `visits-reminders`/`backup-snapshot-daily` en `cron.job`),
  y RECORDAR `dry_run=false` de `rela_config` (mientras esté en true, la fn
  solo responde skipped — no toca la API).
- **CORREGIDO (feature muerta)**: `rela_webhook_events` no tenía policy → la
  lectura directa del panel (`loadSyncHistory`) caía siempre al `.catch`
  silencioso: los eventos RELA nunca se veían en la vista Sincronizaciones.
  Migración `20261029000001_rela_panel_read`: policy SELECT para staff
  (super_admin/broker), espejando `ml_webhook_events_staff_read`.
- **Mapper verificado sin drift**: el inline de `rela-proxy` y
  `_shared/rela.mapper.ts` computan el MISMO payload/hash para la config actual
  (los 7 tipos usan SOLO `idTipo`; el único drift potencial `idSubtipo` vs
  `idSubTipo` no aplica con estos datos). `rela-sync` usará el mismo hash que
  `rela-proxy` — sin UPDATE_PENDING fantasma.
- **Verificado**: dedupe exacto por `idEvento` (UNIQUE) + rate limit fail-closed
  en `rela-callbacks`; token vigente hasta 2036; gate de auth del proxy
  (401 gateway, verify_jwt ON); audit trail vía `insert_audit_log` en
  publish/update/unpublish/catálogos/asociar.
- **Ops conocido**: no hay automatismo que despublique de RELA cuando una
  propiedad pasa a vendida/pausada o se elimina (igual que en ML — decisión de
  producto). El operador usa el botón "Despublicar de RELA" de la tabla de
  propiedades; ninguna propiedad está publicada todavía.
- Pendiente del día 1 con binding (no verificable hoy — la sandbox estaba caída
  con 521 durante la auditoría, además del binding): forma real de la respuesta
  del PUT (`estado`/`idAviso`/`errors[]` ya parseada según la doc), el GET de
  aviso del reconcile (doc ambigua 2.5-2: marcado REQUIRES_CONFIRMATION),
  permisos del PUT `/configuracion/callbacks` y disponibilidad de créditos del
  plan SIMPLE.

## Re-auditoría 2026-10-29 (ronda 2 — contra producción ya deployada)

- **CI verificado**: "Deploy to Production" SUCCESS en el head `754ef68`
  (auditoría ronda 1) — producción sirve exactamente los archivos de este repo
  (`rela-callbacks` y `rela-sync` re-deployados por el CI, bytes idénticos a los
  deploys de MCP).
- **Gates re-sondeados en producción**: `rela-proxy` sin auth → 401 (gateway,
  verify_jwt ON) · `rela-callbacks` con secret erróneo → 401 (timing-safe) ·
  `rela-sync` sin secret → 503 (fail-closed).
- **CORRECCIÓN del informe de ronda 1**: la entrada `'rela-proxy': 60/min` en
  `RATE_LIMIT_CONFIG` existe pero **NO está cableada** en `rela-proxy/index.ts`
  (la función es self-contained sin imports). Endpoint solo-super_admin:
  residual aceptado, no bloqueante.
- **Drift repo ↔ producción detectado en `rela_config`**: producción tiene
  `rela_config_staff_read` (SELECT solo super_admin/broker) pero el repo
  declaraba `rela_config_read` USING(TRUE) — el endurecimiento se aplicó ad-hoc
  sin migración. Grabado en `20261029000002_rela_config_policy_parity.sql`
  (idempotente; requiere apply vía MCP cuando vuelva el tooling o matches el
  estado actual de producción).
- **Wiring del panel verificado al átomo**: los 12 ids del modal de config
  existen en admin.html (un id faltante pisaría `rela_config` con null),
  delegación de clicks null-safe, scripts `defer` (DOM listo antes de bind),
  `window.BH_CONFIG.SUPABASE_URL` existe, botones por fila correctos según
  existencia de listing en `rela_listings`, `#propertiesTableBody` estático.

## Estado 2026-11-07 — "Validar todos" + bloqueos reales + host de producción

### El panel ya no confunde "vendido" con "bloqueado"

El panel decía **18 bloqueados** cuando el problema real eran **5 avisos**.
De esas 18 filas, 13 eran de propiedades ya **vendidas**: no son un bloqueo
(nunca se van a publicar), son propiedades que quedan **fuera de la cola**.
Además, un dry-run sobre una propiedad vendida **pisaba a `BLOCKED` una fila que
podía estar `PUBLISHED`** → se perdía el estado real de un aviso vivo.

Corregido en tres capas (migración `20261107000001_rela_preflight_no_publicables.sql`,
aplicada en producción el 2026-11-07):

| Capa | Cambio |
|---|---|
| `rela_portal_status()` (RPC) | `blocked` cuenta sólo avisos de propiedades en venta/alquiler; nueva métrica `not_publishable` para las vendidas/pausadas. Permisos verificados: anon ✗ / authenticated ✓ / service_role ✓ |
| `rela-proxy` (edge) | `esPublicable()`: si la propiedad no es publicable **no se crea fila `BLOCKED`**; si el aviso ya está `PUBLISHED` **nunca se pisa a `BLOCKED`** (responde `published:true` con el motivo) |
| Mapper canónico | `esPublicable(p)` + `preflightRela(props, cfg)` en `_shared/rela.mapper.ts` (puro, testeado) |

### Botón "Validar todos" (action `preflight`)

Portales → RELA → **Validar todos**. Es **sólo lectura**: no llama a la API de
RELA, no publica nada, no escribe en `rela_listings`. Clasifica cada propiedad:

- **listos** → publicable y sin errores (el aviso se puede publicar).
- **bloqueados** → publicable pero le falta algo, con el **motivo exacto**.
- **fuera de cola** → vendidas/alquiladas/pausadas (no son un error).

Además agrupa las **zonas sin mapear** con los avisos que dependen de cada una
(para resolverlas de una sola vez).

### Números reales (verificados contra producción el 2026-11-07)

| Concepto | Cantidad |
|---|---|
| Propiedades activas en la base | 45 |
| Publicables (venta/alquiler) | 32 |
| **Listas para publicar** (datos completos + zona mapeada) | **27** |
| **Bloqueadas** | **5** |
| Fuera de cola (vendidas/pausadas) | 13 |

Las **5 bloqueadas** son todas por **3 zonas sin `idUbicacion` en RELA**
(los datos de la propiedad están completos; lo que falta es el código de zona):

| Zona (clave de `ubicacion_map`) | Avisos | Nombre visible en propiedades |
|---|---|---|
| `loma del tigre` | DA-P0001, DA-P0013 | Loma Del Tigre |
| `la alfonsina` | DA-P0015, DA-P0016 | La Alfonsina |
| `san javier del lago` | DA-P0026 | San Javier del Lago |

### La API: sandbox caída + host de producción descubierto

- **`https://api-zp-sandbox-open.navent.com` → HTTP 521** (caída global del
  servidor, no es un error de BH: responde 521 incluso en `/`). Verificado por
  `curl` y por `net.http_get` desde la base. **No se puede obtener el catálogo
  de ubicaciones hasta que vuelva.**
- **El host de PRODUCCIÓN existe**: `https://api-zp-open.navent.com`
  (responde 401 `invalid_token` sin token; con el token de sandbox también
  `invalid_token`, que es lo esperado: los tokens son por ambiente).
  → Hay que setear `RELA_BASE_URL=https://api-zp-open.navent.com` +
  `environment=production` + credenciales de producción.
- El token guardado (`rela_tokens.access_token`, en claro, vigente hasta
  2036-08-28) es **de sandbox** y sirve para consultar catálogos sin exponerlo
  (se lee desde la base, nunca sale a la red del cliente).

### Estado 2026-11-21 — captación YA operativa; publicación espera la API

- **✅ El cron capturó su primer lead real**: `rela-contacts-poll` (jobid 41)
  corre cada 10 min con `status='succeeded'` y creó el lead **Cata Diaz**
  (20/11 23:20 UTC, email + teléfono, `source='rela_zonaprop'`) — pasamos de
  11 a **12 leads**. La causes raíz ("no trae leads") quedó resuelta: ya no
  dependemos de los callbacks denegados.
- **✅ `contacto_telefono` cargado**: `+5493516379651` (decisión del dueño,
  el canónico del sitio/JSON-LD). Ya no bloquea la publicación.
- **⚠️ API sandbox caída de nuevo (HTTP 521)**: `api-zp-sandbox-open.navent.com`
  responde 521 "Web server is down" de Cloudflare (verificado 21/11 22:08 UTC
  por `net.http_get`, por `net.http_post` a `rela-sync` y en los logs de la
  edge function). Por eso **no se pudo correr el preview de los 16 contactos
  históricos ni publicar el aviso de prueba** (ambos autorizados por el dueño).
  No es un bug de BH: es la misma caída intermitente del 7/11 que se resolvió
  sola el 9/11. Reintentar cuando vuelva: `GET /` → 200.
- **Fix derivado** (commit `28fe5d8`): un 521 ya NO tumba `rela-sync` con 500
  en cada corrida del cron. Ahora envuelve el polling en `try/catch`, guarda
  `last_error` con el motivo y responde `degraded:true` + `contacts_error`.
  Antes el cron parecía "succeeded" (pg_net reporta el SELECT, no la respuesta
  HTTP) mientras la function moría en silencio cada 10 minutos.
- **Pendiente en cuanto vuelva la API**: (1) `preview` de 30 días → mostrar el
  split nuevos/consolidados/duplicados; (2) importar con OK explícito;
  (3) publicar **1 aviso de prueba** con el teléfono ya cargado y verificarlo
  en ZonaProp; (4) recién ahí sacar `dry_run`.

### Estado 2026-11-19 — vinculación REAL verificada + captación por polling

**Lo que el dueño vio como "no está vinculada" NO era un problema de
credenciales: la inmobiliaria SÍ está vinculada.** Sondeo real desde la DB con
el token de `rela_tokens` (2026-11-19):

- `GET /v1/inmobiliarias` → **200, `total: 1`** → "Bienenhaus Propiedades",
  `id=30662083`, `bloqueada:false` (antes daba `total:0` → el binding roto del
  9/11 ya se resolvió del lado de QuintoAndar).
- `GET /v1/inmobiliarias/30662083/disponibilidad` → **200** (antes 409) →
  `SIMPLE:11`, `DESTACADO:2`, `HOME:0` → **13 créditos disponibles**. Ya no
  aplica el bloqueo "sin pack" del ticket SP-61526.
- Swagger oficial bajado y parseado: **55 paths**. Confirmados los endpoints
  de captación (`GET /v1/inmobiliarias/{codigo}/mensajes`,
  `GET/POST /v1/inmobiliarias/{codigo}/contactos/{idContacto}`) y de callbacks.

**"No trae leads" (causa raíz)**: los callbacks NO se pueden registrar —
`PUT /v1/configuracion/callbacks` responde **500 `{"code":"error_inesperado",
"message":"Access is denied"}`** (permiso de administración de la integración
del lado de QuintoAndar; el botón de la API no basta). Como el webhook nunca se
registró, NUNCA llegó un evento. La vía viva es **`GET /mensajes`**, que sí
responde: rango `20261020..20261119` → **200, `total: 16`**.

Fix (commit `3ad7ebf`, deploy 19/11): un motor compartido
`_shared/rela-leads.ts` (dedupe, merge y preview) alimenta a
`rela-callbacks` (si algún día se habilitan), `rela-sync` (cron cada 10 min,
`rela-contacts-poll`) y `rela-contacts` (botón del panel). El botón **siempre**
corre `preview` primero y muestra cuántos contactos son nuevos / consolidables
/ duplicados; la importación exige confirmación explícita. `dry_run` sigue
bloqueando la PUBLICACIÓN (gasta créditos), NO la lectura gratuita de
contactos. `rela-contacts` exige JWT + rol `super_admin`/`broker`; `rela-sync`
es sin JWT con `x-sync-secret` (en `NO_VERIFY` del CI).

**"No puedo publicar" (causa raíz)**: en la DB hay **18 listings, 0 con
`id_aviso_navplat`, 0 PUBLICADAS, 0 eventos** — las 18 filas en `BLOCKED` son
**stale** del estado anterior del 7/11 (no hay Avísos reales creados). Antes de
publicar: (a) el dueño decide el `contacto_telefono` (hoy `null`, RELA lo
exige); (b) correr **Validar todos** con los 13 créditos disponibles; (c)
publicar **1 aviso de prueba** y verificarlo en ZonaProp; (d) recién entonces
sacar `dry_run`. **Credenciales de producción todavía no hace falta pedirlas
para las pruebas**: la sandbox volvió y es espejo de producción.

### Estado 2026-11-09 — mapeo de zonas COMPLETADO + causa raíz aclarada

- **✅ Mapeo terminado**: la sandbox volvió (HTTP 200) y se caminó el árbol desde
  la base con `net.http_get` (el token de `rela_tokens` nunca sale al cliente):
  province `V1-B-7` (Córdoba) → **ciudad `V1-C-1002226` (Villa Carlos Paz)** →
  sus 39 barrios NO contienen `loma del tigre` / `la alfonsina` /
  `san javier del lago` → **patrón `sin_equivalencia`**: los 3 quedaron mapeados
  a la ciudad (`V1-C-1002226`) y el barrio real va en la descripción del aviso.
  `ubicacion_map` = **20 zonas** (merge aditivo, las 17 previas intactas).
  ⚠️ pg_net: `timeout_milliseconds := 30000` es obligatorio en esta API (el
  default de 5 s explotó en el primer intento). El botón **Validar todos**
  refrescará la cola: esperado **32 listas / 0 bloqueadas / 13 fuera de cola**.
- **Causa raíz del bloqueo = PACK/créditos, no el binding**: en el hilo
  **SP-61526** (mensaje del 10/9) QuintoAndar aclaró que la cuenta **no tiene
  créditos en producción** y que **Sandbox es espejo de producción** (y la
  interfaz monoempresa les dificulta dar créditos de prueba). Cierre
  **"Resuelta — Esperando por el cliente"** = esperan que se contrate el pack.
  El email (enviado por **Facundo Herrera Orquera**) va como continuación de
  ese hilo con el pack de primer punto; los 4 pedidos de la plantilla vieja
  siguen, como pedidos 3 a 5. **✅ ENVIADO 2026-11-09**: correo nuevo a
  `jira@navent.atlassian.net`, asunto exacto `SP-61526 Fwd: Solicitud de
  información para integración con Zonaprop` (el hilo de Gmail era copia
  reenviada y no respondía a Jira). En espera de respuesta de Bryan Díaz en el
  ticket; si no llega en ~3 días hábiles, hacer seguimiento respondiendo de
  nuevo al ticket.
- Config BH pendiente: `contacto_telefono` (RELA lo exige; hoy `null`).

### Pendientes (en orden — actualizado 2026-12-01)

> Los puntos 1, 2 y 3 de la lista del 30/11 están **cerrados** (ver "Estado
> 2026-12-01" al final del doc: los 13 avisos se republicaron, DA-P0001 y
> DA-P0009 revivieron, y los 5 avisos de prueba son inofensivos). Queda:
>
> 1. **Publicar las 3 propiedades que siguen en la cola** — consume **1 crédito
>    SIMPLE cada una** y hoy hay **0 disponibles**. El pedido está redactado en
>    `docs/integrations/RELA-EMAIL-QUINTOANDAR.md` (sección 1) y **lo envía el
>    dueño** a QuintoAndar: `DA-P0027`, `PR-P0001`, `HS-P0003`.
>    Ojo con `HS-P0003`: tiene un aviso zombie OFFLINE que comparte
>    `codigoAviso` con el aviso ONLINE de `HS-P0002` → al publicar, verificar
>    que `HS-P0002` siga intacto (fotos, plan y título) antes de dar por bueno
>    el resultado.
> 2. **3 avisos de prueba OFFLINE que no se pueden borrar por API**
>    (`60838444` HS-P0002, `60838490` HS-P0003, `60842445` DA-P0002): el DELETE
>    de RELA pone OFFLINE, no borra, y estos nunca estuvieron online
>    (`ERR-0301`). Comparten `codigo_aviso` con avisos online legítimos → no hay
>    que tocar su identidad. Si el dueño quiere limpiar el panel de RELA, que
>    lo haga desde el portal (o por soporte Navent). **No bloquean nada**: no
>    aparecen en el resumen online ni en las métricas.
> 3. **Permiso de administración de la integración** para
>    `GET/PUT /v1/configuracion/callbacks` (hoy responde 500 "Access is denied").
>    **NO BLOQUEANTE para captar leads**: el polling `/mensajes` funciona (en
>    modo `preview`, sin importar leads ni disparar emails).
> 4. **Callbacks**: `RELA_CALLBACK_SECRET` quedó seteado con un valor que no
>    está guardado en ningún lado (se rotó 2 veces). Si se retoma el registro de
>    callbacks hay que definir uno conocido y configurarlo en QuintoAndar.

<details>
<summary>Lista original (2026-11-19) — contexto histórico</summary>

1. ~~**QuintoAndar destrabe el binding**~~ **✅ RESUELTO**: `GET /v1/inmobiliarias`
   → 200 `total:1`, `/disponibilidad` → 200 con 13 créditos (ver Estado
   2026-11-19). Verificación rápida: botón **Stock** del panel.
2. ~~**Pedir credenciales de producción**~~ **NO BLOQUEANTE**: la sandbox está
   viva y es espejo de producción; se necesitan sólo para publicar en el sitio
   real (decisión comercial del dueño).
3. **Pedir permiso de administración de la integración** para
   `GET/PUT /v1/configuracion/callbacks` (hoy responde 500 "Access is denied").
   **NO BLOQUEANTE para captar leads**: el polling `/mensajes` ya funciona y el
   botón "Traer contactos" corre cada 10 min vía cron.
4. ~~**Mapear las 3 zonas** que faltan (5 avisos = 5/32 = 16 % de la cola)~~
   **✅ HECHO 2026-11-09** (ver "Estado 2026-11-09" arriba): los 3 nombres no
   existen en el catálogo (39 barrios de VC Paz) y se aplicó `sin_equivalencia`
   → `V1-C-1002226`. La receta queda como histórico.
   1. Chequear que la API volvió: `curl --max-time 15 https://api-zp-sandbox-open.navent.com/v1/ubicaciones`
      → 200 (si sigue 521, nada que hacer).
   2. Desde la BASE (el token de `rela_tokens` nunca sale al cliente), pedir el
      nivel ciudad de Córdoba y leer el id de **Villa Carlos Paz**:
      `net.http_get`(url = `…/v1/ubicaciones/V1-B-7`, headers = Authorization
      con el access_token de `rela_tokens`) → leer `net._http_response`
      (pide/lee por polling, patrón ya usado en este proyecto) y matchear
      el nombre.
   3. Pedir sus hijos (`…/v1/ubicaciones/<V1-C de VC Paz>`) y matchear,
      normalizado (minúsculas, sin tildes, espacios simples — es el efecto de
      `normalizeZone` del mapper): `loma del tigre`, `la alfonsina`,
      `san javier del lago` → ids `V1-D-…` reales. Si un nombre no existe como
      zona de RELA, se mapea a la ciudad (id `V1-C` de VC Paz) y el nombre real
      queda en la descripción del aviso (patrón `sin_equivalencia`).
   4. Insertar — cambio ADITIVO, sin borrar lo existente:
      ```sql
      update rela_config set ubicacion_map = ubicacion_map ||
        '{"loma del tigre": "V1-D-…", "la alfonsina": "V1-D-…", "san javier del lago": "V1-D-…"}'::jsonb
      where id = true;
      ```
   5. Verificar: `select rela_portal_status();` → `blocked: 0`, `ready: 32`,
      `not_publishable: 13` (los 13 vendidos quedan fuera de la cola, no son
      bloqueados). Y probar con el botón **Validar todos** del panel.
   Alternativa sin API: pedirle a QuintoAndar los `idUbicacion` de las 3 zonas
   por email y saltar directo al paso 4.
5. **Completar `contacto_telefono`** en la config (hoy `null`) — RELA lo exige
   para publicar.
6. **Apagar DRY-RUN** recién con los 27 listos confirmados y 1 aviso de prueba
   publicado a mano.

</details>

### Panel: estado reconciliado y refresco automático (2026-11-24)

- Las filas `BLOCKED` quedaron **reconciliadas sin borrar nada**: la cola pasó a
  `pending: 22 / published: 11 / not_publishable: 13 / blocked: 0`. El estado
  anterior (con los motivos de cada bloqueo) quedó copiado en `audit_log` con
  `action='rela_status_reconcile'`. Las 13 `not_publishable` son propiedades
  vendidas: están **fuera de la cola**, no son errores.
- El admin ya se actualiza solo cuando cambia un aviso: `setupCoreRealtime()`
  suscribe `rela_listings` (migración `20261124000001_rela_listings_realtime.sql`)
  y, con debounce, recarga la tabla de Propiedades, el panel de Portales → RELA
  (`window.adminApp.refreshRelaPanel`) y los badges. El refresco del panel es
  **sólo lectura** y no redibuja si el tab Portales no está visible, para no
  borrar el resultado de un "Validar todos" que el usuario esté leyendo.
- Guards: `tests/rela-realtime.spec.js` (5 tests: suscripción, handler,
  debounce/visibilidad, migración y un cambio real disparando los 3 refrescos).

### Gotchas del código nuevo

- **NUNCA anidar backticks dentro de `${}`** en un template literal de
  `admin-portales.js`: rompe el parseo (`SyntaxError: Missing } in template
  expression`) y `node --check` lo detecta. Para HTML con listas, armar los
  textos **fuera** del template y concatenar.
- La regla "publicable" está duplicada a propósito (`_shared/rela.mapper.ts` =
  canónico testeado; copia inline en `rela-proxy` porque el deploy no empaqueta
  `_shared`). `tests/rela-preflight.spec.js` falla si las dos se divergen.
- La RPC `rela_portal_status()` se recrea con `CREATE OR REPLACE`: si se
  cambia, **mantener `GRANT EXECUTE ... TO authenticated`** (verificado con
  `has_function_privilege` × anon/authenticated/service_role).

### Email listo para enviar a QuintoAndar

Texto completo (copiar y pegar): **[`RELA-EMAIL-QUINTOANDAR.md`](./RELA-EMAIL-QUINTOANDAR.md)**
→ **sección 1** = el email actual (pedido de **3 créditos SIMPLE**, con el
contexto real de producción: 30 avisos online, integración funcionando).
La sección 2 del archivo es el histórico del 9/11 (sandbox caída), sólo de
contexto del hilo.

- Responder en el hilo **SP-61526**: `jira@navent.atlassian.net`, copia
  `integracion@ar.quintoandar.com`.
- Asunto (exacto, no cambiar): **SP-61526 Fwd: Solicitud de créditos SIMPLE para publicación de avisos**
- Firma: **Facundo Herrera Orquera** (responsable de integración).

---

## Estado 2026-11-30 — RELA en PRODUCCIÓN: publicar y actualizar funciona (causa raíz del ERR-0500 resuelta)

### Qué estaba roto (la causa raíz real)

El alta moría con `ERR-0500 … clave error: aviso_invalido (entity: posting)` y
el update con `ERR-0400`. **No era el payload**: era que **nuestro
`codigoAviso` no estaba asociado al aviso real**.

Los avisos de la cuenta_REL A no se crearon por nuestra API: entraron por el
panel de RELA o por el **import XML de RELA**. Por eso:

- 7 avisos tienen `codigoAviso` **numérico** (`2460006`, `2460008`, `2460042`,
  `2460046`, `2460053`, `2460069`, `2460094`) y 12 lo tienen **null**;
- nuestro código de propiedad vive en **`claveInterna`** (o en `claveReferencia`),
  no en `codigoAviso`.

Un `PUT /avisos/{nuestro_codigo}` en ese caso no actualizaba nada: RELA no
encontraba ese código, intentaba crear uno nuevo y el alta del posting moría
con "aviso inválido / elegí el tipo de transacción".

### El flujo correcto: resolver → asociar → PUT

1. **Resolver**: `GET /v1/inmobiliarias/{cod}/avisos/online/resumen` es la
   fuente de verdad. Trae `claveInterna` (nuestro código), `codigoAviso` (el
   código REAL) e `idAvisoNavplat`.
   - si el `codigoAviso` remoto es numérico → se actualiza por ESE código y no
     se toca la identidad del aviso (`origen='codigo_remoto'`);
   - si el aviso no tiene código (`codigoAviso: null`) → se **asocia** con
     `PUT /avisos/{nuestro_codigo}/asociar/{idAviso}` (endpoint oficial §9) y a
     partir de ahí se escribe con nuestro código.
2. **Asociar** (sólo si el aviso existe y todavía no tiene código).
3. **PUT** contra el código **resuelto**, nunca a ciegas.

Implementado en **dos copias que tienen que quedar en paridad**:
`resolveAviso()` en `_shared/rela.ts` (lo usa `rela-sync`) y
`resolveAvisoRemoto()` inline en `rela-proxy/index.ts`. El guard
`tests/rela-preflight.spec.js` falla si divergen.

### Contrato del payload (verificado contra producción)

| Campo | Valor | Por qué |
|---|---|---|
| `localizacion.muestraMapa` | `'EXACTO'` | **`'NO_MOSTRAR'` NO EXISTE** en el catálogo `/v1/mapa/visibilidad` (los valores reales son `NO|EXACTO|APROXIMADO`). Con `NO_MOSTRAR` el aviso quedaba OFFLINE. |
| `localizacion.codigoPostal` | `''` | RELA lo devuelve vacío en los avisos vivos. |
| `publicador.emailAsesor` | `cfg.contactoEmail` | El alta que funcionó lo llevaba; sin él el aviso no se publica. |
| `localizacion.latitud/longitud` | **no se mandan** | RELA las calcula desde `idUbicacion` (el centroide del barrio). Las nuestras difieren. |
| `multimedia.imagenes[].titulo` | **no se manda** | Con `titulo`, el update devuelve OFFLINE. RELA guarda `titulo: ""`. |
| `multimedia.planos` | **no se mandan** | Sólo genera `WARN-0207`. |
| características secundarias | no se mandan | Sólo genera `WARN-0205`. |

### Verificaciones reales (contra producción, con el token de `rela_tokens`)

- **Alta**: `DA-P0011` → 200, `estado: ONLINE`, `idAviso: 60843295`,
  `errors: []`, 16 fotos de Cloudinary, `publicacion.tipoDePublicacion: SIMPLE`.
- **Update**: `DA-P0011` con el payload nuevo → 200, `ONLINE`, **mismo**
  `idAviso` (no crea duplicado), `errors: []`. Un cambio real de precio se
  aplicó y se revirtió (14000 → 14500 → 14000, verificado por GET).
- **Alta de un aviso importado**: `DA-P0003` (idAviso 60592137) → tras asociar,
  el GET por nuestro código pasó de 403 a 200 y el update quedó ONLINE.
- **El update NO consume créditos**: sólo el alta (aviso inexistente) pide
  crédito (`origen === 'nuevo'`).

### Reconciliación (`rela-sync`)

- El cron `rela-contacts-poll` (jobid 41, cada 10 min) llama a `rela-sync`.
- `rela-sync` hace 3 cosas: (1) **reconcilia** los avisos de `rela_listings`
  contra el resumen online; (2) **cobertura**: alinea (o crea) las filas de
  los avisos que ya están online en RELA pero no tienen fila local — sin esto
  el dueño ve "pendiente" y puede publicar un duplicado; (3) **polling** de
  contactos.
- **El resumen online se trae UNA vez por corrida** (`opts.online`). Antes cada
  aviso repetía el GET del mismo payload (13 GET pesados) y las últimas
  llamadas morían por rate-limit: la cobertura se abortaba entera.
- **El online/offline sale del resumen, no de `aviso.estado`**: ese campo
  devuelve `'PROCESADO'` tanto para un aviso online como para uno sin
  publicación → con él el panel nunca ve `ONLINE`.
- Un aviso que existe pero **no** está online se reporta `origen='asociado'`
  (NO `'nuevo'`): si fuera `'nuevo'`, el panel publicaría un aviso paralelo
  sobre el mismo código.
- Un aviso online con el payload local desactualizado queda `UPDATE_PENDING`
  (el reconcile y la cobertura **no** lo pisan a `PUBLISHED`).

### Auto-push de `UPDATE_PENDING` (2026-12-01)

El dueño edita la propiedad en el CRM y el cambio llega a ZonaProp sin tocar
el panel: el propio cron de 10 minutos **reenvía los `UPDATE_PENDING` cuyo
aviso sigue ONLINE** (update puro, NO consume créditos). Los frenos, todos
con guard en `tests/rela-preflight.spec.js`:

- **Nunca un fantasma** (`remoto.zombie`) ni un aviso OFFLINE: revivirlos
  consume 1 crédito → ese caso queda para el botón "Actualizar" del panel,
  que pasa por el pre-check de créditos de `rela-proxy`.
- **Sólo avisos gestionados por el CRM** (`codigoRemotoEsNuestro`): los 22
  importados con código numérico son un espejo del CRM — actualizarlos
  automático pisaría contenido de RELA/GVAmax (fotos, características).
- **dry_run y `preview` no tocan nada** (el select de listings ya está dentro
  del guard de `dry_run`; el push además se salta en corridas `preview:true`).
- **Mismas protecciones del PUT manual**: el plan real del aviso manda (no
  degrada DESTACADO/HOME), las características sólo-RELA se conservan y el
  **guard de fotos** corta si RELA tiene más fotos que el CRM (queda
  `UPDATE_PENDING` con el motivo en `last_error`, sin contar intento).
- **Tope por corrida** (`AUTO_PUSH_MAX_PER_RUN = 8`) + presupuesto de 60s:
  lo que no entra entra en la corrida siguiente (10 min).
- **3 fallos consecutivos → `ERROR`** (`rela_listings.auto_push_attempts`,
  migración `20261201000002`): deja de reintentarse solo y el motivo queda
  visible en el panel. El contador se rearma con cualquier éxito — sea del
  propio auto-push o del botón "Actualizar" (`rela-proxy` escribe
  `auto_push_attempts = 0` cuando RELA acepta, junto al `payload_hash`).
- El hash se graba **sólo si RELA aceptó** (mismo criterio del botón manual).
- Trazas: audit_log `rela_autopush` / `rela_autopush_error` (module `rela`)
  y el array `autopush` + `autopush_resumen` en la respuesta de la corrida.

### Estado real (verificado el 30/11/2026)

| Estado | Filas | Significado |
|---|---|---|
| `PUBLISHED` / `ONLINE` | 7 | online y con el payload sincronizado |
| `UPDATE_PENDING` / `ONLINE` | 13 | online pero con el payload viejo → re-publicar (gratis) |
| `PENDING` | 13 | en la cola, sin publicar |
| `BLOCKED` | 13 | propiedades vendidas (fuera de cola, no son errores) |

En RELA hay **20 avisos online**; `rela_listings` los refleja 1:1. Antes de
este trabajo, 13 filas `PUBLISHED` guardaban ids del **sandbox**
(60775723-60775733) y un `last_error` "RELA GET … → 500".

### Sin emails (decisión del dueño)

El polling de contactos pasó a `preview: true`
(migración `20261130000002_rela_sync_preview_no_import.sql`): sigue leyendo y
clasificando, pero **no importa leads** → no dispara el trigger
`notify_new_lead` → **no llega ningún email**. Para reactivarlo, volver a
correr esa migración con `"preview": false`.

Además, `RELA_BASE_URL` **no estaba seteado** → `rela-sync` estaba muerto
(el `last_sync_at` de `rela_config` quedó congelado el 27/11). Ahora está en
`https://api-zp-open.navent.com`.

### Migraciones de este lote

- `20261130000001_rela_produccion_config.sql` → activa producción
  (`environment='production'`, `base_url`, `dry_run=false`, contacto).
- `20261130000002_rela_sync_preview_no_import.sql` → el polling no importa
  leads (sin emails).

### Deploy

`rela-proxy` va con **`verify_jwt: true`** (autenticado, como el resto del
panel) y `rela-sync` con **`verify_jwt: false`** (lo llama el cron con
`x-sync-secret`). Ojo: la CLI **sin** `--no-verify-jwt` NO resetea el flag
remoto — se verificó con `list_edge_functions` después de cada deploy
(`rela-proxy` v76 `verify_jwt=true`, `rela-sync` v71 `verify_jwt=false`).

---

## Estado 2026-12-01 — los 22 avisos de RELA quedan con el contenido del CRM (republicación real + 2 avisos resucitados)

### Los 11 avisos sin `codigoAviso` ya son legibles y gestionables

Con `PUT /avisos/{nuestro_codigo}/asociar/{idAviso}` (endpoint oficial §9) se
asociaron los **11 avisos online que no tenían `codigoAviso`**:

- el GET por nuestro código pasó de **403 a 200** (antes no se podían ni leer);
- su `codigoAviso` quedó = nuestro `property_code`;
- **los 20 avisos online siguió online** (0 bajas) y el resumen quedó 1:1.

Asociar **no toca el contenido**: sólo el identificador del aviso.

### 6 fixes desplegados (`rela-proxy` / `rela-sync`)

1. **El sync no hace flip-flop** (`UPDATE_PENDING` → `PUBLISHED` → …): el
   drift sólo marca pendiente cuando el código remoto es **nuestro**
   `property_code` (`pendiente = drift && codigoRemotoEsNotre`). Los 7 avisos
   **importados de RELA** (código numérico) quedan `PUBLISHED`: su contenido es
   de RELA/GVAmax y el CRM es sólo el espejo.
2. **El resolver busca por `claveInterna` O por `codigoAviso`**: los importados
   (código numérico) no aparecían al buscar por nuestro código → el sync los
   daba OFFLINE/UNPUBLISHED y nunca les detectaba drift.
3. **`payload_hash` se graba sólo si RELA aceptó el PUT**: si el PUT falla, el
   hash viejo sobrevive y el drift sigue visible.
4. **Guard de fotos** (409 `RELA_FOTOS_PERDIDAS`): un PUT **reemplaza la lista
   COMPLETA** de imágenes. Si el aviso remoto tiene más fotos que la propiedad,
   el update se corta **antes de escribir** (audit `rela_update_blocked_fotos`).
   Caso real: DA-P0017 tenía 19 fotos remotas y 10 en el CRM.
5. **El update NO degrada el plan**: 9 avisos viven en DESTACADO y 1 en HOME,
   pero el mapper manda siempre `plan_default` (SIMPLE) → republicarlos así los
   bajaba de plan (y con 0 créditos DESTACADO/HOME el aviso se caía). Se
   **conserva el plan del aviso remoto**.
6. **El update NO borra las características que el CRM no modela**: el PUT
   reemplaza la lista COMPLETA de características y los avisos importados tienen
   features de RELA/GVAmax ("Luminoso", "Descubierta", amenities, CFT/CON1).
   Se **MERGEAN** (las del CRM mandan; las que sólo tiene RELA se conservan).
   - OJO: el `payload_hash` sigue siendo el del payload **canónico** (el que
     calcula el sync). Si se recalculara con el merge, el sync vería drift
     eterno y el aviso quedaría `UPDATE_PENDING` para siempre.

### Resultado de la republicación (13 avisos gestionados)

Los 13 respondieron **200 / ok / ONLINE / mismo `idAviso` / 0 errores**:

- 11 avisos pasaron de fotos **rotas** (`urlImagenOriginal: null`) a las fotos
  reales de Cloudinary del CRM;
- los precios quedaron iguales en los 13;
- las características se conservaron (merge) y **nadie bajó de plan**;
- la columna `plan` del CRM quedó con el plan **real** (SIMPLE 12, DESTACADO 9,
  HOME 1) — antes decía SIMPLE para todos y el panel mostraba información
  incorrecta;
- las únicas diferencias de texto son normalizaciones de RELA (un espacio final
  en el título de DA-P0003, un salto de línea final en la descripción de
  DA-P0010).

### Los 2 zombies reviven con un PUT (y consumen 1 crédito)

`DA-P0001` (60843206) y `DA-P0009` (60843145) estaban `publicacion: null`,
`estado: PROCESADO`, `errores: ['ERR-0301']` (nunca se publicaron).

Un PUT completo con el payload canónico → `publicacion: SIMPLE`,
`fechaOnline` seteada, `errores: []` y **el mismo `idAviso`**: RELA recicla el
posting y lo publica. El proxy lo reporta como `aviso_origen: 'nuevo'` (el
aviso no está en el resumen online) → **consume 1 crédito SIMPLE cada uno**.

- Créditos: 13 → **8 SIMPLE** (0 DESTACADO, 0 HOME).
- El GET de esos avisos a veces devuelve **500 transitorio** (de RELA, no
  nuestro): el reintento del siguiente sync lo resuelve.

### El resolver NO daba "nuevo" por un aviso que ya existía (bug real)

El cuerpo del aviso que devuelve RELA (`GET /avisos/{codigo}`) **no trae
`idAviso`** (trae `codigoAviso`). El resolver miraba sólo `av.idAviso` → un
aviso que **ya existía** se reportaba como `origen: 'nuevo'`:

- el sync lo volvía a `PENDING` aunque estuviera ONLINE (medido: los 8 avisos
  publicados el 1/12 volvieron a `PENDING` en la corrida siguiente);
- el proxy pedía un crédito de más (o lo negaba, si no había).

**Fix (las 2 copias, con paridad)**: un GET con cuerpo = el aviso EXISTE →
`origen: 'asociado'`; el id y la publicación real se leen de
`GET /avisos/{codigo}/status` (`idAvisoNavplat` + `publicacion`:
`SIMPLE`/`DESTACADO`/`HOME` = online, `OFFLINE` = dado de baja). Sólo un **404**
(es decir: no existe) habilita la creación; un **403** (existe pero no se puede
leer con nuestro código) NO la habilita; y un **500 transitorio** **lanza el
error** en vez de asumir "nuevo" (así nunca se publica un aviso paralelo).

Además, el crédito se pide **sólo cuando el aviso no existe**
(`remoto.origen === 'nuevo'`), no cuando la fila local quedó vieja: con 0
créditos, el botón "Actualizar" se negaba a tocar un aviso vivo.

### Publicación de 8 propiedades con los 8 créditos disponibles (1/12)

`DA-P0012`, `DA-P0014`, `DA-P0016`, `DA-P0019`, `DA-P0020`, `DA-P0024`,
`DA-P0025`, `DA-P0026` → las 8 con **200 / ok / ONLINE / 0 errores**, 1 crédito
SIMPLE cada una (8 → **0**). Quedan 3 en la cola sin crédito: `DA-P0027`,
`PR-P0001`, `HS-P0003`.

### RELA deduplica las fotos por CONTENIDO (no es pérdida de datos)

Al publicar, 3 avisos quedaron con menos fotos que el CRM (DA-P0014 19/24,
DA-P0024 22/27, DA-P0025 23/26). Medido con hash sha1 de los bytes: **cada foto
"perdida" es un duplicado byte a byte de otra foto de la misma propiedad**
(la misma foto subida dos veces a Cloudinary con nombres distintos). RELA
guarda una sola copia → **no se perdió nada**.

Ojo: el CRM **no** deduplica y el generador de fichas tampoco → esas 3
propiedades mostraban 2 veces la misma foto en el sitio público. Es un dato
previo del CRM (no de la integración).

**Limpieza aplicada (1/12, con OK del dueño):** se quitaron de `image_urls` las
13 URLs duplicadas byte a byte (DA-P0014 24→19, DA-P0024 27→22, DA-P0025
26→23). Backup previo: `docs/backups/properties-fotos-duplicadas-antes-20261201.json`
(gitignored). Verificación post: el **conjunto de contenidos (sha1) únicos es
idéntico** al anterior en las 3 (19/22/23), **0 duplicados restantes**, todas
las fotos siguen alcanzables (HTTP 200).

Consecuencia esperada: el `payload_hash` local de esas 3 quedó desfasado
(hash calculado con la lista con duplicados) → el sync las marcó
`UPDATE_PENDING`. Se resolvió con un `update` real vía el proxy: los 3 PUT
fueron **no-op de contenido** (19→19, 22→22, 23→23 fotos; 6→6
características; plan, título y precio idénticos) y **consumieron 0 créditos**
(el aviso ya existía → no se pide saldo). Estado final: 30 `PUBLISHED`,
**0 `UPDATE_PENDING`**, 0 `ERROR`.

### El DELETE de RELA no borra: pone OFFLINE

- `DELETE /avisos/{codigo}` = "poner offline". Un aviso que **nunca estuvo
  online** lo rechaza con `ERR-0301`.
- Los 3 avisos de prueba que quedaron OFFLINE (`60838444`, `60838490`,
  `60842445`) **no se pueden borrar por API**: hay que hacerlo desde el panel
  de RELA o por soporte Navent. No aparecen en el resumen online.
- `HS-P0002` / `HS-P0003` / `DA-P0002` comparten `codigo_aviso` con avisos
  online legítimos → no hay que tocar su identidad.

### Estado real (verificado el 1/12/2026, tras publicar las 8)

| Estado | Filas | Significado |
|---|---|---|
| `PUBLISHED` / `ONLINE` | 30 | online y con el payload sincronizado |
| `PENDING` | 3 | en la cola, sin publicar (falta crédito SIMPLE) |
| `BLOCKED` | 13 | propiedades vendidas (fuera de cola, no son errores) |

En RELA hay **30 avisos online**: 15 gestionados por el CRM (13 republicados
+ DA-P0001 y DA-P0009 resucitados) + 8 recién publicados + 7 importados como
espejo. El sync reporta `online_no_publicado: []` (todo online tiene fila
local) y **0 `UPDATE_PENDING` / 0 `ERROR`**.

**Créditos: 0 SIMPLE** (0 DESTACADO, 0 HOME) → para publicar `DA-P0027`,
`PR-P0001` o `HS-P0003` hay que pedirle créditos a la inmobiliaria.

> **Pedido redactado:** `docs/integrations/RELA-EMAIL-QUINTOANDAR.md` (sección 1:
> email nuevo, con el contexto real de producción y el pedido de **3 créditos
> SIMPLE**; la sección 2 conserva el email del 9/11 como histórico del hilo
> `SP-61526`). No lo mandamos nosotros: lo envía el dueño.

Snapshot del estado final (registro local, gitignored):
`docs/backups/rela-avisos-online-20261201.json`.


---

## Estado 2026-12-01 — la captación vuelve a ser AUTOMÁTICA y SIN emails

> Decisión del dueño: *"no quiero mandar mas correos si no es nicesario"* →
> el silencio es del **email**, no de la captación. El lead entra al CRM
> para que el agente lo trabaje; el aviso por correo es ruido.

### El bug que tenía la captación dormida (formato de fecha)

`rela-leads.ts` pide `/mensajes` con `fromDate`/`toDate`. La API de RELA
**rechaza** el formato ISO con un 400 explícito:

```
La fecha ingresada 2026-11-29T08:58:38 no es valida.
Formato esperado: yyyyMMdd HH:mm:ss ó yyyyMMdd
```

El helper `relaDateParam()` **ya usaba `yyyyMMdd`** (en ART), así que el
polling funcionaba — el 400 era de los scripts de prueba, que mandaban ISO.
Se dejó **guard** en `tests/rela-preflight.spec.js` para que nadie vuelva a
mandar ISO.

Medición real de la API (producción, `yyyyMMdd`):

| Ventana | Mensajes | Contactos únicos |
|---|---|---|
| 2 días | 6 | 1 |
| 7 días | 12 | 6 |
| 30 días | 33 | 23 (los 23 ya estaban en el CRM) |

Los 3 pendientes (fuera de la ventana de 2 días del cron) eran:

| Fecha | Nombre | Teléfono | Aviso |
|---|---|---|---|
| 30/11 16:54 | Alejandro Stay | 543512440065 | DA-P0021 |
| 26/11 14:22 | Mariano | 543513403634 | DA-P0023 |
| 26/11 12:23 | Romi | 3516456570 | 2460008 (HS-P0004) |

("Mariano" y "Grupo PF" comparten teléfono → se consolidan en un solo lead.)

### El filtro de email (edge function `notify-new-lead` v63)

El trigger `trg_leads_notify_insert` → `notify_new_lead()` → `net.http_post`
a la edge function `notify-new-lead` (verify_jwt **off**, en `NO_VERIFY` del
CI) → email por Brevo. El trigger dispara **para cualquier lead**, sin filtro
por origen.

Ahora la función omite el envío cuando el origen no genera correo:

```ts
const SIN_EMAIL_SOURCES = ['rela_zonaprop'];
if (SIN_EMAIL_SOURCES.includes(leadSource)) {
  await registrarEnvio(supabase, { origen: 'notify_new_lead', estado: 'omitido', ... });
  return jsonResponse(200, { skipped: 'sin email por origen', source: leadSource }, req);
}
```

- El filtro va **ANTES** de buscar destinatarios y de enviar (guard).
- El silencio deja **traza** en `crm_envios` (`estado='omitido'`): es una
  decisión, no una caída del envío.
- Sólo se apaga el **email**: el lead se crea igual y los demás orígenes
  (web, ML, La Voz, YouTube…) siguen notificando.

Verificado con un lead real de ZonaProp: `http=200 {"skipped":"sin email por
origen"}`, 1 traza `omitido`, **0 emails enviados**.

### El cron volvió a importar (migración `20261201000001`)

`rela-contacts-poll` (jobid 41, cada 10 min) pasó de
`{"days": 2, "preview": true}` a `{"days": 2, "preview": false}`. La
migración es idempotente: si ya está en `preview: false` no toca el job.

Con el cuerpo exacto del cron, `rela-sync` responde `ok`, procesa **30
avisos**, **0 errores**, y los contactos ya importados salen como
`duplicados` (dedupe por `event_id`).

### Prueba del dedupe (borrado controlado de 6 eventos, con copia)

Se borraron 6 eventos del ledger del mismo contacto (Alejandro Stay, 6
mensajes) — con backup previo en
`docs/backups/rela-ledger-6-eventos-antes-de-prueba-20261201.json` — y se
dejó que el cron los reprocesara:

- `nuevos: 0` · `consolidados: 6` · `errores: 0`;
- los 6 eventos volvió a apuntar al **mismo `lead_id`** (`1` lead distinto);
- `leads` de ZonaProp: **32 antes y 32 después** (no se creó ninguno);
- `emails enviados` en la ventana: **0**.

### Estado de la captación (verificado el 1/12/2026)

| Métrica | Valor |
|---|---|
| Leads de ZonaProp en el CRM | **32** |
| Eventos en `rela_webhook_events` | 33 |
| Emails enviados (últimos 90 min) | **0** |
| Trazas `omitido` por origen | 4 (3 leads nuevos + 1 prueba) |

### Migraciones de este lote

- `20261201000001_rela_cron_importa_leads.sql` → el polling **importa** leads
  (sin email).

---

## Auditoría completa de la integración (1/12 — pedido del dueño)

Revisión crítica de las 4 edge functions + cliente compartido + mapper + base
(RLS/permisos) + panel + cron + CI. Fixes aplicados el mismo día, con guards
en `tests/rela-preflight.spec.js` (describe `auditoría de seguridad y
calidad`).

### Corregido

| # | Severidad | Hallazgo | Fix |
|---|---|---|---|
| 1 | P1 | `callbacks_config_get` sin gate de rol: la respuesta de RELA incluye `authorizationHeaderValue` (el Bearer secreto) y cualquier usuario del panel podía leerlo | Gate `WRITE_ROLES` (misma familia que `callbacks_config_set`) |
| 2 | P1 | `x-sync-secret` comparado con `!==` en `rela-sync` (timing-unsafe) | `timingSafeEqual` (patrón rela-callbacks) |
| 3 | P2 | Propiedad online que dejó de validar → la fila volvía a `PUBLISHED` y el problema quedaba invisible | El estado NO se degrada (UPDATE_PENDING se conserva), el motivo queda en `last_error` y en `entry.validacion` |
| 4 | P2 | Contacto del poll cuyo ingest falla quedaba trabado para siempre (el claim del `event_id` bloqueaba el reintento → lead perdido en silencio) | Copia del payload a `audit_log` (`rela_poll_ingest_error`) + borrado del claim: el poll de los próximos 10 min lo reintenta |
| 5 | P3 | `rela-contacts` auditaba la importación sin `user_id` | Se registra quién la ejecutó |
| 6 | P3 | Bloque muerto (inalcanzable) en `request()` del cliente compartido | Removido, con nota |
| 7 | P3 | Comentario de rela-callbacks prometía "se reprocesa desde el panel" (no existe tal reproceso) | Corregido: lo cubre el poll vía /mensajes |

### Verificado SANO (sin cambios)

- **RLS**: las 5 tablas `rela_*` con RLS ON. `rela_tokens` (token en claro)
  sin policies → anon/authenticated NO leen nada (fail-closed) a pesar de los
  grants heredados. `rela_config` UPDATE gated a `is_super_admin`; SELECT de
  config/eventos gated a staff activo. `rela_listings` sólo SELECT (escritura
  por service_role).
- `rela_portal_status()`: SECURITY DEFINER con search_path fijado, sin EXECUTE
  a anon.
- `verify_jwt` alineado repo↔producción (rela-sync/rela-callbacks en
  NO_VERIFY con sus guards en functions-deploy.spec.js; proxy y contacts ON).
- Callbacks receptor: rate limit fail-closed + comparación timing-safe.
- Mapper canónico y copia inline en paralelo (guard de drift).
- Logs del cliente: no filtran el token (loggean `path`, no `url` con
  `access_token`).

### Pendiente de decisión (no es bug)

- `confirm()` nativo en `relaPropertyAction` (la convención del panel pide
  `showConfirmDialog`).
- Sin rate limit en rela-proxy/rela-contacts (spam de lecturas → posible
  rate-limit de RELA para toda la inmobiliaria; mitigado: solo usuarios del
  panel, escrituras solo super_admin).
- `MEDIO_BANO` nunca se envía, `codigoPostal` fijo `''`, `ALQUILER_SIMPLE`
  no contemplado.
- Leads de RELA sin `consent_at` (igual que ML — decisión transversal de
  portales, no específica de RELA).
- Grants sobrantes a anon/authenticated en `rela_tokens` (inofensivos por RLS;
  REVOKE sería defensa en profundidad).
- Leads RELA sin tarea de primer contacto automática (ML/YT sí la crean).

