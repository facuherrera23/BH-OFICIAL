# Unificar `leads` y `owners` en una sola — análisis y opciones

**Fecha:** 14/12/2026 · **Módulo:** Leads & CRM · **Estado:** propuesta para decisión (no se implementó nada)
**Todos los números de este documento son MEDIDOS en producción el 14/12/2026 (SQL de sólo lectura).**

---

## 1. Resumen para el empleador (3 líneas)

- Hoy el CRM tiene **dos tablas de personas**: `leads` (141 vivos) y `owners` (26 vivos). El módulo "Leads & CRM" ya las muestra **en el mismo lugar** (botón "Propietarios"), pero **son dos listas, dos búsquedas y dos fichas**.
- Medido: **sólo 2 personas podrían estar en las dos tablas a la vez**. El problema real de duplicados está **dentro de `leads`** (17 grupos por email / 22 por teléfono), y para eso el CRM **ya tiene** botón "Duplicados" + RPC `leads_duplicados` + `fusionar_leads`.
- Y un dato que manda: **0 de 26 propietarios tienen email y 0 tienen DNI/CUIT** (sólo teléfono). Sin identidad completa, "unificar" no se puede hacer de forma automática hoy.

> **La pregunta que define el trabajo:** ¿se quiere **una sola lista en pantalla** (problema de uso) o **una sola tabla en la base** (problema de arquitectura)? Son obras de distinto tamaño y riesgo. Este documento plantea las formas de hacerlo, con su costo real.

---

## 2. Qué hay hoy (medido)

### 2.1 Las dos tablas

| | `leads` | `owners` |
|---|---|---|
| Filas vivas / totales | **141 / 154** | **26 / 30** |
| Columnas | 32 | 29 |
| Columnas en común | `id, full_name, email, phone, notes, created_by, created_at, updated_at, deleted_at` (9) | ídem |
| Identidad | email (105 con), teléfono (138 con) | **email 0**, teléfono 22, **DNI/CUIT 0** |
| Campos propios | `stage` (enum `lead_stage`), `source`, `budget_usd`, preferencias, `lead_score`, `assigned_to`, `next_followup_at`, `last_contacted_at`, `consent_at`, `utm_*`, `ml_lead_id`, `lost_reason`, `operation_type`, `tipo_cliente`, `lead_score_breakdown`, `estimated_value`, `stage_previo`, `property_id` | `dni_cuit`, `address`, `preferred_contact`, datos bancarios (`bank_name`, `cbu_cvu`, `alias_cbu`), `exclusive` + `exclusive_start/end`, comisiones (`commission_sale/rent/split`), `contract_notes`, `documents`, vencimientos (`dni_expiry`, `cuit_expiry`), `agent_id`, `status` + `status_reason` + `status_changed_at` |
| Triggers | 6 (`audit_trigger`, `updated_at`, `score`, `notify_insert`, `followup_close`, `stage_previo`) | 4 (`audit_trigger`, `updated_at`, `revoke_tokens` x2) |
| RLS | SELECT **abierto** a todo `authenticated`; UPDATE por dueño del lead o super_admin; DELETE sólo super_admin | SELECT **acotado al broker** (super_admin, broker de una propiedad suya o `owners.agent_id`); INSERT/UPDATE/DELETE **sólo super_admin** |

### 2.2 Dependencias (lo que se rompe si se mueve una tabla)

- **19 columnas FK apuntan a estas tablas**: 9 hacia `leads` (`lead_activities`, `lead_tasks`, `lead_properties`, `lead_offers`, `visits`, `visit_surveys`, `ml_questions`, `social_comments`, `crm_envios`) y 10 hacia `owners` (`properties.owner_id`, `tasaciones`, `owner_tasks`, `owner_timeline_entries`, `owner_notifications`, `owner_portal_tokens`, `commissions`, `commission_payments`, `commission_liquidations`, `portal_access_log`, `alquileres_portal_liquidaciones`).
- **~46 funciones SQL** (`SECURITY DEFINER`) mencionan `leads` u `owners`: pipeline del CRM (`mi_dia`, `mi_bandeja`, `cierre_de_dia`, `conversion_por_origen`, `crm_queue_followup_alerts`, `leads_duplicados`, `fusionar_leads`), portal (`portal_get_portal_data`, `portal_get_extra_data`, `portal_get_consultas`, `portal_get_surveys`, `portal_validate_token`), alarms (`get_sidebar_badge_counts`, `bh_captacion_*`, `supervision_digest_*`) y los triggers de visitas.
- **146 llamadas `.from()`** en el repo: 105 en la UI (11 archivos) + 35 en edge functions (16 archivos). Los dos archivos más pesados: `admin-crm.js` (379 KB · 32 refs a `leads`, 12 a `owners`) y `admin-propietarios.js` (103 KB · 20 refs a `owners`).
- El **Portal del Propietario** entero cuelga de `owners.id` (11 RPCs por token + `owner_portal_tokens` + `portal_access_log`).

### 2.3 Solapamiento real entre las dos tablas

| Medición | Resultado |
|---|---|
| Propietarios con teléfono | 22 de 26 |
| Propietarios con email | **0 de 26** |
| Propietarios con DNI/CUIT | **0 de 26** |
| Leads que coinciden con un propietario por teléfono (10 dígitos) | **2** (y en ambos casos el **nombre es distinto** ⇒ hay que revisarlos a mano; pueden ser familiares, no la misma persona) |
| Leads que coinciden con un propietario por email | **0** (imposible: los propietarios no tienen email) |
| Duplicados **dentro de** `leads` (vivos) | 17 grupos por email (35 leads) · 22 grupos por teléfono (46 leads) · 6 grupos con un lead todavía activo |

---

## 3. Opciones

> Esfuerzo = jornadas de trabajo estimadas, **incluyendo** migración, tests/guards, documentación y verificación en producción.

### Opción A — "Una sola lista" (vista unificada, la base no se toca)

**Qué es:** una vista/RPC `crm_personas` que combina `leads` + `owners` con una columna `tipo` (`lead` / `propietario`); el CRM pasa a tener **una sola lista, una sola búsqueda y una sola ficha**, con chips/filtros "Todos · Leads · Propietarios". La escritura sigue yendo a la tabla que corresponde (el panel decide por `tipo`).

- **Toca:** 1 vista/RPC + el JS del CRM (lista, filtros, ficha lateral) + `bump` de versión. Cero migraciones de datos.
- **Riesgo: BAJO.** La vista debe ser `WITH (security_invoker = true)`: sin eso, la vista correría como `postgres` y **filtraría propietarios que el broker no debe ver** (hoy `owners` tiene SELECT acotado y `leads` abierto: son reglas distintas que hay que respetar).
- **Esfuerzo:** 1–2 jornadas. **Reversible:** se borra la vista.
- **Resuelve:** la queja visible ("tengo dos listas"). **NO resuelve:** que la misma persona esté en dos tablas.

### Opción B — "Persona única" (tabla maestra + extensiones; los IDs actuales no cambian)

**Qué es:** tabla nueva `personas` (identidad: nombre, email, teléfono, whatsapp, dni/cuit, canal preferido, notas, timestamps, baja lógica). `leads` y `owners` reciben una columna `persona_id` (FK). El **ID actual de cada lead y de cada propietario no cambia**, así que:
- las **19 columnas FK** siguen apuntando a `leads`/`owners` (no hay que repuntarlas),
- las **11 RPCs del portal** siguen funcionando sin tocar una línea,
- la auditoría (`audit_trigger_fn`) sigue etiquetando igual.

El backfill crea **1 persona por lead y 1 por propietario** (167 personas), y **fusiona a mano los 2 casos** de teléfono. A partir de ahí, "esta persona es lead y además propietario" es un dato, no dos filas.

- **Toca:** 1 tabla nueva + 2 columnas + backfill + policies de `personas` + el flujo de alta de lead y de propietario (que deben crear/reusar la persona) + la UI (ficha por persona).
- **Riesgo: MEDIO.** La migración es **aditiva y reversible**: se agrega la columna, se rellena, y si algo falla se saca la columna — los datos quedan intactos. Lo que hay que cuidar: que todo trigger de `leads` siga recibiendo `leads` (no `personas`).
- **Esfuerzo:** 3–5 jornadas + revisión manual de los 2 cruces. **Reversible:** sí, sin pérdida de datos.
- **Resuelve:** identidad única real; habilita buscar por DNI y "la misma persona en los dos roles". **Requiere antes** (o en paralelo) **capturar email/DNI de los propietarios** — hoy no existe ese dato.

### Opción C — "Una sola tabla física" (fusionar de verdad `owners` dentro de `leads`)

**Qué es:** una sola tabla física con las columnas de ambas (~52) y un discriminador (`tipo` / `es_propietario`).

- **Toca (y esto es lo importante):**
  - repuntar **10–11 FK** (incluida `properties.owner_id`, que es `NO ACTION`: hay que hacerlo con cuidado y con una ventana sin escrituras),
  - **reescribir las policies de RLS** (los propietarios tienen un modelo de acceso distinto: el broker sólo ve los suyos),
  - recrear los **4 triggers de `owners`** (revocar el token del portal al desactivar o eliminar) y **condicionar los 6 de `leads`** (¡si un alta de propietario dispara `notify_new_lead`, el sistema manda un **email de "lead nuevo"** a un propietario, y `compute_lead_score` le calcula un score de lead!),
  - revisar las **~46 funciones SQL** y **146 llamadas `.from()`**,
  - actualizar las 11 RPCs del portal (el token del portal es "de un propietario").
- **Riesgo: ALTO** (producción, datos reales, sin staging). **Esfuerzo:** 6–10 jornadas.
- **Beneficio real que aporta hoy:** prácticamente **ninguno de datos**: entre 167 personas hay **2** cruces posibles. Lo que aporta es "poder consultar todo en un SELECT", que se consigue igual con la opción A (una vista) sin tocar el storage.
- **Veredicto:** no recomendable ahora. Es la opción cara para resolver un problema que hoy no existe; sólo tiene sentido si en el futuro el dueño quiere un modelo de "una sola tabla" como principio de arquitectura.

### Opción D — "Un vínculo, no una tabla" (una persona puede ser lead y propietario)

**Qué es:** una tabla `persona_links` (lead ↔ propietario, con nota y fecha) + **detección automática**: al crear un lead se busca coincidencia con propietarios (teléfono/DNI) y se ofrece "**es este propietario**"; y al revés, si un propietario consulta por una propiedad, se le crea un lead **vinculado** a su ficha de propietario en vez de un lead suelto. `leads` y `owners` siguen donde están.

- **Toca:** 1 tabla + 1 RPC de linkage + el alta de lead (`contact-submit`, `tasacion-submit`, ML, RELA, La Voz, redes) + el alta de propietario.
- **Riesgo: BAJO.** **Esfuerzo:** 1–2 jornadas. **Reversible:** se borra la tabla.
- **Resuelve:** exactamente el caso real que el empleador puede haber visto (un interesado que también es dueño). **NO unifica la lista** (se puede combinar con A).

### Opción E — "Una sola ficha" (UI unificada por roles + calidad de datos)

**Qué es:** un único módulo "Personas": una lista, una ficha, y dentro los **roles** de esa persona ("Es prospective" / "Es propietario de 2 propiedades"), con las secciones de cada rol. Implica una identidad común ⇒ va **con B o con D**, no sola.

Agrega una pieza que hoy falta y que es la base de cualquier unificación futura: **capturar email y DNI/CUIT de los propietarios** (hoy 0 de 26) — en el alta de propietario, en la ficha del CRM y en el portal del propietario.

- **Riesgo: MEDIO** (toca la pantalla más usada). **Esfuerzo:** 2–3 jornadas sobre A/D, 4–6 si incluye B.
- **Resuelve:** el "una sola persona de verdad" sin tocar el storage.

### Tabla comparativa

| | Qué cambia | Riesgo | Esfuerzo | ¿Elimina duplicados? | ¿Resuelve "una sola lista"? | Reversible |
|---|---|---|---|---|---|---|
| **A** Vista/lista unificada | sólo lectura/UI | Bajo | 1–2 j | No | **Sí** | Sí |
| **B** Tabla `personas` + extensiones | identidad en 1 tabla | Medio | 3–5 j | **Sí** (2 casos + habilita futuros) | Parcial (si se suma E) | Sí, sin pérdida |
| **C** Una sola tabla física | todo el storage | **Alto** | 6–10 j | No (2 casos) | No (la UI va igual) | Muy difícil |
| **D** Vínculo lead↔propietario | cruce de identidades | Bajo | 1–2 j | **Sí** (los 2 casos) | No | Sí |
| **E** Ficha única por persona | UI + datos | Medio | 2–3 j (+B) | No sola | **Sí** | Sí |

---

## 4. Trampas técnicas (para quien implemente, sea cual sea la opción)

1. **RLS distinto**: `leads` se puede leer con cualquier `authenticated`; `owners` sólo el super_admin, el broker de una propiedad suya o su `agent_id`. Cualquier vista o RPC nuevo **debe** pasar por las dos reglas (`security_invoker = true` o `SECURITY DEFINER` con validación explícita) — si no, se filtran fichas de propietarios.
2. **Triggers de `leads` que no deben dispararse por un propietario**: `notify_new_lead` (email) y `compute_lead_score` (score) ⇒ si se everzan las tablas, hay que condicionarlos por rol.
3. **Enum vs texto**: `leads.stage` es el enum `lead_stage` (8 etiquetas reales) y `owners.status` es texto con CHECK (`activo`/`inactivo`); `owners.deleted_at` (papelera) es un concepto distinto de `status='inactivo'`.
4. **FK `NO ACTION`**: `properties.owner_id` no permite dejar properties sin dueño ⇒ si se repuntan FKs, el orden de la migración importa.
5. **Auditoría**: `audit_trigger_fn` etiqueta el módulo según el nombre de la tabla (`crm` para `leads`, `owners` para `owners`); una tabla única cambia esas etiquetas y rompe filtros del panel de Supervisión y del digest.
6. **Portal del Propietario**: 11 RPCs por token + `owner_portal_tokens` + `portal_access_log` cuelgan de `owners.id` (incluido el trigger que revoca tokens al desactivar o eliminar).
7. **Nombres de campos que difieren**: `leads.whatsapp` vs `owners.preferred_contact`; `leads.assigned_to` vs `owners.agent_id` (ambos apuntan a `agents`, o sea al broker).
8. **No confundir personas externas con el equipo**: `profiles` (usuarios del panel) y `agents` (brokers) son personal interno; `leads` + `owners` son clientes. Si el objetivo fuera "una sola tabla de personas", faltaría decidir qué pasa con brokers.

---

## 5. Recomendación y qué preguntar

**Mi recomendación (si hay que_ORDER):** **A + D**, y **E** como capa de UI; **B** sólo si el empleador quiere de verdad el modelo "una persona" y se acepta capturar email/DNI de los propietarios.

Orden de ejecución recomendado (cada paso es independiente y reversible):
1. **Calidad de datos**: agregar email + DNI/CUIT al alta de propietario y empezar a completarlos (26 fichas). Sin esto, ninguna unificación por identidad es posible en el futuro.
2. **A**: una sola lista en el CRM (resuelve lo visible, 1–2 jornadas).
3. **D**: cruce automático lead↔propietario (resuelve los 2 casos reales y los futuros, 1–2 jornadas).
4. **B/E** sólo si se decide ir al modelo de persona única.

**Descartaría C por ahora**: es la más cara, la de mayor riesgo sobre datos reales, y no resuelve ningún problema medido hoy.

### Dos preguntas concretas para tu empleador
1. **¿Qué le molesta exactamente?** (a) que haya que **buscar en dos listas** → resuelve A/E; (b) que **la misma persona esté repetida** → resuelve D (+B si quiere que sea estructural); (c) que **quiera una sola tabla en la base** → C, con el riesgo que implica.
2. **¿El propietario y el interesado son la misma persona en algún caso real?** Si la respuesta es "sí, y me pasó", el caso es D/B. Si es "no me pasa, quiero que quede prolijo", el caso es A/E.

---

## 6. Cómo se verifica cada opción (sin improvisar)

- **A/B/D/E:** todas con *guard* estático nuevo (que la vista/RPC exista, que respete RLS, que el link se cree) + verificación en producción con datos reales (contadores antes/después).
- **C:** exige **backup verificado de `leads` + `owners` + las 19 tablas dependientes** y un plan de rollback escrito antes de tocar nada (en este proyecto no hay staging).
- Regla del proyecto: toda migración de permisos se re-verifica con `has_function_privilege` sobre la lista completa de funciones tocadas × (anon, authenticated, service_role), y el baseline del advisor (anon-SECDEF 18 · search_path mutable 0 · RLS sin policies 23) se compara después.

---

*Documento de análisis. No se ejecutó ninguna migración ni cambio de datos.*
