# 🏠 BIENENHAUS PROPIEDADES

**Landing pública + CRM inmobiliario completo para una inmobiliaria premium de Buenos Aires**

![Vanilla JS](https://img.shields.io/badge/Frontend-Vanilla%20JS-F7DF1E?logo=javascript&logoColor=black)
![Supabase](https://img.shields.io/badge/Backend-Supabase-3ECF8E?logo=supabase&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/DB-PostgreSQL%20%2B%20RLS-4169E1?logo=postgresql&logoColor=white)
![Cloudflare Pages](https://img.shields.io/badge/Deploy-Cloudflare%20Pages-F38020?logo=cloudflare&logoColor=white)
![Playwright](https://img.shields.io/badge/E2E-Playwright-2EAD33?logo=playwright&logoColor=white)
![Build](https://img.shields.io/badge/build%20step-none-lightgrey)

🌐 **Sitio:** https://bienenhaus.com.ar


---

## 📑 Índice

1. [Estado del sistema (verificado)](#-estado-del-sistema-verificado)
2. [Descripción y alcance](#-descripción-y-alcance)
3. [Funcionalidades del sistema](#-funcionalidades-del-sistema)
4. [Stack tecnológico](#-stack-tecnológico)
5. [Arquitectura](#-arquitectura)
6. [Páginas y URLs](#-páginas-y-urls)
7. [Estructura del proyecto](#-estructura-del-proyecto)
8. [Instalación y puesta en marcha](#-instalación-y-puesta-en-marcha)
9. [Base de datos](#-base-de-datos)
10. [Archivado, retención y Disk IO](#-archivado-retención-y-disk-io)
11. [Roles y permisos](#-roles-y-permisos)
12. [Seguridad](#-seguridad)
13. [Panel administrativo (15 tabs)](#-panel-administrativo-15-tabs)
14. [Landing pública](#-landing-pública)
15. [Captación y medición del sitio](#-captación-y-medición-del-sitio)
16. [Portal del Propietario](#-portal-del-propietario)
17. [Confirmación de visitas](#-confirmación-de-visitas)
18. [Encuesta de Visita — HOJA DE VISITA](#-encuesta-de-visita--hoja-de-visita)
19. [Tasaciones (ACM)](#-tasaciones-acm)
20. [Comisiones y liquidaciones](#-comisiones-y-liquidaciones)
21. [Administración de Alquileres](#-administración-de-alquileres-módulo-alquileres)
22. [Integración Mercado Libre](#-integración-mercado-libre)
23. [Integración Clasificados La Voz](#-integración-clasificados-la-voz-publicación-asistida--automatizada)
24. [Integración RELA (ZonaProp)](#-integración-rela-zonaprop)
25. [Chat omnicanal (Zernio)](#-chat-omnicanal-zernio)
26. [Centro de Supervisión](#-centro-de-supervisión)
27. [Edge Functions](#-edge-functions)
28. [Migraciones](#-migraciones)
29. [Flujos end-to-end](#-flujos-end-to-end)
30. [Patrones técnicos](#-patrones-técnicos)
31. [Deploy](#-deploy)
32. [Testing y CI](#-testing-y-ci)
33. [Convenciones de desarrollo](#-convenciones-de-desarrollo)
34. [Deudas técnicas y roadmap](#-deudas-técnicas-y-roadmap)
35. [ADRs](#-adrs-architecture-decision-records)
36. [Documentación complementaria](#-documentación-complementaria)
37. [Changelog](#-changelog)

> **Este README es el documento humano del sistema** (arquitectura, uso y estado). `AGENTS.md` es el
> cheatsheet operativo para agentes (gotchas, trampas y procedimientos). Los dos se actualizan juntos:
> si tocás un módulo, actualizá **ambos**.

---

## 🧭 Estado del sistema (verificado)

> Cifras medidas **contra producción** el **15/12/2026** (SQL de sólo lectura vía MCP) y **contra el repo**
> (conteo de archivos); tras la migración `property_co_owners_portal` (18/12/2026) se re-verificaron
> tablas/policies/RLS, y **re-verificado el 22/12/2026** tras `crm_personas_unificadas` (+1 tabla
> `persona_links`, +4 policies, +1 vista `security_invoker`). Este bloque es la referencia única: el guard
> `tests/readme-freshness.spec.js` falla si el README declara un número que ya no coincide con el repo.

| Métrica | Valor real | Cómo se midió |
|---|---|---|
| Tablas en el esquema `public` | **96** (`information_schema.tables` BASE TABLE: 95 anteriores + `persona_links`; incluye el padre particionado `audit_log` — `pg_class` relkind `r` suma 95 porque el padre es `p`) | `information_schema.tables` + `pg_class` |
| Tablas con RLS | **96 / 96** (100 %) | `relrowsecurity` |
| Políticas RLS | **157** | `pg_policies` |
| Tablas "club service_role" (RLS ON, 0 policies) | **23** | lista exacta abajo |
| Funciones en `public` | **208** (19 `SECURITY DEFINER` ejecutables por `anon`: las 18 del club por token + `portal_update_identity` de la Idea 2; +7 de la Idea 2 en total: `bh_norm_phone`, `bh_norm_name`, `personas_resolve`, `personas_assign_on_insert`, `portal_update_identity`, `personas_link_merge`, `personas_merge`) | `pg_proc` + `has_function_privilege` |
| Vistas con `security_invoker=true` | **6** (las 4 anteriores + `crm_personas` + `personas_resumen`, trial Idea 2 del 27/12/2026) | `pg_class.reloptions` |
| Crons `pg_cron` | **43 jobs, todos activos** | `cron.job` |
| Tablas en la publicación `supabase_realtime` | **17** | `pg_publication_tables` |
| Tamaño físico de la base | **775 MB** (después del VACUUM FULL del 15/12; era 913 MB) | `pg_database_size('postgres')` |
| Edge Functions **en el repo** | **67** (`supabase/functions/*` con `index.ts`) | conteo de carpetas |
| Edge Functions **desplegadas** | **73** (66 del repo — `convert-image` está excluida del deploy — + 7 legacy fuera del repo: `tmp-gen-jwt`, `cta-test`, `visits-reminders`, `ml-api`, `ml-auth`, `ml-callback` y, desde el 20/12/2026, `zernio-webhook-test` — su borrado en producción es **manual**, pendiente del dueño) | `list_edge_functions` |
| Migraciones SQL | **244** archivos en `supabase/migrations/` | conteo de archivos |
| Specs Playwright | **123** (100 previos + el guard anti-drift de este README + 2 de Chat Redes + **guard de blindaje de captación** + **guard del corte del eco ML** + **guard del flujo único de visitas** + **guard del ciclo de actualización del alquiler** + **guard de la ingesta de logs** + **guard de la encuesta desde el lead** + **guard del follow vencido único** + **guard de la auditoría del CRM** + **guard de la auditoría global 19/12** + **guard de la auditoría de secretos 20/12** + **guard de personas unificadas 22/12** + **guard del contrato de columnas del CRM 25/12** + **guard del trial Idea 2 27/12** + **guard del CMS 28/12** + **guard del build público 31/12** + **guard de la auditoría 31/12 (T1/T3/T5/T7/T8)**) (+ 8 unitarios `node --test` + 20 harnesses browser) | `tests/` |
| Suite E2E | **1.543 passed · 3 skipped · 0 failed** (1.546 tests, corrida completa del 31/12/2026 — incluye los 8 guards del CMS, los 4 del build público y los 13 de la auditoría 31/12) + **108 unitarios** (`node --test`) | `npm test` |
| Tabs del panel | **15** (14 módulos + **Alquileres**) | `data-tab` en `admin.html` |
| Código (JS + TS + SQL + CSS + HTML) | **≈ 110.000 líneas** | conteo por extensión |

### Advisor de seguridad (baseline vigente)

| Métrica | Valor | Nota |
|---|---|---|
| `anon_security_definer_function_executable` | **18** | 14 RPC públicas por token + `compute_lead_score` y `notify_new_lead` (triggers sobre `leads`, tabla anon-writable) + `portal_get_liquidaciones` + `portal_get_consultas` + `portal_get_portal_links` |
| `search_path_mutable` | **0** | toda función nueva nace con `SET search_path = ''` |
| `rls_enabled_no_policy` | **23** | club "sólo service_role" (lista abajo) |
| `unindexed_foreign_keys` | **0** | corregido el 29/11/2026 (`20261129000005`) |

**Las 23 tablas del club "sólo `service_role`"** (RLS activada, sin policies — es intencional):
`alquileres_portal_liquidaciones` · `alquileres_snapshots_archive` · `audit_log_archive` ·
`audit_log_default` · las 7 particiones `audit_log_p202609…audit_log_p202703` · `bh_io_samples` ·
`captura_heartbeats` · `ml_oauth_states` · `ml_sync_history_success_archive` · `ml_sync_queue_failed_archive` ·
`ml_sync_queue_success_archive` · `ml_webhook_events_archive` · `page_events` · `portal_access_log` · `rela_tokens` ·
`supervision_baselines_archive` · `zernio_webhook_events`.

> La tabla **padre `audit_log`** sí tiene sus 4 policies (lectura sólo `super_admin`); las particiones
> tienen RLS activada **sin** policies y `REVOKE ALL` → el acceso directo a una partición se deniega y
> por el padre manda la policy del padre. Ver [Archivado, retención y Disk IO](#-archivado-retención-y-disk-io).

---

## 📌 Descripción y alcance

**BIENENHAUS PROPIEDADES** es un sistema web integral para una inmobiliaria. Combina en un solo repositorio:

| Componente | Descripción |
|---|---|
| **Landing pública** | Sitio comercial con catálogo dinámico de propiedades, servicios, equipo, proceso, estadísticas y formulario de contacto que genera leads. |
| **Panel administrativo / CRM** | SPA de **15 tabs** (14 módulos + el módulo ALQUILERES embebido) para gestionar propiedades, leads, visitas, propietarios, agentes, tasaciones, comisiones, portales, chat, contenido y supervisión. |
| **Portal del Propietario** | Acceso por token (sin login) donde el dueño ve sus propiedades, documentos, comisiones, liquidaciones y liquidaciones de alquiler. |
| **Confirmación de visita** | Página pública por token para que el cliente confirme o cancele una visita. |
| **Encuesta de visita** | Hoja de visita digital (token público): el visitante responde, el agente obtiene la opinión y el dueño la ve **anónima** en su portal. |
| **Herramienta de tasación (ACM)** | Análisis Comparativo de Mercado con comparables, mapa, coeficientes y gráficos; además el **pedido de tasación** público (genera lead, no tasación). |
| **Administración de Alquileres** | Módulo propio embebido: órdenes de pago, liquidaciones al propietario, rendiciones, OCR de contratos/facturas, Excel, PDF por WhatsApp y respaldos en la nube. |
| **Contenido & Redes** | Publicación y gestión en **YouTube, Instagram, Facebook y TikTok** + Studio con SEO score, comentarios, analítica y **bandeja de consultas** (comentarios → lead). |
| **Integraciones** | Mercado Libre (publicación, sync y consultas), RELA/ZonaProp, Clasificados La Voz (asistente con navegador real), Zernio (chat omnicanal), YouTube/Meta/TikTok, Cloudinary (imágenes) y Brevo (emails). |

### Alcance funcional

- ✅ Gestión completa del ciclo comercial: **captación → tasación → publicación → lead → visita → cierre → comisión**.
- ✅ Multi-rol (`super_admin`, `broker`, `agente`) con seguridad a nivel de fila (RLS).
- ✅ CMS integrado: el contenido del landing se edita desde el panel sin tocar código.
- ✅ Publicación y sincronización bidireccional con Mercado Libre; avisos en RELA y La Voz.
- ✅ Inbox unificado de mensajería (WhatsApp, Instagram, Facebook, Web) + bandeja de comentarios de redes.
- ✅ Administración de alquileres, liquidaciones a propietarios y portal del propietario.
- ✅ Medición first-party del sitio (sin cookies ni PII) + handoff de WhatsApp que no frena la conversión.
- ✅ Auditoría, detección de anomalías y scoring de riesgo por usuario.
- ✅ Sin build step: se despliega como sitio estático.

### Fuera de alcance (actual)

- ❌ **Webhook push de Zernio**: la API key está activa y el envío saliente funciona, pero Zernio no expone
  API para registrar el webhook → la entrada funciona por **pull cada 2 min** (`zernio-sync`).
- ❌ **Notificaciones push reales** (Web Push/VAPID, requiere Service Worker): el canal actual es el
  digest semanal por email + las alertas dentro del panel.
- ❌ **Uso del `usd_rate`** en las tarjetas del catálogo del landing (la tasa vive en `app_settings`).
- ❌ **Publicación en ROOMIX**: no hay integración (sólo un email-borrador preparado).

---

## ⚙️ Funcionalidades del sistema

### 🌐 Público (sin login)
- Catálogo dinámico con filtros server-side (tipo, zona, precio, dormitorios), orden, paginación y *virtual scroller*.
- Galería de imágenes por propiedad; cada card linkea a la **ficha pública** (`/fichas/CODE.html`).
- Formulario de contacto → crea un `lead` (origen `landing_page` / `newsletter`) con consent, UTMs, honeypot y rate limit.
- **Handoff de WhatsApp** (`wa-handoff.js`): 1 campo (teléfono) → lead `source='whatsapp'` → chat precargado; el chat se abre **antes** del POST y nunca se frena por la captura del dato.
- **Pedido de tasación** (`tasacion.html` sin sesión): el modo público "PIDE, no HACE" sigue en el archivo (genera **lead** `source='tasacion'`, nunca una tasación), pero **desde el cierre de la landing pública (23/12/2026) no se enlaza desde ninguna página pública ni está en el sitemap** — el acceso público a Tasación quedó retirado; la página sigue siendo herramienta de agentes (CRM / QR).
- Catálogo + hub estático `/propiedades.html` (HTML real con un link por ficha, agrupado por zona, con el **mismo navbar y menú móvil que la landing**) para crawlers.
- SEO: meta tags, Open Graph, `schema.org/RealEstateAgent` / `RealEstateListing` / `VideoObject`, `sitemap.xml` con `lastmod` real, `robots.txt`, links `tel:`.
- Confirmar / cancelar visita por token; encuesta de visita por token; portal del propietario por token.
- **Carteles QR imprimibles**: `qr-propiedad.html` (a la ficha) y `qr-tasacion.html` (uso interno, al pedido de tasación) — `noindex`.
- **Canal público de YouTube** (`/canal.html`) con sólo los videos **públicos** (fail-closed), con la **identidad visual y el navbar idénticos a la landing** (ítem activo: Videos).
- Medición first-party sin cookies (`page_events`) + banner de consentimiento AAIP.

### 🔐 Administración
| Área | Funciones |
|---|---|
| **Dashboard** | KPIs (volumen venta/alquiler, propiedades, leads, visitas, brokers), gráficos, **propiedades estancadas** (badge "bajó precio"), **razones de pérdida**, **recomendaciones** (exclusividades con countdown + leads sin contacto), **análisis de conversión** (embudo visual, fuentes, agentes), **"Mi día"** y **"Cierre de día"** por agente, acciones rápidas. |
| **Propiedades** | CRUD, borradores, reordenamiento, soft-delete, publicación a ML, paginación server-side, validación Zod, precios ARS/USD, superficie cubierta/terreno. **Historial de encuestas por propiedad** (📋). **Código y título clickeables** → ficha pública. **Campaña WhatsApp** (📢) a leads que encajan. **Descarga de fotos en ZIP**. **Salud del inventario** (videos de tour públicos, coordenadas y divergencias de estado ML). |
| **Leads & CRM** | Pipeline Kanban, tags, scoring, exportación CSV, agendado directo de visitas. **Razón de pérdida obligatoria** (modal con 6 opciones). **Motor de match explicable** (desglose de puntaje). **Deal room**: ofertas, contraofertas, aceptar/rechazar con transición a Ganado. **Tipo de cliente** (propietario / comprador / inversor / inquilino / **colega**) con filtro por tipo. **Mi bandeja**, **Mi día**, **Cierre de día**, **Siguiente acción**, **fusión de duplicados**, **handoff entre agentes**, **acciones en lote**, **posponer**, **cerrar visita en 1 clic**, **whatsapp con rastro**, **conversión por origen**. |
| **Agenda** | Calendario mensual + tabla, check-in/check-out, export CSV/ICS, recordatorios, QR de check-in, cierre/reprogramación rápidos. |
| **Tasaciones** | ACM embebido en iframe + listado de tasaciones + PDF paginado de 7 hojas. |
| **Propietarios** | **Modo Propietarios dentro del CRM** (no es un tab propio desde el 17/10/2026): expedientes, documentos con vencimiento/verificación, timeline, export CSV/PDF, link de portal, estado comercial activo/inactivo. |
| **Alquileres** | Módulo embebido (iframe same-origin): órdenes, liquidaciones, rendiciones, OCR, Excel, PDF por WhatsApp, respaldos, KPIs en el Dashboard, badge de vencimientos y publicación de liquidaciones en el portal. |
| **Sitio Web (CMS)** | 11 sub-tabs: Hero, Catálogo, Servicios, Equipo, Stats, Proceso, Contacto, Formulario, Navbar, Footer, SEO. |
| **Portales & APIs** | OAuth ML, **RELA/ZonaProp** (preflight, sync, catálogo, publicación), **La Voz** (preparación de avisos, estado, vencimiento), sync, dead-letter, importación desde ML, métricas del sitio y estado de captación. |
| **Agentes & Brokers** | CRUD, matrícula, comisiones de venta/alquiler, soft-delete, vínculo con `profiles`, bloqueo de agenda. |
| **Chat Redes** | Inbox unificado (WhatsApp/IG/FB/Web), crear lead, agendar visita, asignar broker. |
| **Ficha HTML** | Generador de fichas visuales por propiedad (compartir, PDF, HTML autocontenido). |
| **Contenido & Redes** | **YouTube** (Studio completo), **Instagram**, **Facebook**, **TikTok**, **Bandeja de Consultas** (comentarios de FB/IG/YT → lead), comentarios del canal, analítica, playlists, canal público y tours en video por propiedad. |
| **Usuarios & Permisos** | Alta, edición, roles y cambio de contraseña vía Edge Function. |
| **Configuración** | Identidad corporativa, contacto, redes, tipo de cambio USD, estado de integraciones. |
| **Supervisión** | Reglas, alertas, anomalías, ranking de riesgo, métricas ML, **traza de envíos**, **salud de crons**, **alarma de Disk IO**, **alarma de captación**. |

### 🛠️ Transversales
- Búsqueda global (`Ctrl+K`) con navegación por teclado.
- Notificaciones con badges por tab, contadores en el favicon y badges del sidebar en una sola RPC.
- Realtime multi-tab: **17 tablas** en la publicación `supabase_realtime` (14 del canal core + 3 de Zernio), más el canal propio `bh-social-inbox` para `social_comments`.
- Auditoría de escrituras y acciones sensibles (`audit_log` **particionado** con cadena de integridad).
- Rate limiting en Edge Functions (sliding window en `rate_limit_logs`).
- **Doctrina "nada se borra sin copia"**: las tablas de log se archivan (tablas `*_archive`) y recién después se purgan.
- **Guardián de crons**: `bh_check_cron_health()` abre y auto-resuelve una alerta por job que falla.
- **Guard anti-drift de documentación**: `tests/readme-freshness.spec.js` falla si el README declara cifras que no coinciden con el repo.

---

## 🧰 Stack tecnológico

| Capa | Tecnología |
|---|---|
| **Frontend** | Vanilla JS (scripts clásicos con IIFE y globals `window.*`, **sin ES Modules ni bundler**), CSS custom properties, Font Awesome 6.5.1, Zod 3 (solo admin) |
| **Backend** | Supabase: PostgreSQL + Auth (email/contraseña) + Row Level Security + Realtime + Edge Functions (Deno) + Storage (bucket temporal `social-temp`, `alquileres-adj`, backups) + pg_cron |
| **Imágenes** | Cloudinary (uploads firmados server-side, `f_auto,q_auto`, WebP) |
| **Portales** | Mercado Libre (OAuth 2.0, cron sync, webhooks, auto-reply) · RELA/ZonaProp (OAuth + callbacks + preflight) · La Voz (asistente con navegador real) |
| **Redes sociales** | YouTube Data API v3 + Analytics API · Instagram Graph API · Facebook Graph API (Páginas) · TikTok Content Posting API |
| **Mapas y gráficos** | Leaflet 1.9.4 + Chart.js 4.4.0 (CDN, en `tasacion.html`) |
| **Email** | Brevo (API HTTP) para el digest semanal, recordatorios de tareas/visitas y avisos de liquidación |
| **Chat** | Zernio (WhatsApp, Instagram, Facebook, Web) |
| **Medición** | Cloudflare Web Analytics (beacon) + **first-party** sin cookies (`page_events`) + GA4/Clarity sólo con consentimiento `'all'` |
| **Deploy** | Cloudflare Pages (estático) + Supabase Edge Functions |
| **Testing** | Playwright (E2E, 114 specs) + `node --test` (unitarios) + harnesses de browser con cliente Supabase falso |
| **CI/CD** | GitHub Actions (`deploy.yml` + `ficha-generate.yml`) |

---

## 🏗️ Arquitectura

### Principios

1. **Vanilla JS sin build step**: deploy directo de estáticos, cache busters `?v=N`.
2. **Supabase como backend único**: Auth, DB, Realtime y Edge Functions.
3. **RLS como seguridad principal**: todas las tablas tienen RLS; el frontend nunca ve secretos.
4. **Realtime para reactividad**: `setupCoreRealtime` suscribe las tablas core.
5. **Configuración centralizada**: `app_settings` + `site_content` como fuente de verdad.
6. **Secretos solo en Edge Functions**: tokens ML/Zernio, Cloudinary, Brevo y service role nunca llegan al navegador.
7. **IDs de responsable unificados**: `properties.agent_id`, `leads.assigned_to`, `visits.agent_id` y `zernio_conversations.broker_id` apuntan a `agents.id`.
8. **Auditoría y supervisión integradas**.

### Diagrama de arquitectura

```mermaid
flowchart LR
    subgraph Cliente["Navegador (estático)"]
        L[index.html<br/>Landing]
        A[admin.html<br/>Panel CRM]
        T[tasacion.html<br/>ACM]
        P[portal-propietario.html]
        V[confirmar-visita.html]
        E[encuesta.html<br/>Encuesta de visita]
    end

    subgraph Supabase
        AUTH[Auth]
        DB[(PostgreSQL + RLS)]
        RT[Realtime]
        EF[Edge Functions]
        CRON[pg_cron]
    end

    subgraph Externos
        CLD[Cloudinary]
        ML[Mercado Libre]
        ZN[Zernio]
        BR[Brevo]
    end

    L --> DB
    A --> AUTH
    A --> DB
    A <--> RT
    A --> EF
    A -. iframe + postMessage .-> T
    T --> DB
    P --> DB
    V --> DB
    E --> DB

    EF --> CLD
    EF <--> ML
    ZN -- webhook --> EF
    EF --> ZN
    EF --> BR
    CRON --> EF
    CRON --> DB
```

### Grafo de módulos

```mermaid
graph TD
    Config[Configuración] -->|USD rate, branding| Todos
    Usuarios[Usuarios y Permisos] -->|Roles| Todos
    Agentes <-->|agent_id| Propiedades
    Agentes <-->|assigned_to| CRM
    Agentes <-->|agent_id| Agenda
    Agentes <-->|broker_id| Chat

    Propiedades -->|lead_source| CRM
    Propiedades -->|visita| Agenda
    Propiedades -->|publicar| Portales
    Propiedades -->|tasar| Tasaciones

    CRM -->|agendar visita| Agenda
    Agenda -->|lead| CRM
    Portales <-->|sync| Propiedades
    Portales -->|pregunta| Chat
    Chat -->|nuevo lead| CRM
    Chat -->|agendar visita| Agenda

    Tasaciones -->|valor| Propiedades
    Tasaciones -->|lead propietario| CRM
    Comisiones -->|sobre cierre| Propiedades
    Comisiones -->|broker| Agentes
    Propietarios <-->|expediente| Propiedades
    Propietarios -->|token| PortalPropietario[Portal Propietario]
    Propietarios -->|comisiones| Comisiones
    CMS[Sitio Web CMS] -->|contenido| Landing
    Supervision[Supervisión] -->|audita| Todos
```

### Entidades compartidas

| Entidad | Tabla | Módulos que la usan |
|---|---|---|
| Usuario/Perfil | `profiles` | Todos |
| Broker | `agents` | Propiedades, CRM, Agenda, Chat, Comisiones |
| Propiedad | `properties` | Propiedades, CRM, Agenda, Portales, Tasaciones, Portal Propietario |
| Lead | `leads` | CRM, Agenda, Chat, Landing |
| Visita | `visits` | Agenda, CRM, Confirmar Visita |
| Encuesta | `visit_surveys` | CRM (lead, envío y estado), Portal Propietario (resultados anónimos), Encuesta (página pública) |
| Conversación | `zernio_conversations` | Chat, CRM |
| Propietario | `owners` | Propietarios, Portal, Comisiones |
| Tasación | `tasaciones` | Tasaciones, Portal |
| Comisión | `commissions` / `commission_liquidations` | Comisiones, Portal |
| Publicación ML | `ml_listings` | Portales, Propiedades |
| Publicación La Voz | `lavoz_listings` | Portales, Propiedades |
| Config/Contenido | `app_settings`, `site_content` | Config, CMS, Landing |

---

## 🔗 Páginas y URLs

| Archivo | URL / Acceso | Propósito |
|---|---|---|
| `index.html` | https://bienenhaus.com.ar | Landing: hero, catálogo, servicios, equipo, proceso, stats, contacto |
| `admin.html` | `/admin.html` | Panel administrativo SPA (**15 tabs**, hash routing) |
| `alquileres.html` | `/alquileres.html` | Módulo de Administración de Alquileres (embebido en el panel por **iframe same-origin**; también abre suelto con la misma sesión) |
| `tasacion.html` | `/tasacion.html?id=<uuid>` | ACM; embebido en iframe desde `tab-tasaciones`. **Sin sesión** sigue entrando en modo público "pedí tu tasación" (genera lead, no tasación), pero **sin enlace desde páginas públicas ni en el sitemap** (acceso interno/QR) |
| `portal-propietario.html` | `/portal-propietario.html?token=<uuid>` | Portal del propietario por token |
| `confirmar-visita.html` | `/confirmar-visita.html?token=<uuid>` | Confirmación/cancelación de visita |
| `encuesta.html` | `/encuesta.html?token=<uuid>` | Encuesta de visita (HOJA DE VISITA): autoguardado, se envía por WhatsApp desde el lead, resultados anónimos en el portal del propietario |
| `qr-visita.html` | `/qr-visita.html?token=<uuid>` | Cartel imprimible con QR de check-in (lo genera la Agenda; noindex) |
| `qr-propiedad.html` | `/qr-propiedad.html?code=<código>&de=<agente>&tel=<tel>` | Cartel imprimible de la propiedad: el QR lleva a la **ficha pública** con UTMs (`utm_source=cartel`, `utm_campaign=<código>`) y el contacto del agente. Noindex |
| `qr-tasacion.html` | `/qr-tasacion.html?code=<código>` | Cartel imprimible "Pedí tu tasación" (herramienta interna): el QR lleva a `tasacion.html` con UTMs del canal offline. Noindex |
| `politica-de-privacidad.html` · `terminos-y-condiciones.html` | `/politica-de-privacidad.html` · `/terminos-y-condiciones.html` | Legales públicos |
| `403.html` · `404.html` | `/403` · `/404` | Páginas de error de Cloudflare Pages |
| `fichas/<code>.html` | `/fichas/<CÓDIGO>.html` | Fichas públicas por propiedad (generadas por CI, ver módulo Ficha HTML) |
| `propiedades.html` | `/propiedades.html` | **Hub estático de propiedades** (generado por CI): HTML real con un `<a href>` por ficha, agrupadas por zona. Es el enlace que el crawler puede recorrer sin ejecutar JS — la home no enlazaba ninguna ficha. Mismo **navbar y menú móvil** que la landing (ítem activo: Propiedades; sin acceso a Tasación) |
| `canal.html` | `/canal.html` | Canal público de YouTube: grilla de videos publicados con su ficha (generada por CI, índice `assets/data/canal-videos.json`). Mismo **navbar y menú móvil** que la landing (ítem activo: Videos; sin acceso a Tasación) |

---

## 📁 Estructura del proyecto

```
BH-OFICIAL/
├── index.html                    # Landing pública
├── admin.html                    # Panel administrativo (SPA por tabs, ~181 KB: 15 tabs + 20 modales inline)
├── alquileres.html               # Módulo de Administración de Alquileres (shell con CSP propia + retheme dark)
├── canal.html                    # Canal público de YouTube (grilla, índice y navbar con identidad de la landing)
├── tasacion.html                 # ACM de tasación (herramienta interna; modo público sólo por URL directa, sin enlace público)
├── portal-propietario.html       # Portal del propietario (token)
├── confirmar-visita.html         # Confirmación de visita (token)
├── encuesta.html                 # Encuesta de visita (token, autoguardado)
├── qr-visita.html                # Cartel QR de check-in (Agenda)
├── qr-propiedad.html             # Cartel QR de la propiedad (→ ficha pública con UTMs)
├── qr-tasacion.html              # Cartel QR de pedido de tasación (interno → tasacion.html con UTMs)
├── propiedades.html              # Hub estático de propiedades (generado por CI; navbar con identidad de la landing)
├── politica-de-privacidad.html · terminos-y-condiciones.html · 403.html · 404.html
├── CNAME                         # Dominio custom (Cloudflare Pages)
├── favicon.ico · robots.txt · sitemap.xml · .nojekyll
├── playwright.config.js          # Configuración E2E
├── package.json · package-lock.json
│
├── assets/
│   ├── css/
│   │   ├── landing.css           # Design system del landing
│   │   ├── admin.css             # Estilos del panel (incluye calendario)
│   │   └── admin-contenido.css   # CSS propio del módulo Contenido/YouTube (prefijo yt-*)
│   ├── js/
│   │   ├── config.js             # window.BH_CONFIG (Supabase URL + anon key)
│   │   ├── supabase-client.js    # Init de window.supabaseClient (fail-closed)
│   │   ├── utils.js              # BHUtils: esc, escAttr, safeUrl, safeImageUrl, safeCssUrl, sanitizeRichText
│   │   ├── cloudinary.js          # Upload firmado (window.BH_Cloudinary)
│   │   ├── cookie-banner.js       # Banner de consentimiento (AAIP)
│   │   ├── analytics.js           # GA4 + Clarity (sólo con consentimiento 'all') + bhTrack/bhGetUtm
│   │   ├── tracking.js            # Medición first-party sin cookies (page_events) + opt-out
│   │   ├── wa-handoff.js          # Handoff de WhatsApp (1 campo → lead → chat precargado)
│   │   ├── disable-search-autocomplete.js # Desactiva el autocomplete del navegador en campos de texto
│   │   ├── zod.umd.js            # Zod 3 (solo admin)
│   │   ├── landing-app.js        # Catálogo, filtros, CMS, contacto → leads
│   │   ├── admin-app.js          # Núcleo del panel: state, helpers (window.__BH), realtime, modales (~5.1k líneas)
│   │   ├── admin-<modulo>.js     # Módulos de dominio cargados tras el core (ver tabla abajo)
│   │   ├── social-inbox.js        # Bandeja de Consultas (comentarios FB/IG/YT → lead)
│   │   ├── alquileres-core.js     # Core original del standalone de alquileres (UI, cálculos, PDF/Excel, OCR)
│   │   ├── alquileres-app.js      # Controlador Supabase del módulo de alquileres
│   │   ├── zip.js                 # ZIP en modo STORE (descarga de fotos)
│   │   ├── tasacion-calc.js       # Cálculos del ACM (compartidos con el panel)
│   │   └── yt-<modulo>.js        # Módulos compartidos del módulo Contenido/YouTube (window.BH_YT.*)
│   ├── js/pages/                 # JS de páginas públicas (8 scripts):
│   │                             #   canal-page.js · confirmar-visita-page.js · encuesta-page.js ·
│   │                             #   portal-propietario-page.js · qr-propiedad-page.js ·
│   │                             #   qr-tasacion-page.js · qr-visita-page.js · tasacion-page.js
│   ├── data/                     # Índices generados por CI (property-videos.json, canal-videos.json)
│   ├── images/                   # favicon, hero-bg.webp, pwa-512x512.png
│   └── img/                      # logo-bh.png
│
├── supabase/
│   ├── functions/                # 68 Edge Functions (Deno) + _shared/ (17 helpers compartidos)
│   └── migrations/               # 244 migraciones SQL versionadas
│
├── tests/                        # Suite E2E Playwright (123 specs + 8 unitarios + 20 harnesses browser)
├── scripts/                      # 9 scripts Node (ver tabla abajo)
├── fichas/                       # Fichas HTML de propiedades (generadas por CI)
├── docs/                         # Documentación: backups, integraciones, guías, auditorías
├── .well-known/                  # Archivos de verificación de dominio
├── .github/workflows/            # CI (deploy.yml + ficha-generate.yml + db-maintenance.yml)
│
└── *.md                          # README.md, AGENTS.md
```

### Scripts de tooling (`scripts/`, Node ESM)

| Script | Qué hace |
|---|---|
| `bump-busters.mjs` | Sube los `?v=N` de los assets con cambios en todos los HTML del root (`npm run bump`) |
| `db-vacuum-full.mjs` | **VACUUM FULL semanal de la base** (lo invoca el workflow `db-maintenance.yml`): consulta `public.bh_vacuum_full_targets()` y compacta tabla por tabla vía la Management API (`/database/query`, autocommit ⇒ el VACUUM es legal fuera de Postgres) |
| `generate-ficha.mjs` | Pipeline canónico de fichas: genera `fichas/<code>.html`, `propiedades.html`, `sitemap.xml` y los índices de `assets/data/`; reconcilia huérfanas |
| `channel-privacy.mjs` | Regla **fail-closed** de privacidad del canal público |
| `lavoz-mapping.mjs` | Mapeo formulario↔aviso de La Voz (puro, sin I/O, testeado en `tests/unit/`) |
| `lavoz-publisher.mjs` | Asistente de publicación en La Voz (Playwright headed + perfil persistente) |
| `recover-admin-html.mjs` | Recuperación de `admin.html` ante mojibake de encoding |
| `resolve-admin-html-conflict.mjs` | Resolución de conflictos de rebase sobre `admin.html` (contenido no-ASCII) |
| `syntax-run-all.mjs` | `node --check` de todos los JS del repo |
| `verify-session-production.mjs` | Verificación de sesión contra producción |

> **Regla dura de encoding**: nunca usar PowerShell 5.1 (`Get-Content`/`Set-Content`/`Out-File`) para leer o
> escribir archivos con acentos o emoji → hornea doble encoding. Para transformar: **Node** con
> `fs.readFileSync(path,'utf8')` / `writeFileSync(path, data,'utf8')`.

### Módulos del panel (`assets/js/admin-*.js`)

El panel se modularizó (antes era un `admin-app.js` de ~14k líneas; hoy el core tiene ~5.6k y el dominio vive en módulos con contrato documentado: `admin-app.js` publica `window.adminApp` y `window.__BH` **antes** de que los módulos se carguen y los destructuren).

> **Orden de carga en `admin.html` (33 `<script>`)**: vendor → `utils` → `config` → `supabase-client` →
> `cloudinary` → `admin-crm-tasks` → **`admin-crm`** → `disable-search-autocomplete` → **`admin-app`** (core) →
> `admin-propietarios` → `admin-usuarios` → `admin-agentes` → `admin-cms` → módulos `yt-*` → **`social-inbox`** →
> `admin-contenido` → `admin-portales` → `admin-tasaciones` → `admin-supervision-panel` → `admin-ficha` → `zip` →
> `admin-propiedades` → `tasacion-calc` → `admin-agenda` → `admin-supervision`.
> Los módulos de dominio se cargan **después** del core salvo `admin-crm` / `admin-crm-tasks`, que se parsean
> antes (no dependen de `window.__BH` al inicio).

| Módulo | Líneas | Dominio |
|---|---|---|
| `admin-crm.js` | ~6.7k | Pipeline de leads, propietarios del CRM, tareas, encuestas, token de portal, motor de match, deal room |
| `admin-contenido.js` | ~6.3k | Contenido & Redes: orquestador/UI (YouTube Studio, IG, FB, TikTok, Consultas, canal, tours) |
| `admin-app.js` (core) | ~5.6k | Estado global, auth, realtime (`setupCoreRealtime`), modales, toasts, KPIs, utilidades `__BH` |
| `admin-agenda.js` | ~2.4k | Calendario mensual, bloqueos, QR de check-in, recordatorios, encuesta post-visita |
| `admin-propietarios.js` | ~2.3k | Expedientes, documentos, timeline, acceso al portal, estado activo/inactivo |
| `admin-portales.js` | ~2.2k | ML / RELA / La Voz: OAuth, sync, preflight, importación, métricas del sitio, estado de captación |
| `admin-propiedades.js` | ~2.2k | CRUD de propiedades, publicación, papelera, descarga de fotos en ZIP, salud del inventario |
| `admin-supervision.js` | ~1.8k | UI del Centro de Supervisión (Equipo/Feed/Errores/Alertas) + salud de crons / Disk IO / captación |
| `admin-cms.js` | ~0.9k | 11 sub-tabs del CMS + configuración general |
| `alquileres-app.js` | ~0.8k | Controlador Supabase del módulo ALQUILERES (sync, conflicto, snapshots, adjuntos, KPIs) |
| `admin-agentes.js` | ~0.8k | CRUD de agentes y matrícula |
| `admin-usuarios.js` | ~0.8k | CRUD de usuarios y roles |
| `social-inbox.js` | ~0.6k | **Bandeja de Consultas** (comentarios FB/IG/YT → lead, responder, moderar) |
| `admin-tasaciones.js` | ~0.6k | Listado de tasaciones, compartir, tokens |
| `yt-seo-score.js` | ~0.5k | Motor de scoring SEO de YouTube (prefijo CSS `yts-*`) |
| `yt-seo-tools.js` | ~0.4k | Herramientas SEO (keywords, títulos, descripciones) |
| `admin-ficha.js` | ~0.4k | Generador manual de fichas |
| `yt-publish.js` | ~0.4k | Motor de subida/publicación de YouTube (resumable upload) |
| `alquileres-core.js` | ~0.4k | Core original del standalone de alquileres (UI, cálculos, PDF/Excel, OCR) — **top-level, sin IIFE** |
| `yt-core.js` | ~0.4k | Núcleo compartido del módulo Contenido (`window.BH_YT.core`: api/state/bus/storage/remote/audit) |
| `admin-crm-tasks.js` | ~0.3k | Tareas del CRM (lead/owner) |
| `wa-handoff.js` | ~0.3k | Handoff de WhatsApp del sitio público (captura → lead → chat precargado) |
| `zip.js` (compartido) | ~0.3k | Generador de ZIP (modo STORE, sin dependencias) — descarga de fotos de una propiedad |
| `yt-analytics.js` | ~0.2k | Analítica del canal (Analytics API, `yt-analytics.readonly`) |
| `tracking.js` | ~0.2k | Medición first-party sin cookies (`page_events`) + opt-out |
| `yt-ops.js` | ~0.2k | Semáforo de salud del canal + auditoría |
| `yt-integrations.js` | ~0.2k | Integraciones del Studio (ficha, WhatsApp, payload de propiedad) |
| `yt-comments.js` | ~0.2k | Bandeja de comentarios del canal de YouTube |
| `analytics.js` | ~0.1k | GA4 + Clarity (sólo con consentimiento 'all') + `bhTrack` / `bhGetUtm` |
| `cookie-banner.js` | ~0.1k | Banner de consentimiento AAIP |
| `tasacion-calc.js` | ~0.1k | Cálculos del ACM compartidos con el panel |
| `disable-search-autocomplete.js` | ~0.1k | Desactiva el autocomplete del navegador en campos de texto |
| `admin-supervision-panel.js` | 47 líneas | Shim de entrada al tab Supervisión (gate `super_admin` → `window.adminSupervision`) |

> `zod.umd.js` (~4.1k) es la librería Zod 3 vendorizada (sólo admin), no un módulo propio.

> Carpetas de tooling que **no** se versionan: `.codegraph/`, `.omo/`, `.playwright-mcp/`, `supabase/.temp/`, `node_modules/`, `*.log`, `.env.local`, `test-results/`, `playwright-report/`.

---

## 🚀 Instalación y puesta en marcha

### Requisitos

- Cualquier servidor estático (Python, `npx serve`, etc.)
- Node.js ≥ 18 (solo para lint y tests)
- [Supabase CLI](https://supabase.com/docs/guides/cli) (solo para migraciones y Edge Functions)

### Local

```bash
# 1. Clonar
git clone https://github.com/facuherrera23/BH-OFICIAL.git
cd BH-OFICIAL

# 2. Servir estáticamente (no hay build)
python -m http.server 8788

# 3. Abrir
#   Landing → http://localhost:8788/index.html
#   Admin   → http://localhost:8788/admin.html
```

### Herramientas de desarrollo (opcional)

```bash
npm install                        # Playwright y supabase-js (devDependencies)
npx playwright install chromium    # navegador para E2E
npm run lint                       # node --check de admin-app.js y landing-app.js
npm test                           # suite E2E
```

### Configuración del frontend

`assets/js/config.js`:

```js
window.BH_CONFIG = {
  SUPABASE_URL: 'https://<tu-proyecto>.supabase.co',
  SUPABASE_ANON_KEY: '<anon-key>'   // clave pública por diseño: la seguridad la da RLS
};
```

- `supabase-client.js` crea `window.supabaseClient` con el CDN `@supabase/supabase-js@2`. Sin CDN o sin `BH_CONFIG`, loguea el error y **no** expone el cliente (*fail-closed*).
- `utils.js` expone `window.BHUtils` (solo helpers de seguridad/URL) y se carga **antes** que `landing-app.js` / `admin-app.js`.
- `cloudinary.js` expone `window.BH_Cloudinary = { uploadImage, uploadImages }` (firma vía Edge Function `cloudinary-sign`).

### Usuarios

Los usuarios se crean desde el propio panel (**Usuarios & Permisos**) mediante la Edge Function `manage-users`. El rol se guarda en `profiles.role`.

### Variables de entorno de Edge Functions (secrets de Supabase)

| Variable | Uso |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Operaciones privilegiadas |
| `CRYPTO_SECRET` | Derivación PBKDF2 para AES-256-GCM (tokens ML) |
| Credenciales Cloudinary | Firma de uploads |
| Credenciales Mercado Libre | OAuth y API |
| API key + webhook secret Zernio | Guardados en `zernio_config` |
| Credenciales Brevo | Envío de digest |

> Nunca se commitean: se cargan con `supabase secrets set`.

---

## 🗄️ Base de datos

PostgreSQL gestionado por Supabase. **96 tablas en el esquema `public`, todas con RLS activada (100 % de cobertura)** con **157** políticas RLS (verificado contra producción el **22/12/2026** vía SQL de sólo lectura: `information_schema` + `pg_class` + `pg_policies`; además **43 jobs de `pg_cron` activos**, **201 funciones** en `public` —18 de ellas `SECURITY DEFINER` ejecutables por `anon`—, y **17 tablas** en la publicación `supabase_realtime`).

> ⚠️ El conteo de 94 incluye `audit_log`, que desde el 17/11/2026 es una **tabla particionada** (padre +
> 7 particiones mensuales + `audit_log_default`) y las 4 tablas de archivo `*_archive`. Ver
> [Archivado, retención y Disk IO](#-archivado-retención-y-disk-io).

### Diagrama entidad-relación (núcleo de negocio)

> Se muestran las relaciones y los campos documentados en el proyecto. Los campos completos están en `supabase/migrations/`.

```mermaid
erDiagram
    AUTH_USERS ||--o| PROFILES : "id"
    PROFILES ||--o| AGENTS : "profile_id"
    AGENTS ||--o{ PROPERTIES : "agent_id"
    AGENTS ||--o{ LEADS : "assigned_to"
    AGENTS ||--o{ VISITS : "agent_id"
    AGENTS ||--o{ ZERNIO_CONVERSATIONS : "broker_id"
    AGENTS ||--o{ COMMISSIONS : "broker"

    OWNERS ||--o{ PROPERTIES : "owner_id"
    OWNERS ||--o{ OWNER_PORTAL_TOKENS : "acceso"
    OWNERS ||--o{ OWNER_TIMELINE_ENTRIES : "eventos"

    PROPERTIES ||--o{ VISITS : "property_id"
    PROPERTIES ||--o| ML_LISTINGS : "publicación"
    PROPERTIES ||--o{ TASACIONES : "valoración"
    PROPERTIES ||--o{ COMMISSIONS : "cierre"

    LEADS ||--o{ VISITS : "lead_id"
    ZERNIO_ACCOUNTS ||--o{ ZERNIO_CONVERSATIONS : "cuenta"
    ZERNIO_CONVERSATIONS ||--o{ ZERNIO_MESSAGES : "mensajes"

    COMMISSION_LIQUIDATIONS ||--o{ COMMISSIONS : "agrupa"
    COMMISSIONS ||--o{ COMMISSION_PAYMENTS : "pagos"

    PROFILES {
        uuid id PK
        user_role role "super_admin | broker | agente"
    }
    AGENTS {
        uuid id PK
        uuid profile_id FK
        text matricula
        numeric commission_sale
        numeric commission_rent
        timestamptz deleted_at "soft-delete"
    }
    PROPERTIES {
        uuid id PK
        text code "secuencial (property_sequences)"
        text status "draft|publicada|vendida|alquilada|pausada"
        uuid agent_id FK
        uuid owner_id FK
        jsonb images
        numeric price_ars "generated column"
        jsonb portal_settings
        timestamptz deleted_at "soft-delete"
    }
    OWNERS {
        uuid id PK
        text dni_cuit
        jsonb documents "expiración y verificación"
    }
    LEADS {
        uuid id PK
        text source "landing_page|newsletter|ml|rela_zonaprop|lavoz|chat|referido|tasacion|walkin|manual|..."
        text stage "nuevo|contactado|visita|oferta|..."
        text_array tags
        int score
        uuid assigned_to FK
    }
    VISITS {
        uuid id PK
        uuid lead_id FK
        uuid property_id FK
        uuid agent_id FK
        text status "pendiente|confirmada|completada|cancelada"
        uuid confirmation_token UK
        timestamptz confirmed_at
        text cancel_reason
    }
    TASACIONES {
        uuid id PK
        jsonb data "ACM completo"
        text status "borrador|en_revision|entregada|vencida"
    }
    COMMISSIONS {
        uuid id PK
        text status "pendiente|liquidada|pagada"
    }
    ZERNIO_CONVERSATIONS {
        uuid id PK
        text platform "IG|FB|WA|Web"
        uuid broker_id FK "auto-asignado por trigger"
    }
```

### Tablas por dominio

> Catálogo **exhaustivo** de las **96 tablas** del esquema `public` verificadas en producción el 22/12/2026.
> La columna "Policies" es el número real de `pg_policies` por tabla (0 = tabla club "sólo `service_role`").

#### 🏢 Núcleo de negocio (27)

| Tabla | Policies | Descripción |
|---|---|---|
| `properties` | 4 | Propiedades (draft/publicada/vendida/alquilada/pausada), imágenes JSONB, `agent_id`, `owner_id` (titular), `portal_settings`, `price_ars` generada desde `price_usd` + `price_currency` |
| `property_images` | 4 | Fotos con `position` (la primera es la portada) y `property_code` |
| `property_documents` | 1 | Documentación de la propiedad (planos, título) |
| `property_notes` | 2 | Notas internas sobre la propiedad |
| `property_price_history` | 1 | Historial de cambios de precio (badge "bajó precio") |
| `property_sequences` | 1 | Secuencia de códigos de propiedad (`ML-`/`DA-` según `source_type`) |
| `property_co_owners` | 2 | Copropietarios por propiedad (18/12/2026): puente `property_id`+`owner_id` (UNIQUE) para dar acceso al portal al copropietario sin cambiar `properties.owner_id` titular; RLS: SELECT para super_admin/broker activo/agente de la propiedad y escritura solo super_admin/broker (policies inline con `is_super_admin` + EXISTS sobre `profiles`, sin función dedicada) |
| `agents` | 4 | Asesores/brokers: matrícula, `commission_sale`/`commission_rent`, `profile_id`, soft-delete `deleted_at` |
| `broker_blocks` | 4 | Bloqueos de agenda por broker |
| `owners` | 4 | Propietarios: DNI/CUIT, documentos JSONB (vencimiento y verificación), `status` activo/inactivo + `status_reason` |
| `owner_portal_tokens` | 1 | Tokens de acceso al portal (validación + expiración + revocación) |
| `owner_timeline_entries` | 1 | Timeline de comunicaciones y eventos del propietario |
| `owner_tasks` | 1 | Tareas del propietario (`assigned_to` = agente; `due_date`, `remind_before_minutes`, `reminder_sent_at`) |
| `owner_notifications` | 2 | Notificaciones dirigidas al propietario (email/WhatsApp) |
| `document_requirements` | 1 | Requisitos documentales por tipo de operación |
| `leads` | 4 | Pipeline CRM: `source`, `stage` (enum `lead_stage`), `full_name`/`phone`/`email`, `preferred_contact_method`, `assigned_to`, `consent_at`, `next_followup_at` |
| `persona_links` | 4 | Vínculo lead ↔ propietario (CRM unificado, Idea 1 del 22/12/2026): `lead_id`+`owner_id` UNIQUE, `status` ∈ `propuesto`/`vinculado`/`descartado`, `note`, `created_by`. RLS: lectura/escritura sólo para quien ve el lado `owners` del vínculo (la subconsulta recursa la RLS: hereda `owners_select` exacto); DELETE sólo `super_admin`. La capa de lectura de la lista unificada es la vista `crm_personas` |
| `personas` | 3 | Identidad madre por persona (trial Idea 2, 27/12/2026): `full_name`, `email`, `phone`, `whatsapp`, `dni_cuit`, `preferred_contact`, `notes`, `origin_ref` (puente del backfill 1:1, UNIQUE parcial), timestamps + `deleted_at`. RLS: SELECT/INSERT/UPDATE sólo `super_admin` (el trial no expone identidades a brokers); sin policies para `anon`. FK nullable `persona_id` en `leads`/`owners` (las FK existentes no se repuntan). Vista de lectura: `personas_resumen` (`security_invoker`) |
| `lead_activities` | 3 | Timeline del lead (`created_by`, no `user_id`) |
| `lead_properties` | 3 | Vinculación lead ↔ propiedad (incluye propiedades extra de ML) |
| `lead_offers` | 3 | Ofertas/contraofertas del deal room (`status`: pending/accepted/rejected, `counterparty`) |
| `lead_tasks` | 4 | Tareas del lead (`title`, `due_at`, `status` admite `en_espera`) |
| `visits` | 4 | Visitas: `visit_date`, estados, `agent_id`, `confirmation_token`, check-in/out, `reminder_24h_sent_at`/`reminder_2h_sent_at` |
| `visit_surveys` | 3 | Encuesta de visita (HOJA DE VISITA): 1 activa por (lead, propiedad) —UNIQUE parcial `WHERE archived_at IS NULL`—, `token` público, `answers` jsonb, `finalized` |
| `tasaciones` | 2 | ACM: `data` JSONB (comparables + fotos base64), `valuation_usd`/`valuation_ars`, estado |
| `commissions` | 1 | Comisiones por cierre (pendiente/liquidada/pagada) |
| `commission_liquidations` | 1 | Liquidaciones mensuales |
| `commission_payments` | 1 | Pagos registrados |
| `qr_checkins` | 1 | Check-in por QR desde la Agenda |

#### 🎨 CMS y configuración (6)

| Tabla | Policies | Descripción |
|---|---|---|
| `site_content` | 4 | Contenido por sección del landing: hero, services, team, process, stats, contact, footer, social |
| `site_settings` | 4 | Ajustes de identidad corporativa del sitio (nombre, logo, color de marca) |
| `portal_settings` | 4 | CMS en vivo del landing (hero, servicios, stats, testimonios). Lectura solo autenticada |
| `app_settings` | 3 | Ajustes globales key/value JSONB: `preferences` (incl. `usd_rate`), `features`, `integrations`, `social_*` |
| `profiles` | 3 | Perfiles vinculados a `auth.users` con campo `role` (enum `user_role`) |
| `notification_preferences` | 1 | Preferencias por usuario (email/push/slack) — tabla **sin consumidor** a la fecha |

#### 📱 Redes sociales / Contenido (3)

| Tabla | Policies | Descripción |
|---|---|---|
| `social_accounts` | 2 | Cuentas conectadas por plataforma (`platform`: youtube\|facebook\|instagram\|tiktok): `external_id`, `display_name`, tokens AES-256-GCM (`*_encrypted` + `*_iv`), `refresh_token`, `scope`, `status`, `last_publish_at`. UNIQUE (`platform`, `external_id`) → reconectar no duplica |
| `social_posts` | 2 | Publicaciones por plataforma: `platform`, `post_type`, `content` JSONB (metadata, score, categoría, flags), `media`, `status` (`draft`\|`scheduled`\|`publishing`\|`published`\|`failed`), `external_post_id`, `external_url`, `property_id` (vínculo con la ficha y origen del tour en video), `metrics` (incluye `youtube_privacy`) |
| `social_comments` | 1 | **Bandeja de Consultas** (FB/IG/YT): comentario con `external_id` UNIQUE, `status` (`new`\|`replied`\|`dismissed`\|`lead`), `lead_id`, `metadata` (`replied_at`, `moderated`, `self`) |

#### 💬 Chat Zernio (5)

| Tabla | Policies | Descripción |
|---|---|---|
| `zernio_config` | 3 | Secretos del módulo (API key, webhook secret) + `sync_secret`. Policies gated a `key='api_key'` y `role='super_admin'` |
| `zernio_accounts` | 1 | Espejo de cuentas sociales conectadas |
| `zernio_conversations` | 2 | Hilos DM unificados (IG/FB/WA/Web); `broker_id` auto-asignado por trigger |
| `zernio_messages` | 1 | Mensajes; escritura solo vía Edge Functions |
| `zernio_webhook_events` | 0 | Deduplicación de eventos (`payload.id` único). RLS ON sin policies → sólo `service_role` |

#### 🛡️ Supervisión y auditoría (18)

| Tabla | Policies | Descripción |
|---|---|---|
| `audit_log` | 4 | Registro de auditoría (con cadena de integridad). **Particionada por mes** desde el 17/11/2026: PK `(id, created_at)`. Policies sólo `super_admin` |
| `audit_log_default` | 0 | Partición `DEFAULT` (filas aún no movidas a una mensual). RLS ON sin policies + `REVOKE ALL` |
| `audit_log_p202609` | 0 | Partición de septiembre 2026. RLS ON sin policies + `REVOKE ALL` |
| `audit_log_p202610` | 0 | Partición de octubre 2026. Ídem |
| `audit_log_p202611` | 0 | Partición de noviembre 2026. Ídem |
| `audit_log_p202612` | 0 | Partición de diciembre 2026. Ídem |
| `audit_log_p202701` | 0 | Partición de enero 2027. Ídem |
| `audit_log_p202702` | 0 | Partición de febrero 2027. Ídem |
| `audit_log_p202703` | 0 | Partición de marzo 2027 (límite superior). Ídem |
| `audit_log_archive` | 0 | Espejo de archivo del histórico (>60 días). Sólo `service_role` |
| `audit_log_pre_part` | 4 | **Copia de rollback** de la tabla previo al particionado (159.952 filas). RLS ON con policies. El dueño puede dropearla cuando quiera para liberar 282 MB |
| `supervision_rules` | 1 | Reglas configurables de detección (solo `super_admin`) |
| `supervision_alerts` | 1 | Alertas operativas generadas por reglas (`evidence` JSONB — no `metadata`) |
| `supervision_baselines` | 1 | Baselines estadísticos |
| `supervision_baselines_archive` | 0 | Archivo de baselines. Sólo `service_role` |
| `supervision_anomalies` | 1 | Anomalías detectadas (ML/estadística) |
| `supervision_anomaly_config` | 1 | Configuración del detector |
| `user_sessions` | 4 | Sesiones registradas |
| `usage_events` | 2 | Métricas de uso (append-only) |
| `rate_limit_logs` | 1 | Sliding window del rate limiter |
| `crm_envios` | 1 | **Traza de envíos** (27/11/2026): `origen`, `canal`, `estado` (`enviado`\|`error`\|`omitido`), `destinatario`, `asunto`, `proveedor`, `lead_id`, `agente_id`, `visita_id`, `tarea_id`, `error`, `metadata`. RLS: SELECT a `authenticated`, escritura sólo `service_role` |
| `bh_io_samples` | 0 | Muestras horarias de `pg_stat_database.blks_read` para la alarma de Disk IO. Sólo `service_role` |

> ⚠️ **Declaradas en el repo pero NO aplicadas en producción** (gap de reproducibilidad conocido:
> se crearon por dashboard y no hay `CREATE TABLE` en las migraciones): `user_risk_scores`,
> `api_key_audit`, `ml_model_metrics`, `ml_predictions_log`. Si se resetea el proyecto, hay que
> recrearlas — ver `docs/audit/MAPA_MIGRACIONES.md`.

#### 🏪 Mercado Libre (16)

| Tabla | Policies | Descripción |
|---|---|---|
| `ml_connection` | 4 | Conexión OAuth del vendedor (`application_id`, `user_id`, tokens cifrados) |
| `ml_listings` | 4 | Publicaciones ML (`ml_status`, `last_sync`, `permalink`) |
| `property_ml_meta` | 4 | Metadatos ML por propiedad (`ml_item_id`, `status`, `price`, `permalink`, `last_sync_at`) |
| `ml_oauth_states` | 0 | Estados anti-CSRF del OAuth. Sólo `service_role` |
| `ml_orders` | 1 | Pedidos ML |
| `ml_payments` | 1 | Pagos ML |
| `ml_shipments` | 1 | Envíos ML |
| `ml_questions` | 1 | **Ledger de consultas ML** (claim atómico con UNIQUE `question_id` + `lead_id`) |
| `ml_sync_queue` | 2 | Cola de sync (`pending`/`processing`/`success`/`failed`, dedup por propiedad+operación) |
| `ml_sync_history` | 2 | Historial de sync (FK `ON DELETE CASCADE` hacia `ml_sync_queue.id`) |
| `ml_sync_cooldown` | 1 | Cooldown por item para no spamear ML |
| `ml_sync_dead_letter` | 2 | Errores permanentes de sync |
| `ml_auto_reply_log` | 1 | Log de respuestas automáticas |
| `ml_auto_reply_templates` | 4 | Plantillas de respuesta automática |
| `ml_webhook_events` | 1 | Eventos del webhook ML (SELECT a `authenticated`) |
| `ml_sync_queue_success_archive` · `ml_sync_history_success_archive` · `ml_sync_queue_failed_archive` · `ml_webhook_events_archive` | 0 (×4) | Tablas de archivo (retención). Sólo `service_role` |

#### 🏘️ RELA / ZonaProp (5)

| Tabla | Policies | Descripción |
|---|---|---|
| `rela_config` | 2 | Configuración RELA: ambiente, `ubicacion_map` (20 zonas), credenciales, callbacks |
| `rela_tokens` | 0 | Tokens de API RELA (en claro, vigentes) → **nunca salen al cliente**. Sólo `service_role` |
| `rela_catalog_cache` | 1 | Caché del catálogo de la API RELA |
| `rela_listings` | 1 | Avisos RELA (estado, payload, `published` protegido contra pisadas) |
| `rela_webhook_events` | 1 | Deduplicación de callbacks RELA |

#### 📰 Clasificados La Voz (2)

| Tabla | Policies | Descripción |
|---|---|---|
| `lavoz_config` | 2 | Config de La Voz: días (10/30), mapa de tipos y de barrios/ciudades, contacto del aviso |
| `lavoz_listings` | 1 | Avisos de La Voz (estado `draft`/`ready`/`published`/`expired`/`failed`, URL, plan, payload, vencimiento) |

#### 🏢 Administración de Alquileres (4)

| Tabla | Policies | Descripción |
|---|---|---|
| `alquileres_state` | 1 | Estado completo del módulo por usuario (JSONB). UNIQUE `user_id` |
| `alquileres_snapshots` | 2 | Snapshots inmutables de cierre de mes (SELECT/INSERT propios, **sin** UPDATE/DELETE) |
| `alquileres_snapshots_archive` | 0 | Archivo de snapshots (retención 30 más recientes / 180 días). Sólo `service_role` |
| `alquileres_portal_liquidaciones` | 0 | Liquidaciones de alquiler publicadas en el portal del propietario (UNIQUE `owner_id`+`period`). Leída por RPC por token |

#### 📊 Captación y medición (1 + 1 en el club)

| Tabla | Policies | Descripción |
|---|---|---|
| `page_events` | 0 | **Medición first-party del sitio** (18/11/2026): evento, ruta, página, código de propiedad, origen, referrer, UTMs y `session_id` (UUID de sesión, no una persona). **Sin** IP, user-agent, email ni teléfono. RLS ON **sin policies**: escribe sólo `service_role` (la edge function `track-event`), lee sólo la RPC `bh_web_metrics` |
| `portal_access_log` | 0 | **Accesos al portal del propietario** (12/12/2026): 1 fila por carga válida (la RPC `portal_get_portal_data` la escribe con `EXCEPTION WHEN OTHERS` — fail-soft) o ingreso manual con código (`portal_log_access`, `event=login`). Sin IP ni user-agent — el token ya identifica la fila. RLS ON **sin policies** (club): escriben las RPC `SECURITY DEFINER`; se lee por `portal_get_extra_data` (últimos 20 + `access_total`) y se muestra en "Actividad del portal" |

### Triggers y lógica en base de datos

| Trigger / Función | Efecto |
|---|---|
| `guard_profiles_self_update` | Impide la auto-elevación de rol |
| `trg_visits_sync_lead_stage` | Crear visita (o vincular un `lead_id`) → lead pasa a `visita_agendada` (desde `nuevo`/`contactado`/`calificado`/`en_espera`) |
| `trg_visits_lead_cancel_revert` | Visita **cancelada O "No fui" (`no_show`)** sin visitas vivas → lead vuelve a `contactado` (10/12/2026: antes sólo `cancelada` ⇒ el lead quedaba clavado en `visita_agendada`) |
| `trg_visits_lead_completed_auto` | Completar visita → lead pasa a `visita_realizada` **sólo** si estaba en `visita_agendada` (nunca pisa `negociacion` ni un cierre) |
| `trg_visits_scheduled_birth` (01/12/2026) | **Toda visita NACE agendada**: el trigger rechaza el INSERT si el estado no es `pendiente`/`confirmada` |
| `trg_visit_surveys_completed_visit` (01/12/2026) | La encuesta **exige** una visita `completada` del mismo (lead, propiedad) |
| `visits_require_scheduled_birth` / `visit_surveys_require_completed_visit` | Funciones de soporte de los triggers anteriores |
| Triggers `BEFORE INSERT` en chat | Auto-asignan `broker_id` |
| `set_property_code` / `generate_property_code` | Código secuencial de propiedad |
| `sync_property_price_fields` | `price`/`currency` se pisan desde `price_usd`+`price_currency`; `price_ars` es columna GENERATED |
| `audit_log_integrity` | Cadena de hashes del audit log (no recalcula si `event_hash` ya viene puesto) |
| `trg_owners_revoke_tokens_on_deactivate` | Al desactivar un propietario se revocan sus tokens del portal |
| `get_sidebar_badge_counts` (RPC, SECURITY DEFINER) | Contadores del sidebar respetando RLS (incluye `alq_contracts_expiring`) |
| `bh_captacion_status()` (RPC, SECURITY DEFINER, `search_path=''`) | Estado de captación de los canales (ML / RELA / web) + sección `reconciliacion` (heartbeats, leads sin crear, ledger de intentos). Sólo `authenticated`/`service_role` |
| `bh_captacion_lavoz()` (RPC, SECURITY DEFINER, `search_path=''`) | Estado de La Voz (canal sin API): avisos publicados/vencidos + leads de carga manual (`source='lavoz'`). Sólo `authenticated`/`service_role` |
| `bh_check_captacion_health(p_umbral, p_horas)` (RPC, SECURITY DEFINER, `search_path=''`) | Escribe/auto-resuelve la alarma de captación en `supervision_alerts` (defaults recalibrados: 288 h ML / 12 días RELA). **Sólo `service_role`** (la llama el cron) |
| `bh_check_captacion_reconciliacion()` (RPC, SECURITY DEFINER, `search_path=''`) | **Blindaje de captación**: dead-man de heartbeats, consultas procesadas sin lead y ledger de intentos → 4 alarmas con auto-resolve. **Sólo `service_role`** (cron `*/15`) |
| `bh_web_metrics(p_dias)` (RPC, SECURITY DEFINER, `search_path=''`) | Métricas del sitio (vistas, clics de WhatsApp, formularios, tasa, top páginas). Sólo `authenticated`/`service_role` |
| `bh_check_io_budget()` (RPC, SECURITY DEFINER, `search_path=''`) | Alarma de Disk IO: mide `blks_read` vs. muestras horarias y auto-resuelve. **Sólo `service_role`** |
| `bh_ensure_audit_log_partitions()` | Crea la partición mensual que falta y mueve las filas del `DEFAULT` |
| `bh_archive_*` (7 funciones) | Archivado con copia previa: `audit_log`, `ml_webhook_events`, `ml_sync_queue`, `ml_sync_history`, `alquileres_snapshots`, `supervision_baselines`. **Sólo `service_role`** |
| `survey_submit_by_token` (RPC, SECURITY DEFINER) | Único camino de escritura de la encuesta (con `FOR UPDATE` → evita duplicados) |
| `portal_get_portal_data` · `portal_validate_token` · `get_visit_by_token` · `update_visit_status_by_token` · `log_visit_public_action` · `portal_get_liquidaciones` · `portal_get_consultas` · `portal_get_portal_links` | RPC públicas por token (club `anon-SECDEF`). Desde 18/12/2026 las 5 RPC por token de datos del portal (`portal_get_portal_data`, `portal_get_extra_data`, `portal_get_portal_links`, `portal_get_consultas`, `portal_get_surveys`) incluyen propiedades del titular **y** copropiedades (`property_co_owners`); `portal_get_portal_data` expone `is_owner` por propiedad |
| `count_pending_visits_for_lead`, `is_super_admin` | Helpers de negocio y permisos |

### Vistas

**En producción (6, todas con `security_invoker = true`)**: `purge_audit_log`, `supervision_anomalies_recent`,
`staff_profiles_view`, `staff_agents_view`, `crm_personas` (22/12/2026: leads + owners vivos con columna
`tipo`, la capa de lectura de la lista unificada del CRM; sólo SELECT por contrato) y `personas_resumen`
(trial Idea 2 del 27/12/2026: personas con conteo por rol; sólo SELECT por contrato).

**Declaradas en las migraciones del repo pero sin aplicar en producción (7)**: `daily_user_activity`,
`daily_module_activity`, `open_alerts_by_user`, `alerts_by_module`, `my_assigned_alerts`,
`current_user_risk_scores`, `ml_model_performance` (dependen de tablas que tampoco están aplicadas).

> `purge_audit_log` **requiere** `WITH (security_invoker = true)`: sin eso corre como `postgres`,
> saltea la RLS de `audit_log` y el advisor lo marca como `security_definer_view` (ERROR).

### Políticas RLS destacadas

| Tabla | Política |
|---|---|
| `properties` | Lectura pública de las publicadas (`TO public`); escritura autenticada |
| `leads` | `INSERT` anónimo **revocado**: el único punto de entrada de leads públicos es la edge function `contact-submit` (service role) |
| `page_events` | RLS ON **sin policies**: `revoke all` a `anon`/`authenticated`; sólo `service_role` inserta (edge function `track-event`). La lectura va por la RPC `bh_web_metrics` |
| `visits` | `SELECT/UPDATE` anónimo por `confirmation_token`; el **agente asignado al lead** también ve y gestiona las visitas de ese lead (handoff del 01/12/2026); `DELETE` sólo `super_admin` |
| `visit_surveys` | `SELECT` a authenticated; `INSERT/UPDATE` solo agente del lead o super_admin; público **solo** vía RPC por token (ver sección Encuesta) |
| `owners` | `SELECT` super_admin/broker; `INSERT/UPDATE/DELETE` solo super_admin |
| `persona_links` | Lectura/escritura sólo para quien ve el lado `owners` del vínculo (hereda `owners_select` por recursión de RLS); DELETE sólo `super_admin` |
| `tasaciones` | Solo `authenticated` y `service_role` (sin acceso anónimo) |
| `portal_settings` | Lectura solo autenticada (sin fuga de secretos) |
| `zernio_config` | 3 policies gated: `key='api_key'` y `role='super_admin'` → el `sync_secret` queda inaccesible para `authenticated` |
| `property_sequences` | Sin policies: solo `service_role` (intencional) |
| `supervision_rules` | Gestión exclusiva de `super_admin` |
| `alquileres_snapshots` | SELECT + INSERT propios; **sin** UPDATE/DELETE para `authenticated` (inmutables por diseño) |
| `alquileres_state` | `user_id = (select auth.uid())` — cada usuario tiene y sólo ve su fila |
| `social_comments` | SELECT a `authenticated`; escritura sólo `service_role` (webhook + sync) |

---

## 🧹 Archivado, retención y Disk IO

> Sección agregada el 02/12/2026. Es la doctrina operativa que sostiene el Disk IO Budget del plan
> gratuito de Supabase (free tier: 5 GB de egress/mes, ~60 conexiones, ~6 MB/s de baseline).

### El problema

El **"Disk IO Budget"** se agota cuando la demanda de IO supera el presupuesto acumulado; el throughput
vuelve al baseline cuando la demanda baja. Diagnóstico en 3 pasos (SQL de sólo lectura):

1. `pg_stat_user_tables` ordenado por `seq_tup_read` → quién lee filas secuencialmente.
2. `pg_stat_statements` por `shared_blks_read` → qué query lo provoca.
3. `pg_stat_user_indexes` por `idx_tup_fetch` → qué índice trae filas al heap.

**Causas reales encontradas el 16/11/2026**: `ml_webhook_events` (137k filas) leída en *seq scan* por
`max(received_at)` dentro de `get_sidebar_badge_counts()` → 81 GB leídos (10,1M bloques); `ml_sync_queue`
(85k filas, 67k `success` acumulados) sin índice por `status`; `audit_log` (161k filas, ~5k/día) con seq
scan + sort de 11,5 s en el panel de supervisión y 19,5 s por corrida de `calculate_supervision_baselines()`.
El detonante principal: **`last_analyze IS NULL` en casi todas las tablas** → sin estadísticas el planner no
usa índices y todo va a seq scan. Un `ANALYZE` global (o por tabla) puede bastar para que el planner despierte.

### Doctrina: **nada se borra sin copia**

Las tablas de log se **archivan** (tabla `*_archive` espejo) y recién después se purga la operativa.

| Tabla operativa | Tabla de archivo | Retención | Función |
|---|---|---|---|
| `audit_log` (>60d) | `audit_log_archive` | 60 días | `bh_archive_audit_log()` |
| `ml_webhook_events` (procesados >21d) | `ml_webhook_events_archive` | 21 días (ruido) / 180 días (política) | `purge_ml_webhook_events()` + `bh_archive_ml_webhook_events()` |
| `ml_sync_queue` (success >7d) | `ml_sync_queue_success_archive` | 7 días | `bh_archive_ml_sync_queue_success()` |
| `ml_sync_history` (success >7d) | `ml_sync_history_success_archive` | 7 días | (misma función) |
| `ml_sync_queue` (failed) | `ml_sync_queue_failed_archive` | permanente | — |
| `supervision_baselines` | `supervision_baselines_archive` | — | `bh_baselines_archive_daily` |
| `alquileres_snapshots` | `alquileres_snapshots_archive` | >180d **y** fuera de los 30 más recientes | `bh_archive_alquileres_snapshots()` |

> ⚠️ **Orden obligatorio**: `ml_sync_history.queue_id` tiene `ON DELETE CASCADE` hacia `ml_sync_queue.id` →
> hay que **copiar el historial ANTES** de borrar los jobs de la cola.

### `audit_log` particionado por mes (migración `20261117000003`, 17/11/2026)

- `audit_log` pasó a `PARTITION BY RANGE (created_at)` con particiones `audit_log_p202609`…`audit_log_p202703`
  + `audit_log_default`.
- **La migración crea `audit_log_new`** (tabla temporal con las particiones daughter) y al final la
  **renombra** a `audit_log` (`ALTER TABLE ... RENAME`), junto con la PK y los 7 índices. Por eso en el repo
  conviven los dos nombres: `audit_log_new` es el nombre **transitorio** de la fase 1.
- **La PK pasó de `(id)` a `(id, created_at)`** (obligatorio en una tabla particionada) → ya **no** existe
  unicidad por `id` solo. Verificado que nada en el repo hace `ON CONFLICT (id)` sobre `audit_log`.
- **La tabla vieja NO se dropea**: quedó como `audit_log_pre_part` (159.952 filas, rollback instantáneo con
  2 `ALTER TABLE RENAME`). El dueño puede dropearla cuando quiera para liberar 282 MB.
- **La cadena de hashes se preservó bit a bit**: el trigger `audit_log_integrity` se creó **después** de la
  copia y `audit_log_integrity_fn()` ahora hace `IF NEW.event_hash IS NOT NULL THEN RETURN NEW` (para que al
  mover filas entre particiones no se recalcule). Huella verificada: `343517698059112` en origen y destino.
- **RLS en particiones**: el padre tiene sus 4 policies (lectura sólo `super_admin`); cada partición tiene
  RLS activada **sin policies** + `REVOKE ALL FROM anon, authenticated` → el acceso directo a una partición
  da "permission denied" y por el padre manda la policy del padre. `CREATE TABLE ... PARTITION OF` **no**
  hereda RLS → hay que activarla a mano en cada partición.
- **Particiones futuras solas**: `bh_ensure_audit_log_partitions()` + cron `bh-audit-log-partitions-daily`
  (`10 5 * * *`) → crea la partición del mes que falta y mueve del `DEFAULT` las filas de ese mes.
- **Partition pruning verificado**: `EXPLAIN` de un rango de 30 días → "Subplans Removed: 5" + Index Only Scan.
- La vista `purge_audit_log` **requiere** `WITH (security_invoker = true)` (si no, corre como `postgres`,
  saltea la RLS y el advisor lo marca como `security_definer_view`).
- La copia de 160k filas se hizo **sin los índices secundarios y sin las FKs** (sólo la PK para el
  `ON CONFLICT`) y se reconstruyeron después (`CREATE INDEX` ~9 s por índice; `ADD CONSTRAINT ... FOREIGN KEY`
  validada ~90 s → `NOT VALID` no existe en tablas particionadas).

### Alarma propia de Disk IO (17/11/2026)

- `bh_check_io_budget()` (`SECURITY DEFINER`, `search_path=''`, sólo `service_role`) mide
  `pg_stat_database.blks_read` sobre muestras horarias en `bh_io_samples` y abre/cierra una alerta en
  `supervision_alerts` (`alert_type='disk_io_budget'`), visible en el panel de Supervisión.
- **Umbrales**: **100 bloques/s** (~13 % del baseline de 6 MB/s; antes el solo badge sostenía ~110) **o**
  **150 GB/24 h**. Por debajo del umbral la alerta **se auto-resuelve**.
- Cron `bh-io-budget-check-hourly` (`:30` cada hora). La primera corrida no alerta (no hay muestra previa) →
  es el comportamiento esperado.
- Retención cada 6 h + lotes: `bh-archive-retention-daily` pasó de `15 11 * * *` a `15 */6 * * *` y las
  funciones de archivado procesan **varios lotes** por corrida (`p_batches`, default 20) → un pico de 30k
  jobs de ML se limpia el mismo día en vez de dejar backlog.

### ⚠️ El cron de retención había PERDIDO 2 de sus 3 llamadas (05–09/12/2026)

- **Síntoma**: el comando final del cron `bh-archive-retention-daily` en producción era **sólo**
  `SELECT public.bh_archive_audit_log(30, 5000, 20);`. La cola de sync de ML y los webhook events dejaron de
  archivarse → `ml_sync_queue` volvió a crecer sin parar (**25.255 filas**, de las cuales **11.703** con más de
  7 días) y el disco no bajaba.
- **Causa**: la migración `20261205000002_retention_tightening.sql` "endureció" la retención con
  `cron.alter_job(jobid, command => 'SELECT public.bh_archive_audit_log(...)')` → **`cron.alter_job` REEMPLAZA
  el command ENTERO, no lo agrega**: las otras 2 llamadas se perdieron en silencio. El guard estático
  (`tests/disk-io-retention.spec.js`) lo detectó el 05/12 → **el CI quedó rojo y las edge functions dejaron de
  desplegarse 5 días** (del 03/12 al 09/12).
- **Fix** (`20261209000001_retention_cron_restore_3_calls.sql`, aplicado en producción): el command vuelve a
  traer las **3 llamadas con firma explícita** (`bh_archive_audit_log(30,5000,20)`,
  `bh_archive_ml_sync_queue_success(7,5000,20)`, `bh_archive_ml_webhook_events(180,20000,5)`) + un bloque
  `DO` que **verifica en la propia migración** que el comando final tiene las 3. Backlog limpiado a mano:
  **11.713 filas archivadas** (`ml_sync_queue_success_archive` 116.561 → **128.274**) y borradas de la tabla
  operativa (**25.255 → 13.552**). La tabla operativa no libera espacio hasta el `VACUUM FULL` semanal.
- **Regla dura**: al tocar un cron con `cron.alter_job` hay que **re-declarar el command COMPLETO** (nunca
  asumir que "agrega" una línea). El guard del repo ahora parsea el `alter_job` entero (respetando literales y
  dollar-quotes) y exige las 3 llamadas con sus 3 argumentos.

### Ingesta de logs (medida 07/12/2026): el monitor informaba "0 MB" y mentía

- **El plan es Pro** (`get_organization` → `plan: "pro"`), no free: la cuota de **Log Ingestion** es de
  **20 GB/ciclo** (no 1 GB ni 5 GB — el dato de 5 GB quedó viejo; verificado en `supabase.com/pricing` el
  09/12/2026). El disco de Postgres ya no es el límite; la ingesta de trazas sí.
- **Medición real de las últimas 24 h** (vía `query_logs` sobre el stream unificado): **183.018 eventos ·
  37,5 MB de mensajes** → **~150 MB/día** con metadata (el payload real ronda 4× el mensaje). El día anterior
  (5→6 dic) fueron **468.753 eventos · 60,7 MB** → **~243 MB/día**: la tendencia baja, pero el nivel sigue
  **4× por encima** del umbral de 40 MB/día que tenía la alarma.
- **⚠️ La alarma diaria estaba rota y daba un OK falso** (`aut_24d92159…`, "v2, parseo robusto"):
  `query_logs` devuelve `result` como **string** con wrapper
  (`Below is the result… <untrusted-data>{"result":[…]}</untrusted-data>`), y `Object.values()` sobre ese string
  devuelve **caracteres** → cada "fila" valía `f.mb = undefined` → `totalMb = 0` → el mensaje decía
  **"Ingesta de logs OK: 0 MB"** con 183k eventos detrás. La v1 fallaba antes con `filas.reduce is not a function`.
  **Clase de bug: un monitor que no puede leer su propia fuente dice "OK"** — el mismo patrón de "cero silencioso"
  que ya mordió en otros puntos del proyecto.
- **Monitor corregido (v3)**: `aut_252c78da7001hpzQVOIdkRkZNH` — parsea el JSON embebido, usa ventana ISO
  explícita de 24 h, reporta **MB + eventos + top de fuentes** y **nunca dice "OK" si no midió** (si el parse
  falla o dan 0 eventos → avisa que no pudo medir). Umbrales: **>120 MB/día** = alerta (proyección de ciclo
  >3,6 GB sobre la cuota Pro de 20 GB); **>40 MB/día** = ritmo de free (por si el plan vuelve a degradarse).
- **Monitor vigente (v6, 17/12/2026): `aut_27c55a54a0011YrerxDj2OSn6o`** (las v4 `aut_25d6c797…` y v5
  quedan reemplazadas por esta; la v5 tenía 2 bugs que la hacían fallar todos los días).
  **Recalibrado con la línea base nueva** post-fix de RELA: piso **35 MB/día con metadata** (el normal medido),
  aviso desde **70 MB/día** (2× el normal) y **alerta desde 120 MB/día** (se mantiene: 3,4× de margen). Además
  mide **navegador vs servidor** en `edge_logs` (el indicador de la tormenta de realtime) y **verifica que
  `rela_listings` no se escriba**, ya **normalizado por corrida** (ver abajo). Regla intacta: **nunca dice "OK"
  si no midió**.
- **v6 (17/12/2026): el chequeo de RELA volvió a funcionar y se recalibró por corrida.**
  - **Bugs de la v5** (por eso la alarma decía *"RELA: no se pudo verificar la escritura de rela_listings"*
    todos los días): (1) el SQL usaba `INTERVAL 24 HOUR` **sin comillas** ⇒ error de sintaxis en Postgres
    (`42601`); (2) el `parse()` sólo entendía el formato de `query_logs`, pero `execute_sql` devuelve el texto
    envuelto en `<untrusted-data>[…]</untrusted-data>` ⇒ el resultado no se podía leer y caía al `catch`.
  - **Umbral nuevo: escrituras POR CORRIDA, no filas por día.** La firma de un **revert** del fix del 15/12 es
    **25 escrituras por corrida** (≈3.600/día). Lo normal es **~0**. Medido el 17/12: **32 PATCHes sobre 125
    corridas = 0,26 por corrida** ⇒ el fix sigue vivo. La v5 alertaba con ">5 filas en 24 h", que con las caídas
    transitorias de la API de RELA daba falsos positivos (16 filas en 2 eventos).
  - **Contexto de RELA 5xx**: el monitor ahora cuenta los **5xx de la API de ZonaProp** en la ventana. Cuando
    RELA se cae, cada aviso fallido escribe su `last_error` y la corrida siguiente lo limpia ⇒ **2 escrituras
    por aviso**. Con la API sana no pasa ⇒ los 5xx explican las escrituras sueltas (no son una regresión).
  - Si el chequeo vuelve a fallar, la alarma ahora muestra **el error real** en vez de un texto genérico.
- **No es una tormenta de errores**: de los 122k eventos de `edge_logs`, 91k son 200, 15k 204 y 14k 201; sólo
  ~1,7k son 4xx/5xx (988 × 503, 381 × 401, 219 × 500). Es **volumen legítimo** del crono.
- **Productores (24 h; `edge_logs` = 79 % de los bytes)**: `GET ml_webhook_events` 16.203 (4,22 MB) ·
  `GET properties` 7.686 (3,57 MB) · `GET ml_connection` 6.213 · `POST+GET rate_limit_logs` 11.890 ·
  `GET property_ml_meta` 5.793 · `POST rpc/ml_enqueue` 5.404 · `POST+PATCH ml_webhook_events` 10.802 ·
  `GET rela_listings` 4.251 · `GET site_settings` 4.083 · `GET rela_tokens` 4.000. O sea: la **máquina de sync
  de ML** (~52k requests/día) + el **registro de rate-limit** (~12k escrituras + 12k lecturas/día).
- **Causa raíz encontrada (09/12/2026): el eco autoalimentado `sync → ML → webhook → sync`.** El sync
  empujaba un PUT **idéntico** a Mercado Libre cada 5 minutos por propiedad; ML respondía con una
  notificación `items`; `ml-webhook` la reencolaba como un `update`; el sync volvía a empujar… El loop se
  autoalimentaba: **2.880 PUTs/día** (14.058 jobs en 28 días para 24 propiedades), **6.394 eventos `items`/día**
  y ~**60k requests/día al API Gateway** (35 MB/día de `edge_logs` = el 80 % de la ingesta del proyecto). La
  cola `ml_sync_queue` estaba alimentada **exclusivamente** por el webhook: `ml-publish` (el botón del panel)
  empuja **directo** a ML, sin cola ⇒ cortar el eco no rompe el flujo del dueño.
- **Corte en 3 capas (FIX 2026-12-09, migraciones `20261209000005` + `20261209000006`)**:
  1. **`ml-webhook` NO reencola el eco de nuestro propio push.** La columna `property_ml_meta.last_push_at`
     se escribe **ANTES** de cada llamada a ML (en `ml-sync` y en `ml-publish`); toda notificación `items`
     posterior dentro de una ventana de **180 s** se reconoce como eco (`esEcoDeNuestroPush`) y se corta
     ANTES del `ml_enqueue`. La cola queda sólo para cambios reales.
  2. **`ml-sync` convergente**: hace un **GET del item antes** del PUT (el estado de ML es la verdad) y sólo
     empuja si (a) nuestra DB cambió desde el último push (`property.updated_at > meta.last_sync_at` con
     `last_sync_status='success'`) o (b) ML derivó del precio/moneda. Si no hay cambios ⇒ **no hay PUT** (y no
     se suben fotos). El GET post-PUT se eliminó: el PUT ya devuelve el item ⇒ 1 request menos por job.
  3. **Barrido de estado contra ML (cada 30 min)**: nueva action `refresh` de `ml-sync` + cron
     `ml-status-refresh-30min`. Verifica el estado REAL de cada publicación y actualiza `ml_listings.ml_status`
     + `property_ml_meta.status` **sin tocar `last_sync_at`/`last_sync_status`** (esa pareja es la señal del
     sync). Si detecta drift de precio ⇒ encola el `update` que lo corrige. Es lo que garantiza que el badge
     "Pendiente ML"/"cerrado" no vuelva a congelarse (doctrina: *el estado guardado es una conjetura; sin
     verificación continua es una conjetura*).
- **Optimización**: `logWebhookEvent` pasó de **SELECT + INSERT/PATCH (3 requests)** a **un solo `upsert`**
  (`onConflict: 'user_id,resource,topic,sent_at'`) ⇒ 1 request por evento en vez de 3.
- **Guard**: `tests/ml-sync-convergencia.spec.js` (7 tests estáticos) falla si el webhook vuelve a reencolar
  el eco, si el GET se hace después del PUT, si el barrido toca `last_sync_at` o si la alarma de base vuelve a
  los umbrales del plan free.
- **Medición post-deploy**: el eco cortado debería llevar las ~60k requests/día del ciclo ML a ~0 ⇒ la ingesta
  debería bajar de ~150 MB/día a la franja de 20–40 MB/día. **Hay que verificar a las 24 h** (monitor v3:
  `aut_252c78da7001hpzQVOIdkRkZNH`) antes de declarar el resultado.

### Mantenimiento físico: el VACUUM FULL **no puede** correr en `pg_cron` (15/12/2026)

**Lo que pasó:** el cron `bh-vacuum-full-weekly` (creado el 05/12/2026) **nunca pudo correr** ⇒ cada domingo
fallaba y abría una alerta `cron_failed` que nadie cerraba (una alarma que nunca se cierra enseña a ignorar
las alarmas). Medido el 15/12/2026, con los tres caminos probados contra producción:

| Camino | Resultado medido |
|---|---|
| `cron.schedule` con multi-statement `VACUUM` | ❌ `VACUUM cannot run inside a transaction block` (pg_cron corre cada job dentro de una transacción) |
| `PROCEDURE` con `COMMIT` entre tablas | ❌ el `COMMIT` lo acepta pg_cron, pero el VACUUM dentro del procedimiento se rechaza: **`VACUUM cannot be executed from a function`** (Postgres exige que el VACUUM sea el comando de primer nivel de una sesión) |
| `dblink` a la propia base | ❌ `password or GSSAPI delegated credentials required`: el rol `postgres` de Supabase **no es superuser** (`rolsuper=false`) |
| **Management API `/database/query`** (autocommit) | ✅ **funciona** — `VACUUM (FULL, ANALYZE) public.audit_log` compactó **todas** sus particiones (la de Nov: 208 MB → 113 MB) y la base bajó de **913 MB a 775 MB** |

**Diseño final (migraciones `20261215000001` + `20261215000002`):**

- `bh-vacuum-full-weekly` **dado de baja** (`cron.unschedule`) y su alerta `cron_failed` **cerrada con la nota**
  de por qué (migración `20261215000001`).
- El **VACUUM FULL real** pasó al CI: `.github/workflows/db-maintenance.yml` (domingos **10:00 UTC** = 07:00 ART,
  mínimo tráfico; también `workflow_dispatch` manual) → `scripts/db-vacuum-full.mjs`, que usa las credenciales
  que **ya están** en el repo (`SUPABASE_ACCESS_TOKEN` + `SUPABASE_PROJECT_REF`) contra
  `POST https://api.supabase.com/v1/projects/{ref}/database/query`.
  Cada `VACUUM` va en **su propia request** (una sentencia VACUUM no puede ir dentro de una transacción) ⇒ el
  endpoint corre en autocommit y el VACUUM es legal. La lista de tablas sale de la RPC
  `public.bh_vacuum_full_targets()` (fuente de verdad única, `SECURITY DEFINER` con `search_path=''` y
  `service_role` only); si la lista viene vacía el script **aborta sin tocar nada**. El VACUUM FULL sobre el
  **padre** `audit_log` cascada a sus particiones.
  El `workflow_dispatch` manual tiene un input **`dry_run`** (booleano): lista las tablas y sus tamaños **sin
  compactar nada** — la única forma segura de verificar el CI sin tocar producción.
  ⚠️ **Lección del 15/12/2026**: el workflow se desplegó con un `name:` que tenía un `": "` sin comillas ⇒
  YAML inválido ⇒ GitHub no lo pudo parsear, lo ejecutó con trigger `push` por defecto y lo falló **sin jobs**
  (*"This run likely failed because of a workflow file issue"*). El VACUUM FULL del domingo no iba a correr
  nunca. **Regla**: todo valor de YAML con `": "` va entre comillas, y `tests/ingesta-logs-rela.spec.js` falla
  si vuelve a quedar alguno sin comillas (además se parsea el YAML de los 3 workflows con PyYAML al publicarlos).
- `bh-job-run-details-purge-weekly` pasó a **domingos 09:00 UTC** (antes del compactado del CI, para que el
  compactado viene después de la purga) y `bh-db-analyze-weekly` quedó en **domingos 09:30 UTC**
  (`ANALYZE` de las 14 tablas grandes: `ANALYZE` **sí** corre dentro de una transacción y mantiene las
  estadísticas del planner al día — la causa real del gasto de IO documentada en la sección de arriba:
  tablas con `last_analyze IS NULL` ⇒ seq scans). En el `command` del cron va la lista **completa**
  (regla dura: `cron.alter_job` reemplaza el command entero). **Verificado en producción el 15/12/2026**:
  con el schedule de prueba `* * * * *` el job corrió **5 veces `succeeded`** (~8 s cada una) y actualizó
  `last_analyze` en las tablas grandes ⇒ el cron no es un velocista que falla en silencio.
- **Alerta de tamaño** (`bh_check_db_size`) sin cambios: umbrales del plan Pro (5.000 / 6.500 MB).

> **Guard**: `tests/ingesta-logs-rela.spec.js` + `tests/db-size-guard.spec.js` fallan si alguien vuelve a meter
> un `VACUUM` dentro de un cron de pg_cron, si desagenda el job nuevo o si el CI deja de usar las credenciales
> del repo.

### Reducción de la ingesta de logs: la tormenta de realtime de RELA (15/12/2026)

**Medición de partida (24 h sobre `edge_logs`):** 115.849 eventos / ~40 MB, de los cuales **91.949 (79 %) eran del
navegador**. La causa raíz **no** era el panel: el cron `rela-contacts-poll` (cada 10 min) corría `rela-sync`,
que escribía las **25 filas** de `rela_listings` **siempre**, aunque nada cambiara (sólo `last_sync_at` +
`remote_snapshot`) ⇒ **3.600 UPDATEs/día**. `rela_listings` está publicada en `supabase_realtime` ⇒ cada UPDATE
emitía un evento, y el panel amplificaba cada evento en **~17 recargas COMPLETAS** de `loadProperties()`
(7 queries + health + video-map). Medido: **17 GET `owners` en 9 segundos**, en los minutos :00 :10 :20 :30
:40 :50 ⇒ **disparador del servidor**, no del navegador.

**Los 3 fixes (aprobados por el dueño) — defensa en profundidad, de la raíz a la interfaz:**

1. **Servidor (`supabase/functions/rela-sync/index.ts`) — no escribir si nada cambió.** La fila de
   `rela_listings` se actualiza **sólo** si cambia un campo significativo: `codigo_aviso`, `id_aviso_navplat`,
   `remote_status`, `plan`, `last_error`, `auto_push_attempts` o `status`. `last_sync_at` y `remote_snapshot`
   pasan a ser **ruido** (el heartbeat global vive en `rela_config.last_sync_at`; `remote_snapshot` no lo lee
   nadie). Los 2 UPDATE no-op secundarios (`omitido_fotos` y el `catch` de error) también son condicionales.
   ⇒ **0 UPDATEs por corrida mientras el aviso no cambie** (la tabla dejó de ser un disparador de realtime).
2. **Cliente (`assets/js/admin-app.js`) — throttle real en vez de debounce.** El debounce de 400 ms **nunca**
   coalescía (los eventos llegan espaciados ~500 ms) ⇒ cada evento recargaba todo. Ahora: **1 refresh cada 3 s**
   (leading + trailing, bloque `PROPS-REFRESH:START`), **no refresca con la pestaña oculta**
   (`document.hidden`), **no refresca si el usuario no está en la tab Propiedades** (`navigateTo` ya carga al
   entrar), y **hace catch-up una sola vez** al volver a mirar la pestaña. Además `loadNotifications()`
   redondea sus timestamps **al minuto** (`floorMinute`) ⇒ mata los ~8.000 preflight duplicados/día (antes
   armaba una URL nueva con milisegundos en cada refresh ⇒ OPTIONS nuevo).
3. **Token de RELA cacheado en memoria (`supabase/functions/_shared/rela.ts`).** `_shared/rela.ts` releía
   `rela_tokens` de la DB en **cada** llamada a la API de RELA (~50 por corrida × 144 = **5.859 GET/24 h**).
   Ahora hay caché a nivel de módulo + por instancia, con margen de refresco ⇒ **1 lectura por corrida**.

> **Guard**: `tests/ingesta-logs-rela.spec.js` (nuevo) falla si alguien vuelve a escribir la fila de
> `rela_listings` sin cambios, deja el refresco sin throttle / con pestaña oculta, vuelve a los timestamps con
> milisegundos o re-lee el token en cada llamada. `tests/rela-realtime.spec.js` cubre el comportamiento del
> throttle (5 pedidos seguidos ⇒ 1 refresco inmediato + 1 trailing).

**Verificación en producción (medida el 15/12/2026, no supposed):** el deploy de `rela-sync` terminó a las
**19:36:45 UTC**. Antes del deploy, la corrida de las 19:30 escribió las **25 filas** (`last_sync_at` =
19:30:13 en las 25). Con el código nuevo, las corridas de las **19:40, 19:50 y 20:00** escribieron **0 filas**
(`n_tup_upd` de `rela_listings` no se movió; `max(last_sync_at)` sigue en 19:30:13) y el heartbeat global
(`rela_config.last_sync_at`) sí avanzó (20:00:13) ⇒ la corrida corre, pero **no escribe**. En la misma corrida
de las 20:00, `rela_tokens.seq_scan` subió **+1** (antes: ~50 lecturas por corrida) ⇒ el token quedó cacheado
en memoria. El `admin-app.js` servido en producción (`?v=809`) ya trae el bloque `PROPS-REFRESH` con el throttle
y el `floorMinute`.

**Medición del efecto (dos ventanas de 5,3 h, una justo antes del deploy y otra justo después — `query_logs`):**

| | pre-deploy | post-deploy | proyección 24 h |
|---|---|---|---|
| eventos totales | 30.659 | **9.505** (−69 %) | 138.833 → **43.042** |
| MB de mensajes | 9,47 | **1,95** (−79 %) | 42,9 → **8,8 MB/día** |
| `edge_logs` del **navegador** | 21.750 | **2.817** (−87 %) | ~98k → **~12,8k/día** |
| `edge_logs` del **servidor** (ML + rate-limit) | 5.200 | **3.245** (−38 %) | ~23,5k → **~14,7k/día** |

⇒ **la tormenta de realtime de RELA está cortada**: el navegador pasó de ~98k a ~13k requests/día. Lo que queda
del navegador es uso real del panel (`audit_log` 808, `supervision_alerts` 431, `crm_envios` 420, `visits` 347
en 5,3 h) y lo del servidor es la máquina de sync de ML + el registro de rate-limit.
⚠️ El **navegador tiene que recargar el panel** para tomar el JS nuevo (`cache-control: max-age=14400` ⇒ una
pestaña abierta puede seguir con el código viejo hasta que se recargue o pase el TTL).
⇒ La **medición final de 24 h completa** la hace la automation `aut_27b50af26001uuuDfaoyfiK5CN` el 16/12 a
las 16:45 ART (ventana completa con los 3 fixes vivos); sus números reales se anotan en el changelog de este
README. El **monitor diario recalibrado** es la v5 (`aut_27c55a54a0011YrerxDj2OSn6o`).

**📉 MEDICIÓN POST-DEPLOY DE 24 h COMPLETOS (16/12/2026, ventana con los 3 fixes vivos):**

| | línea base 15/12 (24 h) | **post-deploy (24 h)** | Δ |
|---|---|---|---|
| eventos totales | 115.849 | **50.822** | **−56 %** |
| MB de mensajes | ~40 MB | **11,6 MB** | **−28,4 MB** |

Desglose por fuente (24 h): `edge_logs` **35.760 ev / 10,20 MB** · `function_logs` **7.446 ev / 0,93 MB** ·
`postgres_logs` **5.370 ev / 0,26 MB** · `function_edge_logs` **1.740 ev / 0,13 MB** · `auth_audit_logs`
**98 ev / 0,05 MB** · `auth_logs` **121 ev / 0,04 MB**.

**RELA — escrito por el cron (medido en producción el 16/12):** desde el deploy del `rela-sync` (15/12
**19:36:45 UTC**) se escribieron **2 filas** de `rela_listings` (de 47 totales: 16/12 07:40 y 16/12 15:10) ⇒
**2 escrituras en 24 h**, contra las **25 por corrida** (≈3.600/día) del código viejo. `max(last_sync_at)` =
16/12 15:10:10 y **46 de 47 filas conservan su `last_sync_at` original** ⇒ la tabla dejó de ser un disparador de
realtime. El **heartbeat global** (`rela_config.last_sync_at`) **sí avanza**: 16/12 **19:50:12** ⇒ la corrida
corre, pero **no escribe**. Las 2 escrituras son avisos que **cambiaron de verdad** (no ruido).

**¿La ingesta bajó? Sí — y no viene de otro producer** (búsqueda de producers alternativas en las 24 h previas):
`ml_webhook_events` **0 eventos** (el eco autoalimentado no volvió; antes ~6.394 `items`/día) · `ml_sync_queue`
**0 jobs** en 24 h y **0 pendientes** (0 propiedades en cola) · `rate_limit_logs` **517 filas/24 h** (el único
registro que sigue creciendo, pero es de ruido bajo y controlable, no un disparador de realtime). El panel
servido en producción ya trae el `admin-app.js?v=809+` con el throttle ⇒ **no hace falta tocar nada más**.

### Índices y límites (migración `20261117000001`)

- Índices críticos para `ml_sync_queue(status)`, `ml_webhook_events(received_at)`, `audit_log(created_at)`,
  etc. En el repo van **sin `CONCURRENTLY`** (no se puede en una transacción): en producción ya existen
  (creados con `CONCURRENTLY` vía `execute_sql`); en una base nueva no hay downtime que preservar.
- `NOW()` **no es IMMUTABLE** → no puede ir en el predicado de un índice (`42P17`). Para "visitas futuras"
  el predicado va sólo sobre `deleted_at` y la fecha se filtra en la query.
- **Cuidado con `.limit()` en queries que alimentan KPIs**: el Dashboard calcula `SUM(price_usd)` de **todas**
  las properties → un `.limit()` trunca en silencio los KPI y las listas. La optimización es el **select
  explícito de columnas**, no el recorte.
- **Cuidado al acotar un `select` explícito**: el modal de detalle del landing lee `status`, `rooms`,
  `year_built` y `video_url` de la MISMA fila que la card (no hace una query aparte) → si faltan esas
  columnas, el modal abre con `undefined`. Antes de tocar un select, grepar **todos** los accesos `p.<columna>`.

> **Guard**: `tests/disk-io-retention.spec.js` (50 tests estáticos) falla si alguien borra un índice crítico,
> desvía el cron, deja de archivar antes de borrar, rompe el particionado o vuelve a poner un `.limit()`
> silencioso en el Dashboard.

---

## 👥 Roles y permisos

El permiso se resuelve con `profiles.role` (enum `user_role`):

| Rol | Alcance |
|---|---|
| `super_admin` | Acceso total, gestión de usuarios, ajustes sensibles y supervisión |
| `broker` | Gestión operativa completa y sus asignaciones (`agents.profile_id = auth.uid()`) |
| `agente` | Solo sus propias asignaciones |

**Chat:** `super_admin` ve todo; `broker` solo las conversaciones donde `broker_id` corresponde a su agente.

---

## 🔒 Seguridad

- **RLS en las 96 tablas (100 %)** y **157 policies**; lectura pública solo donde corresponde.
- **Hardening de funciones**: `search_path` fijo (`SET search_path = ''`), `REVOKE ALL` a `PUBLIC`, `anon` y `authenticated` en toda función nueva + `GRANT` explícitos al invocador real. Hoy: **152 funciones** en `public`, de las cuales **18** son `SECURITY DEFINER` ejecutables por `anon` (16 RPC por token del portal/encuesta/visitas + `compute_lead_score`/`notify_new_lead`, triggers sobre `leads` — tabla anon-writable) y **89** `SECURITY DEFINER` **sin** acceso para `anon`.
- **⚠️ `SECURITY DEFINER` + `search_path` mutable = fuga de datos**: todo `CREATE FUNCTION` nuevo nace con `EXECUTE TO PUBLIC` por defecto (y `ALTER DEFAULT PRIVILEGES` le da también a `anon`/`authenticated`) → hay que **revocar los tres roles explícitamente** en la misma migración. Guard: `tests/security.spec.js` + re-escaneo del advisor de Supabase.
- **XSS**: `esc()` obligatorio antes de todo `innerHTML`; `safeUrl` / `safeImageUrl` / `safeCssUrl` para atributos; `sanitizeRichText` con allowlist estricta para el CMS. Guards de regresión en `tests/security.spec.js` (CSP por página, cero handlers inline en admin, delegación `data-action`, sin secretos en `config.js`).
- **Identificadores no declarados = ReferenceError**: los `admin-*.js` corren en `'use strict'` → toda variable usada debe estar declarada. El auditor `tests/helpers/audit-undeclared.cjs` (parser **acorn**, scopes ECMAScript reales) barre los `assets/js` y falla si aparece una asignación a un identificador no declarado. Ejemplo real (27/11/2026): `suggestHtml is not defined` dejó **todos** los paneles de lead en "Cargando…".
- **CSP por página**: toda página HTML del repo lleva su propia meta CSP (16 páginas, incluidas 403/404 y términos; las fichas y el hub las genera `scripts/generate-ficha.mjs`). El beacon de Cloudflare se inyecta en TODAS: las CSP permiten `https://static.cloudflareinsights.com` en `script-src` y `https://static.cloudflareinsights.com https://api.cloudflareinsights.com` + `'self'` en `connect-src` (el POST va a `/cdn-cgi/rum`, mismo origen). Admin y Alquileres usan `'unsafe-inline'` documentado (handlers dinámicos, sin nonce — CSP3 ignoraría el inline si hubiera nonce). Guard en `tests/seo-estatico.spec.js` (falla si una página queda sin CSP o sin el beacon), además de los guards de `tests/security.spec.js` y `tests/captacion-medicion.spec.js`. Verificado en producción el 28/11/2026: 9 páginas con beacon 200 y POST 204 a `/cdn-cgi/rum`, cero violaciones de CSP.
- **Autenticación por token** en portal, confirmación de visita y encuesta (RPC `SECURITY DEFINER` con validación de token/revocación/expiración dentro de cada función).
- **Sesión cruzada por iframe**: `postMessage` con `targetOrigin` explícito y verificación de `event.origin` (además de `event.source === frame.contentWindow`).
- **Edge Functions**: `verify_jwt` según función (mapa en `deploy.yml`), chequeo de rol vía service role y rate limiting (sliding window en `rate_limit_logs`). Guard en `tests/functions-deploy.spec.js` (función excluida del CI, función llamada sin JWT fuera de `NO_VERIFY`, nombres zombie).
- **Secretos**: solo en Edge Functions (`Deno.env.get`), tokens ML cifrados con AES-256-GCM.
- **Auditoría**: `audit_log` **particionado** con cadena de integridad + `crm_envios` (traza de envíos). Nota: `audit_log` **no** tiene columna `severity` → los status van en `status`/`error_code`.
- **HIBP**: check de contraseñas filtradas en el alta de usuario (fail-open documentado).

> ✅ **Hallazgo de auditoría 2026-10-15 — RESUELTO mismo día** (migración `20261015000001_hardening_anon_execute_p1`): 12 funciones internas `SECURITY DEFINER` creadas *después* del hardening 2026-09-28 quedaban ejecutables por `anon` vía RPC. Se restringieron por invocador real (triggers/cron/edge functions), con **dos excepciones documentadas que NO se pueden revocar**: `compute_lead_score()` y `notify_new_lead()` son triggers sobre `leads`, tabla anon-writable (el formulario de contacto del landing inserta con rol anon) — anon necesita EXECUTE o se rompe el alta pública de leads. Verificado con `has_function_privilege` lista completa × 4 roles; advisor `anon_security_definer_function_executable` pasó de 25 a 15 (los restantes son las 13 RPC públicas por token + las 2 excepciones justificadas). **Baseline vigente 02/12/2026: 16** (las 13 RPC por token + las 2 excepciones + `portal_get_liquidaciones`). Regla derivada: **todo trigger nuevo sobre una tabla con INSERT anónimo requiere `GRANT EXECUTE ... TO anon`** para su función.

---

## 🖥️ Panel administrativo (15 tabs)

SPA con hash routing (`#tab-dashboard`) y sidebar en 4 categorías: **Principal**, **Gestión & CRM**, **Red & Difusión** y **Sistema**.

> **15 tabs reales** (verificados por `data-tab` en `admin.html`, 02/12/2026). El owners **no** es un tab
> propio desde el 17/10/2026 (es un **modo dentro del CRM**), pero `tab-alquileres` **sí** es un tab
> (módulo embebido por iframe same-origin).

| # | Módulo | Tab ID |
|---|---|---|
| 1 | Dashboard | `tab-dashboard` |
| 2 | Propiedades | `tab-propiedades` |
| 3 | Leads & CRM | `tab-leads` |
| 4 | Agenda de Visitas | `tab-agenda` |
| 5 | Tasaciones | `tab-tasaciones` |
| 6 | **Alquileres** (embebido) | `tab-alquileres` |
| 7 | Sitio Web (CMS) | `tab-sitio-web` |
| 8 | Portales & APIs | `tab-portales` |
| 9 | Chat Redes | `tab-chat-redes` |
| 10 | Ficha HTML | `tab-ficha-html` |
| 11 | Contenido & Redes (YouTube · Instagram · Facebook · TikTok · Consultas) | `tab-contenido` |
| 12 | Agentes & Brokers | `tab-agentes` |
| 13 | Usuarios & Permisos | `tab-usuarios` |
| 14 | Configuración | `tab-configuracion` |
| 15 | Centro de Supervisión | `tab-supervision` |

### 🧾 Tipo de cliente (`leads.tipo_cliente`)

Un solo campo en el alta: **tipo de cliente**; la **operación se deriva** de él (`TIPO_CLIENTE_OPERATION`, mismo mapa en `admin-app.js` / `admin-crm.js` / `admin-propiedades.js`).

| Valor | Etiqueta | Deriva |
|---|---|---|
| `propietario` | Propietario | `venta` |
| `comprador` | Comprador | `compra` |
| `inversor` | Inversor | `compra` |
| `inquilino` | Inquilino | `alquiler` |
| `colega` | **Colega / Corredor** | — (sin operación) |

- **`colega` (2026-11-26)**: los colegas/corredores nos ingresan un lead porque buscan una propiedad **para un cliente propio**. No es un cliente final, así que **no deriva operación** (puede buscar en venta o en alquiler): la operación del lead se conserva, no se pisa con `null`. CHECK de la DB: `20260907000005` + `20261126000001_leads_tipo_cliente_colega.sql`.
- El chip del lead muestra la etiqueta ("Colega / Corredor", color propio) y la barra de filtros del CRM tiene un **filtro por tipo de cliente** (`#crmTipoClienteFilter`, `eq('tipo_cliente')`) — el export CSV respeta el mismo filtro.
- Las sugerencias de propiedades no filtran por operación cuando el lead es `colega` **y su `operation_type` está vacía** (el match es por zona, presupuesto, tipo y ambientes).
- **El filtro de operación NO esconde a los colegas** (`operationFilter`, idéntico en `admin-crm.js` y `admin-app.js`): como no tienen operación definida, aparecen en los **tres** filtros de operación (como `operation_type IS NULL + colega`). Si no, "Tipo: Colega" + "Operación: Compra" devolvería 0 filas — y el motor de sugerencias ya los trata como "cualquier operación".
- **Matiz (decisión del dueño: la operación NO se pisa)**: si a un lead que ya tenía `operation_type` (p. ej. `compra`) el empleador lo reclasifica a `colega` desde el panel lateral, **la operación se conserva** → ese lead aparece sólo en el filtro de su operación y sus sugerencias de propiedades sí se filtran por ella. Los colegas **nuevos** (alta) nacen con `operation_type` vacía → aparecen en los tres filtros y sin filtro de operación en las sugerencias.
- **El captador público NO ofrece "colega"**: un visitante del sitio no es un corredor; el tipo lo clasifica el equipo en el CRM (`contact-submit` mantiene su lista de 4 valores y el landing sólo ofrece comprar/vender/alquilar/invertir). Si un lead público termina siendo de un colega, se reclasifica desde el panel lateral —y la operación se conserva—.
- **Estado real de los filtros (verificado por SQL sobre los 124 leads vivos el 26/11/2026)**: `Compra` 57 · `Alquiler` 29 · `Venta` **0** (no hay ningún lead clasificado como venta todavía) · 38 leads sin tipo **ni** operación (no aparecen en ningún filtro de operación: es el comportamiento pre-existente, no un bug del filtro). Un lead con tipo y operación contradictorios (`inquilino` + `compra`) aparece por la **operación**, que manda cuando está cargada.

### 🧰 Herramientas del agente (2026-11-26 — las 8 salieron de la auditoría del mismo día)

> Todas verificadas en vivo contra producción: las RPC con transacción + ROLLBACK
> (probaron la escritura real sin dejar datos) y los permisos verificados con
> `has_function_privilege` (anon ✗ · authenticated ✓ · service_role ✓).

1. **Mi bandeja** (`mi_bandeja(p_user_id)` + `get_sidebar_badge_counts`): "lo que hay que atender HOY" en un solo lugar — seguimientos vencidos, tareas vencidas, visitas próximas, leads sin agente y consultas sin tocar — con WhatsApp pre-cargado y acciones de 1 clic (marcar contactado, completar tarea, asignármelo). El badge del botón y el `total` de la RPC son el MISMO número (guard en `tests/mi-bandeja.spec.js`). Botón en el CRM: `#crmBandejaBtn`. ⚠️ **Desde el 17/12/2026 un lead = una fila**: el lead que ya tiene una gestión vencida NO se cuenta dos veces (antes estaba en "seguimientos" Y en "tareas" ⇒ la bandeja exageraba el trabajo: 24 → 14).
2. **Recordatorio real de tareas de lead** (`lead-tasks-reminder`): el campo "Recordar antes de vencer" estaba cargado en las 273 tareas y ningún cron lo leía (cosmético). Ahora una edge function (cada 15 min, patrón `owner-tasks-reminder`, `x-sync-secret`) avisa al agente y marca `lead_tasks.reminder_sent_at`. Tareas de leads cerrados/eliminados se marcan y se saltan (la bandeja es accionable). ⚠️ El cron se crea DESPUÉS del deploy del CI (el job antes de un deploy exitoso da 404 en silencio).
3. **Fusión de duplicados** (`leads_duplicados()` + `fusionar_leads()`): 48 de 124 leads vivos (39%) estaban en 38 grupos con el mismo email o teléfono. La fusión mueve timeline/tareas/propiedades/visitas vivas/encuestas y `ml_lead_id` (la clave de dedup de ML) al principal, llena campos vacíos sin pisar datos, recalcula el followup con la regla del trigger de tareas y manda el duplicado a la **papelera** con `lost_reason='duplicado'` (reversible). Tres bugs reales detectados al verificar en vivo: 42803 (ORDER BY sobre el agregado), 23505 (`uq_leads_ml_lead_id`) y 22P02 (`text[] || literal`) — cada uno con su migración de fix.
4. **Reparto automático** (`repartir_leads_sin_agente()` + cron `lead-reparto-daily` 09:05 ART): cada lead sin dueño va al agente activo con MENOS leads vivos (round-robin por carga), con traza en el timeline. Sin agentes activos → alerta de supervisión (`leads_sin_agente`) en vez de silencio. Verificado con rollback: 9 asignados, 0 huérfanos, distribución 28/14.
5. **Recordatorio 2h de visita** (`_shared/visits.ts`): la ventana 2h existía sólo en una edge function huérfana (0 llamadores) → `reminder_2h_sent_at` era 0 en las 8 visitas. Ahora `processReminders()` maneja las dos ventanas: email al cliente (24h y 2h) y, si el cliente no dejó email, **aviso al agente con el WhatsApp pre-cargado** (normalización AR igual a la del CRM). La función huérfana se eliminó del repo. **Auditoría en producción (27/11/2026, con harness runtime en Deno sobre el archivo real + base/Brevo simulados): 2 defectos más corregidos** — (a) una visita agendada para dentro de 2h recibía **dos** emails contradictorios ("tu visita de mañana" + "es en ~2 horas"): ahora la ventana 24h excluye lo que ya entra en la 2h, el texto 24h ya no afirma "mañana" y el email 2h conserva el link de confirmar/cancelar; (b) `waDigitsAr` **no era** el espejo de `normalizeArPhone` del CRM (ignoraba el marcador móvil doméstico "15" → `wa.me` a un número inexistente): ahora replica el CRM (00/54/0/9, "15", áreas 11/221/341/351 y largo válido). Verificado: `sent=4, sent2h=3, failed=0` y `wa.me/5493513965289` para "15 3513-96-5289". De paso se corrigió un **TS2345** en el runner (`RemindersResult` no es `Record<string, unknown>`): el CI sólo corría `node --check` de JS, así que los errores de tipos de las edge functions nunca se veían.
6. **Siguiente mejor acción** (`siguientesAccionesDe`): tarjeta al tope de la ficha del lead que sugiere hasta 3 acciones por prioridad (sin dueño → tarea vencida → ML sin responder → sin contacto → visita próxima → contacto viejo → sugerencias → tarea nueva) y cada botón ejecuta un flujo que ya existía (`openVisitModal`, `CrmTasks.showTaskForm`, `markLeadContacted`, asignación, WhatsApp). Behavioral de la prioridad en `tests/siguiente-accion.spec.js`.
7. **WhatsApp deja rastro**: el botón `wa.me` de la ficha era el único canal sin registro (plantilla, campaña y encuesta sí registraban). Ahora cada apertura se loguea en `lead_activities` con la propiedad vinculada — fire-and-forget: el chat se abre igual aunque falle el insert.
8. **Conversión por origen** (`conversion_por_origen(p_dias)`): RELA 69% de supervivencia vs ML 21.7% vs GVAmax 6.1% (365 días) — la señal de dónde conviene buscar, antes sólo en el digest del lunes. Overlay con toggle 7/30/90; clamp de días `GREATEST(LEAST(x,365),1)` en el orden CORRECTO (la inversa era el bug de `bh_web_metrics` que ignoraba el parámetro).

### 🧑‍🤃‍ Personas unificadas — una sola lista (Idea 1, 22/12/2026)

> Pedido del dueño sobre `docs/UNIFICAR-LEADS-PROPIETARIOS-20261214.md` (Opción A + bonus D). **Cero cambios de
> datos**: `leads` y `owners` siguen vivos donde están; esto es una capa de LECTURA + un vínculo explícito.

- **Vista `crm_personas`** (`WITH (security_invoker = true)`, migración `20261222000001`): leads + owners vivos con
  columna `tipo` (`lead`/`propietario`) y las columnas de display (nombre, teléfono, email, etapa, origen, estado
  comercial, exclusividad, agente, timestamps). `security_invoker` es obligatorio: la vista hereda las DOS reglas de
  RLS tal cual (owners SELECT acotado a super_admin/broker, leads SELECT abierto) — verificado en producción el
  22/12: como super_admin ve **172 filas** (146 leads + 26 owners), como `anon` recibe **42501**, y los contadores
  casan con las tablas base (146/146 y 26/26). Sólo SELECT por contrato (la migración `20261222000002` corrigió que
  los `ALTER DEFAULT PRIVILEGES` de Supabase habían dejado INSERT/UPDATE/DELETE a `authenticated` en la vista).
- **Tabla `persona_links`**: vínculo lead ↔ propietario con estado `propuesto` (sugerencia del sistema esperando
  confirmación) / `vinculado` (confirmado por un humano) / `descartado` (no se vuelve a proponer); UNIQUE
  (lead_id, owner_id). **Nunca hay vinculación automática silenciosa**: los 2 cruces medidos el 14/12 tienen nombres
  distintos (pueden ser familiares), así que el vínculo siempre lo confirma una persona.
- **Detección** (mismo patrón que el dedup del alta de leads): teléfono normalizado con
  `BH_CRM.normalizeArPhone` + comparación en memoria contra los propietarios visibles. Puntos: diálogo al crear un
  lead a mano en el CRM, banner de sugerencia al abrir el panel del lead ("Vincular / Descartar"), y chips cruzados
  en las dos fichas ("También es propietario / También es interesado") cuando existe un vínculo confirmado.
- **Al revés (consulta de un propietario por su propiedad)**: la ingesta pública NO se toca (un match por teléfono
  solo no puede borrar el pipeline de la persona: el lead se crea igual con su SLA/tareas); lo que hace el sistema es
  avisar en el panel del lead que la consulta es sobre una propiedad del propietario X y, al confirmar el vínculo,
  anotar la consulta en su ficha de propietario. Decisión registrada el 22/12/2026 (ver also
  [Changelog](#-changelog)).
- **Implementación (22/12/2026, pasos 2 y 3)**: modo unificado en `admin-crm.js` (`loadPersonas`/`renderPersonaList`,
  switch segmentado `#crmViewSwitch` en `admin.html`, default `personas` sin elección guardada); detector y vínculo en
  `admin-crm.js` (`_loadOwnerPhoneIndex`/`_findOwnerMatch`/`_setPersonaLink`/`suggestOwnerLinkForLead`/
  `renderPersonaBannerAsync`), enganchado en el alta manual (`admin-app.js`, sólo `wasNew`), en el panel del lead
  (banner chip/propuesta) y en el expediente del propietario (`admin-propietarios.js`, `_paintOwnerPersonaRow`).
  El harness `tests/helpers/crm-personas-harness.html` corre el `admin-crm.js` REAL con `fake-postgrest` en modo
  `mutate` (sin esa opción el fake NO aplica mutaciones: el upsert del vínculo no se persistía y el re-render fallaba
  en silencio — lección registrada en el propio harness). Guard: `tests/crm-personas-unificadas.spec.js` (12 tests).
- **Reversible**: `DROP VIEW crm_personas` + `DROP TABLE persona_links` y nada más; ningún dato de `leads`/`owners`
  se tocó en ningún paso.

### 🧬 Idea 2 (trial) — un registro madre por persona (27/12/2026, convive en paralelo con la Idea 1)

> Decisión del dueño (27/12): la Idea 2 (`docs/UNIFICAR-LEADS-PROPIETARIOS-20261214.md`, Opción B) corre como
> **trial en paralelo** para que el empleador compare contra la Idea 1 y decida cuál se queda. **La Idea 1 sigue
> siendo el default**; el trial vive en un 4° segmento del switch del CRM ("Persona única · trial"). Cada lado es
> reversible de forma independiente.

- **Esquema (migración `20261227000001`, aditiva)**: tabla `personas` (identidad madre: nombre, email, teléfono,
  whatsapp, DNI/CUIT, contacto preferido, notas y `origin_ref` como puente del backfill 1:1) + FK nullable
  `persona_id` en `leads` y `owners`. **Las 23 FK existentes no se repuntan** y los triggers/RLS de ambas ramas no
  se tocan. Vista `personas_resumen` (`WITH (security_invoker = true)`) con conteo por rol y etapas de los leads.
- **RLS conservadora**: `personas` la leen/escriben **sólo `super_admin`** (mientras el modelo no se decide, la
  identidad no se expone a brokers); `anon` sin acceso. La vista es `security_invoker` (mismo patrón obligatorio
  que la Idea 1). Verificado en producción: 175 personas (149 leads + 26 owners), todas linkeadas por `persona_id`.
- **Backfill 1:1 idempotente**: una persona por lead vivo y por propietario vivo; puede re-correrse cuando se
  quiera. Los 2 cruces medidos el 14/12 **no se fusionan solos** (regla del dueño: nunca hay vinculación
  automática silenciosa): la ficha de persona los propone vía `persona_links` y un humano confirma o descarta.
- **Ingesta (P2, migraciones `20261227000002`/`20261227000003`)**: TODO insert nuevo en `leads`/`owners` nace con su
  persona vía triggers `BEFORE INSERT` (`trg_leads_persona_assign`/`trg_owners_persona_assign` →
  `personas_resolve`, `SECURITY DEFINER` con `search_path = ''` y `anon` fuera), **sin rewirar ninguna de las 8+
  funciones de ingesta** (contact-submit, tasacion-submit, ml-webhook, RELA, La Voz, redes ×3, alta manual, alta de
  propietario): el trigger es el punto único. Regla de identidad en SQL: email exacto → DNI exacto → teléfono
  normalizado (`bh_norm_phone`, espejo verificado 12/12 de `normalizeArPhone`) **y** nombre normalizado; si nada
  casa, persona nueva. `fusionar_leads` repunta la persona del duplicado al principal (paso 8.5). El relleno
  retroactivo es conservador: solo filas con `persona_id` NULL — **no** fusiona duplicados viejos (eso sigue siendo
  manual vía `fusionar_leads`).
- **Qué NO hace**: no inventa un segundo mecanismo de vínculo de roles (vincular/desvincular reusa `_setPersonaLink`
  + `persona_links` con confirmación humana) y no escribe en `leads`/`owners` desde la UI del modo persona.
- **Identidad redonda (migración `20261227000004`)**: (G1) `personas.preferred_contact` —el contacto preferido del
  enunciado— ahora se siembra: el trigger lo pasa desde la rama (`leads.preferred_contact_method` /
  `owners.preferred_contact`), el resolve lo completa al reusar una persona vacía y un backfill llenó las 144
  existentes; (G2) `bh_norm_name` normaliza el nombre para el cruce teléfono+nombre ("María González" ≡ "Maria
  Gonzalez"; no hay `unaccent` en el proyecto: mapa `translate`); (G3) autoservicio del portal con
  `portal_update_identity` (club por token, baseline anon-SECDEF 18→**19** justificada); (G4) la ficha de persona
  muestra qué busca / presupuesto / notas / tareas del lead y las comisiones + exclusividad con fechas del owner
  + datos bancarios **enmascarados** (salvo los últimos 4; el CBU completo vive en el expediente).
- **Búsqueda global con UNA fila por persona (migración `20261228000001`)**: la vista
  `personas_resumen` expone `lead_id`/`owner_id` (el primer lead/propietario vivo de la persona) y la búsqueda
  global suma el grupo **personas** + deduplica: un hit de lead/owner cuya persona ya está en los resultados se
  omite y queda la fila de persona (icono `fa-id-card`, sub con DNI y conteo por rol) que abre la ficha unificada
  vía `BH_CRM.openPerson`. Para brokers el grupo viene vacío (RLS de personas) y los grupos de siempre siguen
  igual — cero cambios de acceso. Enlaces inversos: el panel del lead tiene "Ver persona" y el expediente del
  propietario "Ver persona unificada" (cierra el modal y abre la ficha unificada). El modo persona sacó la palabra
  "trial" del label (default del CRM sigue siendo la vista unificada de la Idea 1 hasta que el empleador decida) y
  su estado vacío explica el acceso super_admin a quien no lo tiene.
- **Etiquetado simétrico Idea 1 / Idea 2 (28/12/2026, pedido del empleador)**: el switcher del CRM muestra
  `Personas · Idea 1` (la default) y `Personas · Idea 2`; el título del módulo y el subtítulo identifican cada
  modo igual (`Personas · Idea 1 (lista unificada)` / `Personas · Idea 2 (registro madre)` + conteo) para poder
  comparar ambos modos con el mismo criterio antes de la decisión.
- **Vista sin huérfanas + la fusión absorbe la persona (migración `20261228000003`)**: `personas_resumen`
  exige al menos UNA rama viva (lead o owner no borrados) — una persona cuyo único lead/propietario pasó a la
  papelera o fue absorbido ya no aparece como "0 lead · 0 prop" en la lista ni en la búsqueda. Y
  `fusionar_leads` (paso 8.6) soft-deleta la persona que no quedó con las ramas: antes dejaba una huérfana viva
  (la primera fusión en producción habría creado una); la traza `lead_merged` guarda `persona_absorbida`
  (reversible). Medido: 0 huérfanas antes y después (176 personas con rama viva).
- **Merge manual de personas + identidad sin vacíos (migración `20261228000002`)**: (a) los `''` de
  `owners.email`/`dni_cuit` se normalizan a NULL (medido: 1 fila) y un CHECK anti-regresión lo evita (el form del
  owner ya manda `null`); el predicado del filtro/KPI es SOLO NULL y casa con el dato normalizado. (b)
  `personas_merge(p_source, p_target)` (RPC super_admin, idempotente, traza `persona_merge` reversible): une
  manualmente dos personas — cubre los casos partidas que el vínculo no resuelve (lead SIN nombre del handoff de
  WhatsApp) y corrige identidades equivocadas. UI: botón "Unir con otra persona" en la ficha con búsqueda por
  nombre/DNI/teléfono y confirmación humana.
- **KPI "Identidad incompleta" en el padrón (28/12/2026)**: 8° slot de KPIs del modo propietarios = owners activos
  a los que les falta email o DNI/CUIT, **clickeable** (filtra el padrón por `email.is.null OR dni_cuit.is.null`).
  Empuja el prerrequisito de captura desde la propia pantalla donde se trabaja el padrón.
- **Confirmar un vínculo UNIFICA las personas (migración `20261227000006`)**: antes, confirmar "es la misma
  persona" (`persona_links = vinculado`) dejaba DOS filas `personas` con el link como único puente. Ahora
  `_setPersonaLink` (status `vinculado`) llama a `personas_link_merge` (RPC `SECURITY DEFINER`, sólo
  `super_admin`/`service_role`, idempotente): repunta las ramas a la persona más vieja, soft-deleta la absorbida,
  copia los campos de identidad vacíos y traza `persona_link_merge` en `audit_log` (reversible). Un broker que
  confirme deja el link pero no une personas (owners es UPDATE super_admin-only). **Límite documentado**: un lead
  SIN nombre (handoff de WhatsApp) no puede casar por teléfono+nombre → nace persona nueva; la red es el banner de
  la Idea 1 (teléfono solo) con confirmación humana, y al confirmarse el merge une las personas.
- **Prerrequisito de captura (ya en su lugar)**: `email` y `dni_cuit` son **obligatorios** en el formulario de
  propietario (`admin.html`) y el padrón muestra el chip "IDENTIDAD INCOMPLETA" en las fichas a las que les falta
  alguno. Medido el 27/12: **0 de 26** propietarios tenían email o DNI/CUIT y **22 de 26** teléfono (los 4 restantes
  sólo se completan a mano).
- **Reversible**: `DROP VIEW personas_resumen` + `DROP COLUMN persona_id` (en ambas tablas) + `DROP TABLE personas`
  y nada más; los datos de negocio nunca se tocaron. Quitar el trial = quitar también el 4° segmento del switch.
- **Guard**: `tests/idea2-personas.spec.js`.

### 🚑 P0 + P1 del CRM (2026-11-27 — del diagnóstico de fallas del sistema)

> Un lote con 8 features. Cada una verificada en vivo contra producción (RPC con
> transacción + ROLLBACK, `has_function_privilege` y lectura del resultado real),
> no sólo con guards estáticos. Los guards nuevos: `tests/lead-espera.spec.js`
> (12), `tests/lead-batch.spec.js` (10), `tests/mi-dia.spec.js` (9).

**P0-1 — Higiene de alertas.** `crm_flag_overdue_visits()` recreada con auto-resolve de
`no_show` (la alerta de visita vencida se cerraba sola). Las 19 alertas viejas se
cerraron (soft: `resolved_at`): 14 `crm_email_broken` + 3 `sensitive_config_change`
+ 2 `visit_overdue` falsas. Quedan 6 `lead_followup_overdue` reales. El panel
distingue **nuevas** (≤24 h) de viejas con el chip `#supAlertsNewChip`.

**P0-2 — Posponer en 1 clic.** +1 día / +3 días / próxima semana sobre
`lead_tasks.due_at` y `leads.next_followup_at`, limpiando `reminder_sent_at`
(`POSPONER_OPCIONES` / `posponerLead` en `admin-crm.js`). Botones en las tareas del
timeline (`.crm-tl-task-postpone`) y en la bandeja (seguimiento + tarea).

**P0-3 — Cerrar visita en 1 clic.** `fui` / `no fui` / +1d/+3d/+1s desde la ficha del
lead y desde la Agenda (`cerrarVisitaRapido` / `reprogramarVisitaRapido`). Al
reprogramar se reinician `reminder_24h_sent_at` / `reminder_2h_sent_at` y se
incrementa `reschedule_count` (si no, el recordatorio ya enviado no volvía).

**P0-4 — Traza de envíos.** Tabla `crm_envios` (RLS, SELECT staff autenticado,
escritura `service_role`) + helper `_shared/envios.ts` instrumentando
`notify-new-lead`, `lead-tasks-reminder`, las dos ventanas de `_shared/visits.ts` y
`trigger_commission_on_close`. La alerta `crm_email_broken` se auto-resuelve cuando
el envío funciona (`crm_envios_sync_alert()`). Nueva pestaña "Envíos" en
Supervisión (`#supTabEnvios`).

**P0-5 — RELA sin fallback a sandbox.** `rela-proxy` y `_shared/rela.ts` ya no
caen a la API sandbox cuando falta `RELA_BASE_URL`: el ambiente es explícito
(host `api-zp-open.navent.com` = producción, `api-zp-sandbox-open.navent.com` =
sandbox) y el panel muestra un banner "Modo SANDBOX". Un error de producción ya
no se disfraza de sandbox.

**P1-6 — Etapa "en espera".** `lead_stage` gana `en_espera` (**no terminal**) +
`leads.stage_previo` (text). Al colgar un lead: sus `lead_tasks` pasan a
`status='en_espera'` (no vencen, no avisan, no cuentan en el backlog) y
`next_followup_at` es la **fecha de regreso**. Al reactivar vuelve a
`stage_previo` y sus tareas a `pendiente`. RPCs `lead_pasar_a_espera` /
`lead_reactivar` (SECURITY DEFINER, `search_path=''`, sin anon). El lead en espera
NO aparece en el select de etapa (se maneja con el botón dedicado + banner
"Reactivar") pero SÍ en el filtro de estados del listado. Una visita nueva lo
despierta (trigger `trg_visits_sync_lead_stage`). **Bug de badge corregido de paso**:
`lead_tasks_overdue` contaba tareas de leads cerrados (9) y borrados (4) — ahora
hace JOIN a `leads` y excluye terminal/borrado/`en_espera`.

**P1-7 — Acciones en lote.** Checkbox por fila + barra flotante (`#crmBatchBar`):
reasignar agente, cambiar etapa, mandar a "en espera" y exportar CSV (BOM +
neutralización de fórmulas `=+-@`). Las escrituras van **de a una fila** (`.eq('id')`,
NO `.in()` masivo) porque la policy `leads_update` evalúa el WITH CHECK por fila: un
solo fallo abortaría todo el lote. Los errores se reportan por conteo (nunca
tragados) y cada cambio deja traza `status_change`. La papelera no tiene selección.
Cambiar a `cerrado_perdido` en lote pide la razón **una vez** y la aplica a todos;
salir de `cerrado_perdido` limpia `lost_reason`.

**P1-8 — "Mi día" por agente.** RPC `mi_dia(p_user_id)` (SECURITY DEFINER,
`search_path=''`, authenticated + service_role): las **3 acciones más urgentes** en
orden de urgencia — visita de hoy → lead que volvió de "en espera" → seguimiento
vencido → tarea vencida → nunca contactado — con un lead no repetido entre
categorías (`v_picked`) y los **conteos por categoría aparte** ("y 4 seguimientos
más"), para que el top 3 no tape el volumen. Overlay propio en el CRM
(`#crmMiDiaBtn` → `openMiDia`) con una acción de 1 clic por ítem (ver agenda /
reactivar / marcar contactado + WhatsApp / completar tarea / abrir). Verificado en
vivo: 3 ítems ordenados, conteos coherentes y el lead colgado aparece como
"reactivar" en la posición 2. ⚠️ **Bug real encontrado por la primera llamada**:
`jsonb_array_append` NO existe en Postgres (es `||` sobre arrays jsonb) → la
migración pasó y la RPC estaba rota (42883). Como la función es plpgsql, el error
NO aparece al crearla: hay que probarla en vivo (migración de fix
`20261127000010`).

**Resumen diario de "Mi día" (28/11/2026).** Edge function `agent-daily-digest`
+ cron `agent-daily-digest` (`0 11 * * *` = 08:00 ART): un email por agente
activo con el **mismo top 3 de la RPC `mi_dia`** que abre el botón del CRM (no
se reimplementan las reglas de urgencia) y los conteos aparte. Destinatarios =
agentes `status='activo'` sin borrar, con profile activo y email (`profile.email`
→ fallback `agents.email`), respetando `notification_preferences.email=false`.
Dedupe por día en `crm_envios` (`origen='agent_daily_digest'`, estado
`'enviado'`, agente, fecha ART): un error se reintenta el mismo día, un OK no
se duplica; la traza usa `_shared/envios.ts` → un fallo abre/actualiza la
alerta `crm_email_broken`. El cron va con `x-sync-secret` (patrón
`lead-tasks-reminder`) y la función está en `NO_VERIFY` de `deploy.yml` +
`CALLED_WITHOUT_JWT` del guard. **`dry_run:true`** (con secret) calcula contra
producción SIN enviar ni escribir traza: es el camino de verificación. El cron
se creó en `dry_run` (migración `20261128000002`) y se habilitó el 28/11 con OK
del dueño mediante `cron.alter_job` (`20261128000003`): conserva el jobid y el
historial, y agrega `timeout_milliseconds := 30000` porque el default de 5 s de
pg_net ya dio timeouts de DNS en este proyecto. Verificado en producción: sin
secret → 401; con `dry_run:true` → 2 agentes, top 3 real y `crm_envios` en 0;
con el cron activo → 1 envío por agente/día y el segundo disparo omitido por
dedupe. ⚠️ `mi_dia` da alcance global a `super_admin`/`broker` y los dos agentes
activos tienen ese rol: sin más, los dos mails eran idénticos (el de Helmut).
**Corregido el 28/11**: ambas RPCs aceptan `p_solo_propio boolean DEFAULT false`
(migración `20261128000008`) y el mail las llama en `true` → cada agente ve SOLO
lo suyo (conteos verificados: Danilo 20 propio vs 34 global, Helmut 14 propio vs
34 global). El CRM sigue llamando sin el parámetro: su visión global no cambió.
**Desde el 28/11 el mail lleva además un bloque
"Agenda · próximos 3 días"**: visitas (`pendiente`/`confirmada`) y tareas
(`pendiente`/`en_progreso`, lead no terminal) calculadas por
`mi_dia_agenda(p_user_id, p_dias, p_solo_propio)` — mismo alcance que el top 3,
top 10 por familia + conteo REAL completo, ventana en ART (sólo `service_role`
la invoca: `20261128000007` revocó el EXECUTE heredado por `authenticated`). Si la RPC falla, el bloque
se degrada y el top 3 sigue llegando (ver `tests/cron-health.spec.js`).

**Operación diaria accionable (28/11/2026).** Cuatro mejoras aprobadas por el
dueño, con el mismo criterio de "no reimplementar flujos":

1. **"Mi día" en el Dashboard** (`#dashMiDiaPanel`): reutiliza la RPC `mi_dia` y
   las acciones del overlay del CRM, pero con `p_solo_propio=true` para que cada
   agente vea SOLO lo suyo (el overlay de la bandeja sigue siendo global). Se
   monta **fuera del `try` general** de `loadDashboard()` para que un fallo de
   otra query no lo oculte; "Ver bandeja completa" delega en `BH_CRM.openMiDia()`.
2. **Motivo de pérdida obligatorio**: el Dashboard dejó de ocultar los leads
   `cerrado_perdido` sin `lost_reason` (35 en producción) y muestra "Sin motivo"
   con acción directa; el panel lateral lo pide al guardar un lead ya perdido.
   Reutiliza `showLostReasonModal` + `setLostReason` del CRM; sin trigger ni
   constraint nuevos en DB.
3. **Reparto con vista previa**: `repartir_leads_sin_agente(p_dry_run boolean
   DEFAULT false)` (migración `20261128000009`) simula la carga por agente y
   devuelve `detalle` sin escribir; el botón muestra el reparto propuesto y
   recién tras confirmar ejecuta. El cron `lead-reparto-daily` (jobid 42) sigue
   llamando sin argumentos (`dry_run=false`). Verificado en producción con
   transacción + `ROLLBACK`: 1 asignado simulado, 0 escrituras persistentes.
4. **Alertas → tareas**: "Convertir en tarea" (Supervisión) crea la tarea en
   `lead_tasks` con lead/agente/vencimiento tomados de `evidence`, la marca
   `[alert:<id>]` en `description` evita duplicados y la alerta pasa a
   `assigned` con traza en `notes`. "Reconocer/Resolver" dejó de escribir
   `updated_at` (columna inexistente en `supervision_alerts`) y usa
   `acknowledged_at` / `resolved_at` / `dismissed_at` reales.

Guards: `tests/operacion-diaria.spec.js`, `tests/reparto-leads.spec.js` y
`tests/mi-dia.spec.js`. Tras la migración 09 el advisor sigue en baseline:
**anon-SECDEF 16 / `search_path_mutable` 0 / RLS sin policy 19**, con EXECUTE
de la RPC para `authenticated`/`service_role` y no para `anon`.

**Cierre operativo de la semana (28/11/2026, migraciones 10/11/12).** Tres
mejoras sobre el mismo diagnóstico en frío, verificadas en producción SÓLO con
`dry_run=true` (cero escrituras) y con 45 guards nuevos:

1. **Dueño real + escalado.** `mi_dia`/`mi_dia_agenda` filtran
   `COALESCE(t.assigned_to, l.assigned_to)` (8 tareas tenían otro agente de
   tarea que de lead). `mi_dia` agrega `vencidas` (top 10, con chip de
   `escaladas` >7d) detrás de un toggle que NO vuelve a llamar a la RPC.
   `crm_escalar_tareas_vencidas(7,true)` → 15 y `crm_alertas_a_tareas(50,true)`
   → 7 (marca `[alert:<id>]`, la misma del botón manual); el cron
   `crm-operacion-proactiva` (jobid 46, 11:30 ART) las ejecuta sin
   `current_setting` ni secretos. `mi_dia_agenda(uuid,integer,boolean)` quedó
   **solo service_role** (el digest la llama con JWT de servicio).
2. **Backfill guiado de motivos.** `crm_motivos_pendientes(p_limit)` es
   **solo lectura**: sugiere el motivo desde el último evento del timeline
   (35 leads históricos sin razón) y jamás escribe. El botón "Completar N
   históricos (guiado)" del Dashboard abre un overlay donde el agente revisa
   cada sugerencia y guarda por fila o en lote con confirmación, reutilizando
   `BH_CRM.setLostReason` (traza en `lead_activities`). Si la sugerencia no
   está en el catálogo, el `<select>` cae en "Otro" — nunca en "Presupuesto".
3. **Encuesta post-visita de circuito cerrado.** El check-out y el cierre
   rápido de visita envían **sin confirm**: la pestaña de WhatsApp se abre
   ANTES del primer `await` (misma técnica de `wa-handoff`; si el popup se
   bloquea, el link queda copiado y se avisa). `survey_pending_reminders` pasó
   a 2 recordatorios (48h/96h) y cierra a los 7 días con `finalized=true`,
   nota en el timeline y tareas de recordatorio completadas — sin inventar
   keys en `answers` (la RPC de envío valida full-set). Dry-run real: 9
   encuestas pendientes de las 10 históricas, ninguna finalizada.

El advisor sigue en baseline tras las 3 migraciones: **anon-SECDEF 16 /
`search_path_mutable` 0 / RLS sin policy 19**. Guards: `tests/cron-health.spec.js`,
`tests/mi-dia.spec.js` y `tests/operacion-diaria.spec.js`.

**Cierre de día + plantilla de primer contacto (28/11/2026, migración
`20261128000013`).** Dos mejoras más del mismo diagnóstico, también sin
reimplementar flujos:

1. **Cierre de día**: la RPC `cierre_de_dia(p_user_id, p_solo_propio)` junta
   **sólo lectura** las 4 colas que estaban repartidas en 4 pantallas (tareas
   vencidas, leads sin contacto >48 h, encuestas pendientes y leads sin
   agente), con nombre/teléfono/propiedad/precio/ficha en la misma fila. El
   overlay `#crmCierreDiaBtn` y el panel `#dashCierreDiaPanel` (propio,
   `p_solo_propio=true`) comparten el **mismo delegado** `bindMiDiaActions`
   (extendido con `ctx.render`) y las acciones existentes: `Completar`,
   `Marcar contactado`, `openVisitModal`, `sendSurveyForProperty`,
   `showLostReasonModal` + `markLeadContacted` y `Abrir`. Verificado en
   producción para el uid de Danilo: global `{16,4,4,0}` / propio
   `{9,1,2,0}`; `anon` sin EXECUTE, `authenticated`/`service_role` con él.
2. **Plantilla "Primer contacto"**: nombre + propiedad + **precio** +
   ficha. El precio usa `price_usd` + `price_currency` (`US$` / `$`), no la
   columna vieja `price`. El botón "Usar" abre `about:blank` dentro de la user
   activation y recién navega al chat (`popup.location.replace`): el
   popup-blocker ya no se come el WhatsApp por un `await` previo. La traza en
   `lead_activities` y el `markLeadContacted` (pasa a `contactado` si estaba
   `nuevo`) son **fire-and-forget**: el chat se abre igual si fallan.

Guards: `tests/cierre-de-dia.spec.js` (10, con behavioral del render y del
precio) + ajustes en `tests/wa-rastro.spec.js` y `tests/operacion-diaria.spec.js`.
El advisor no cambia (la RPC nueva ya nació con `search_path=''` y REVOKE
explícito a `PUBLIC`/`anon`/`authenticated`).

**Cierre del diagnóstico en frío: mejoras 3-6 (28/11/2026).** Cuatro mejoras
más, todas sobre flujos existentes y con las mismas firmas (sin sobrecargas):

1. **Reparto con carga real y vetos** (`20261128000014`). Sólo leads `nuevo`
   **sin actividad** en el timeline; carga = leads vivos + tareas abiertas ×2 +
   tareas de propietario. Preview real: Danilo 90 (26 leads/32 tareas) vs
   Helmut 39 (11/14); `asignados=0` porque no hay huérfanos accionables.
2. **Escalado visible** (`20261128000015`). `crm_escalar_tareas_vencidas`
   deja nota en `lead_activities` y fija `supervision_alerts.notes` con aviso
   al `super_admin` activo; el agente lo ve en el timeline del lead aunque no
   entre al Centro de Supervisión. Preview: 15 tareas.
3. **Score de encuesta en el lead** (`20261128000016`). El promedio de los 5
   sliders se escribe en la nota del timeline al autoguardar, al enviar y al
   cerrar sin respuesta; **NUNCA** en `answers` (full-set) ni en columnas nuevas.
   Preview: 9 recordatorios, token inválido rechazado.
4. **Guard anti-sobrecarga** (`tests/function-signatures.spec.js`). Allowlist
   de las 4 sobrecargas históricas auditadas en `pg_proc`; cualquier firma
   nueva, `DROP` huérfano o llamada de cron con firma ambigua falla el test.

Las 3 migraciones se verificaron primero en producción dentro de
`BEGIN … ROLLBACK` (cero escrituras: 0 alertas, 0 notas, 0 cierres) y se
**aplicaron el 28/11 con OK del dueño**. Tras aplicar: los 4 `md5` de
`pg_get_functiondef` coinciden con el repo, los permisos quedaron intactos
(`repartir` y `submit` para `authenticated`; `escalar` y `reminders` sólo
`service_role`; `anon` sin EXECUTE salvo en `submit`), las 4 sobrecargas
históricas siguen siendo las únicas y el advisor no cambia: **anon-SECDEF 16 /
`search_path_mutable` 0 / RLS sin policy 19**. Guards nuevos:
`tests/reparto-leads.spec.js`, `tests/operacion-diaria.spec.js` y
`tests/function-signatures.spec.js` (7 tests, con allowlist y detección de
llamadas de cron ambiguas verificada con una sobrecarga artificial).

**Cinco mejoras para el agente elegidas por el dueño — Capas A y B (28/11/2026).**
Sólo código del CRM (`admin.html` + `admin-crm.js`): ni RPC ni migración nueva.
Ninguna reimplementa un flujo existente.

1. **Bandeja "Siguiente acción"** (`#crmSiguienteBtn`): agrupa por lead los ítems
   de `mi_dia()` y reutiliza `siguientesAccionesDe()` / `siguientesAccionesHtml()`
   / `bindSiguientesAcciones()` de la ficha (mismo delegado, sin handlers clonados).
2. **Mini-KPIs del agente** en el panel de "Mi día": chips con tareas, escaladas,
   seguimientos y sin contacto, tomados de la MISMA respuesta de `mi_dia()`.
3. **Buscador anti-duplicados**: al buscar, si algún lead de la página está en
   `leads_duplicados()` (cache 5 min), un aviso inline abre el overlay de fusión
   existente. La RPC devuelve `{error:...}` para roles sin permiso → el aviso
   simplemente no aparece. No se fusiona nada desde el buscador.
4. **Plantillas por etapa** (`STAGE_TEMPLATE`): el selector de WhatsApp
   preselecciona la plantilla según `stage` y la marca "(según etapa)". Etapas
   terminales (`cerrado_ganado` / `cerrado_perdido`) sin sugerencia. Es sólo un
   default: el agente puede elegir otra y el botón "Usar" sigue su elección.
5. **Handoff entre agentes** (`#crmHandoffBtn`): overlay con agente de destino
   (sólo activos) + nota; mueve el lead, sus `lead_tasks` abiertas
   (`pendiente`/`en_progreso`/`en_espera`) y deja traza en `lead_activities`.
   Botón sólo para `super_admin`: la policy `leads_update` (WITH CHECK) no
   permite a un agente ceder su lead a otro. El lead se actualiza **primero** y
   con `.select('id')` (un 0 filas por RLS se detecta: no se mueve nada); un
   fallo al mover tareas se reporta en el toast y en el historial, sin deshacer
   el traspaso. Verificado contra las policies reales de producción (sólo
   lectura).

Guards: `tests/crm-agente-mejoras.spec.js` (Capa A) y
`tests/crm-agente-capa-b.spec.js` (Capa B, con behavioral del hint, la
preselección por etapa y el handoff completo contra Supabase falso). La firma
de `leads_duplicados()` y los estados de `lead_tasks` se verificaron en vivo.

**Cuatro mejoras de agente — lote del 29/11/2026.** Complementan (no
reimplementan) las cinco anteriores:

1. **P2 — vencimientos de contrato → tareas (HABILITADO 29/11/2026).**
   Edge `alquileres-contract-reminder` (verify_jwt OFF, `x-sync-secret`) lee el
   estado del módulo, deriva la clave de propietario con
   `regexp_split_to_array(cod,'[^0-9a-zA-Z]+')[1]` (la misma que `own()` del
   core) y calcula la ventana ART `0..3` meses — **incluye `d=0`**, los
   contratos que vencen este mes. Dedup por índice único parcial sobre
   `(owner_id, description)` (la descripción incluye la fecha) + traza en
   `audit_log`. El cron diario se creó en `dry_run:true` (`20261129000002`),
   se revisó el dry-run contra producción, se aplicó `20261129000003` con OK
   explícito y se ejecutó en vivo: **2 `owner_tasks`** (`5-2` y `3-0`, ambas
   con vencimiento 30/11/2026, prioridad alta y recordatorio 24 h) y 2
   auditorías `alq_contract_task`; 0 omitidas y 0 duplicados. Para `3-0` no
   había propietario en el CRM: se creó `Grimaut Patricia` (el nombre que ya
   figuraba en el módulo) tras guardar un snapshot de respaldo del estado, y
   se registró la auditoría `alq_owner_map`. `assigned_to` se deja NULL si
   `owners.agent_id` no existe (nunca se inventa un agente).
2. **P3 — alta de lead sin duplicados.** El formulario del admin normaliza
   email y teléfono (reutiliza `window.BH_CRM.normalizeArPhone`) y busca en
   leads activos y borrados. Ante coincidencia ofrece **Ir al existente /
   Crear igual** y **Recuperar / Crear nuevo** con `showConfirmDialog`: nunca
   fusiona automáticamente. El chequeo es best-effort (un error de red no
   bloquea el alta).
3. **P6 — matchmaking explicable.** `computePropertyMatches()` devuelve
   `breakdown` (`Zona +30`, `Presupuesto +30`, `Tipo +20`, `Ambientes +20`) y
   `faltan`; el panel muestra el desglose y “Sin coincidencia: …”.
4. **P9 — salud del inventario (solo lectura).** Panel en Propiedades con
   tres señales medidas: videos de tour públicos faltantes (privacidad real
   de `metrics->>'youtube_privacy'` / `content->>'privacy'`; sin dato = no
   público), coordenadas faltantes (`latitude`/`longitude`) y divergencias
   `ml_listings.ml_status` ↔ `property_ml_meta.status`. Calcula sobre TODAS las
   publicadas (sin `.limit()`), con `esc()` y sin escrituras.

Guards: `tests/mejoras-agente-20261129.spec.js` (9 tests),
`tests/alquileres-contract-reminder.spec.js` y `tests/functions-deploy.spec.js`.
El bloque P2 se desplegó con el CI y quedó HABILITADO en producción tras
revisar el dry-run y obtener OK del dueño (29/11/2026).

**Guardián de crons y secretos en runtime (28/11/2026).** El cron de retención
(jobid 36) falló 27 veces entre el 23 y el 28/11 con
`function ... is not unique` y `pg_cron` seguía reportando `1 row`: nadie lo vio. La RPC
`bh_check_cron_health(p_ventana_minutos)` (SECURITY DEFINER, `search_path=''`,
solo `service_role`) lee `cron.job_run_details`, abre **una** alerta
`cron_failed` (severidad `high`, módulo `supervision`) por `jobname` con el
`return_message` real en `evidence` — `supervision_alerts` NO tiene `metadata`
NI `updated_at` — y la auto-resuelve cuando el último run es `succeeded`.
El cron `bh-cron-health-15min` corre cada 15 min (`20261128000004`). Probado en
producción contra los 3 fallos reales del jobid 36: creó la alerta y la cerró en
la misma corrida. Además, los jobs 25 (`zernio-sync-every-2-min`) y 26
(`backup-snapshot-daily`) tenían el `x-sync-secret` **en claro** en
`cron.job.command`: `cron.alter_job` (`20261128000005`) los cambió para leerlo en
runtime de `zernio_config(key='sync_secret')`, conservando jobids/historial y
sumando `timeout_milliseconds := 30000`. El jobid 1 (`ml-sync-every-5-min`) NO
se tocó: usa `vault.decrypted_secrets(name='ml_sync_secret')`, un secret
distinto (576 corridas `succeeded` en 48 h). Las filas viejas de
`cron.job_run_details` con el literal no se borraron sin OK del dueño.

**⚠️ Fix del guardián de crons: la auto-resolución miraba la corrida EN VUELO
(09/12/2026, migración `20261209000004`).** Al verificar el blindaje de captación
aparecieron 2 alertas `cron_failed` **abiertas desde el 04/12** para jobs que
encadenan `succeeded`: `ml-sync-every-5-min` (`*/5`) y `zernio-sync-every-2-min`
(`*/2`). La causa raíz era el `ORDER BY` del auto-resolve:

```sql
SELECT r.status INTO v_ultimo
  FROM cron.job_run_details r
 WHERE r.jobid = v_jobid
 ORDER BY r.start_time DESC   -- ⚠️ NULLS FIRST por defecto en DESC
 LIMIT 1;
```

La fila de una corrida **en vuelo** tiene `start_time = NULL` y `status =
'connecting'`, y en Postgres `DESC` pone los NULLs **primero** ⇒ esa fila ganaba
siempre el `LIMIT 1` ⇒ el guardián veía `connecting` (nunca `succeeded`) ⇒ la
alerta jamás se cerraba. Con un job cada 5 minutos, la probabilidad de que haya
una corrida en vuelo cuando corre el guardián (cada 15 min) es altísima ⇒ las
alertas de los jobs rápidos quedaban **pegadas para siempre**. El fix (1 línea)
es `ORDER BY r.start_time DESC NULLS LAST` + el filtro `r.start_time IS NOT NULL`
⇒ manda la última corrida **completa**. Verificado en producción: `2` alertas
resueltas al aplicar la migración y **0** alertas `cron_failed` abiertas. Por qué
importa: **una alarma que nunca se cierra enseña a ignorar las alarmas** — es
justo el motivo por el que la alarma de captación de 48 h terminó ignorada (y por
lo que ahora hay reconciliación y no sólo silencio). Guard:
`tests/cron-health.spec.js` (falla si la última definición de
`bh_check_cron_health` vuelve al `ORDER BY` sin `NULLS LAST`).

**Fix de FK en `crm-operacion-proactiva` (29/11/2026, migración
`20261129000004`).** El jobid 46 falló el 28/11 a las 14:30 UTC con
`supervision_alerts_assigned_to_fkey`: `supervision_alerts.assigned_to` apunta a
`auth.users.id`, pero `crm_alertas_a_tareas()` escribía un `agents.id` — la
conversión de alertas en tareas no producía ninguna tarea y abrió la alerta
`cron_failed` `058d1dc4…`. La migración mapea `agents.profile_id` antes de
escribir (fallback al `super_admin` activo) y corrige el join del nombre de
agente en `crm_escalar_tareas_vencidas()`; `lead_tasks.assigned_to` sigue siendo
`agents.id` (ese INSERT nunca estuvo roto). Misma firma, sin sobrecargas, mismos
permisos (`service_role` sí, `anon`/`authenticated` no). Verificado en producción:
dry-run `5` escaladas / `13` convertidas (idéntico al baseline), las 13 alertas
mapean a un `profile_id` válido, y un `BEGIN … ROLLBACK` con las dos RPCs reales
escribió 11 + 13 + 13 filas **dentro** de la transacción con 0 filas
persistentes al terminar (0 tareas `[alert:…]`, 0 escaladas, 13 alertas abiertas
sin cambios). **Corrida real verificada el 29/11 a las 14:30 UTC** (runid 138466):
`succeeded`, sin rastro del error de FK; 13 tareas `[alert:…]` creadas, 13 alertas
`lead_followup_overdue` en `assigned`, 0 en `open`, y la alerta `cron_failed`
`058d1dc4…` **`resolved`** a las 14:30:00.577 UTC. La misma corrida creó **11**
alertas `task_overdue_escalated` (el dry-run previo había contado 5 con otro
snapshot — 15 tareas siguen vencidas ahora; las 11 son tareas distintas, todas
con `assigned_to` válido y `evidence.dias=7`). Es una diferencia de expectativa,
no una regresión del fix: no se tocó ninguna fila. Guard: `tests/crm-alertas-tareas-fk.spec.js`
(5 tests) + normalización de EOL en `tests/alquileres-contract-reminder.spec.js`
(el guard buscaba `\n` y el archivo se descarga con CRLF en Windows: fallaba
por el salto de línea, no por la edge function).

**Triaje de los eventos ML fallidos (29/11/2026, sólo lectura).** Los **233**
eventos `status='failed'` de los últimos 30 días no son un problema abierto:
todos son `topic='items'` con el mismo error transitorio
`ml_enqueue: canceling statement due to statement timeout`, concentrado entre
el 14 y el 16/11. Los items envueltos (máx. 32 fallos en `MLA2130893777`)
están hoy `active` en `property_ml_meta` y en `ml_listings`, con
`last_sync_status='success'` y sincronías del 29/11; la cola operativa tiene
14 jobs `pending`/`processing` (sano <20) y 20.106 `success` en 30 días.
**No se borró ni se re-inyectó nada**: purgar eventos con copia requiere OK
explícito y acá no hay dato perdido (el eco posterior ya reconcilió cada
item). Los 18 eventos `vis_leads` del período están `processed` → las
consultas de inmuebles sí entraron al CRM.

**Retención de `supervision_baselines` — aplicada y habilitada con OK del dueño (29/11/2026).**
El advisor de performance no mostró regresiones por el fix del cron, pero la
auditoría de crecimiento encontró `supervision_baselines` en **266.245 filas /
101 MB**, con ~2.800 filas nuevas por día (`calculate_supervision_baselines()`
usa `baseline_start` móvil, así que el `ON CONFLICT` nunca reutiliza filas; la
detección de anomalías sólo lee la última). La migración
`20261129000005_baselines_retention_fk_indexes.sql` está en el repo con: (1)
los 4 índices de FK que aún marcaba el advisor (`crm_envios.agente_id`,
`visita_id`, `tarea_id` y `alquileres_portal_liquidaciones.published_by`); (2)
tabla espejo `supervision_baselines_archive` (RLS ON sin policies → el club
"service_role" pasa de 19 a 20 cuando se aplique); (3) RPC
`bh_archive_supervision_baselines(p_keep_days=30, p_max_batches=20,
p_batch_size=5000, p_dry_run=true)` — el default es dry-run para que una
llamada manual no borre nada; el cron pasa `p_dry_run => false` de forma
explícita — y que **copia antes de borrar** con
`FOR UPDATE SKIP LOCKED` y conserva las baselines referenciadas por
`supervision_anomalies` (5.386 filas viejas con traza forense); (4) cron
`bh-baselines-archive-daily` (`15 4 * * *`). Dry-run equivalente por SQL:
**182.053 candidatas** a archivar, **5.386 referenciadas conservadas**.
Guard: `tests/baselines-retention.spec.js` (7 tests). **Aplicada en producción
con OK explícito del dueño**: los 5 índices creados, la tabla espejo quedó con
RLS ON sin policies (sólo `service_role`), la RPC es `SECURITY DEFINER` con
`search_path=""` y sin EXECUTE para `anon`/`authenticated`, y el cron quedó
activo como **jobid 49** (`15 4 * * *`). La llamada de prueba sin argumentos
devolvió `dry_run:true`, 182.053 candidatas y 5.386 referenciadas conservadas,
sin borrar nada. Advisors post-migración: `rls_enabled_no_policy` 20 (el club
esperado +1), `anon_security_definer_function_executable` 16 (sin cambios),
`search_path_mutable` 0 y **`unindexed_foreign_keys` 0** (antes 4). El primer
archivado real lo hace el cron del 30/11 a las 01:15 ART.

**Correcciones de datos autorizadas (27/11/2026).** `agents.email` de Facundo
corregido a `hfacundo45@gmail.com`. El reparto automático ya no tenía huérfanos
accionables (los 5 leads vivos sin dueño están en `cerrado_perdido` = terminal).
Las **117 notificaciones ML** que quedaron en `status='received'` (23/10 → 25/11,
11 publicaciones distintas) se re-inyectaron al webhook → las 117 pasaron a
`processed`, 0 fallos nuevos y la cola NO se infló (14 pending: el dedup de
`ml_enqueue` colapsa las 117 notificaciones en un job por propiedad).

**⚠️ Verificación repo↔prod (herramienta nueva del ciclo).** Para no dejar
divergencia entre el repo y producción (la clase de bug más cara del
proyecto), se aplicó el SQL de las migraciones dentro de una transacción y se
comparó `pg_get_functiondef` antes/después (hash MD5 por función). Apareció
**1 diferencia real**: `lead_reactivar` insertaba la traza con *"se reaktivaron
sus tareas"* (con "k"). Corregida con `20261127000011_lead_reactivar_texto.sql`
y verificada en vivo. **Estado final: las 13 funciones de la etapa dan hash
idéntico entre repo y producción, y los 19 triggers de `leads`/`visits`/
`lead_activities`/`lead_tasks`/`crm_envios` coinciden (0 cambios).**

### API global `window.adminApp`
Expone los handlers al HTML (39 métodos):

- **Entidades:** `edit*` / `delete*` para propiedades, leads, propietarios, visitas y agentes.
- **Propietarios:** `exportOwnersCSV`, `exportOwnersPDF`, `generateOwnerPortalLink`, `deleteOwnerDoc`, `deleteTimelineEntry`.
- **Visitas:** `openVisitModal`, `checkinVisit`, `checkoutVisit`, `exportVisitsCSV`, `exportVisitsICS`.
- **Comisiones:** `markCommissionPaid`, `markLiquidationPaid`, `deletePayment`, `viewCommissionLiquidation`, `viewLiquidationPDF`.
- **Portales/ML:** `mlConnect`, `mlDisconnect`, `mlSaveCredentials`, `mlPublishProperty`, `mlRemoveProperty`, `mlUpdateProperty`, `mlToggleConfig`, `mlImportFromML`, `togglePortal`, `openPortalConfig`.
- **Chat:** `openChatConversation`.
- **Supervisión:** `loadSupervision`, `loadAnomaliesTable`.

### Navegación y estado

- Tabs con hash routing y persistencia en `localStorage`.
- Búsqueda global `Ctrl+K` con resaltado.
- Panel de notificaciones, badges en tabs y contador en favicon.
- Badges del sidebar en vivo vía RPC `get_sidebar_badge_counts`.

### 🧩 Módulo Propiedades

CRUD de propiedades, publicación, papelera y **descarga de todas las fotos en un ZIP** (pedido del
empleador, 2026-10-31).

**Auditoría completa del módulo (19/12/2026, solo lectura → fixes P1-P6):** form↔Zod↔DB 100%
consistentes (`price_ars` se parsea pero **se elimina antes del DB** — el precio ARS viaja en
`price_usd`+`price_currency`; el único campo no-columna es `image_files`, lo descarta zod), XSS limpio
(todo string escapado; texto externo de ML viaja por `data-*` + delegación), 24 catches sin silenciosos
y `FileList` copiado con `Array.from` antes de awaits. Fixes aplicados: **(P1)** la FK
`tasaciones→properties` pasó a `ON DELETE SET NULL` (migración `20261219000002`) — antes el borrado
definitivo (`destroyProperty`, solo super_admin, doble confirmación) FALLABA con error crudo de
Postgres si había tasaciones vinculadas; ahora tasaciones y leads **sobreviven** "sin vincular"
(mismo criterio que comisiones) y el diálogo lo informa. **(P2)** `computeLeadScore` eliminado — código
muerto con labels de etapa que no existen en el enum `lead_stage` (NO re-agregar: el scoring real vive
en el trigger de la DB y en el CRM). **(P3)** los catches de cargar/eliminar/restaurar/eliminar
definitivamente/duplicar ahora loguean (`logError`), no sólo toast. **(P4)** `propBulkAction` se niega
en la papelera (la barra bulk ya se ocultaba). **(P5)** el botón destruir ya no promete "borra fotos"
(las fotos de Cloudinary quedan — borrarlas exigiría una Edge Function firmada; limitación
documentada en el código). **(P6)** `loadPropertyDocs`/`loadPropertyNotes`/`flushPendingPropertyNotes`
viven en `admin-propietarios.js` (razón histórica) y se llaman con guard `typeof window.*`: si ese
módulo falla, el modal degrada en vez de reventar. Guards: `tests/propiedades-crud.spec.js` (describe
"fixes auditoría 2026-12-19 (P1-P6)").

**Descarga de fotos (ZIP):** botón de ícono ZIP en la fila de cada propiedad **que tenga fotos**
(também en la vista Papelera). El ZIP se arma **en el navegador**: sin Edge Function, sin librerías
externas y sin gastar egress de Supabase.

| Pieza | Rol |
|---|---|
| `assets/js/zip.js` (`window.BHZip`) | Generador de ZIP en **modo STORE** (JPEG/PNG ya son formatos comprimidos) con CRC32 propio, bit 11 (UTF-8) para los acentos y `sanitizeFilename` (caracteres inválidos de Windows + nombres reservados `CON`/`NUL`…) |
| `assets/js/admin-propiedades.js` | `_propZipMap` (id → fotos + metadatos, armado en `loadProperties` **sin query extra**), botón `data-prop-act="download-zip"` y handler `downloadPropertyZip()` |
| `admin.html` | `connect-src` += `https://res.cloudinary.com` (sin eso el `fetch` al panel queda bloqueado por la CSP) + `<script src="assets/js/zip.js">` |

**Formato:** las fotos se piden a Cloudinary con `f_jpg,q_auto` → **JPG real** (~880 KB c/u, el mismo
peso que el WebP que ya usa el panel pero universal para portales, WhatsApp e impresión). La
transformación se aplica sobre la URL guardada: `f_auto` → `f_jpg`; en las **13 URLs** que Cloudinary
guardó sin transformaciones (empiezan con la versión `v…`) se inserta `f_jpg,q_auto` antes de la
versión. Son las dos formas que existen en `properties.image_urls` (las 555 URLs son 100 % Cloudinary).

**Estructura del ZIP:** `DA-P0026 - Terreno 787 m² a 2 Cuadras del Lago.zip` → dentro, una carpeta con
ese mismo nombre con `01-foto.jpg`… (en el orden de `properties.image_urls`, portada primero) y
`_ficha.txt` (código, título, ubicación, estado, precio y cantidad de fotos).

**Robustez:** concurrencia 4 al bajar las fotos; si una falla, el ZIP sale con el resto y el panel
avisa cuántas no bajaron; si fallan todas, no se genera un ZIP vacío. Es **100 % lectura**: no escribe
en `properties` ni dispara triggers.

**Tests:** `tests/propiedades-zip.spec.js` (13) — CRC32 contra vectores known-answer, ZIP validado con
un **parser independiente** (lee EOCD + directorio central y recalcula el CRC bit a bit),
`sanitizeFilename`/`toJpgUrl` con las dos formas de URL de Cloudinary, descarga real en browser con la
**misma CSP que `admin.html`** (con fotos reales de Cloudinary) y el **módulo real**
`admin-propiedades.js` corriendo contra un cliente Supabase falso
(`tests/helpers/propiedades-zip-harness.html`).

### 🧩 Módulo Sitio Web (CMS)

11 sub-tabs (Hero, Catálogo, Servicios, Equipo, Stats, Proceso, Contacto, Formulario, Navbar, Footer, SEO). Guarda en `site_content` (12 filas, una por sección) y `app_settings`/`zernio_config`; el landing re-renderiza con `applySectionContent()` y caché invalidable (`invalidateCmsCache`, `getCachedCMS`).

**Auditoría del CMS (28/12/2026)** — el módulo no tenía NI UN test; la pasada encontró y corrigió:

- **Globales rotas**: `ml_connected`/`ml_configured` (viven dentro del IIFE de `admin-portales.js`) y `currentUser`/`currentProfile` (no existen en `window`; el global documentado es `window._bhCurrentProfile`) se leían "naked" → ReferenceError que el catch de `loadConfig` tragaba como "Error al cargar configuración": los chips de estado, la sesión y el banner de completitud **nunca se renderizaban**. Fuentes seguras: `window.__BH.mlStatus()` (puente nuevo en `admin-portales.js`) y `cmsSession()`.
- **Listas anidadas**: vaciar una lista no se podía guardar (`!items.length` la saltaba: los items viejos quedaban en el sitio para siempre) y se reescribían en CADA guardado aunque no se hubieran tocado. Ahora: dirty por contenedor (solo se guardan las listas tocadas; vaciarlas sí persiste).
- **Reinicio global**: borraba LOS 12 registros de `site_content` y dejaba la tabla vacía hasta un guardado manual (sitio público sin contenido en el ínterin). Ahora: acotado a las 5 secciones con defaults (Hero, Servicios, Equipo, Stats, Proceso) con re-siembra inmediata; contacto/footer/navbar/formulario/SEO/catálogo NO se tocan.
- **Validación**: `urlFields` validaba `hero_video_url` pero el data-key real es `hero_video` (ese campo nunca se validaba); al fallar la validación, el primer campo inválido recibe focus + anillo rojo (antes el error solo vivía en un toast).
- **Configuración**: un formulario vacío ya no crea filas de sección vacías (una fila de contacto llena de `''` dejaría el sitio público sin datos de contacto).
- Código muerto y glifos rotos fuera: `cmsPopulateNested` duplicada, `? CMS reiniciado`, `Cloudinary ?`, `? Ingresá…`.
- **Gate de rol**: la pestaña del CMS era visible para TODOS los roles pero la escritura es **solo `super_admin`** (RLS de `site_content` y `app_settings` exigen `role='super_admin'`, verificado contra `pg_policies` el 28/12/2026) → brokers/agents veían fields editables que daban 403 al guardar. Ahora `tab-sitio-web` se oculta y se redirige al dashboard para no-super_admin, mismo patrón que `tab-usuarios`/`tab-supervision` (`applyRoleVisibility` + `navigateTo` en `admin-app.js`).
- **Guard**: `tests/cms.spec.js` (8 tests estáticos: sin referencias naked, puente `mlStatus`, dirty por contenedor, reset acotado, data-keys reales, glifos, definición única, gate de rol y markup del CMS en `admin.html`).

### 🧩 Módulo Ficha HTML

**Pipeline de fichas públicas (canónico):** `scripts/generate-ficha.mjs` genera `fichas/<code>.html` estáticas (template v3 dark: JSON-LD, OG, mapa, broker, relacionadas, lightbox, botón PDF, analytics) + `sitemap.xml` + **`propiedades.html`** (hub estático), y **reconcilia huérfanas**: al despublicar una propiedad su ficha se borra en la siguiente corrida. Corre por CI (`ficha-generate.yml`: cada 30 min + `repository_dispatch`), se commitea a `main` y Cloudflare Pages las sirve en `bienenhaus.com.ar/fichas/<code>.html`. Guard de seguridad: si la consulta devuelve 0 propiedades publicadas, aborta sin escribir ni borrar. Cada ficha lleva CSP propia.

**Hub estático `/propiedades.html`** (Fase 3 SEO, 19/11/2026): HTML real con un `<a href="/fichas/CODE.html">` por propiedad publicada, agrupadas por zona (cada zona es una sección con id + ancla → funciona como landing por zona). Existe porque la home arma el catálogo **por JS**: en su HTML inicial no había **ni un link** a las 27 fichas, así que un crawler que no ejecuta JS no descubría nada y las fichas quedaban huérfanas para el link juice interno. Se regenera en la misma corrida que las fichas (nunca queda viejo) y el workflow lo stagea junto a ellas.

**Rediseño e identidad con la landing (23/12/2026):** el hub y `/canal.html` comparten la identidad visual de la landing y su **navbar exacto**: 6 ítems (Propiedades, Videos, Servicios, Equipo, Proceso, Contacto), WhatsApp canónico, `#mobileToggle` + `#mobileMenu` > `.mobile-nav-items`, links de sección a `/#...` y ítem activo según la página (Propiedades en el hub, Videos en el canal). El cierre de la landing pública retiró `tasacion.html` de todos los enlaces públicos y del `sitemap.xml`: el hub no menciona "Tasación". El navbar del hub vive en `buildIndexHtml()` (generador) y el del canal en `canal.html` + `assets/js/pages/canal-page.js` (`initNav()`). Guards: `tests/seo-estatico.spec.js` (hub + sitemap) y `tests/canal-publico.spec.js` (canal + menú móvil). `propiedades.html` y `sitemap.xml` se regeneran sólo por CI (`gh workflow run "Generar fichas de propiedades" --ref main`); nunca se editan a mano.

La misma corrida genera los **índices del módulo Contenido** que el workflow stagea junto a las
fichas: `assets/data/property-videos.json` (tours en video por `property_code` → badge "Tour" del
catálogo) y `assets/data/canal-videos.json` (vídeos del canal público). Si se agrega otro archivo
generado, hay que sumarlo al `git add` de `ficha-generate.yml` o nunca llega a producción.

> `ficha-publish` (Edge Function → Supabase Storage) quedó **deprecado como stub 410** (2026-10-11): duplicaba la generación con un template inferior que ningún consumidor usaba y divergía del canónico. El redirector legado `/ficha?code=X` sigue apuntando a la ficha estática.

**Compartir:** en la tab Propiedades, cada propiedad publicada tiene "Ver ficha pública" y "Compartir por WhatsApp" — el link se arma con `?de=<agente>&tel=<tel>` del usuario logueado, y la ficha muestra ese contacto con su WhatsApp como CTA.

**Generador manual (tab Ficha HTML):** layout de dos columnas (formulario + preview 1:1, responsive 1200/1024/680px), autocompletado desde el CRM (debounce 250 ms), drag & drop de fotos y tres exportaciones: `navigator.share`, `window.print` (PDF) y HTML autocontenido descargable. Para fichas ad-hoc de propiedades no publicadas.

### 🧩 Módulo Contenido & Redes (YouTube · Instagram · Facebook · TikTok · Consultas)

> Estado real verificado el **02/12/2026**. Las 4 plataformas tienen **backend + UI** en el panel; lo que
> falta para cada una es **conectar la cuenta desde el dueño** (app de Meta / TikTok + credenciales).
> Las consultas (comentarios) tienen su propia bandeja dentro del mismo tab.

Publicación y gestión de videos de YouTube **sin pasar por Cloudinary**: los bytes del video van del
navegador directo a Google (subida resumable por chunks, con cancelación y reanudación) y la
miniatura viaja en base64 al server (≤ 2 MB).

**Arquitectura:** el orquestador `assets/js/admin-contenido.js` (UI) consume módulos compartidos
cargados antes que él, todos bajo `window.BH_YT`:

| Módulo | Archivo | Qué aporta |
|---|---|---|
| `core` | `assets/js/yt-core.js` | API con timeout/reintentos, estado, bus de eventos, storage, ajustes remotos (`app_settings`) y auditoría |
| `publish` | `assets/js/yt-publish.js` | Pre-flight (chequeos antes de gastar 1600 unidades), subida resumable, cola, sesión de reanudación, dry-run y borrador |
| `seo-tools` | `assets/js/yt-seo-tools.js` | Validación de límites reales de YouTube, canibalización, presets y frases |
| `seo-score` | `assets/js/yt-seo-score.js` | Score SEO de 12 checks (estilo vidIQ) con delta contra el publicado |
| `comments` | `assets/js/yt-comments.js` | Bandeja de comentarios del canal, respuestas, like, moderación y lead desde un comentario |
| `analytics` | `assets/js/yt-analytics.js` | 6 reportes de YouTube Analytics (resumen, evolución, top, retención, tráfico, demografía) con caché de 5 min |
| `ops` | `assets/js/yt-ops.js` | Semáforo de salud del canal, publicaciones fallidas y historial de acciones (`audit_log`) |
| `integrations` | `assets/js/yt-integrations.js` | Ficha del video, compartir por WhatsApp, republicar y payload de publicación desde una propiedad |

**Edge Functions del módulo (10):**

| Función | `verify_jwt` | Qué hace |
|---|---|---|
| `social-auth-youtube` | **OFF** | OAuth de Google (popup + `postMessage`). El callback vuelve por redirect **sin JWT** → no puede llevar `verify_jwt` ON; se protege con `state` firmado (HMAC) + `requireAdmin` en el `start` |
| `social-auth-instagram` | **OFF** | OAuth de Meta para Instagram (mismo patrón: `state` firmado + `requireAdmin`) |
| `social-auth-facebook` | **OFF** | OAuth de Meta para **Páginas de Facebook** (misma app de Meta que Instagram) |
| `social-auth-tiktok` | **OFF** | OAuth de TikTok (Login Kit + Content Posting API) |
| `social-webhook-meta` | **OFF** | Webhook de Meta (FB + IG): verificación GET + POST firmado con `X-Hub-Signature-256` (HMAC timing-safe) |
| `social-youtube-studio` | ON | Backend del Studio (acciones abajo) |
| `social-publish-youtube` | ON | Sesión de subida resumable: `init` → `complete` / `fail`, más `dry_run` (simulación) |
| `social-youtube-comments` | ON | Bandeja del canal: `comments_list`, `comments_inbox`, `comment_reply`, `comment_heart`, `comment_moderate`, `comment_lead` |
| `social-comments` | ON | **Bandeja de Consultas** (FB/IG/YT): `list`, `reply`, `moderate`, `sync`, `create_lead`, `webhook_info`, `subscribe` |
| `social-instagram` | ON | Publicación y administración en Instagram (`profile`, `media`, `upload_temp`, `create`, `status`, `publish`, `media_info`, `delete`, `cleanup_temp`) |
| `social-facebook` | ON | Publicación en **Páginas** de Facebook: `profile`, `upload_temp`, `create`, `status`, `media_info`, `delete`, `cleanup_temp` |
| `social-tiktok` | ON | Publicación en TikTok: `profile`, `upload_temp`, `create`, `status`, `cleanup_temp` (TikTok **no** tiene endpoint de borrado) |

> ⚠️ **El `verify_jwt` de cada Edge Function lo decide `.github/workflows/deploy.yml`** (listas `NO_VERIFY` y `EXCLUDED_FUNCTIONS`), no el código: las dos de OAuth están en `NO_VERIFY` **a propósito** (el callback externo no puede mandar un JWT del panel). El resto se auto-protege con `requireAdmin` + rate limit.

**Actions del Studio** (`social-youtube-studio`, todas vía `body.action`): `channel`, `videos`,
`video_update`, `video_delete`, `video_promote`, `thumbnail`, `playlists`, `playlist_create`,
`playlist_item_add`, `playlist_item_remove`, `video_categories`, `snapshot`, `analytics`,
`analytics_report`, `videos_sync_public`, `reconcile_upload`, `platforms_config`,
`settings_get`, `settings_set` y `audit_log`.

- `platforms_config`: qué redes tienen app OAuth configurada (`app_settings.social_<plataforma>`) →
  la tarjeta distingue **"Sin configurar"** (no hay app) de **"Sin conectar"** (hay app, falta autorizar).
- `video_promote`: promueve un video a público → escribe `metrics.youtube_privacy` (la visibilidad real).
- `audit_log`: única vía de auditoría desde el panel (ver abajo).

> **Reparación de subidas "fantasma" (incidente Shorts 27/10/2026):** los bytes llegaron a Google
> pero la llamada `complete` no registró el `video_id`; el post quedó `publishing`, el zombie sweep lo
> marcó `failed` y cada reintento volvió a subir el archivo (3 shorts idénticos en el canal, CRM
> mintiendo "falló"). `reconcile_upload` (solo `requireAdmin` + JWT) busca el video por **título
> normalizado + fecha (±30 min)** y vincula la fila existente: **nunca re-subimos**. El emparejamiento
> es 1:1 por ambos lados y globalmente cercano (los 3 shorts tienen el MISMO título), excluye videos
> ya vinculados y conserva las `metrics` del huérfano. Se llama antes de marcar fallo, antes de
> reintentar, desde el botón manual del historial y en `videos_sync_public` (antes insertaba filas
> nuevas → duplicados también en el CRM). La sesión resumable de chunks pasó de `sessionStorage` a
> `localStorage` con **TTL 6 días** y guarda el byte exacto en `finally`, para sobrevivir al cierre de
> pestaña sin re-subir desde cero. Guard behavioral: `tests/yt-reconcile.spec.js` (10 tests).
> **Las 4 filas reales ya fallidas NO se tocan sin backup + OK explícito del dueño**; tampoco se
> borran los duplicados de YouTube sin su autorización.

**OAuth (app y credenciales):** las credenciales se leen de `app_settings` con la clave
`social_<plataforma>` (`{client_id, client_secret}`) y, si no están, del fallback
`SOCIAL_<PLATAFORMA>_CLIENT_ID` / `SOCIAL_<PLATAFORMA>_CLIENT_SECRET` (`_shared/social.ts`).

- **YouTube**: redirect URI exacta `${SUPABASE_URL}/functions/v1/social-auth-youtube`; scopes
  `youtube.upload`, `youtube.readonly`, `youtube.force-ssl` (editar/borrar) y `yt-analytics.readonly`
  (métricas). Pide `access_type=offline` + `prompt=consent` para renovar el refresh token.
  ⚠️ La app de Google debe estar **en modo Producción con el consentimiento externo publicado**: en
  modo "Pruebas" el refresh token muere a los 7 días y el canal hay que reconectarlo.
- **Instagram**: requiere cuenta IG **Business/Creator** (las personales no funcionan) vinculada a una
  página de Facebook (Meta Business Suite) y una app con el producto "Instagram Graph API"; scopes
  `instagram_basic`, `instagram_content_publish`, `pages_show_list`. En modo Development funciona solo
  para los administradores de la app (sin review de Meta).

**Instagram (UI completa desde el 11/11/2026):** `social-instagram` expone `profile`, `media`,
`upload_temp`, `create`, `status`, `publish`, `media_info`, `delete` y `cleanup_temp`. La Graph API de IG
exige una **URL pública** de la que Meta descargue el archivo, así que las subidas desde PC van a un bucket
temporal de Supabase Storage (`social-temp`) que se borra en `cleanup_temp`; las fotos de propiedades
reusan las URLs de Cloudinary que ya existen (no son contenido nuevo). El contenido termina viviendo
**únicamente en Instagram** (Cloudinary no interviene, igual que en YouTube).

**Facebook v3 (implementado el 11/11/2026 — falta conectar la página):** publica en **PÁGINAS**, no
perfiles. El OAuth (`social-auth-facebook`) conecta **todas** las páginas que el admin administra (una fila
por página en `social_accounts`, UNIQUE `platform`+`external_id`; desconectar las sobrantes desde Cuentas).
El **page token** derivado de un user token largo no vence → `token_expires_at` a +10 años y **sin refresh**.
La **FOTO es sincrónica** (`POST /{page-id}/photos` con `url` + `caption` + `published:true` → devuelve
`post_id` directo); el **VIDEO** lo sube el server con multipart directo a `/{page-id}/videos` (descarga los
bytes de la URL temporal/Cloudinary → doble guard de tamaño: `content-length` antes de buffer + `blob.size`
después). Poll `status` con parser tolerante (`status_code` / `value`; busca el error en uploading/processing/
publishing porque el objeto cambia de forma entre versiones de la API). `media_info` pide `permalink_url,link,message`
(el POSTS devuelve `permalink_url`, las FOTOS `link` → fallback `permalink_url || link`). Errores de Graph
en claro con `friendlyGraphError`; **code 190** = token muerto → "desconectá y volvé a conectar la página".

**TikTok v4 (implementado el 11/11/2026 — falta la app):** **no** tiene endpoint de borrado (el post se
borra desde la app de TikTok). La **FOTO sólo viaja por `PULL_FROM_URL`** (limitación de la API: TikTok
descarga la URL → requiere **dominio verificado** en la app; Cloudinary no es verificable → opciones A/B/C
en la guía). El **VIDEO va por `FILE_UPLOAD` en 1 chunk** (≤50 MB permitido; el server baja los bytes de la
URL temporal/Cloudinary y los sube con PUT directo al `upload_url` firmado). Access token 2 h + **refresh
token rotativo** (cada refresh invalida el anterior al instante → `refreshOAuthToken` lo persiste dentro
del CAS y re-lee la fila si otra instancia refrescó primero). El poll usa `status/fetch`
(`PUBLISH_COMPLETE` → FINISHED / `FAILED` → ERROR). El `post_id` público sólo llega si el post es
**público** y pasó moderación (el campo trae typo REAL: `publicaly_available_post_id` — **no "corregirlo"**).
Un post privado (app sin auditar) no trae `post_id` → se saltea el permalink sin romper la publicación.
Scope: `user.info.basic,video.publish`; `client_key` es el `client_id` (TikTok lo llama distinto).
Friendly errors con la acción concreta (`friendlyTikTokError`).

> **Estado de las 4 plataformas (02/12/2026):**
>
> | Plataforma | Backend | UI | Falta |
> |---|---|---|---|
> | YouTube | ✅ | ✅ Studio completo | — (canal real conectado y verificado) |
> | Instagram | ✅ | ✅ `#igCreatePanel` | **Conectar la cuenta** (app de Meta + cuenta Business/Creator) |
> | Facebook | ✅ | ✅ `#fbCreatePanel` | **Conectar la página** (misma app de Meta) |
> | TikTok | ✅ | ✅ `#ttCreatePanel` | **Crear la app** + conectar la cuenta |
>
> Guías paso a paso: `docs/integrations/CONECTAR_INSTAGRAM_FACEBOOK.md` y `docs/integrations/CONECTAR_TIKTOK.md`.
>
> **⚠️ Cap de video PC = 50 MB (memoria de la Edge Function, NO el límite de la API):** el archivo viaja
> base64 en el body (~1,33×) y el decode pico usa ~2,5× el binario → con el límite de **256 MB por request**
> un video de 100 MB revienta la función antes de decodificar. Cap 50 MB en FB/IG/TikTok. Además el wall
> clock del plan gratuito es **150 s**: videos más pesados van a YouTube (subida directa del navegador).

**Bandeja de Consultas (FB/IG/YT → lead):** tab propio dentro de Contenido (`assets/js/social-inbox.js`),
tabela `social_comments` (UNIQUE `external_id`).

| Pieza | Qué hace |
|---|---|
| `social-webhook-meta` | Recibe comentarios de Facebook (`object=page field=feed value.item='comment' verb='add'`) e Instagram (`object=instagram field='comments'`), firma verificada. **Nunca crea leads**: sólo deja el comentario en la bandeja |
| `social-comments` (action `sync`) | Red de seguridad: baja los comentarios de los posts publicados de los últimos 45 días directo de la Graph API (`/{post-id}/comments`, `/{media-id}/comments` con `replies{}` anidadas) → cubre lo que Meta no entregó |
| Acción `create_lead` | El botón "Crear lead" del comentario: crea el lead con `consent_at`, dedup 60 días por email/tel extraídos del **texto** (Meta nunca los da), timeline, primera tarea de contacto y audit `fb_comment_lead`/`ig_comment_lead` |
| Acciones `reply` / `moderate` | Responder (`POST /{id}/comments` en FB, `POST /{id}/replies` en IG) y moderar (borrar → `dismissed` + `metadata.moderated='deleted'`; ocultar → `is_hidden`/`hide`). Las confirmaciones usan `window.__BH.showConfirmDialog` (el `confirm()` nativo está prohibido) |
| Self-noise | Los replies propios se marcan `status='dismissed'` + `metadata.self=true` y el sync los salta (contador `self_skipped` en el toast) |
| Realtime | Canal propio `bh-social-inbox` (social_comments **no** está en `setupCoreRealtime`) → refresca la bandeja si está visible + badge con el head-count de `status='new'` |
| TikTok | **Sin captación por comentarios**: la Content Posting API es sólo publishing (documentado en `CONECTAR_TIKTOK.md` §14). El lead de TikTok llega por el WhatsApp del caption → alta manual con origen `tiktok` |
| Orígenes | `youtube`, `facebook`, `instagram`, `tiktok` y `gvamax` están en las **4 listas canónicas** de origen (`ORIGINS`/`ORIGIN_LABELS`, el `<select>` del alta, el enum Zod `LeadSchema` y `SOURCE_LBL`). Guard: `tests/lead-origins.spec.js` |

Guards: `tests/contenido-social-leads.spec.js` (estáticos) + `tests/contenido-consultas.spec.js` (behavioral).

**Persistencia (sin migraciones):** `social_posts.content` (JSONB: metadata, score, categoría,
flags), `app_settings` (`social_yt_stats_history`, `social_yt_categories`,
`social_yt_publish_queue`) y `localStorage`/`sessionStorage` (plantillas, cuota, CTA, caché del Studio).

**Canal público:** `/canal.html` muestra los videos publicados con su ficha. El índice
`assets/data/canal-videos.json` lo genera el mismo CI de las fichas (cada 30 min) desde
`social_posts`; si se borra un video del canal, el Studio marca el post como `failed` y desaparece
de la página (no quedan embeds muertos). Desde el 23/12/2026 la página usa la **identidad visual y
el navbar exacto de la landing** (6 ítems, activo "Videos", menú móvil `#mobileToggle`/`#mobileMenu`)
y no tiene enlaces a Tasación (guard: `tests/canal-publico.spec.js`).

**Privacidad de la página pública:** un post con `status='published'` puede ser un video `unlisted`
(oculto) o programado (en privado hasta su fecha). La página pública es indexable y comparte links →
el generador publica **sólo videos públicos** (`scripts/channel-privacy.mjs`, regla fail-closed: sin
dato de visibilidad no se publica). La visibilidad real la reporta YouTube y la guarda el server en
`social_posts.metrics.youtube_privacy`.

**Sincronización canal → CRM:** el botón "Sincronizar canal" del Studio llama a la action
`videos_sync_public`: importa al CRM el inventario real del canal (idempotente, refresca la
visibilidad y reconcilia los videos que ya no están). Es lo que hace que `/canal.html` muestre los
videos ya publicados, incluidos los que se subieron fuera del panel.

**Tour en video por propiedad:** un video publicado y vinculado a una propiedad
(`social_posts.platform='youtube'` + `status='published'` + `property_id` no nulo) aparece en la
**ficha** como poster *click-to-load* (el iframe `youtube-nocookie` solo se carga al abrirlo) y en el
**catálogo público** con el badge **"Tour"**. El índice `assets/data/property-videos.json` (lo genera
el mismo CI de las fichas) mapea `property_code → video_id`; la ficha además incluye JSON-LD
`VideoObject` (rich result de video en Google) y su CSP lleva `frame-src` para
`https://www.youtube-nocookie.com`. Si el video se borra del canal, el post pasa a `status='failed'`
y la ficha deja de embeberlo (nunca se embebe un video muerto).

**Permisos:** `youtube.force-ssl` habilita edición/borrado/programación/moderación;
`yt-analytics.readonly` habilita los reportes. Las conexiones hechas antes de agregar el scope de
analítica responden `needs_reconnect` (banner claro) y el resto del módulo sigue funcionando.

**Auditoría desde el panel:** `audit_log` **no** es insertable desde el cliente (RLS) → todo pasa
por la action `audit_log` del Studio (`service_role`). El contrato evita la colisión de nombres:
`body.action` **despacha** y `body.audit_action` es la acción real (los ids no-UUID se filtran a
`null`). `core.audit()` nunca lanza: devuelve `true/false` y el semáforo de salud solo marca "ya
avisado" si la traza se guardó de verdad.

**Cola de publicación compartida:** la cola vive en `localStorage` (`bh_yt_publish_queue`) y su copia
en `app_settings` (`social_yt_publish_queue`, escrita por el server con `service_role`; `settings_get/set`
solo acepta claves `social_yt_*`). Merge por `id` con la local ganando; "última escritura gana"
(aceptable para un usuario único). La categoría pedida antes de que la API conteste queda
**pendiente** (`_pendingCategoryId`) y se aplica cuando llegan las opciones — si no, se pierde en
silencio.

**HUD de cuota (estimación local):** el panel estima las unidades de cuota por acción (`publish` =
1600). **No es la cuota real de Google** (todo request suma, incluso los que fallan): no prometer
exactitud ni usarlo como alerta.

**Cliente autenticado del panel (warning de GoTrue):** además de `window.supabaseClient`, el admin
usa un cliente Supabase "authed" (`storageKey` propio) para las queries autenticadas. Es un
**singleton**: se crea **una sola vez** y, cuando Supabase rota el token, sólo se actualiza la
cabecera `Authorization` (nunca se recrea). Crear varios `GoTrueClient` con el mismo storageKey
dispara el warning *"Multiple GoTrueClient instances detected in the same browser context"* —
Supabase advierte que puede dar comportamiento indefinido al concurrir. Cubierto por
`tests/admin-auth-client.spec.js` (8 tests sobre el bloque real de `admin-app.js`).

> Auditoría completa de las 50 mejoras del módulo: `docs/audit/AUDITORIA_YOUTUBE_50_MEJORAS_2026-10-30.md`.

### 🧩 Módulo Configuración

| Sección | Destino |
|---|---|
| Identidad corporativa | `site_content.footer` (razón social, matrícula, CUIT) |
| Contacto digital | `site_content.contact` (WhatsApp, email, teléfono, dirección, horario) |
| Redes sociales | `site_content.social` (URL vacía = icono oculto) |
| Preferencias | `app_settings.preferences.usd_rate` |
| Sistema e integraciones | Chips de estado: Supabase, Cloudinary, ML, Zernio |
| Sesión activa | Usuario, rol y cierre de sesión |

El guardado valida, hace *deep merge* (preserva claves no editadas) y hace UPDATE/INSERT. Sin `super_admin`, los campos quedan deshabilitados.

---

## 🌍 Landing pública

Consume `site_content` y `portal_settings` desde `landing-app.js`.

- Catálogo dinámico con filtros server-side, orden, paginación y virtual scroller.
- Galería con thumbnails y navegación.
- Formulario de contacto → `leads`, con pills de interés y validación.
- Secciones de stats, equipo, servicios y proceso desde el CMS.
- Imágenes con Cloudinary (`f_auto,q_auto`) y lazy loading.
- Mobile-first con menú móvil y botón flotante de WhatsApp.
- SEO completo (meta, Open Graph, `schema.org`, sitemap, robots).
- **Hub y canal con la identidad de la landing** (23/12/2026): `/propiedades.html` y `/canal.html` comparten paleta/tipografía y el **navbar exacto de la landing** (6 ítems + WhatsApp + menú móvil), con el ítem activo según la página.
- **Cierre de la landing pública (23/12/2026)**: `tasacion.html` salió del `sitemap.xml` y ya no se enlaza desde `index.html`, el hub, el canal ni las fichas; sigue existiendo como herramienta de agentes (CRM / QR). Guards: `tests/seo-estatico.spec.js` (hub + sitemap) y `tests/canal-publico.spec.js` (navbar del canal).

---

## 📈 Captación y medición del sitio

Frente abierto el **18/11/2026** después de una auditoría de fondo: el sitio **no tenía medición** y **todo el contacto se perdía en el chat de WhatsApp**. Se implementaron tres piezas.

### 1. Medición first-party (`page_events`)

GA4 y Clarity sólo cargan con consentimiento `'all'` → casi ninguna visita se veía y `bhTrack()` era un no-op. Ahora hay medición propia, **sin cookies y sin PII**.

| Pieza | Detalle |
|---|---|
| Tabla `page_events` | `id, event, path, page, property_code, origin, referrer, utm_source, utm_campaign, session_id, created_at`. **Sin** IP, user-agent, email ni teléfono |
| Edge Function `track-event` | Pública (`verify_jwt` OFF). **Whitelist** de 17 eventos, rate limit 60/min, rechaza cualquier evento inventado (400) |
| Cliente `assets/js/tracking.js` | Sin cookies. `session_id` = UUID en `sessionStorage` (se borra al cerrar la pestaña). **Opt-out** con `bh_track_optout` + botón "No medirme" en el pie |
| RPC `bh_web_metrics(p_dias)` | `SECURITY DEFINER`, `search_path=''`, sólo `authenticated`/`service_role`. Devuelve vistas 7/30 d, clics de WhatsApp, forms iniciados/enviados, tasa, top páginas y conteo por evento |
| Panel "Métricas del sitio" | Portales → 7/30 días, con el desglose por evento y las páginas más vistas |

- El beacon va como **`text/plain`** a propósito: `application/json` dispara preflight y, mientras la función no exista (404 del gateway con `ACAO:*`), rompe la CORS en la consola del visitante.
- `sendBeacon` (fire-and-forget) en vez de `fetch`: un 404/5xx **no aparece como error de consola** y el evento no depende de que la página siga viva.
- **En `localhost` no se mide nada** (`isLocalHost()`): los tests de Playwright del repo corren en `http://localhost:8788` → el beacon mandaba sus eventos a la función real y el panel mostraba datos falsos (436 eventos de test el primer día: "132 visitas" y "68 clics a WhatsApp" que eran clics del test). Escape hatch `window.BH_TRACKING_ALLOW_LOCAL = true` para probar el tracking en local.
- Está cargado en `index.html`, `canal.html`, `propiedades.html` (hub), `tasacion.html`, `politica-de-privacidad.html` y **todas las fichas** (generadas por `scripts/generate-ficha.mjs`, que versiona sus assets con el hash del contenido porque Cloudflare cachea los `.js` 4 horas).

### 2. Handoff de WhatsApp (1 campo → lead → chat)

Antes: las 27 fichas tenían **1 link a `wa.me`, 0 teléfono y 0 formulario** → ni un lead. Ahora todo click a WhatsApp pasa por `assets/js/wa-handoff.js`:

1. Modal propio (`<dialog>`) con **un solo campo** (teléfono) + checkbox de privacidad.
2. Al confirmar: `POST contact-submit` con `kind:'whatsapp'` → crea el lead (`source='whatsapp'`, propiedad resuelta por código `DA-P0002`, SLA de primer contacto) y **después** abre el chat precargado.
3. **"Prefiero no dejar mis datos"** → abre el chat igual, sin registrar. **La conversión nunca se frena.**
4. El chat se abre **antes** del POST (si no, el popup blocker lo mata) y, si el POST falla, el chat sigue abierto: perder el lead es mejor que perder la consulta.

`contact-submit` con `kind:'whatsapp'` **no exige email** (el teléfono alcanza), **exige `consent:true`** y normaliza el teléfono a formato internacional (`549…`).

### 3. Estado de captación (alarma propia)

| Pieza | Detalle |
|---|---|
| RPC `bh_captacion_status()` | Lectura del estado de los 3 canales: **ML** (consultas reales, no "conectado"), **RELA** (avisos bloqueados/publicados) y **web** (leads + silencio). Desde el 09/12/2026 incluye la sección `reconciliacion` (heartbeats + leads sin crear + ledger de intentos) |
| RPC `bh_captacion_lavoz()` | Estado de **La Voz** (canal sin API): avisos publicados/vencidos + leads cargados a mano con `source='lavoz'`. Sólo `authenticated`/`service_role` |
| RPC `bh_check_captacion_health(p_umbral, p_horas)` | Escribe la alarma en `supervision_alerts` (patrón `bh_check_io_budget`): `SECURITY DEFINER`, `search_path=''`, **sólo `service_role`**, auto-resolve cuando el canal vuelve. **Recalibrada el 09/12/2026**: defaults `288 h` (ML) y `12 días` (RELA) — el umbral viejo de 48 h era ruido y el dueño terminó ignorando la alarma |
| RPC `bh_check_captacion_reconciliacion()` | **El corazón del blindaje** (09/12/2026): `SECURITY DEFINER`, `search_path=''`, **sólo `service_role`**. Corre cada 15 min y abre/cierra 3 alarmas: `captura_sweep_sin_heartbeat`, `captura_lead_sin_crear`, `captura_intento_fallido` (+ `captura_formulario_roto`) |
| Tabla `captura_heartbeats` | 1 fila por canal (`rela` 45 min · `ml` 90 · `ml_questions` 45 · `social` 120). Guarda el **resultado real** de la última pasada (`ultima_pasada_ok`, `encontrados`, `reingeridos`, `errores`, `ventana_dias`). RLS ON sin policies → sólo `service_role` |
| Cron `bh-captacion-health-hourly` | `'20 * * * *'` — corre cada hora |
| Cron `bh-captacion-reconciliacion-15min` | `'*/15 * * * *'` — reconciliación (heartbeat + leads sin crear + ledger) |
| Panel "Estado de captación" | Portales → los canales con su estado, la última consulta y la sección **Reconciliación** (heartbeats, consultas procesadas sin lead, intentos de formulario) |

#### Blindaje de captación (09/12/2026) — por qué existe y qué cubre

El **08/12/2026 se perdió un lead de ZonaProp del día en curso** y nadie se enteró. La causa inmediata fue el rango `[fromDate, toDate)` de la API de RELA (`toDate` **exclusivo** + día ART), ya corregida. Pero el hallazgo de fondo es más grave que el bug:

- **pg_cron marca "succeeded" aunque la edge function falle por dentro**: lo que se ejecutó fue el `SELECT` de `net.http_post`, que devuelve un `request_id`. `bh_check_cron_health` mira `cron.job_run_details.status='failed'` y **no ve nada** ⇒ ese es el hueco exacto del blackout.
- **Una alarma por silencio NO detecta la pérdida de un solo día**: con la cadencia real (ML 15,3 leads/mes, RELA 13,3 leads/mes, gaps reales de hasta 9 días) cualquier umbral corto es ruido y cualquier umbral largo llega tarde. La defensa correcta es la **reconciliación** (sweep contra la fuente + contraste con el ledger local), no el silencio.

| Lote | Qué se construyó | Piezas |
|---|---|---|
| **1 — Heartbeat + reconciliación** | Cada barrido deja constancia de que pasó y de qué encontró; la RPC contrasta heartbeats, leads huérfanos (RELA + ML) y el ledger de intentos | `captura_heartbeats`, `bh_check_captacion_reconciliacion()`, `_shared/captura-heartbeat.ts`, cron `*/15` |
| **2 — Barridos de 30 días** | Ventana ampliable por body (`days`, máx 90) para recuperar lo que ya se había perdido | `ml-vis-sweep` parametrizado · `rela-contacts-poll` con `days=30` · crons diarios `rela-contacts-reconcile-daily` (03:25 UTC) y `ml-vis-sweep-reconcile-daily` (03:35 UTC) |
| **3 — Ledger de intentos (web / tasación)** | Los canales SIN webhook registraban los fallos en silencio: ahora **cada intento** (ok / duplicado / validación / rate-limit / error) queda en `audit_log` con `action='captura_intento'`, **sin PII** (sólo canal, resultado, ruta, código de propiedad y `error_code`; **tampoco IP ni user-agent** — la IP ya la usa `rate_limit_logs`) | `_shared/captura-intento.ts` · `contact-submit` · `tasacion-submit` · `form_submit_error` en `track-event` (whitelist 19) |
| **4 — Barrido de comentarios (redes)** | Meta deja de entregar comentarios sin avisar → barrido horario con el **mismo motor** que el botón "Sincronizar" (idempotente, `upsert` con `ignoreDuplicates`) | `_shared/social-comments.ts` · edge `social-comments-sweep` (`NO_VERIFY`, `x-sync-secret`) · cron horario |
| **5 — Guards + docs** | El guard falla si alguien deja el sistema como única defensa (borrar el heartbeat, la reconciliación o el ledger) | `tests/captacion-blindaje.spec.js` (28 tests) |

**Cobertura de ML contra falsos positivos**: un evento `vis_leads` se considera cubierto si el lead tiene `ml_lead_id = <uuid>` **o** una nota `'Evento ML vinculado: <uuid>'`. Sin la segunda cobertura, las preguntas ya respondidas (`existingQ.lead_id`) generaban huérfanos falsos; `ml-webhook` ahora marca el evento vinculado (`marcarEventoVinculado`) y el merge cae a la nota si el UNIQUE de `ml_lead_id` rechaza el update.

**La Voz** es el único canal **sin API**: no hay heartbeat ni barrido posible (los avisos se publican a mano con `scripts/lavoz-publisher.mjs` y las consultas llegan por WhatsApp/email, fuera del CRM). Su defensa es la **visibilidad**: el panel lo muestra como "carga manual" con la cantidad de avisos y los leads cargados a mano. Los leads se cargan con `source='lavoz'`.

**Dato real del 18/11/2026** (corrige el "landing 0/mes" que estaba en el README):

| Fuente | Leads activos | Nota |
|---|---|---|
| `ml` | 44 | 17 en 30 días · **las consultas volvieron a entrar el 18/11** (la alarma `ml_sin_consultas` se auto-resolvió) |
| `gvamax` | 33 | **NO son de la landing**: import de GVAmax del 26/9 mal etiquetado como `landing_page` → re-etiquetados (registro de reversión en `docs/auditoria/leads-gvamax-relabel-20261118.json`, sin PII) |
| `manual` | 13 | |
| `rela_zonaprop` | 11 | Altas manuales: **RELA nunca tuvo callback configurado** (0 eventos históricos). Sus avisos **SÍ se publican** (29 ONLINE medidos el 02/12) → lo que falta es el pack/créditos y el token de producción |
| `landing_page` | **1** | El único lead real de la web (3/11/2026) en 12 semanas |

### 4. SEO estático (Fase 3, 19/11/2026)

Alcance acordado: **datos + hub + teléfono** (no adivinar keywords sin medir).

| Pieza | Qué resuelve |
|---|---|
| **`/propiedades.html`** (hub estático, generado por CI) | La home **no tenía ni un link** a las 27 fichas en el HTML inicial (el catálogo se arma por JS) → un crawler sin JS no descubría nada. El hub es HTML real: un `<a href="/fichas/CODE.html">` por propiedad, agrupado por zona (cada zona = sección con ancla → funciona como landing por zona). Desde el 23/12/2026 tiene la identidad y el navbar de la landing (menú móvil incluido) y ningún enlace a Tasación |
| **Teléfono visible (`tel:`)** en fichas, home y hub | Antes: 0 links de teléfono (el número existía en el JSON-LD y en la rotación A/B, pero no era clickeable ni "llamable" desde Google). Ahora `+54 9 3516 37-9651` como `<a href="tel:+5493516379651">` |
| **`lastmod` real** en el sitemap | Antes todas las URLs tenían la fecha de generación → Google lo ignora. Ahora cada ficha lleva su `updated_at` |
| **Google Search Console** | **Pendiente del dueño** (guía paso a paso en `docs/integrations/VERIFICAR_GSC.md`). Sin GSC no hay forma de saber qué se busca: `site:bienenhaus.com.ar` → 0 resultados |
| **Cloudflare Web Analytics** | **Ya activo** (verificado el 19/11/2026: el beacon carga y postea a `/cdn-cgi/rum` sin errores de CSP). La CSP de las fichas y del hub era lo que lo bloqueaba → corregido |

Datos que definieron el alcance: **12 de las 27 publicadas son de "El Cedrón"** (todas terreno) y las otras 15Properties están repartidas en 15 zonas con **1–2** cada una → una landing por barrio sería *thin content* (Google las ignora). Las landings por tipo o por zona se deciden **después** de ver las queries reales en GSC.

Estado verificado de `robots.txt`: `Allow: /` + `Content-Signal: search=yes` + `Sitemap:` → **Googlebot no está bloqueado** ✓ (los `Disallow` son de AI crawlers: `Google-Extended`, `GPTBot`, etc.).

---

## 🏡 Portal del Propietario

`portal-propietario.html?token=<uuid>` — acceso **sin login**.

- Valida token y expiración (`owner_portal_tokens`); muestra error si es inválido.
- Lista las propiedades del propietario, sus tasaciones (con moneda según `type`), documentos (`document_requirements` + `owners.documents`), comisiones y liquidaciones (pendiente / liquidada / pagada).
- Muestra las encuestas de visita **anónimas** (`portal_get_surveys`) y enmascara teléfonos (7+ dígitos) en textos libres — pedido de privacidad del dueño.
- El admin genera el link con `generateOwnerPortalLink`. **Gestión del token (2026-10-14)**: `owner_portal_tokens` tiene UNIQUE(owner_id) — un acceso por propietario. Si ya tiene uno vigente se **REUTILIZA** (regenerar con upsert invalidaría al instante el link que el propietario ya tiene); regenerar exige confirmación explícita desde el modal "Acceso al Portal" (muestra el vigente con su vencimiento, botón "Generar nuevo" con confirmación, y al generar muestra el banner ✓ con el código nuevo + copia al portapapeles). Los diálogos de confirmación/prompt pintan por encima de cualquier modal (`z-index: calc(var(--z-modal) + 10)`).

### Simplificación del portal (2026-12-11, pedido del empleador)

> Pedido textual: *"esto pareciera que son enlaces pero no cargan nada · en vez de Mercado Libre pondría Portales donde está publicada · acá pondría los enlaces · acá, si lo apretás y hacen algo, un resumen de las consultas (Juan estado contactado, Pedro rechazado por el motivo…) · y en visitas las visitas y las encuestas, porque es como que hay mucha info y muchas veces se pueden marear"*.

- **Resumen accionable ("Mis Propiedades")**: la tarjeta suelta de "Mercado Libre" se reemplaza por **"Portales donde está publicada"** — **cuenta PORTALES (canales), no propiedades**: nuestro sitio + Mercado Libre + La Voz + ZonaProp (máx. 4; ver "Ronda 7" más abajo) — y **cada ítem del resumen es un botón**: Consultas abre el modal · Visitas/Próximas llevan a Inicio · Portales/Propiedades/En venta/En alquiler aplican el filtro de la lista (`bindSummaryClicks`).
- **Enlaces por propiedad, siempre visibles**: cada tarjeta muestra "Publicada en" con **ML · Sitio · La Voz · ZonaProp** fuera del detalle colapsable (no hace falta expandir la tarjeta; `stopPropagation` para no togglear). ML exige `ml_item_id` y `ml_status !== 'closed'` (URL con el guion real `MLA-2126241311`); Sitio apunta a la **ficha estática** `/fichas/<code>.html` (la home **no** lee `?q=` — el link viejo abría la home sin filtrar, bug preexistente corregido); ZonaProp usa el formato real del aviso `veclapin-<id_aviso_navplat>.html` (verificado con el id 60742746).
- **⚠️ Los links de La Voz/ZonaProp van por RPC por token (`portal_get_portal_links`)**, nunca con `.from()`: el portal corre con el rol **anon** y `lavoz_listings`/`rela_listings` tienen RLS SELECT **sólo para `authenticated`** → un SELECT directo devolvía **0 filas en silencio**. La RPC valida token/revocación/vencimiento y devuelve `{lavoz:{property_id:ad_url}, rela:{property_id:id_aviso_navplat}}` de las propiedades del dueño (La Voz sólo `status='published'` con `ad_url`; RELA sólo `status='PUBLISHED'` con `id_aviso_navplat`).
- **Modal "Consultas"** (`portal_get_consultas`, token real verificado con DA-P0021 → 7 consultas): **una fila por persona** (dedupe email → últimos 8 dígitos de teléfono/whatsapp → id), avatar con iniciales, chip de etapa, **motivo del rechazo** (`lost_reason`, fallback "Sin motivo"), códigos de propiedad, origen y fecha; **nunca teléfono ni email** (el link del portal es compartible). Encabezado: "N personas consultaron · M rechazadas".
- **Visitas y encuestas más simples**: la agenda (cuando hay más de una próxima) y el historial+estadísticas viven detrás de dos `<details class="portal-more">` ("Ver agenda completa", "Ver historial y estadísticas"); las encuestas se agrupan **una card por propiedad** con chips (Valoración general + Compraría) y las respuestas completas detrás de "Ver respuestas". **Nada se elimina**: sólo se colapsa.
- **Migraciones**: `20261211000001_portal_consultas_resumen.sql` (RPC `portal_get_consultas`) y `20261211000002_portal_links.sql` (RPC `portal_get_portal_links`) — ambas `SECURITY DEFINER` con `search_path=''`, `REVOKE` a PUBLIC y GRANT explícito a `anon`/`authenticated`/`service_role` (club RPC por token). Guard: bloque "simplificación 2026-12-11" en `tests/propietarios.spec.js`.
- **Copropietarios (2026-12-18, migración `20261218000001_property_co_owners_portal.sql`)**: tabla puente `property_co_owners` (`property_id`, `owner_id`, UNIQUE). `properties.owner_id` sigue siendo el **titular** (no cambia). El admin puede cargar un copropietario opcional en el modal de propiedad (titular y copropietario no pueden ser la misma persona). El copropietario accede con **su propio token** de `owner_portal_tokens` y ve la propiedad con insignia "Copropietario" (`is_owner=false`) y las mismas secciones de datos de la propiedad (consultas/visitas/encuestas/novedades/links/portal extra) que el titular. Lo que queda a nivel owner/token (confirmado A+B): `portal_get_liquidaciones`, `portal_send_note`, `portal_complete_task` y `portal_log_access`/`portal_validate_token`. Los KPIs/alertas de propietarios del CRM y el autofill de dueño en tasaciones siguen siendo solo titular; el listado de propiedades de un owner en CRM incluye también copropiedades marcadas `(co)`. **Fixes de la auditoría del 19/12/2026**: (M1) si la carga de copropietarios al abrir la ficha falla (red/500), `savePropCoOwners` SE NIEGA a sincronizar (`_propCoOwnersLoadFailed`) — antes el diff contra `[]` borraba todos los copropietarios en el guardado; la UI avisa "NO se tocaron… recargá (F5)". (B2) cambiar el titular a alguien que ya era copropietario le quita el chip (toast informativo) y la carga filtra filas redundantes titular=copropietario (el guardado las elimina: self-healing). **Ronda 2 de fixes (misma fecha — auditoría completa, hallazgos D1/S1/A1/T1/P1/I1/X1/G1)**: (D1) duplicar propiedad ARRASTRA los copropietarios (carga los de la original en vez de resetear); (I1) owners INACTIVOS no se pueden agregar como copropietario (option deshabilitada en el select + toast con el motivo — `portal_validate_token` los bloquea igual); (P1) `savePropCoOwners` INSERTA antes de BORRAR (un fallo posterior deja el estado en superconjunto, nunca pérdida de datos); (T1) las filas nuevas llevan `created_by` y cada alta/baja deja traza en `audit_log` vía RPC dedicada `log_property_co_owners_change` (SECURITY DEFINER `search_path=''`, gateada a super_admin/broker igual que la policy de escritura, migración `20261219000001_property_co_owners_audit.sql` — el cliente NO puede insertar en audit_log por RLS y `insert_audit_log` es solo service_role); (S1) el orden por "propiedades" del padrón cuenta SOLO titulares (mismo criterio que el KPI); (A1) la celda "Agente" del owner no incluye brokers de propiedades copropiadas; (X1) las propiedades en papelera no se listan como propiedades del owner (la query titular filtra `deleted_at` server-side; la de copropiedades trae el campo en el embed y filtra en el cliente). Guard: bloques "copropietario" en `tests/propietarios.spec.js` + **harness conductual** `tests/helpers/prop-coowners-harness.html` (corre el módulo real con fake-postgrest: carga, I1, P1+T1, M1 y B2).

### Ronda 2 (2026-12-12): simplificar SIN perder información (post-auditoría)

> Auditoría del 11/12 (sólo lectura): métricas duplicadas, 2 secciones que nunca renderizaban,
> 3 RPCs anon sin UI (una rota), cero medición de accesos, PII de visitas y token de 5 caracteres.
> Regla del dueño: **nada se quita** — lo duplicado se muestra una vez, lo oculto se muestra, lo muerto se revive.

- **Métricas una sola vez**: el welcome ya no repite las 6 cifras — la única tira es "Resumen general" (`#statGrid`, navegable). Los módulos de Ronda 5 (tasaciones, finanzas, documentación, actividad) van al **pie de Inicio** (`#extrasSlot`) en vez de apilarse dentro del welcome.
- **"Pendientes de tu parte" (revivido)**: `portal_get_extra_data` traía `tasks` desde siempre y `portal_complete_task` existía sin UI — **17/26 propietarios tenían pedidos invisibles**. Se listan con el CSS ya diseñado (`.task-card`/`.task-check`) y el círculo marca la tarea hecha (RPC `portal_complete_task`, fail-soft con toast). **⚠️ ELIMINADO del portal en la ronda 7 (17/12/2026) por pedido del empleador** (el contenido interno puede ser indebido): la RPC y los datos NO se borran (reversible), pero el portal ya no los muestra.
- **"Notas para mi asesor" (revivido)**: `portal_send_note` existía sin UI (el CSS `.note-card`/`.note-form` también) — sección compacta en la card del asesor: historial de notas propias (`owner_timeline_entries type='nota_propietario'`) + envío con confirmación por toast.
- **"Mis datos de contacto" (Idea 2, 27/12/2026)**: el propietario completa/corrige su email, DNI/CUIT y contacto preferido desde SU portal (el prerrequisito de captura decía "y en su portal"): RPC `portal_update_identity` (mismo club por token: token inválido/revocado/expirado o owner inactivo/borrado → `token_invalido`; email con validación de regex; DNI de 7-11 dígitos; **campo vacío = conserva el actual**; actualiza `owners` Y la persona madre; traza `portal_identity_update` en `audit_log` sin PII). Privacidad vigente: el link del portal es compartible → los valores actuales se muestran ENMASCARADOS y los inputs empiezan vacíos.
- **"Actividad del portal" con datos reales**: tabla nueva `portal_access_log` (club RLS sin policies); `portal_get_portal_data` registra 1 fila por carga (fail-soft) y `portal_log_access` el ingreso manual (`event=login`) — **la RPC estaba ROTA** (insertaba en columnas de `rate_limit_logs` que ya no existen). Las DOS secciones muertas ("Accesos recientes" + "Actividad del portal", que leían un `access_log` que la RPC ya no devolvía) se unifican en una sola con datos verdaderos. **Primera vez que el uso del portal es medible.**
- **Documentación sin gate**: el requisito "sólo con exclusividad vigente" la ocultaba para TODOS (0 exclusividades vigentes en producción) — ahora se muestra siempre que haya documentos o requisitos.
- **Privacidad de visitas**: el nombre del visitante llega **enmascarado** (`maskName` → "Juan P.") en próxima visita, agenda, novedades y el ICS descargable — misma doctrina que el masking de teléfonos en las encuestas.
- **Datos para transferencias**: `bank_name`/`cbu_cvu`/`alias_cbu` viajaban en el token sin mostrarse — ahora una card con copiado al portapapeles (son los datos del propio dueño; se agregan al owner de `portal_get_portal_data`).
- **Toolbar de Propiedades**: con ≤3 propiedades se ocultan filtros/orden/búsqueda/vista (la lista completa ya está en pantalla; los summary buttons siguen filtrando, con botón "Ver todas" de escape cuando un filtro no trae nada). Con >3, todo vuelve.
- **Jerga**: "Última sync ML" → "Actualizado en Mercado Libre"; estados de tasación en cristiano ("borrador" → "En preparación").
- **Seguridad**: token de **10 caracteres** (≈8×10¹⁴ combinaciones; los de 5 —≈28,6M— quedaban cortos sin rate limit en las RPCs anon; los códigos viejos siguen válidos hasta vencimiento/regeneración) + `<meta name="referrer" content="no-referrer">` (el token nunca viaja en el Referer).
- **Migración** (aplicada en producción ANTES del push): `20261212000001_portal_accesos_tareas.sql` — tabla `portal_access_log`, `portal_log_access` reparada (misma firma `(text, text, jsonb)` para no crear overload; `p_metadata` se ignora), `portal_get_portal_data` (+log fail-soft + bank fields del owner), `portal_get_extra_data` (+`access_log` últimos 20 + `access_total`; el resto byte a byte la definición de producción verificada el 11/12). Baseline tras migración (SQL real): **anon-SECDEF 18**, `search_path_mutable` **0**, `rls_enabled_no_policy` **23**. Guard: bloque "ronda 2" en `tests/propietarios.spec.js`.

### Ronda 3 (2026-12-12): centrado en cualquier zoom + barra fantasma + micro-interacciones

> Reporte del dueño: *"a 100% se ve mal, al 90% se ve bien, a más de 100% también se ve mal"* y una barra de comparación **"0/2 seleccionadas"** que aparecía sin haber seleccionado nada.

- **Causa raíz del zoom** (medida con Playwright: `innerWidth 1582`, `screen.availWidth 1280`, `clientWidth 1563`): `syncVisibleWidth()` usaba `screen.availWidth` cuando `dpr ≥ 1`; la columna de 1280px quedaba **pegada a la izquierda** con ~283px vacíos a la derecha. A zoom 90% (`dpr < 1`) usaba `innerWidth` y por eso se veía bien. **Fix**: `--visible-w` es **siempre `document.documentElement.clientWidth`** (el área realmente visible del documento, sin barra de scroll), sin comparar contra `screen`; listeners también en `orientationchange` y `visualViewport.resize`. Beneficio extra: desaparece el descentrado de 19px por el ancho de la barra de scroll.
- **Centrado simétrico**: los 3 contenedores (`.portal-header-inner`, `.tabs-bar`, `.portal-main`) y el skeleton porteado pasan de `margin-left: calc((--visible-w - 1280px)/2)` a **`margin: 0 auto`**. El cálculo manual ignoraba el `padding` del contenedor (el header queda con 24px de cada lado; tabs/main centran su caja con padding interno de 24px).
- **Barra fantasma**: `updateCompareBar()` **no crea** la barra si no hay selección y **la elimina del DOM** al vaciar la selección (`bar.remove()`); el CSS además la mantiene `visibility:hidden; pointer-events:none` fuera de `.show`. Al aparecer entra con `animation: bar-up` (slide-up de 100%→0). ⚠️ **Todo esto quedó eliminado en la ronda 6** (el comparador de propiedades se sacó del portal): ver "Ronda 6" más abajo.
- **Micro-interacciones** (todo dentro del `@media (prefers-reduced-motion: reduce)` existente): la tarjeta de propiedad se eleva (`-3px`), la foto hace zoom suave (`scale(1.06)` con `overflow:hidden` en el wrap) y un glow radial muy tenue (7%) aparece arriba en hover; los ítems del resumen escalan el icono; el CTA de WhatsApp se eleva con sombra; el icono de la tab activa lleva `drop-shadow`; los botones tienen `:active` (`scale(0.97)`); overlays (`.portal-modal`, base del modal de Consultas) entran con `overlay-in` + `modal-pop`; las filas de consultas entran escalonadas (0.02s→0.26s); los `<details class="portal-more">` despliegan el body con `fadeInUp`.
- **Guard**: bloque "ronda 3" en `tests/propietarios.spec.js` (5 tests: `clientWidth` sin `screen.availWidth`, `margin: 0 auto`, barra sin selección + animación, hover/zoom de tarjeta, keyframes de overlays y colapsables).

### Ronda 4 (2026-12-13): rediseño total — grid de tarjetas verticales y nada cortado

> Pedido textual del dueño: *"hagamos un rediseño total porque no me termina de gustar, además se ven cortados muchos elementos"*. Dirección visual elegida: **dark teal refinado** (identidad oscura + turquesa) con más aire y tipografía fluida.

- **Implementación**: un único bloque de override al final del segundo `<style>` (gana por cascada, sin reescribir las ~2.600 líneas originales). **El markup de `propCardHtml` no cambió**: la card se vuelve vertical por CSS (`.prop-card-header { flex-direction:column }`), lo que conserva todos los bindings (expandir, lightbox, prefetch).
- **Propiedades en grid de tarjetas verticales**: `.prop-list` = `repeat(auto-fill, minmax(min(100%,330px),1fr))` con `gap:18px` y `align-items:start`; la foto ocupa **todo el ancho de la card** con `aspect-ratio:16/10` (adiós al thumb 120×100 recortado y al scroll horizontal). Esquinas sin colisiones: chevron de expansión **arriba-derecha** flotante, etiqueta "Portada" **abajo-izquierda**, contador de fotos **abajo-derecha**. (El check de comparar que ocupaba la esquina superior-izquierda se eliminó en la ronda 6.)
- **Tipografía y espaciado fluidos** (`clamp()`): saludo 21→30px, números KPI 24→34px, paddings de card 16→24px; `scroll-padding-top:140px`.
- **Tabs como píldoras segmentadas** (`border-radius:999px`, fondo blur, activa con `--gold-dim`); a ≤400px se apilan en 2 filas (`flex-wrap:wrap`) en vez de scroll — las 3 siempre visibles.
- **Nada cortado**: `overflow-wrap:anywhere` en títulos/nombres/textos largos y `.doc-name` pasa de 1 línea con ellipsis a **clamp de 2 líneas**.
- **Bug real visible en mobile (screenshot 360px)**: el botón flotante de WhatsApp tapaba el título de la card (estaba fijo abajo-izquierda). Ahora los dos flotantes van **a la derecha** (WA abajo, "volver arriba" a 88px).
- **2 bugs de CSS descubiertos por la auditoría del módulo**: (a) `--glow-soft` se referenciaba en 3 `box-shadow` **sin estar declarada** → el navegador descartaba el shadow completo (ahora declarada); (b) el botón "Imprimir exclusividad" marcaba `body.print-excl-only` pero **no existía la regla** → imprimía los 3 paneles (ahora oculta Inicio y Propiedades).
- **Consolidación de duplicados** (~150 líneas removidas): el `:root`/`html` repetidos del primer bloque, el chunk duplicado (detail-actions/map-link/excl-urgency/wa-float) y las ~96 líneas de ronda 5 repetidas en el segundo bloque (`.module-section`, `.val-*`, `.mkt-tip`, `.fin-*`, `.doc-*`, `.req-*`, `.note-card`, `.task-*`, `.util-card`, `.act-copy-btn`, `.access-*`). Cada selector queda en una sola definición; las overrides de media query se conservan.
- **Cobertura de clases usadas sin estilo**: `.prop-list`, `.prop-table-wrap`, `.pt-name`, `.wg-excl-sub`, `.excl-delta-title`, `.mk-sep`, `.tl-text`, `.bank-copy:hover`, `.v-ics-btn:hover`.
- **Guard**: bloque "rediseño total" en `tests/propietarios.spec.js` (8 tests). **Verificación real con Playwright y token Z9FV3**: 0 overflow horizontal en 320/360/480/640/768/1024/1400/1920px, zoom 90/100/125% con el main centrado, foto exactamente 16:10, detalle expandido sin recorte, tabs alcanzables en todos los anchos, sin errores de consola. Suite completa: **1.327 passed · 3 skipped · 0 failed** + 94 unitarios. **Sin migraciones.**

### Ronda 4.1 (2026-12-13): reparaciones de INICIO tras el reporte del dueño

> Reporte con 3 capturas: al scrollear los elementos se superponían, y "Pendientes de tu parte" quedaba pegada a "Tu asesor asignado".

- **Superposición al scrollear**: la mini-KPI (`1 propiedad · 2 consultas · 1 visitas`) estaba a `top:76px`, exactamente donde las píldoras se vuelven sticky, y la barra de tabs tenía fondo **semitransparente** (gradiente al 55% de opacidad) → los textos se mezclaban. Ahora la barra es **opaca** (`var(--bg-dark)`; light `#eef0f3`) y la mini-KPI baja a `top:152px` (76px de header + ~65px de píldoras), con fondo casi opaco y **oculta en mobile** (redundante con las cards).
- **Secciones pegadas**: `#tasksSection` (el div que arma `renderTasks`) no tenía ningún margen y `.broker-card` sólo `margin-bottom` → 0px entre "Pendientes" y "Tu asesor". Fix: `#tasksSection { margin-bottom:24px }` y `margin-bottom:24px` agregado **en la definición base** de `.module-section` (no como regla duplicada: el guard de consolidación exige una sola definición). **⚠️ El bloque "Pendientes" y su CSS se eliminaron en la ronda 7 (17/12/2026).**
- **Guard**: bloque "ronda 4.1" en `tests/propietarios.spec.js` (3 tests). **Probe con scroll a 420px**: tabs opaca `rgb(5,7,10)`, mini-KPI a 152 ≥ tabsBottom 139, gap real 24.0px entre las dos secciones, mobile sin overflow. **Sin migraciones.**

### Ronda 4.2 (2026-12-13): la card expandida deja de ser un muro de texto

> Pedido del dueño: *"cuando le hago click a la card de una propiedad baja y es mucho texto, se hace incómodo para ver toda la información"*.

- **Descripción larga → 3 líneas + "Leer descripción completa"**: si `descText.length > 180`, la descripción sale con `-webkit-line-clamp: 3` y un botón que la expande/colapsa (`classList.toggle('prop-desc--full')`, `aria-expanded`, texto "Leer descripción completa" ↔ "Leer menos"). No re-renderiza la card ni dispara el expand del header; bind en `bindPropEvents` con `dataset.bound` anti-doble-bind.
- **Actividad reciente colapsada**: el timeline (Publicada / Última consulta / Última visita / Actualizado en ML) pasa a `<details class="portal-more prop-activity">` cerrado por defecto ("Ver actividad reciente" + contador), reutilizando el patrón `.portal-more` ya aprobado en visitas/encuestas.
- **Resultado medido con el token real Z9FV3**: el detalle expandido bajó de **1656px → 937px** (−43%); la descripción ocupa 60px (3 líneas) y sólo crece a 685px si el propietario la pide.
- **Guard**: bloque "ronda 4.2" en `tests/propietarios.spec.js` (2 tests). Suite completa: **1.332 passed · 3 skipped · 0 failed** + 94 unitarios. **Sin migraciones.**

### Ronda 4.3 (2026-12-13): header, píldoras y chip de sesión

> Reporte del dueño con 2 capturas: el chip "Sesión: 4h 0m" se veía cortado, la barra de píldoras tenía detrás un cuadro negro que se veía de poca calidad, y las píldoras se cortaban al scrollear.

- **Las píldoras se cortaban al scrollear**: el header pasa a `.compact` al hacer scroll y **CRECÍA** (77px → 93px) en vez de achicarse — la regla `compact` AGREGABA `padding: 10px 24px` al inner mientras el padding externo (20px) seguía. Como las píldoras son sticky a `top:76px`, el header (z-index 100) tapaba su tope (pill top 88 < header bottom 93). Fix: `.portal-header.compact .portal-header-inner { padding: 0 }` → el header queda siempre en **77px** y las píldoras en 77px.
- **El cuadro negro detrás de las píldoras**: la banda era un color plano (`#05070A`) que se veía de poca calidad. La primera versión de la ronda 4.3 le copió la **foto del header** (`hero-bg.webp`), pero el dueño volvió a pedir que **no se viera la imagen de la casa detrás de las píldoras** ("se ve feo"): la barra quedó con una **superficie limpia** — `linear-gradient(180deg, #0d1219 0%, #070a10 100%)` + hairline teal `inset 0 1px 0 rgba(31,200,195,0.08)` — **opaca** (no vuelve el texto mezclado de la ronda 4.1) y **sin foto**. La foto del **header** (donde va el logo) se mantiene.
- **El chip "Sesión" cortado**: estaba en `position:absolute; top:68px` (su bloque de 25px cruzaba la línea divisoria header/tabs a 77px) y con `z-index:50` quedaba **tapado por el header** (z-index 100). Ahora es `position:fixed; top:96px; z-index:95` — vive **dentro de la barra de píldoras**, centrado vertical y siempre visible; se oculta a ≤900px (no hay espacio para él en mobile).
- **Tema claro**: el header pasó a `#eef0f3` opaco y la barra comparte ese mismo color → una sola superficie también en claro; el chip usa fondo blanco. La **mini-KPI** en claro dejó de ser una píldora oscura con rótulos grises de contraste pobre: ahora es blanca con los valores en teal `#0f9e97`.
- **Verificación real con Playwright (token Z9FV3)**: en scrollY 0 y 420 el header mide 77px, las píldoras se pintan encima (`elementFromPoint` devuelve el propio `.tab-btn`, no el header), el chip se pinta completo (`elementFromPoint` devuelve el propio `.session-chip`), 0 overflow; en mobile 360px el chip queda oculto y las 3 píldoras son alcanzables y no se cortan.
- **Guard**: bloque "ronda 4.3" en `tests/propietarios.spec.js` (4 tests). Suite completa: **1.336 passed · 3 skipped · 0 failed** + 94 unitarios. **Sin migraciones.**

### Ronda 4.4 (2026-12-13): la banda de pestañas a todo el largo

> Reporte del dueño: *"mira los lados, está cortado y se ve feo a la derecha y a la izquierda, podemos hacer que se vea bien a todo el largo"*.

- **La causa**: `.tabs-bar` heredaba `max-width: min(1280px, var(--visible-w))` + `margin: 0 auto` → su **fondo se cerraba en la columna de contenido** mientras el `.portal-header` (que sí es full-bleed) iba de borde a borde. Resultado: una banda oscura "recortada" a los dos lados.
- **Fix**: la barra ahora es **full-bleed** (`max-width: none; width: 100%; margin: 0`) y las píldoras **no se mueven**: la columna de 1280px también está centrada, así que `justify-content: center` las deja exactamente en el mismo punto.
- **Chip "Sesión" realineado**: estaba pegado al borde de la ventana, descolgado del badge de usuario. Ahora su `right` se calcula contra el borde derecho real del `.portal-header-inner`: `max(24px, (100vw - 48px - min(1280px, visible-w)) / 2 + 24px) + 100vw - visible-w` (el último término compensa el scrollbar). Medido: a 1600px el chip termina en 1440px = badge; a 1280px en 1256px = badge; a 1024px en 1000px = badge.
- **Verificación real con Playwright (token Z9FV3)**: en 1600/1280/1024/360px la barra mide `tabsLeft: 0` y `tabsRight: viewport` (full-bleed), el chip coincide con `headerInnerRight` en los tres anchos visibles, las píldoras siguen pintadas y sin overflow.
- **Guard**: bloque "ronda 4.4" en `tests/propietarios.spec.js` (2 tests). Suite completa: **1.338 passed · 3 skipped · 0 failed** + 94 unitarios. **Sin migraciones.**

### Ronda 4.5 (2026-12-13): la card de "Mis Propiedades" se abre A TODO el ancho

> Reporte del dueño: *"no me gusta cómo se abre; me gustaría que se vea todo a lo ancho y, si tiene varias propiedades, la que abrió se mire bien, así se ve toda la información de la propiedad"*. Capturas: la card expandida quedaba en la tira angosta de ~330px con el texto minúsculo.

- **La causa**: `.prop-card` es un ítem del grid `.prop-list` (`repeat(auto-fill, minmax(330px, 1fr))`). Al expandirse, el detalle seguía dentro de esa columna angosta: características, descripción, fotos y acciones quedaban en una tira vertical de texto pequeño.
- **Fix (CSS + markup)**: (a) la card expandida ocupa **todas las columnas de la fila** (`grid-column: 1 / -1`): si hay varias propiedades, la que abrió se ve a lo ancho y las demás bajan a las filas siguientes; (b) el header pasa a **fila** (foto de 380px a la izquierda + título, precio, enlaces y badges a la derecha) con título y precio más grandes; (c) el detalle se arma en **2 columnas** — `.prop-detail-main` (características, consultas, descripción, aviso de calidad, video, actividad) y `.prop-detail-side` (galería, alquiler anual, Compartir / Ver en mapa). El contenido es **exactamente el mismo** que antes, sólo reordenado en dos columnas.
- **Scroll al expandir**: como el detalle crece mucho, al abrirlo se scrollea para que se vea entero desde el principio. El offset se calcula contra el **alto real** del header sticky + la banda de tabs (`getBoundingClientRect`), no con un número fijo; respeta `prefers-reduced-motion` (scroll instantáneo si el dueño lo pidió así).
- **Responsive**: a ≤900px el detalle vuelve a 1 columna (dos columnas angostas se leen peor); a ≤640px el header vuelve a columna con la foto a ancho completo. La card **colapsada** no cambia (sigue siendo la tarjeta vertical con foto 16/10).
- **Verificación real con Playwright (token Z9FV3)**: en 1440px la card abierta mide 1192px = el ancho completo de la lista, con el detalle en 2 columnas (620px + 496px), 13 características y 6 fotos; con 4 cards clonadas en DOM, la abierta ocupa la fila entera y las otras 3 quedan de 385px (3 por fila); en 360px todo vuelve a 1 columna. 0 overflow y 0 errores de consola en 1440/1280/900/360px.
- **Guard**: bloque "ronda 4.5" en `tests/propietarios.spec.js` (4 tests). **Sin migraciones.**

### Ronda 5 (2026-12-13): rediseño COMPLETO del tab Exclusividad

> Pedido del dueño: *"no agregues nada a 'mis propiedades' ahora, sigamos con el apartado de 'exclusividad' quiero que lo mejores totalmente que quede a la altura de los otros 2 apartados 'inicio, mis propiedades'"*. Diagnóstico previo: el tab era **una columna larga de 1.840px** (a 1440px de ancho) con un banner de 689px, **3 cajas de countdown** (meses/días/horas), **DOS grids con los MISMOS números** (consultas/visitas/realizadas) y la timeline suelta al final.

- **Hero con UN número grande**: el countdown de 3 cajas pasa a un **número único de 54px** (`exclCountdownBig`) — "90 · DÍAS RESTANTES" (o "días desde que venció" si ya venció, ámbar si faltan ≤30 días). A la izquierda quedan el estado, el período, las pills del contrato (duración + comisión), la barra de progreso del período y las notas del contrato.
- **KPIs con la variación INTEGRADA**: cada tarjeta (Consultas · Visitas · Realizadas) lleva **dentro** su delta vs. el período anterior (`+100% vs. período anterior`, con flecha ↑/↓ y color). Se elimina el **segundo grid** que repetía las mismas cifras.
- **Participación en el portfolio con barras**: los dos "100%" sueltos pasan a **barras con %** (`excl-share-row` = etiqueta + % + barra + detalle "14 de 14").
- **Hitos verticales con estado**: los chips (`hito-chip`) pasan a una **timeline vertical** con punto de estado (pasado / próximo) — inicio del contrato, primera revisión y vencimiento.
- **2 columnas de contenido**: `excl-cols` = (Qué incluye + Eventos del período) | (Participación en el portfolio + Honorarios estimados + Hitos). A ≤980px vuelve a 1 columna.
- **Barra de acciones al pie**: "¿Necesitás hablarlo con tu asesor?" + **Consultar por WhatsApp** · **Copiar resumen** (portapapeles) · **Descargar resumen** (impresión). En impresión el resumen sale a **1 columna** y sin la barra de acciones.
- **Banda de renovación**: para `por_vencer` y `vencida` aparece una banda ámbar/roja con el período nuevo que se puede pactar y el CTA "Quiero renovar" (WhatsApp al asesor).
- **Empty state rediseñado**: sin exclusividad ya no es un mensaje pelado → hero con ícono, 3 beneficios y CTA "Consultar por exclusividad".
- **CSS muerto eliminado**: `.excl-banner`, `.excl-countdown*`, `.excl-deltas/.excl-delta*`, `.excl-share-card`, `.excl-stats-grid`, `.excl-semaforo/.sem-*`, `.hitos-row/.hito-chip*`, `.excl-renew-note` y el wrapper `.excl-contract` (sus 2 hijos `.excl-contract-bits`/`.excl-contract-pill` se conservaron). Todo el CSS nuevo vive en **un bloque único "RONDA 5" al final del segundo `<style>`** (doctrina de consolidación: 1 sola definición por selector).
- **Sin cambios de datos ni de RPCs**: todo es cliente (`excl_stats`, `owner.exclusive*`, `commission_*`, `contract_notes` — los mismos campos de siempre).
- **Verificación real con Playwright (token Z9FV3 + exclusividad simulada interceptando la RPC)**: los 3 estados (**activa** · **por_vencer** · **vencida**) y el **empty state** real; 0 overflow y 0 errores de consola en 1440/1280/900/360px; 2 columnas a 1440/1280 y 1 columna a ≤980px; alto del tab 1.390px (activa) y 1.505px (por vencer). **Guard**: bloque "ronda 5" en `tests/propietarios.spec.js` (6 tests, uno de ellos **balance de llaves CSS** — el precedente del mapa invisible). Suite completa: **1.348 passed · 3 skipped · 0 failed** + 94 unitarios. **Sin migraciones.**

### Ronda 6 (2026-12-13): se elimina el comparador de propiedades

> Pedido del dueño: *"sabes que quiero quitar y recién lo veo el botón para comparar propiedades de este módulo… no lo veo útil en el módulo de portal de propietarios"*. El comparador venía del catálogo público (donde comparar 2 propiedades sí tiene sentido) y en el portal del propietario no aporta nada: el dueño tiene 1 o 2 propiedades y la card expandida ya muestra el detalle completo.

- **Se borra la función completa**: el check circular de cada card (`.cmp-check`), la barra flotante de selección (`.compare-bar` con "0/2 seleccionadas" / "Comparar" / "Limpiar"), el modal de comparación lado a lado (`showCompareModal` + `.compare-table`) y su CSS muerto (`.compare-bar*`, `.compare-table*`, `.cmp-check*`, `.cmp-go`, `.cmp-clear`, `.compare-close:hover`, `@keyframes bar-up`).
- **Renombre de las clases del overlay compartido**: el modal de **Consultas** reusaba `.compare-modal` / `.compare-modal-inner` ⇒ ahora son **`.portal-modal` / `.portal-modal-inner`** (el modal de Consultas queda intacto y con nombres propios). Se actualizan el CSS, el JS y los guards.
- **Markup de la card**: `propCardHtml` ya no emite el botón de selección (el resto de los bindings — expandir, lightbox, enlaces a portales, prefetch — queda igual).
- **Sin cambios de datos ni de RPCs**: es puramente cliente. **Sin migraciones.**
- **Verificación real con Playwright (token Z9FV3)**: en "Mis Propiedades" → **0 checks**, **0 barra**, 0 overflow, 0 errores de consola; el modal de Consultas abre con el overlay renombrado (`portal-modal`, fondo `rgba(0,0,0,0.85)`) y lista las consultas. **Guard**: test "comparar propiedades: eliminado del portal" en `tests/propietarios.spec.js` (exige que no quede rastro de `compareSelection` / `toggleCompare` / `updateCompareBar` / `showCompareModal` / `.cmp-*` / `.compare-*` en el CSS).

### Ronda 7 (2026-12-17): el KPI de portales cuenta de verdad + "Pendientes" fuera del Inicio

> Dos pedidos del empleador el mismo día: (1) el KPI **"PORTALES DONDE ESTÁ PUBLICADA"** mostraba **1** con la propiedad publicada en **4 portales**; (2) en el tab **Inicio** había que sacar el bloque de la captura (*"además sacale, porque alguna vez puede que se ponga algo indebido y trae problemas"*).

- **Causa raíz del KPI (era un bug de conteo, no de datos)**: `nPortales = props.filter(isOnPortal).length` contaba **propiedades publicadas en algún portal**, no portales → con 1 sola propiedad publicada en los 4 canales daba **1**. Ahora `portalesPublicados()` cuenta **canales**: `sitio` (`is_published`), `ml` (`ml_item_id` con `ml_status !== 'closed'`), `lavoz` y `rela` (los mapas de `portal_get_portal_links`) ⇒ **máx. 4** y el `title` del botón lista dónde ("Publicada en: Nuestro sitio, Mercado Libre, La Voz, ZonaProp").
- **El resumen se arma en una FUNCIÓN (`buildSummaryHtml()`), no en un string fijo**: los links de La Voz/ZonaProp llegan **por RPC después** del primer render; con el string fijo el KPI habría quedado en 2 (sitio + ML) para siempre. Al llegar los links, `refreshPortalesKpi()` actualiza **sólo el número** del KPI (sin re-renderizar la lista ⇒ no se pierde la card que el dueño tiene expandida).
- **"Pendientes de tu parte" eliminado del portal**: se borran el `#tasksSlot` del HTML, `renderTasks()` del JS (y sus llamadas en `renderAll` / `bh:portalExtra`), el CSS `.task-card`/`.task-check`/`.task-desc`/`.task-due`/`.task-result`, la regla `#tasksSection { margin-bottom:24px }` y la mención `.task-card` del tema claro. **La RPC `portal_complete_task` y los `owner_tasks` NO se borran** (reversible: si el dueño cambia de idea se reactiva la UI); lo que no vuelve es el render. El payload de `portal_get_extra_data` sigue trayendo `tasks` (nadie los muestra).
- **Verificación real con Playwright (token Z9FV3, datos de producción)**: KPI = **4** con tooltip "Nuestro sitio, Mercado Libre, La Voz, ZonaProp"; la card muestra "Publicada en: ML · Sitio · La Voz · ZonaProp"; **0 apariciones de "Pendientes de tu parte"** en el Inicio; 0 errores de consola.
- **Guard**: bloque "ronda 7" en `tests/propietarios.spec.js` (3 tests: estáticos del conteo por canales + **conductual** que evalúa `portalesPublicados()` y exige 4 con 1 propiedad en los 4 portales + guard de que no queda rastro de la sección de pendientes). **Sin migraciones.**

---

## ✅ Confirmación de visitas

`confirmar-visita.html?token=<uuid>` usa `visits.confirmation_token`.

| Acción | Resultado |
|---|---|
| **Confirmar** | `status = 'confirmada'`, `confirmed_at = now()` |
| **Cancelar** | `status = 'cancelada'`, `cancel_reason = 'Cancelado por cliente'` |

Muestra cliente, fecha/hora y estado visual (pendiente / confirmada / completada / cancelada).

---

## 📝 Encuesta de Visita — HOJA DE VISITA

`encuesta.html?token=<uuid>` — digitaliza la hoja de visita en papel del mismo nombre. El asesor genera un link por WhatsApp desde el panel del lead; el visitante responde **durante o después de la visita**; las opiniones quedan guardadas en la propiedad y el **dueño las ve en su portal sin saber quién visitó**.

### Flujo completo

```mermaid
flowchart LR
    A[Panel del lead<br/>Contacto o tab Propiedades] -->|botón Encuesta| B[visit_surveys<br/>token único por<br/>lead + propiedad]
    B -->|wa.me mensaje pre-armado| C[Visitante abre<br/>encuesta.html?token]
    C -->|cada cambio| D[Autoguardado<br/>debounce 900ms + draft local<br/>+ flush keepalive al cerrar]
    D --> E[Enviar respuestas<br/>finaliza y bloquea]
    E --> F[Nota automática en<br/>el historial del lead]
    E --> G[Portal del propietario<br/>Opiniones de visitas<br/>100% anónimas]
    H[Check-out en Agenda<br/>o Completar visita] -->|oferta| B
    I[Botón Reiniciar] -->|archiva la actual| B
```

### Origen de los botones (todas las superficies)

| Dónde | Comportamiento |
|---|---|
| Lead → **Contacto** | 1 propiedad: envía directo · varias: abre el selector con el **estado de visita** de cada una (completada / abierta / sin visita) · 0: deshabilitado |
| Lead → **tab Propiedades** | Botón por propiedad + chip de estado (Enviada / ✓ Respondida) + 👁 Ver respuestas + 🔄 Reiniciar. Con visita **abierta** el botón también aparece: el flujo la cierra y manda la encuesta en el mismo clic |
| **Agenda → check-out** y Lead → Completar visita | Diálogo "¿Le mandás la encuesta?" en el momento natural |
| Envío | Copia el link + abre `wa.me` con mensaje pre-armado; sin WhatsApp solo copia. Log en `lead_activities` |

### Las preguntas (mapean el PDF HOJA DE VISITA)

| Tipo | Campos |
|---|---|
| Valoración 1–10 (sliders) | `ubicacion`, `superficie`, `distribucion`, `conservacion`, `general` — set v3 (2026-10-12): se quitaron Tamaño/Calidad/Precio y se agregó Superficie; los displays mantienen los labels del set viejo para respuestas anteriores |
| Decisión | `compraria` → Sí / No + `por_que` (texto) — v3: sin "Quizás" |
| Texto libre | `mas_gusto`, `menos_gusto` (máx 1000 chars, sanitizado server-side) |

### Autoguardado ("si no guarda, se guardó igual")

- Cada cambio se persiste con debounce de 900 ms vía `survey_submit_by_token` (**merge server-side** desde 2026-11-25: `answers = answers || lo nuevo`; antes era replace y un guardado corto borraba lo anterior).
- Draft en `localStorage` por token: al reabrir, merge campo a campo (el draft local gana).
- Al cerrar la pestaña: `fetch keepalive` contra PostgREST en `pagehide`/`visibilitychange`.
- Offline: el draft queda y se empuja al volver la señal (`online`).
- **Finalizar** = lock server-side (`FOR UPDATE` evita nota duplicada ante submits concurrentes). Reabrir muestra el "gracias".

### Modelo de datos y seguridad

`visit_surveys`: `id`, `token` (uuid público único), `lead_id`, `property_id`, `answers` jsonb, `finalized`, `submitted_at`, `archived_at`, timestamps. **1 encuesta activa por (lead, propiedad)** — unique parcial sobre `archived_at IS NULL`; reiniciar archiva (la opinión archivada sigue visible para el dueño) y habilita un token nuevo para una segunda visita.

| Capa | Regla |
|---|---|
| RLS `SELECT` | Abierto a `authenticated` (consistente con `leads`/`lead_activities`) |
| RLS `INSERT`/`UPDATE` | Solo el agente asignado/creador del lead o super_admin (mismo criterio que `lead_activities`) |
| RPC `survey_get_by_token` | Lectura pública por token uuid v4; corta si el lead o propiedad tienen soft-delete |
| RPC `survey_submit_by_token` | Sanitiza todo (notas 1–10 enteras, enum compraria, textos ≤1000); **merge** con lo ya guardado; lock post-finalización; `FOR UPDATE`; primera respuesta parcial deja nota `Encuesta de visita recibida (parcial)` en `lead_activities` (una por encuesta, dedup por id del survey) |
| RPC `portal_get_surveys` | Solo `finalized`, **cero datos del visitante** (propiedad + fecha + respuestas); valida token/revocación/expiración del portal |
| Hardening | Las 3 funciones `SECURITY DEFINER`, `search_path=''`, REVOKE a `PUBLIC`, GRANT a `anon`+`authenticated`+`service_role` |
| Privacidad extra | El portal enmascara secuencias de 7+ dígitos (teléfonos/DNI) escritas en texto libre |

**Notas en el historial del lead (2026-11-25):** el autoguardado con respuestas deja `Encuesta de visita recibida (parcial) — <property_code>` **una sola vez por encuesta** (el `id` del survey va en la descripción y se usa para dedup, así dos visitas del mismo lead no se confunden). El envío final deja la nota normal `Encuesta de visita recibida — <property_code>` con el merge completo. Las 2 parciales que ya existían en producción no reciben nota retroactiva: aparecen en el CRM desde el punto 1 y la nota se creará si el visitante vuelve a cargar algo. Guards: `tests/survey-merge.spec.js`. El conteo de respuestas usa `count(*) FROM jsonb_object_keys(...)`: `jsonb_object_length()` no existe en este Postgres y la correctiva `20261125000003` dejó el RPC ejecutable.

### ⚠️ Reglas duras del 01/12/2026 — la secuencia es **agendá → visitá → encuesta**

**1. Toda visita NACE agendada.** El trigger `trg_visits_scheduled_birth` (migración `20261201000004`)
**rechaza** el INSERT de una visita cuyo estado no sea `pendiente`/`confirmada` → el alta de la Agenda ya no
ofrece el campo estado (oculto en `admin-agenda.js`, `#visitStatusField`; en **edición** vuelve a aparecer).

**2. La encuesta exige una visita `completada`.** El trigger `trg_visit_surveys_completed_visit`
(migración `20261201000003`) exige que exista una visita **`completada`** del mismo (lead, propiedad). El
funnel (`sendSurveyForProperty`) y el botón de la solapa Propiedades verifican lo mismo (fail-open → el
trigger manda). Sin el "Fui"/check-out **no hay encuesta por ningún camino**. El label del enum es
**`completada`** (verificado con `enum_range` — **NO** "realizada").

> La etiqueta del chip en la UI es **"Sin visita"** (tenue) cuando no hay visita completada.

**3. RLS de visitas + handoff** (migración `20261201000005`): el traspaso mueve lead + tareas pero **no** las
visitas. Sin la rama nueva en `visits_select`/`visits_update`, el agente que recibía el lead **no veía sus
visitas** (RLS: sólo `created_by`/`agent_id` propios) → el candado de encuestas lo bloqueaba con "sin visita
completada" aunque existiera. Ahora el **agente ASIGNADO AL LEAD** ve y gestiona las visitas de ese lead (el
histórico conserva su `agent_id` original; `DELETE` sigue siendo `super_admin`-only). El funnel y el reset
comparten el helper `visitaCompletada()`.

**4. Las 10 encuestas viejas sin visita completada fueron ARCHIVADAS** (01/12/2026, reversible:
`archived_at=now()`; copia previa en `docs/backups/visit-surveys-sin-visita-20261201.json` — gitignored + traza
en `audit_log` action `surveys_sin_visita_archivadas`). Ninguna tenía respuestas enviadas (3 con respuestas
parciales — los datos siguen en la fila).

### 🔁 Reglas duras del 10/12/2026 — **un único camino de cierre** (pedido: "lo de visita en CRM, hay una cosa que no entiendo bien el funcionamiento")

El módulo se contradecía según **dónde** se cerraba una visita. Hoy hay **un solo comportamiento** para los
4 caminos (ficha del lead "Completar…", ficha "Fui", Agenda 1-clic, modal y check-out de la Agenda):

1. **La etapa la manda la DB, no el JS.** Al completar, el trigger `trg_visits_lead_completed_auto` mueve el
   lead a `visita_realizada` **sólo** si estaba en `visita_agendada`; nunca pisa `negociacion` ni un cierre.
   El JS ya **no** hace `update({stage})` al cerrar (antes lo pisaba a la fuerza y **bajaba** de `negociacion`
   a `visita_realizada` al marcar "Fui" en una visita vieja).
2. **El paso a `negociacion` se pregunta una sola vez y con el diálogo del panel** (no `confirm()` nativo):
   helper único `trasCerrarVisita()` en `admin-crm.js` (exportado como `window.BH_CRM.trasCerrarVisita`), con
   update **filtrado** por `.in('stage', ['visita_realizada'])` (evita la carrera con otro usuario). Antes el
   modal de la Agenda saltaba directo a `negociacion` sin pasar por `visita_realizada` y con un update **sin
   filtro**; la ficha no preguntaba nada.
3. **"No fui" (`no_show`) también revierte la etapa.** Antes el trigger de reversa sólo miraba `cancelada` ⇒
   el lead quedaba **clavado** en `visita_agendada` (caso real: Olga Sosa Ponssa, RELA, 13 días). Ahora
   `no_show` y `cancelada` devuelven el lead a `contactado` **si no le quedan visitas vivas**
   (`pendiente`/`confirmada`/`en_curso` — una visita **en curso** cuenta como viva).
4. **Reconciliación del dato histórico** (migración `20261209000007`, aplicada en producción): los leads en
   `visita_agendada` **sin ninguna visita viva** se reparan (con visita `completada` → `visita_realizada`, si no
   → `contactado`) con traza en `audit_log` (`action='visita_stage_revert'`). Se reparó **1 lead** (Olga Sosa
   Ponssa → `contactado`).
5. **La pestaña de WhatsApp de la encuesta se abre ANTES del primer `await`** y antes del diálogo de
   negociación (el *popup blocker* mata las ventanas abiertas después de una interacción); se reutiliza esa
   pestaña vía `sendSurveyForProperty(..., popupPre)`.

**Guard**: `tests/visitas-flujo-unico.spec.js` (16 tests: estáticos + conductuales sobre la función real).

### ⚡ 16/12/2026 — la encuesta se manda **desde el lead** en 1 clic

> Pedido del empleador: *"No estoy pudiendo mandar una encuesta a un cliente, Lucrecia es el lead, la casa es la de
> calle Tolosa"* — la mandaba a mano. Diagnóstico medido en producción (lead `81cb4817…`, DA-P0023 "Casa 2 dormitorios,
> garaje y patio"): **3 capas, todas reales**.

| # | Capa | Qué pasaba |
|---|---|---|
| 1 | **El botón era un callejón sin salida** | Con la visita abierta (`en_curso`, la única de todo el sistema), el botón "Encuesta" tiraba un toast de error y **no ofrecía ninguna acción** (el "Fui" vive en la pestaña "Seguimiento") ⇒ el agente mandaba la encuesta a mano |
| 2 | **Popup blocker + toast engañoso** | La pestaña de WhatsApp se abría **después** de 2-3 `await` (Chrome la bloqueaba) y el toast decía **siempre** "el navegador bloqueó la pestaña" (`opened = !!popup` ⇒ `false`), aunque la ventana se hubiera abierto bien |
| 3 | **La propiedad no estaba vinculada** | La ingesta RELA/ML guardaba `leads.property_id` pero **no** creaba la fila en `lead_properties` (que es lo que lee el panel) ⇒ **37 de 42 leads** con `property_id` quedaron sin fila (ML 22/22, RELA 14/18, gvamax 1/1) ⇒ "Sin propiedades vinculadas", sin link a la ficha y sin botón de encuesta |

**Fix (3 capas, sin tocar la regla del dueño):**

1. **`encuestaDesdeLead()`** (helper único en `admin-crm.js`): con visita `completada` → se manda directo; con visita
   **abierta** (`en_curso`/`confirmada`/`pendiente`, la más reciente) → diálogo del panel *"¿La marcamos como realizada y
   mandamos la encuesta?"* → cierra la visita con la acción `fui` **delegando en `trasCerrarVisita()`** (el camino único de
   cierre: la etapa la mueve la DB, la negociación se pregunta con el diálogo y después se manda la encuesta) → **1 clic**.
   Sin ninguna visita → mensaje claro ("agendá y realizá la visita antes de enviar la encuesta").
   Los 3 puntos de entrada (Contacto, botón por propiedad, selector de varias) usan el mismo helper.
2. **La pestaña de WhatsApp se abre en el PRIMER clic** (síncrono, antes de cualquier `await`) y se **reutiliza** por todo
   el camino (`popupPre` → `trasCerrarVisita` → `sendSurveyForProperty`): una sola pestaña, sin doble tab. El toast ahora
   refleja el resultado real de `window.open`.
3. **La vinculación**: `_shared/rela-leads.ts` y `ml-webhook/index.ts` crean la fila en `lead_properties` al crear el lead
   y el merge la inserta **siempre que no exista** (antes la condición invertida `opts.propertyId !== lead.property_id`
   hacía que en el caso normal —la misma propiedad— **nunca** se vinculara). Además el panel cuenta la propiedad **directa**
   del lead (`leads.property_id`) como vinculada y la trae con `property_code`/precio (el fallback viejo usaba `.single()`
   ⇒ con 0 filas cerraba el panel).

**La regla NO se toca**: la encuesta **sigue exigiendo** una visita `completada` del mismo (lead, propiedad) — el trigger
`trg_visit_surveys_completed_visit` de la DB es la ley. Lo que cambia es que el botón **resuelve el paso que faltaba**.

**Backfill en producción** (16/12/2026, aditivo, **0 borrados**): **39 filas** en `lead_properties`
(`ON CONFLICT DO NOTHING` sobre la PK `(lead_id, property_id)`) → quedan **0** leads con `property_id` sin vincular
(ML 22 · RELA 16 · gvamax 1); traza en `audit_log` (`action='lead_properties_backfill'`, id `9fc19445…`).

**Guard**: `tests/encuesta-desde-el-lead.spec.js` (14 tests: estáticos + **conductuales** con el `admin-crm.js` REAL en
Chromium contra un cliente Supabase falso — `tests/helpers/encuesta-desde-lead-harness.html`: visita `en_curso` → cierra +
manda, visita `completada` → manda sin preguntar, sin visita → explica y no manda). El fake `fake-postgrest.js` ahora
distingue `maybeSingle()` de `single()` (como PostgREST: `maybeSingle` no da error con 0 filas).

### ⚡ 16/12/2026 — el follow vencido **no duplica** la gestión del lead (una sola cosa por lead)

> Pedido del empleador: *"acordate de sacarle al lead, que se cargue un follow de vencimiento o que se cargue como
> nota, sin fecha gestion, porque sino tengo que ingresar a dos gestiones a darle completado, ej. Stefano, tengo más
> actividades de cosas vencidas que de gestiones"*.

**Causa raíz (medida en producción, sólo lectura):** el cron `crm-operacion-proactiva` (`30 14 * * *` = 11:30 ART)
llama a `crm_alertas_a_tareas()`, que convertía **cada** alerta `lead_followup_overdue` en una tarea **NUEVA** de
`lead_tasks` titulada *"Follow-up vencido: <nombre>"* — **aunque el lead ya tuviera su tarea real**. Medición:
**47 tareas auto-generadas** (34 completadas + 13 pendientes + 0 canceladas); de las **13 pendientes**, **10 duplicaban**
otra gestión viva (1 lead duplicado 2 veces), **2 leads no tenían ninguna otra gestión** y **1 estaba cubierta**.
Además, la RPC `crm_queue_followup_alerts()` abría la alerta aunque el lead tuviera una tarea vencida ⇒ el bucle se
alimentaba solo. Caso medido (**Stefano**, `f9002cfa…`, RELA, `visita_realizada`): 15 actividades, 1 visita
completada, la nota *"Follow-up vencido: stefano"* y su tarea real *"Ver si su cliente mantiene interes o rechazar"*
⇒ **dos gestiones para el mismo lead**.

**Decisión del dueño** (elegida explícitamente): (1) las 13 follows pendientes → **cancelarlas y sacarlas del lead**
(UPDATE reversible, **0 borrados**); (2) los leads **sin ninguna otra gestión** → que el follow quede como **nota sin
fecha de gestión**; (3) las **34 notas viejas** `"Follow-up vencido: …"` (el registro de lo que hizo el agente) →
**dejarlas**.

**Fix (3 capas, migración `20261216000001_follow_vencido_unico.sql` — aplicada en producción ANTES del push):**

1. **`crm_queue_followup_alerts()`** deja de abrir alerta si el lead **ya tiene una tarea vencida** (`not exists` sobre
   `lead_tasks` con `due_at <= now()`), y resuelve las alertas cuyo lead ya no necesita seguimiento (terminal, `en_espera`
   o `next_followup_at` al día).
2. **`crm_alertas_a_tareas()`** **ya NO inserta en `lead_tasks`**: si el lead tiene una gestión viva, la alerta **se apoya
   en ella** (`status='assigned'` + `notes='Cubierto por la tarea …'`) y recalcula `next_followup_at` con la tarea real;
   si **no** tiene ninguna, el follow vencido queda como **nota** (`lead_activities`, `activity_type='note'`,
   `title='Seguimiento vencido'`, texto *"… Queda como nota, sin fecha de gestión."*), el lead sale de la cola
   (`next_followup_at = NULL`) y la alerta se resuelve. Es **idempotente** (no duplica la nota).
3. **Limpieza de lo que quedó vivo** (UPDATE, **0 DELETE / 0 TRUNCATE / 0 DROP**): cancela las follows auto pendientes
   (`status='cancelada'` + `completed_note` explicativo), crea **1 nota por lead sin otra gestión**, recalcula
   `next_followup_at` con la gestión real y deja traza en `audit_log` (`action='lead_follow_vencido_limpieza'`).
   Las dos RPCs siguen `SECURITY DEFINER` con `search_path=''` + `REVOKE PUBLIC/anon/authenticated` + `GRANT service_role`
   (verificado: anon ✗ · authenticated ✗ · service_role ✓).

**Cliente (2 fixes, para que no vuelva a pasar):** `admin-crm.js` (`buildUnifiedTimeline`) **no muestra** las follows
vencidas ya canceladas (helper `esTareaFollowVencidoCancelada`: `status='cancelada'` + marca `[alert:`) ⇒ las tareas
**canceladas a mano** siguen visibles (son historial del agente); `admin-supervision.js` (`alertToTask`) **no crea una
segunda gestión** al convertir una alerta: si el lead ya tiene una tarea viva, la alerta se apoya en ella y el toast
explica *"El lead ya tiene una tarea pendiente… No se creó otra."* (idem para `task_overdue_escalated`, que tiene el
mismo bug).

**Verificado en producción (16/12/2026):** **13 follows canceladas** · **0 follows vivas** · **4 notas "Seguimiento
vencido"** (3 de la limpieza + 1 de la corrida de verificación) · **0 alertas `lead_followup_overdue` abiertas**
(211 resueltas) · las **34 notas viejas conservadas** · traza `audit_log.action='lead_follow_vencido_limpieza'` con
`{"tareas_canceladas":13,"notas_creadas":3}` · advisor **sin cambios** (anon-SECDEF 18 · `search_path_mutable` 0 ·
club RLS 23) · la corrida de la RPC en vivo procesó la alerta abierta sin crear ninguna tarea.

**Guards**: `tests/follow-vencido-unico.spec.js` (8 tests: la RPC **no** inserta tareas, la nota sin fecha de gestión,
la cola no pide lo que la tarea ya dice, limpieza **sin DELETE** + con traza, permisos, el filtrado del feed y el
no-duplicado de Supervisión) + test **conductual** en `tests/crm-lead-panel.spec.js` (el feed real en Chromium con el
`admin-crm.js` REAL: con una follow cancelada mockeada, la tarea real sigue visible y el feed **no** contiene
"Follow-up vencido").

### ⚡ 17/12/2026 — follow-up: **una sola fila por lead** (bandeja sin doble conteo) + escalado que se cierra solo

> 2ª ronda de la auditoría del circuito de follow-up (code + BD + datos reales, **sólo lectura** antes de tocar nada).
> El fix del 16/12 había eliminado la tarea duplicada, pero la gestión del lead todavía se veía **dos veces**.

**Lo que encontró la auditoría (medido en producción):**

| # | Hallazgo | Medición |
|---|---|---|
| 1 | `mi_bandeja()` sumaba el lead en **"seguimientos"** (`next_followup_at` vencido) **Y** en **"tareas"** (tarea vencida) — como `next_followup_at` ES el `min(due_at)` de la tarea viva, eran los mismos leads | bandeja = 24 (10 seguimientos + 11 tareas + 3 sin tocar) · **10 de 10** seguimientos ya eran tareas vencidas |
| 2 | Las tareas creadas desde el **formulario rápido** (`admin-crm-tasks.js`) insertaban en `lead_tasks` **sin** llamar a `syncLeadFollowup` ⇒ `leads.next_followup_at` quedaba `NULL` (el lead no entraba en la cola ni vencía) | caso medido: lead **Lucrecia** (`visita_realizada`) con la tarea viva *"Ver respuesta de Encuesta"* (vence 22/12 16:30) y `next_followup_at = NULL` |
| 3 | Las alertas `task_overdue_escalated` **nunca se cerraban**: `crm_escalar_tareas_vencidas()` inserta la alerta (con dedup por tarea) pero no la resolvía al completarse/cancelarse la tarea | **24 abiertas · 0 resueltas** · 11 sobre tareas ya muertas (7 de ellas las follows duplicadas) · sólo 3 de las 13 restantes sobre leads vivos |
| 4 | Cada escalado metía una **nota "Tarea escalada automáticamente"** en el timeline del lead (= el ruido de "cosas vencidas" que pidió quitar el empleador) | **24 notas en 14 leads** |

**Fix (migración `20261217000001_follow_unico_bandeja_escalado.sql` — aplicada en producción ANTES del push):**

1. **`mi_bandeja()` + `get_sidebar_badge_counts()`**: la sección de seguimientos (y el badge) excluyen los leads que
   **ya tienen una gestión vencida** (`not exists` sobre `lead_tasks` con `status in ('pendiente','en_progreso')` y
   `due_at < now()`) ⇒ **un lead = una fila** (el que tiene tarea vencida aparece en "Tareas"). El badge sigue siendo
   **exactamente** el `total` de la RPC.
2. **`crm_escalar_tareas_vencidas()`** (misma firma `(integer, boolean)` ⇒ el cron no se toca): **auto-resuelve** las
   alertas cuya tarea ya no está vigente o cuyo lead ya no se gestiona (cerrado / borrado / `en_espera`) y **ya NO
   inserta la nota** en el timeline del lead. La alerta de Supervisión + el chip "escaladas" de Mi día siguen dando la
   visibilidad.
3. **Backfill de `next_followup_at`**: los leads vivos con gestión viva recalculan su próximo seguimiento con
   `min(due_at)` de la tarea (misma regla que `syncLeadFollowup()` del front) ⇒ el lead vuelve a la cola.
4. **Limpieza** (UPDATE, **0 borrados**): 21 alertas huérfanas resueltas + follow-ups recalculados, con traza en
   `audit_log` (`action='lead_follow_unico_limpieza'`). Permisos verificados: `mi_bandeja`/`get_sidebar_badge_counts`
   → anon ✗ · authenticated ✓ · service_role ✓; `crm_escalar_tareas_vencidas` → anon ✗ · authenticated ✗ ·
   service_role ✓.

**Cliente (3 fixes):** `admin-crm-tasks.js` llama a `sincronizarFollowupLead()` (→ `window.BH_CRM.syncLeadFollowup`)
después de **cada** `insert` de `lead_tasks` (`createQuick` y `showTaskForm`) ⇒ crear una tarea mete al lead en la cola;
`admin-crm.js` exporta `syncLeadFollowup` y **oculta del feed** la nota "Tarea escalada automáticamente" (helper
`esNotaEscaladaAutomatica`; la nota **no se borra**, queda en la base como historial) — el contador de "registros" cuenta
lo que **se ve**; `admin-supervision.js` (`alertToTask`) **no crea una segunda gestión** desde una alerta
`task_overdue_escalated` cuya tarea original ya está completada/cancelada: la resuelve y avisa (*"La tarea de esa alerta
ya está completada: no se creó otra."*).

**Verificado en producción (17/12/2026):** bandeja **24 → 14** (seguimientos **0**, tareas 11, sin tocar 3) · badge =
RPC (**14**) · alertas `task_overdue_escalated` **24 → 3** (21 resueltas; las 3 vivas son de leads vivos) · alertas
`lead_followup_overdue` abiertas **0** · **Lucrecia** con `next_followup_at = 22/12 16:30` (= su tarea viva) · leads
vivos con gestión viva y follow-up desfasado: **0** · advisor **sin cambios** (anon-SECDEF 18 · `search_path_mutable` 0 ·
club RLS 23) · la ingesta de logs **sigue normal** (52.908 eventos / 12,4 MB en 24 h) — **no se revirtieron** los 3 fixes
de RELA (2 escrituras/24 h).

**Guards**: `tests/follow-vencido-unico.spec.js` (+10 tests: la exclusión en `mi_bandeja` y en el badge, el auto-resolve
del escalado, el backfill, la limpieza **sin DELETE**, los permisos, la sincronía al crear tarea, el filtrado de la nota
y el no-duplicado de Supervisión) + `tests/mi-bandeja.spec.js` (versión vigente = la del 17/12) + `tests/operacion-diaria.spec.js`
(el escalado vigente ya **no** mete nota en el timeline) + test **conductual** en `tests/crm-lead-panel.spec.js` (feed real
en Chromium: con la nota mockeada, el feed **no** la muestra y el contador de registros sigue en 2).

### ⚡ 19/12/2026 — Auditoría COMPLETA del módulo CRM (`admin-crm.js`, 394 KB / 7.123 líneas): hallazgos C1-C10 corregidos

> Auditoría **de solo lectura** del módulo más grande del panel (leads + padrón de propietarios + timeline + tareas +
> ofertas + bandeja + handoff + encuestas). **Cero bugs críticos o de lógica de negocio**: las 13 tablas que toca casan
> 100% con el schema real (nada de columnas fantasma), los labels de enums son correctos en todas partes (cero riesgo
> 22P02), las superficies de render (filas de leads/owners, timeline, handoff, picker de encuesta, modal de conversión,
> "Mi día", razones de pérdida) están limpias de XSS, el CSV es ejemplar (`csvSafe` neutraliza inyección de fórmulas +
> BOM + `revokeObjectURL`), `loadLeads` tiene guard de modo + guard de carrera (`_loadSeq`) + paginación server-side
> con re-clamp + select explícito de columnas, y las clases históricas del proyecto (pisada de follow-ups, doble
> conteo, `.limit()` en KPIs del dashboard, `preferred_contact_method`) siguen corregidas. Los hallazgos eran de higiene:

| # | Fix aplicado |
|---|---|
| **C1** | Las 3 búsquedas (leads, owners, propiedades del panel) sanitizaban sólo `%` para el `or()` de PostgREST: un texto con `,` `(` `)` podía **formar predicados extra o romper la query** (RLS es el backstop de datos, pero la sintaxis no debe ser inyectable). Ahora sanitizan `[,()]` también — la decisión de CONSERVAR `_` como wildcard (FIX 2026-10-21) se mantiene. Mismo criterio que el módulo Propiedades. |
| **C2** | Fuera **11 `.limit()`** de queries que alimentan KPIs/alertas/filtros (owners 500 · valor en exclusividad 500 · lead_tasks 1000 · owner_tasks 1000 · lead_properties/leads 5000 ×4 · filtro por agente 500 ×2): la clase de **truncación silenciosa** que AGENTS.md documenta como bug histórico. Sin impacto hoy (26 owners activos) pero errónea al crecer. Los límites legítimos quedan (paginación, single-row, dropdowns 12/200 por seguridad de URL). |
| **C3** | "Asignarme" inyectaba el nombre del agente en `innerHTML` **sin `esc()`** → corregido (nombre gestionado por staff: vector self/insider; la regla es "esc SIEMPRE"). |
| **C4** | 3 flujos usaban `confirm`/`prompt` nativo como **primario** (valor de cierre al ganar, eliminar lead, eliminar tarea) contra la convención del módulo (diálogo del panel con fallback `typeof` — ya usado en ~10 lugares). Unificados + 2 typos corregidos ("Se marcará como baja lógica"). |
| **C5** | Referencia muerta a `#crmDtlEstValue` (input inline que ya no existe; era guarded → inofensiva) → fuera. |
| **C6/C7/C10** | Catches silenciosos sin rastro: `markLeadContacted` de la plantilla "primer contacto" (dejaba al lead "sin contacto" sin traza), el clipboard de la encuesta (el toast **afirmaba "copiado" aunque hubiera fallado** → ahora refleja el estado real), y 6 best-effort (5 notas de actividad de visita + búsqueda de propiedades del panel). Todos ahora loguean. |
| **C8/C9** | Observaciones **documentadas en el código** (NO cambia comportamiento — son decisiones de producto): el panel unifica teléfono/WhatsApp en un campo único (si el lead tenía números distintos, al guardar el otro se sobrescribe) y la inferencia de contacto preferido se materializa en cualquier guardado (sin preferencia + con WhatsApp → el select pre-selecciona "WhatsApp"). |

**Guard**: `tests/crm-audit-fixes.spec.js` (9 tests estáticos, uno por hallazgo). **Sin migraciones** (todo client-side).

---

## 📐 Tasaciones (ACM)

`tasacion.html` tiene **dos modos** según la sesión real (`getSession()` del propio cliente, localStorage del
mismo origen — cubre el iframe del admin y la tab suelta del PDF; el `postMessage` `auth-session` queda como
señal complementaria):

> **Cierre de la landing pública (23/12/2026):** `tasacion.html` ya **no se enlaza desde ninguna página pública**
> (`index.html`, `propiedades.html`, `canal.html`, fichas) y **salió del `sitemap.xml`**. El modo público
> descripto abajo sigue en el código (accesible por URL directa) y `tasacion-submit` sigue desplegada, pero el
> acceso público a Tasación quedó retirado: la página es una herramienta de agentes (iframe del panel, `?lead=`,
> QR interno). Guards: `tests/seo-estatico.spec.js` (hub + sitemap) y `tests/canal-publico.spec.js` (canal).

### 🧑‍💼 Modo agente (con sesión) — el wizard ACM

- **Comparables**: alta manual, extracción por URL, carga y renovación de fotos.
- **Mapa** (Leaflet) con búsqueda por dirección (geocoding).
- **Características** (ambientes, uso de terreno) y **coeficientes** (condiciones, depreciación) con recálculo en vivo.
- **Gráficos** (Chart.js) de análisis comparativo.
- **Guardado** en `tasaciones` (`data` JSONB + estado + valoración USD/ARS).
- **Moneda por destino** (2026-10-12): `f_destino = 'Alquiler'` → todo el pipeline en **$ (ARS mensual)**, persiste en `valuation_ars` con `type='alquiler'`; `Venta` → **U$S**, persiste en `valuation_usd`. El símbolo sale de `currencySymbol()` — nunca hardcodear 'U$S' en displays. El listado admin lee la columna según `type` y solo convierte a pesos en las de venta.
- **Fotos**: JSONB con base64 embebidas; las nuevas se comprimen client-side (`resizeImageToDataUrl`: fachada 1600 px, comparables 1400 px, JPEG q≈0.82). El listado admin **no** selecciona `data` a propósito. `valuation_usd` se calcula al guardar; el fallback que recalcula desde `data` si es NULL existe por seguridad.
- **PDF paginado** (contrato del dueño 2026-11-17, 3 comparables = **7 hojas**): `@page margin:0` (sin leyendas de Chrome; el inset lo da `main` en mm) + título limpio en `beforeprint`. H1 portada (logo invertido 250px) · H2 cliente+inmueble+foto fachada (700px) · H3 descripción+servicios · H4 características+barrio+plano · H5 los 3 comparables a página completa (foto flotada 200px) · H6 análisis+valuación+observaciones+plan de marketing **completo** (cards marcadas `.page-six` con densidad acotada — la cadena mide ~1103px contra 1122px de hoja) · H7 contraportada (logo 150px + legal Ley 25.326 al pie). El gráfico imprime lleno (`animation:false` en print). Con 4 comparables el 4º sale en hoja propia (8 hojas). Guards: `tests/tasacion-print.spec.js`. Pendiente: logo definitivo del dueño (hoy `invert(1)` sobre el line-art blanco).
- **Sesión** recibida del admin vía `postMessage`; notifica con `tasaciones-finalized` y `tasaciones-back`.
- **Circuito desde el CRM**: el botón "Iniciar tasación" del panel del lead (sólo `source='tasacion'`) abre
  `tasacion.html?lead=<uuid>` → el wizard precarga solicitante/teléfono y dirección (de la plantilla fija de la
  solicitud). El vínculo lead→tasación vive **sólo** en `data.lead_id` (JSONB — `tasaciones` **no** tiene
  columna `lead_id`) y el primer guardado traza "Tasación creada" en `lead_activities` (best-effort).
  Guard: `tests/tasacion-from-lead.spec.js`.

### 🌍 Modo público (sin sesión) — "PIDE, no HACE" (decisión del dueño, 02/11/2026)

Sin sesión, `tasacion.html` entra en `enterPublicRequestMode()`: el **wizard NI se renderiza** (early return:
sin carga por `?id=`, sin `recalcAll`) y se muestra un **formulario de solicitud**.

- **Envío** → la edge function `tasacion-submit` (`verify_jwt` OFF, pública pre-login) crea **SOLO** el lead
  `source='tasacion'` + una actividad en `lead_activities` con el detalle en `notes`. **NUNCA inserta en
  `tasaciones`**: la tasación la crea después el agente desde ese lead.
- **Payload legacy `tasacion`** (JS cacheado del modelo viejo) tolerado: sólo enriquece las notas.
- **Seguridad**: dedup 60 días por últimos 8 dígitos de teléfono, honeypot `pr_website`, rate limit 5/h por IP,
  consent Ley 25.326, UTMs de URL o `bhGetUtm()`.
- **SEO** reescrito a "Pedí tu tasación" (meta indexable); **desde el 23/12/2026 salió del `sitemap.xml`** y no se enlaza desde páginas públicas (ver nota de cierre arriba).
- **Tests**: `tests/tasacion-request.spec.js` (estáticos + behavioral con route mockeado) + los 2 de tasación en
  `tests/pages.spec.js`. La fake session es el objeto session **plano** en
  `localStorage.sb-rnldqiwwzhjnurkguihu-auth-token` con JWT de `exp` futuro (con `exp` vencido intentaría
  refresh con red y volaría el modo).

> **Regla**: el tasacionero es herramienta **interna de los agentes**. El visitante **pide**; el agente **hace**.

---

## 💰 Comisiones y liquidaciones

- Tablas: `commissions`, `commission_liquidations` (mensual), `commission_payments`.
- Edge Functions: `trigger_commission_on_close` (crea la comisión al cerrar la propiedad) y `monthly_commission_liquidation` (cierre mensual).
- Porcentajes por agente: `commission_sale` y `commission_rent`.
- Admin: marcar como pagada, liquidar, ver PDF de liquidación, eliminar pagos, filtrar por broker/estado.
- El Portal del Propietario muestra el estado.

---

## 🏘️ Administración de Alquileres (módulo ALQUILERES)

> Puerto fiel del standalone del dueño ("Administración de alquileres", un HTML de 12 MB con datos reales) al panel, con backend en Supabase. **No es un módulo `admin-*.js`**: es una página propia embebida en un `iframe` + un controlador propio. Revisión original: `docs/alquileres/MEJORAS_PROPUESTAS.md` (14/11/2026). Auditoría completa: 18/11/2026 (ver "Auditoría" más abajo).

### Qué hace

Administración mensual de una cartera de alquileres: **órdenes de pago al inquilino**, **liquidaciones al propietario**, **rendiciones de cuenta**, **cobro y liquidación** (con pago parcial), **facturas por OCR**, **contratos por OCR**, **Excel por mes**, **PDF por WhatsApp**, **historial mes a mes**, **respaldos en la nube**, **publicación de liquidaciones en el Portal del Propietario**, **KPIs en el Dashboard** y **recordatorio automático de cierre de mes**.

### Arquitectura: 2 scripts clásicos, sin build step

| Archivo | Rol | Tamaño |
|---|---|---|
| `assets/js/alquileres-core.js` | **Core original** del standalone: UI, cálculos, PDF/Excel, OCR, WhatsApp, IndexedDB (9 ediciones quirúrgicas) **+ el port de `alquileres2.html`** (MOD-REC / MOD-ACT / MOD-OK, 07/12/2026) **+ los fixes de la auditoría 08/12/2026** **+ la copia exportada autocontenida (10/12/2026)** | 242 KB · 957 líneas (líneas muy largas) |
| `assets/js/alquileres-app.js` | **Controlador Supabase**: carga/guardado en la nube, conflictos, snapshots, KPIs, adjuntos⇄Storage, portal del propietario, login | 43 KB · 869 líneas |
| `alquileres.html` | Shell: CSP propia, retheme dark, gate de login, overlays (conflicto / respaldos / propietarios), header (incluye **⬇ Descargar copia**) | 23 KB · 236 líneas |
| `tests/alquileres-module.spec.js` | **109 tests**: guards estáticos + behaviorales (browser con el core real y Node para la lógica de índices/importes) | 101 KB |
| `tests/alquileres-act-ciclo.spec.js` | **8 tests behaviorales del ciclo de actualización (MOD-ACT v4)** con el core real: los casos de los audios del empleador y de producción | 12 KB |
| `tests/helpers/alquileres-act-ciclo-harness.html` | Harness behavioral del ciclo: recibe mes + índices + propiedades y devuelve los 3 bloques (ROJO/AMARILLO/AZUL) calculados por el core real | 3 KB |
| `tests/helpers/alquileres-audit-harness.html` | Harness **behavioral** de la auditoría 08/12/2026: corre el core + el controlador REALES (importar → cerrar, `actualizar()`, firma v2, adjuntos) | 7 KB |
| `tests/helpers/alquileres-export-harness.html` | Harness **behavioral** de la copia exportada (10/12/2026): arma el HTML exportado con el core real y **lo abre** para verificar que muestra los datos solo | 6 KB |
| `scripts/alquileres-paridad.mjs` | Comparador **función por función y botón por botón** entre el standalone del empleador (`alquileres2.html`, untracked) y el módulo. Exit 1 si quedó algo sin portar | 7 KB |
| `docs/alquileres/standalone-alquileres2.json` | Manifiesto de paridad: hash sha256 del standalone portado + inventario (funciones/botones sin portar). Se actualiza con `--actualizar` cuando llega una versión nueva | 13 líneas |

**Reglas duras (por qué están así):**

- **Ambos scripts son TOP-LEVEL, sin IIFE, a propósito**: el controlador comparte el *scope léxico* global del core para asignar sus `let` (`S`, `FID`, `vista`, `DIRTY`, `LAST`, `SAVEDAT`) y llamar `bhInitS/render/tot/restaurarAdj`. **Sólo `est()` y `guardarArchivo()` se re-declaran** (function declarations: la última gana y pisa la del core). **Cualquier otro nombre repetido = SyntaxError en carga y el módulo queda en blanco.** Guard: `tests/alquileres-module.spec.js` ("NO redeclara constantes/lets del core" + compilación conjunta en `vm`).
- **Orden de scripts**: `supabase-js.umd.js` → `config.js` → `supabase-client.js` → `alquileres-core.js` → `alquileres-app.js`. El core **no** puede tocar la nube: usa los hooks `window.__ALQ_*` que define el controlador (`__ALQ_SYNC`, `__ALQ_SNAPSHOT`, `__ALQ_SNAPSHOT_PRE`, `__ALQ_PUBLISH`, `__ALQ_ADJ_UP/DEL`).
- **Embedido por `iframe` same-origin** (`admin.html` → `<section class="tab-module" id="tab-alquileres">` → `<iframe id="alqFrame" data-src="alquileres.html">`): `navigateTo` hace **lazy-load** (el `src` se setea sólo en el primer ingreso → después el iframe conserva mes y vista entre cambios de tab). La altura la reporta el propio módulo con `ResizeObserver` → `postMessage {type:'bh-alq-height'}`; el host valida `e.origin === location.origin` **y** `e.source === alqFrame.contentWindow`, con clamp mínimo de 520 px (+12). Sin scroll interno: el admin crece y el sidebar queda siempre visible.
- **Identidad visual**: bloque `RE-THEME` al final del `<style>` de `alquileres.html` (gana por cascada) con los tokens del panel (`--ink:#F8FAFC`, `--bg:#05070A`, `--acc:#1FC8C3`) + los que el core consume (`--ok`, `--warn-bg`, `--soft`…). Los documentos imprimibles (`.pg/.dc/.hd/.r/.v`) están hardcoded en blanco/#000 → el retheme **no** los toca; `@media print{html,body{background:#fff!important}}` se repite al final.
- **CSP propia**: `script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com` (pdf.js + ExcelJS), `worker-src 'self' blob:` (worker de pdf.js), `frame-src blob: data:` (visores), `img-src 'self' data: blob:`, `connect-src 'self' https://*.supabase.co wss://*.supabase.co https://cdnjs.cloudflare.com`, fuentes de Google.

### El módulo ES el standalone del empleador (`alquileres2.html`) — paridad verificada

> Pedido del empleador (10/12/2026): *"quiero que el HTML que me dio Dani sea el nuevo módulo de alquiler, que funcione exactamente como está actualmente y todas sus funciones"*.

El módulo **es** el port de `alquileres2.html` (el HTML que le dio Dani el 06/12/2026): el 07/12 se portó su núcleo (MOD-REC / MOD-ACT / MOD-OK) y el 08/12 se auditó y corrigió (1 bloqueante + 7 importantes + 6 menores). Lo que faltaba era **una sola función**: el botón **"⬇ Descargar copia"**.

| | Standalone (`alquileres2.html`) | Módulo (antes → ahora) |
|---|---|---|
| Funciones | 131 | 131 → **131** (todas presentes) |
| Botones del header | 14 | 13 → **14** (faltaba "⬇ Descargar copia") |
| Exportar a HTML autocontenido | ✅ ("💾 Guardar archivo" + "⬇ Descargar copia") | ❌ → **✅** (10/12/2026) |

**Cómo se verifica (y no vuelve a desviarse):**

- `node scripts/alquileres-paridad.mjs` → compara **función por función** y **botón por botón** el standalone contra el módulo (`alquileres-core.js` + `alquileres-app.js` + `alquileres.html`). Si el standalone trae algo que el módulo no tiene → **exit 1**. Estado actual: **0 funciones y 0 botones sin portar**.
- `docs/alquileres/standalone-alquileres2.json` (versionado) guarda el **hash sha256** del standalone portado + el inventario. Si Dani manda una versión nueva, el hash cambia y el script avisa: hay que portar y correr `--actualizar`.
- El standalone **no se versiona** (es del empleador, 225 KB y con su propio historial). El guard del spec se **saltea** si el archivo no está (CI no lo tiene).
- El guard del módulo (`tests/alquileres-module.spec.js`, 109 tests) corre el comparador cuando el archivo está presente.

**La copia exportada autocontenida ("⬇ Descargar copia")** — lo que el standalone hacía y el módulo había perdido:

- Baja **un solo archivo HTML** con **todo** el módulo: el estado completo (props, historial, recibos, índices, liquidaciones) + los **adjuntos** (contratos, facturas, comprobantes) embebidos en base64.
- Es **autocontenido**: el core va **inline** (transformado por `coreParaStandalone()` para arrancar como el standalone: `EMB` ← `#datos`, `RECUP`), y se sacan la nube (scripts de Supabase/config/app), el gate de login, los overlays (conflicto/respaldos/propietarios) y la **CSP** (la CSP del módulo bloquearía el `fetch(data:)` de los adjuntos y los scripts inline).
- En el módulo, **"💾 Guardar" sigue guardando en la nube** (el controlador re-declara `guardarArchivo()` → `syncNow()`); la exportación vive en `guardarArchivo0()` + `descargarCopia()` para que el override de la nube **no** la pise.
- La copia se puede **volver a bajar** desde adentro (trae el botón) y el archivo generado **se abre solo y muestra los datos** — verificado en browser (`tests/helpers/alquileres-export-harness.html`): el archivo exportado se abre, carga las propiedades y muestra el período.

### El ciclo de actualización del alquiler (MOD-ACT v4 — la regla del empleador, 10/12/2026)

> Confirmada con los **13 audios del empleador** (09/12/2026, transcritos localmente) + la **planilla manuscrita** (foto) + las notificaciones históricas del módulo. La versión anterior (ventana *rolling* de los N meses previos al mes actual) era **la versión equivocada que venía del standalone de Dani**: no reflejaba los bloques del contrato.

**La regla:**

- Los **bloques de N meses** se anclan al **INICIO DEL CONTRATO** (`p.ini`, `YYYY-MM-DD` → se usa `slice(0,7)`): bloque *k* = `[ini + k·N , ini + (k+1)·N − 1]`. N = `p.act` (1/2/3/4/6/12 meses).
- La **actualización se aplica al INICIO de cada bloque** (*k* ≥ 1) y usa los **índices del bloque ANTERIOR** (*k* − 1), con **total compuesto** (no la suma simple): `alq_nuevo = alq_vigente × Π(1 + pctᵢ/100)`.
- Si el índice de un mes **todavía no se publicó**, se **repite el valor del mes anterior** (`p.idx[mes].r`, marca `*` en la notificación: *"SE REPITE VALOR DEL MES ANTERIOR PARA CALCULAR EL AUMENTO"*).
- **`p.ultYM`** = el mes del último ajuste (lo escriben Aplicar / Mantener / `% suelto` / el input "Último ajuste"). El bloque está **resuelto** si `ultYM ∈ [U, U+N)`.

**Los 3 bloques del panel (los colores del empleador):**

| Color | Bloque | Qué significa |
|---|---|---|
| 🔴 **ROJO** | *k* − 1 | La ventana de la actualización **ya aplicada** (o la que corresponde ahora). Su % compuesto **es el que dio el alquiler vigente**. |
| 🟡 **AMARILLO** | *k* | Los meses que **se cobran ahora**. Su % compuesto es el de la **próxima actualización** (se aplica al inicio del bloque *k*+1). |
| 🔵 **AZUL** | *k* + 1 | El bloque siguiente (referencia). |

**Verificación con los datos reales de producción (diciembre 2026) — el modelo reproduce la planilla fila por fila:**

| Prop | act | ROJO | AMARILLO | AZUL |
|---|---|---|---|---|
| 2-1 | 4 | Jul Ago Sep Oct | Nov Dic Ene Feb | Mar Abr May Jun |
| 3-0 | 3 | — (contrato nuevo) | Dic Ene Feb | Mar Abr May |
| 4-0 | 3 | Sep Oct Nov* = **6,40 %** | Dic Ene Feb | Mar Abr May |
| 5-0 | 3 | Ago Sep Oct | Nov Dic Ene | Feb Mar Abr |
| 5-1 | 4 | May Jun Jul Ago = **8,04 %** | Sep Oct Nov Dic | Ene Feb Mar Abr |
| 5-2 | 6 | — (nunca actualizó) | Jul…Dic | Ene…Jun |
| 8-0 | 3 | Ago Sep Oct | Nov Dic Ene | Feb Mar Abr |
| 10-0 | 4 | — | Sep Oct Nov Dic | Ene Feb Mar Abr |
| 2-0 | 4 | Jun Jul Ago Sep (aplicado en Oct, **+7,52 %** en su propia notificación) | Oct Nov Dic Ene | Feb Mar Abr |

**Decisiones de diseño (v4):**

- `actBloques(p)` (nuevo) calcula `k/U/prox/R/Y/B`, `aplicado`, `vigente`, `r` (meses hasta la próxima, negativo = atrasada) y `atrasado`. `actPlan/actCalc/actTexto/actNuevo/restoAct/actPanel/actRefresh/actAplicar/indView/avisosAuto/snapO/mesMas` consumen **ese único modelo**.
- **La ventana ROJA queda CONGELADA al aplicar** (`p.actSnap = {U, meses, rep, tot, simple}`): lo que se aplicó es un hecho y **no se recalcula** si después se carga o corrige el índice de un mes pasado. `actDeshacer()` la restaura (va dentro de `p.actUndo`).
- **Contrato que nunca actualizó → no se exige aumento retroactivo** (`vigente = !!p.ultYM || k <= 1`, caso real 5-2): el panel lo muestra como referencia y el "Alquiler nuevo" es el actual.
- **El botón "Aplicar actualización"** aplica **sólo el ciclo ROJO** y sólo cuando corresponde (`pl.due`); se eliminó el "aplicar antes de tiempo". "Mantener el mismo valor" resuelve el ciclo sin aumento (`p.ult = 'sin cambio en …'`).
- **La notificación** sale en la orden de pago mientras el bloque actual esté aplicado (`pl.aplicado && p.actNt !== false`) y describe **el ciclo AMARILLO** (pedido del empleador, 11/12/2026: *"en la notificación deberían salir los que están en amarillo, que son los que se tienen que tomar para la actualización"*) — los meses del bloque que se cobra ahora, cuyo % alimenta la próxima actualización (antes describía el ROJO aplicado).
- **Sin migración**: todo vive en el JSONB de `alquileres_state` (`S.ind`, `p.idx`, `p.ini`, `p.act`, `p.ultYM`, `p.actSnap`).
- **Guard**: `tests/alquileres-act-ciclo.spec.js` (9 tests behaviorales con el core real: 4-0/5-1/10-0/3-0 de los audios, 2-0 de producción, 5-2 sin retroactividad, atraso, la notificación AMARILLO del 11/12 y "aplicar congela la ventana") + `tests/alquileres-module.spec.js` (MOD-ACT actualizado a v4).

### Flujo de datos (ciclo completo)

```
core (edición) → save() → localStorage[adm3_<uid>] + hook __ALQ_SYNC()
   → controlador: debounce 1.2 s → syncNow()
       → calcula S.kpis (lógica del core) → chequeo de conflicto (1 SELECT)
       → UPSERT alquileres_state (state = JSONB completo, updated_at del cliente)
       → error → backoff 3s×intentos (5) → reintento lento permanente cada 30 s
Cierre de mes (mesMas(+1)) → docsMes() → S.hist[mes] → S.sig[mes]
   → __ALQ_SNAPSHOT  → INSERT alquileres_snapshots ("Cierre <mes> <año>")
   → __ALQ_PUBLISH   → POST alquileres-portal-publish (JWT) → tabla + email al propietario
Adjuntos → IndexedDB (adm_files) → hook __ALQ_ADJ_UP/DEL → Storage alquileres-adj/<uid>/
```

### Modelo de datos (Supabase)

| Objeto | Forma | RLS / permisos | Nota |
|---|---|---|---|
| `alquileres_state` | **1 fila por usuario** (`user_id` PK → `auth.users`), `state jsonb` con todo el módulo | RLS ON, policy `own state` `for all to authenticated` con `user_id = (select auth.uid())`; `revoke all from anon` | El estado completo (props, `hist`, `live`, `pagos`, `sig`, `kpis`, `ownerMap`) vive en **un solo JSONB**. `updated_at` lo manda **el cliente** (no hay trigger que lo pise) |
| `alquileres_snapshots` | Respaldo inmutable por cierre/acción riesgosa (`label`, `period`, `state jsonb`) | RLS ON, policies **sólo SELECT + INSERT** propias; **sin UPDATE/DELETE** → inmutable desde el cliente | Índice `(user_id, created_at desc)`. El GRANT implícito de Supabase dejaba UPDATE/DELETE → **revocados explícitamente** el 18/11 (`revoke update, delete … from authenticated`): el ACL real pasó de `arwdDxtm` a `arDxtm`. Retención con archivado (fila siguiente) |
| `alquileres_snapshots_archive` | Espejo de archivo (cold storage) de los respaldos purgados | RLS ON **sin policies**; `revoke all` a anon y authenticated; sólo `service_role` | Espejo de `alquileres_snapshots` + `archived_at`. **Nunca se borra nada sin copia**: la función de retención copia primero y borra después |
| `alquileres_portal_liquidaciones` | Liquidación publicada al portal (`owner_id`, `period`, `label`, `data jsonb`, `published_by`) | RLS ON **sin policies**; `revoke all` a anon y authenticated; sólo `service_role` | `UNIQUE(owner_id, period)` → re-publicar un mes reemplaza la versión anterior |
| Bucket `alquileres-adj` | **Privado**, 20 MB por archivo, `alquileres-adj/<auth.uid()>/<clave>` | 4 policies (select/insert/update/delete) con `(storage.foldername(name))[1] = (select auth.uid())::text` | El **nombre del objeto es la clave cruda** del core (con `:`) — ida y vuelta exacta con IndexedDB |
| `alquileres_dashboard_kpis()` | RPC `SECURITY DEFINER`, `search_path=''` | `revoke` a public/anon; `execute` a authenticated + service_role | Devuelve la fila **no vacía** más reciente (`props>0` + `kpis` + `corr.n` → sólo **administraciones reales**); desempate determinista por `user_id` |
| `bh_archive_alquileres_snapshots(p_keep, p_max_age_days)` | RPC `SECURITY DEFINER`, `search_path=''` | `revoke` a public/anon/authenticated; `execute` sólo `service_role` | Retención de respaldos: conserva los 30 más recientes por usuario y **archiva antes de borrar** los que tengan >180 días |
| `portal_get_liquidaciones(p_token)` | RPC `SECURITY DEFINER`, `search_path=''` | `execute` a **anon** (el propietario no está logueado) + authenticated + service_role | Misma validación de token que `portal_get_portal_data` (revocado/expirado → `NULL`) |
| `get_sidebar_badge_counts(p_user_id)` | RPC (`SECURITY DEFINER`, `search_path=public`) | `execute` a authenticated | Agrega `alq_contracts_expiring` (contratos que vencen en ≤2 meses o vencidos hace ≤3) · desde el 17/12/2026 excluye de `mi_bandeja` los leads que ya tienen una gestión vencida (badge == bandeja, un lead = una fila) |

### El cierre de mes: la regla de la firma

El botón "Cerrar mes y pasar al siguiente" **genera el Historial del mes** (los documentos PDF) y avanza. **No borra nada**: lo que se carga se guarda solo, se puede volver atrás y seguir trabajando.

**Regla de oro (fix 17/11/2026, caso real del empleador):** el Historial archivado **sólo se reescribe si el mes realmente cambió**.

- Cada mes tiene una **firma** (`firmaDocs()`: hash *order-independent* del **documento del mes** — `docsMes()` — con prefijo `v2:`) guardada en `S.sig = {'YYYY-MM': firma}`.
- La firma se registra **al llegar** a un mes y se actualiza **al cerrarlo**. `sembrarFirma()` la siembra **DESPUÉS** de `mezclarHist()` (08/12/2026: sembrarla antes dejaba la firma desfasada y el cierre pisaba el historial importado).
- Al cerrar: `yaHist` = ¿ya estaba en el Historial? · `cambio` = ¿la firma difiere de la guardada? → **se reescribe el Historial sólo si `!yaHist || cambio`**, y el aviso de "ya estaba cerrado" sale **sólo si `cambio`**.
- **Sin firma de referencia NO se puede probar un cambio** → el historial archivado **no se toca** (el aviso lo dice: "se conserva tal cual (no se pisa)").
- Si hubo cambios reales, el Historial anterior queda en **Respaldos (☁)** (`__ALQ_SNAPSHOT_PRE('Historial previo …')`) antes de pisarlo.
- **No hace falta cerrar el mes para que los datos queden guardados** (lo dice el confirm de cierre, el de retroceso y un hint fijo en el header).
- **Firma v2 = firma del DOCUMENTO** (08/12/2026): antes se firmaba la prop completa → subir un comprobante, una factura o tildar "orden terminada" marcaba el mes como "modificado" y el historial se reescribía (degradándolo). Con la v2, "cambió" significa exactamente "el doc que se archivaría es distinto". Las firmas viejas (hash de la prop) se migran a v2 al llegar al mes (línea base → el primer re-cierre posterior no pisa nada y cualquier cambio posterior sí se detecta).

### Auditoría 08/12/2026 y fixes aplicados (1 bloqueante + 7 importantes + 6 menores)

Auditoría completa del módulo (core + controlador + shell), contrastada contra el **standalone del empleador** (`alquileres2.html`, untracked) y verificada en runtime con el core real. Resultado: **1 bug bloqueante, 7 importantes, 6 menores** — todos corregidos en este commit. Los guards **estáticos** del spec (100 tests) no detectaron **ninguno** de los 8 bugs de lógica (buscaban strings que seguían presentes) → se agregaron **guards behaviorales** que corren el core + el controlador REALES en Chromium.

- **B-1 (BLOQUEANTE) — importar el archivo del standalone y cerrar el mes DESTRUÍA el historial.** La firma del mes se sembraba dentro de `bhInitS()`, **antes** de `mezclarHist()` (que completa teléfono y alquiler de las props) → la firma quedaba desfasada → al cerrar se detectaba un "cambio" falso → `S.hist[mes] = docsMes()` **pisaba el historial importado** (más rico que el que regenera la app: se perdían notas como "NOTIFICACION: DETALLE DE SERVICIOS…"). Lo mismo pasaba en el **path de carga normal** de la nube. **Fix**: `sembrarFirma()` aparte, Called **después** de `mezclarHist()` en los 3 call sites del controlador + los 2 del import; y `cambio` pasó a ser **comprobable**: sin firma de referencia **nunca** se reescribe un historial archivado (el confirm lo dice).
- **I-1 — el banner decía "antes X → ahora X"**: `actualizar()` guardaba `alqPrev` **después** de aplicar el %. Fix: se captura el valor anterior antes de mutar.
- **I-2 — "↩ Deshacer" no deshacía nada**: `actualizar()` no guardaba `actUndo`. Fix: guarda `{alq, ult, ultYM, pend}`.
- **I-3 — la notificación se anunciaba como "ya incluida en la orden" con el texto VACÍO** (no llegaba al PDF; si se cargaba un índice, `actRefresh()` metía placeholders `___`). Fix: el **% suelto ya no se mete solo** en la orden (`actNt=false`) y el panel lo dice con honestidad ("NO se incluye en la orden de este mes — tildá *Incluir*…"); el texto queda precargado y editable, y al tildarlo **sí llega al PDF** (`snapO`).
- **I-4 — se subían a Storage los adjuntos de OTRO usuario**: la DB local (`adm_files`) es única del navegador y `alqAdjSync()` subía **todo** lo que no estuviera en la nube. Fix: `alqOwnedAdjKeys()` (mapa de claves → archivo esperado, derivado del estado del usuario) y la subida sólo sube lo que el estado referencia.
- **I-5 — IndexedDB abría una conexión nueva por operación y nunca cerraba** (decenas de conexiones vivas; otra pestaña podía quedar bloqueada). Fix: conexión **cacheada** (`IDBC`) con `onversionchange` que la libera (como el standalone).
- **I-6 — `pagoQuitar()` sin `try/catch`**: si IndexedDB fallaba, la metadata (`arch`/`tipo`) quedaba colgando. Fix: try/catch (el estado nunca dice "hay comprobante" sin archivo).
- **I-7 — importar perdía `S.ownerMap`** (el mapeo de propietarios) → el Portal del Propietario dejaba de recibir liquidaciones. Fix: el import conserva `ownerMap`, **recalcula** las firmas (`S.sig={}`) y **descarta** `S.live` (copias obsoletas).
- **Menores**: `actMantener()` limpia la notificación del mes · la firma es del **documento** (m-2, ver arriba) · el import no arrastra `live`/`sig` (m-3) · **escape hatch "Empezar de cero (guarda una copia antes)"** cuando el estado de la nube es ilegible (m-4: antes el módulo quedaba trabado sin salida) · el guardado tiene **rebote** de 500 ms al escribir un índice o la notificación (`saveSoon()` + `__ALQ_FLUSH_SAVE` al ocultar la pestaña) (m-5) · `mezclarHist()` tolera un mes `null` en el historial (m-6).
- **Tests**: `tests/alquileres-module.spec.js` → **102** (2 nuevos: 1 **behavioral** con `tests/helpers/alquileres-audit-harness.html` — 24 aserciones sobre el core y el controlador reales — + 1 de contratos estáticos). El harness **verificado contra el código viejo**: con HEAD los checks `b1HistIntacto`, `i7OwnerMap`, `i5UnaConexion` y `b1FirmaV2` **fallan** (el harness tiene dientes).

### Port de `alquileres2.html`: actualización por índices, recibos y orden terminada (07/12/2026)

El standalone nuevo del empleador (`alquileres2.html`, untracked) traía tres módulos con fixes y mejoras. Se **portaron al core cloud** (no se copió el HTML tal cual): se reemplazó el comportamiento viejo correspondiente y se conservó la arquitectura cloud (sync `__ALQ_SYNC`, `S.live`/`S.sig`, snapshots, portal, adjuntos, `FID = user.id`, boot `if(S){…}`).

- **MOD-ACT — actualización del alquiler por índices.** En la ficha, dentro de "Contrato y alquiler", el panel (`actPanel`) muestra el ciclo (inicio, frecuencia, **último ajuste** editable con `actUlt`, meses sin actualizar con `actSin`), los meses del **ciclo anterior** (referencia) y del **ciclo actual** con su % por mes, el **total acumulado compuesto** (y la suma simple al lado), el alquiler nuevo y la **notificación editable** para la orden. El ciclo se cuenta desde `p.ultYM` (lo setean Aplicar / Mantener / `% suelto` / `actUlt`) o desde `p.ini`; **ya no se infiere del historial** salvo como fallback cuando no hay ninguno (`ultCambio` v3).
  - **Índices generales**: pantalla 📈 **Índices** (`indView`/`indSet`, vista `__ind`) con `S.ind = {'YYYY-MM': '%'}` — se cargan una vez y aparecen en la barra de todas las propiedades; una propiedad puede sobreescribir un mes puntual en `p.idx` (`actSet`). Casilla **"= mes anterior"** (`actRep`) para cuando el índice aún no se publicó.
  - **Aplicar** (`actAplicar`): pide confirmación, guarda `p.actUndo`, deja `p.alqPrev` (valor anterior), `p.pend=false`, `p.ult`/`p.ultYM` y `p.actYM = mes actual`; el texto de la notificación queda en `p.actTxt` (editable con `actNt`, regenerable con `actAuto`) y **sale en la orden de ese mes** si `p.actNt !== false` (`snapO`). **Deshacer** (`actDeshacer`) restaura alquiler/último ajuste. **Mantener** (`actMantener`) deja el mismo valor y cierra el pendiente. **% suelto** (`actualizar`) sigue disponible. Escribir el alquiler a mano y cambiarlo lo da por actualizado (`actManual`).
- **Cambio de comportamiento (reemplaza lo viejo): al avanzar de mes con actualización debida el alquiler YA NO se pone en blanco.** Queda el **valor anterior marcado** (`p.pend = true`, `p.alqPrev`, `p.actTxt = ''`, `p.actYM = ''`) con ⚠ en el **selector** y en el **Resumen**, y el campo "Alquiler" en rojo con la leyenda "valor anterior". **Imprimir una orden / Todas las órdenes / WhatsApp piden confirmación** si hay pendientes (`actPendConf`). Si un alquiler quedó en blanco en un archivo viejo, `actFix` (en `mezclarHist` y en cada `render`) recupera el último valor del historial y lo marca pendiente.
- **MOD-REC — recibos/honorarios sin propiedad fija.** Opción **00 · RECIBOS / HONORARIOS** en el selector + botón **🧾 Recibo de honorarios** (vista `__rec`). Recibo con el **mismo dibujo que la orden de pago** (`recDoc` → `rD`): propiedad opcional que trae inquilino/dirección (`recProp`, teléfono con `recTel`), renglones de concepto/período/año/importe (importes con separador de miles: `recNum`/`recFmt`), vencimientos con y sin recargo, notificación opcional, hoja DUPLICADO, vista previa/PDF (`recVer` → `pv`). **Historial en `S.recs`** (guardar, reutilizar, ver/PDF, eliminar) — viaja en el JSONB de siempre.
- **MOD-OK — orden terminada/parcial por mes.** Checkbox en la ficha (`okChk`) y etiqueta en el Resumen (`okTag`): estados **⏳ parcial / ✔ terminada / ✎ modificada después de terminar**. Se guarda por (propiedad, mes) en `p.okM[ym()]` con un **snapshot de los totales** (`okSnap`); si después de terminarla se modifica algo, `okEst` devuelve `mod` y pide re-confirmar (`okSet`).
- **Datos nuevos en el mismo JSONB, sin migración**: `S.ind`, `S.rec`/`S.recs`, y por propiedad `pend`, `idx`, `alqPrev`, `actTxt`, `actMan`, `actYM`, `actNt`, `actUndo`, `okM` (defaults en `P()`; `bhInitS` inicializa `S.ind`/`S.recs`).
- **Lo que NO se portó** (bootstrap/persistencia standalone): `EMB`/`RECUP`, `localStorage adm3/adm2/adm` como fuente primaria, `SEED`/`HIST0` embebidos del archivo nuevo, `guardarArchivo()` que descarga el HTML, `descargarCopia`, **`FID = nid()` al cerrar mes** (rompía la carpeta de Storage) y el boot sin guard `if(S)`.
- **UI**: bloque `MOD-ACT CSS` en `alquileres.html` re-tematizado dark (los fondos claros del standalone se mapearon a vars/rgba oscuras; el core no conserva colores claros hardcodeados — guard del retheme) y los botones 🧾 / 📈 junto a "+ Propiedad".
- **Tests**: `tests/alquileres-module.spec.js` quedó en **95** (13 guards del port + behavioral de `actCalc`/`recNum` en Node + **`tests/helpers/alquileres-port-harness.html`**, que corre el core real en el browser: recibos, índices, panel, aplicar/deshacer, OK y avance de mes con pendiente). El harness nuevo detectó un bug propio del port: `String.replace` colapsaba `$$` (formateador de moneda) al insertar los bloques → la inserción se hace con **función de reemplazo**.

### Vista previa de documentos (orden de pago): se ve desde el principio (07/12/2026)

Reporte del empleador: al tocar **"Orden de pago"** había que **hacer scroll hacia arriba** para ver el recibo. **Causa raíz**: el módulo vive embebido en un **iframe** dentro del admin y el scroll real es del **parent**; `#print.on{position:fixed;inset:0}` se posiciona contra el **viewport del iframe**, que tiene el alto **TODO el módulo** (miles de px). El overlay quedaba anclado al **inicio** del iframe — muy por encima de la zona visible — y el `scrollTop=0` del overlay no servía para nada.

- **`alqPvArea()`** mide la **región realmente visible** del iframe en coordenadas de su contenido: `window.frameElement.getBoundingClientRect()` + `window.parent.innerHeight`, descontando el **topbar sticky** del admin (82 px) que tapa la parte superior.
- **`alqPvScrollParent()`** trae el módulo a la zona visible del parent (si el iframe quedó más abajo que la ventana, el panel scrollea solo; scroll **instantáneo**, con `scroll-behavior:auto` temporal para que las medidas sean inmediatas).
- **`alqPvPosition(e)`** ubica el overlay (`top`/`height`/`box-sizing:border-box`) **sobre esa región** y deja el scroll interno arriba.
- **`escalarPreviewA4(e)`** ahora escala la hoja A4 por **ancho Y por alto** (`Math.min(1,(vw-24)/w,altoUtil/h)`, piso 0,42): la hoja **entra completa** en la pantalla, sin scrollear. Con `transformOrigin:'top center'` + `marginBottom` compensatorio.
- Si el **parent se mueve** (scroll del panel), un listener en el parent **reposiciona** el overlay (`ALQ_PV.onScroll`, mismo origen) para que no salga de vista. Un **`ResizeObserver`** sobre el iframe hace lo mismo si el dueño **cambia de tab** del admin y vuelve (el iframe se oculta → el overlay recalcula su posición).
- **Al imprimir** se anula todo lo de pantalla (`@media print`): sin `transform:scale`, sin alto imposed → el documento sale a **tamaño real y completo**.
- **Tests**: `tests/alquileres-module.spec.js` → **100** (4 guards nuevos + 1 behavioral con dos harnesses: `tests/helpers/alquileres-preview-parent.html` simula el admin — iframe alto de 3000 px + topbar de 82 px + scroll del padre — y `alquileres-preview-child.html` corre el **core real**; se verifica que el overlay y la hoja quedan **dentro de la ventana del padre** en los tres escenarios — dueño en el medio del módulo, módulo que arranca más abajo que la ventana y **cambio de tab** — y que en modo impresión no queda escala).

### Navegación entre meses sin pérdida (`S.live`)

- `S.live = {'YYYY-MM': props}` guarda la **copia EXACTA** de los props de cada mes visitado (viaja en el mismo JSONB, sin migración).
- `capturarMes()` corre en **toda** navegación efectiva (después de los confirm, antes de tocar los props): el mes que se deja queda guardado sí o sí, en cualquier dirección.
- Al llegar a un mes: primero `S.live` (copia exacta, sin roundtrip), si no `S.hist` (`restaurarMes`), si no la derivación de siempre (alquileres repetidos; municipal y rentas conservan su valor; el resto de servicios en 0; luz `ka=kc`; extras vacíos).
- `S.pagos` es un **mapa global por mes** (`S.pagos['YYYY-MM']['inq:<cod>']`) → los pagos sobreviven a la navegación.

### Adjuntos: IndexedDB ⇄ Storage (convergencia bidireccional)

- **IndexedDB** (`adm_files`, store `f`) = caché local (offline + rendimiento). La DB local es **única del navegador** (decisión del standalone: **no** es `dk()`/por usuario); la separación por usuario vive en Storage con la carpeta `<uid>/`.
- **Storage** (`alquileres-adj/<uid>/`) = copia durable. Un único punto de enganche: `idbDo('put'/'del')` dispara `__ALQ_ADJ_UP` / `__ALQ_ADJ_DEL` → cubren **todas** las familias (cuotas `pg:`, pagos `pg:`, contrato `p.id`, facturas OCR `f:`, comprobantes `pc:`) sin tocar sus funciones.
- En cada apertura (y al recuperar conexión o volver a la pestaña) corre `alqAdjSync()`: baja lo que falta (remoto→local) y sube lo que quedó local (local→remoto, incluye la migración de los 33 archivos históricos). Pausa anti-eco con `adjSyncBusy`.
- **Best-effort total**: sin bucket/policies/red el módulo funciona **igual que antes** (local-only) y sólo loguea `[alquileres] adj …`.
- Familias de claves: `pg:<mes>:<cod>[:<uid>]` (pagos) · `f:<propId>:<mes>:<tipo>` (facturas) · `pc:<propId>:<mes>:<uid>` (comprobantes de pago, 17/11) · `<propId>` (contrato).

### Documentos que produce

| Documento | Qué es |
|---|---|
| Orden de pago (`k='o'`) | Lo que paga el inquilino: alquiler + servicios + extras, con vencimientos (sin/con recargo) y notas |
| Liquidación (`k='l'`) | Lo que se le liquida al propietario, agrupada por **carpeta** (`own(p)` = prefijo del código: `5-0/5-1/5-2` → carpeta `5`) |
| Rendición de cuenta (`k='c'`) | Para propiedades en modo `cuenta` (impuestos con saldo a cuenta del cliente) |
| Excel por mes | `excelMes(k)` con ExcelJS desde cdnjs (primera vez necesita internet) |
| WhatsApp | PDF + mensaje pre-armado (`navigator.share` con archivos; fallback al portapapeles/descarga) |
| Vista de impresión | `.pg` A4 (210×296 mm) con `@page margin:0`; `.pg.land` apaisado |

### Integraciones con el resto del CRM

| Integración | Cómo |
|---|---|
| **KPIs en el Dashboard** | El módulo calcula los KPIs con **su propia lógica de negocio** (`alqKpisCompute()` usa `calc/sorted/pagoG/listaInq/own` del core — cero duplicación) y los persiste en `S.kpis`; el Dashboard los lee por la RPC `alquileres_dashboard_kpis()` → tarjeta `#alqDashPanel` (órdenes · honorarios · neto · cobradas/liquidadas · vencimientos + botón "Abrir módulo") |
| **Badge del menú** | `get_sidebar_badge_counts` v3 → `alq_contracts_expiring`; con 0 el badge **desaparece** (mismo criterio que el chat) |
| **Portal del Propietario** | Botón "Propietarios" → mapea `ownerKey` (carpeta) → `owners.id` del CRM; al cerrar el mes, `__ALQ_PUBLISH` publica la liquidación (`k='l'`) de cada propietario **vinculado** vía la edge function + email Brevo con link al portal (si hay token vigente). El portal la muestra en la sección "Liquidaciones de alquiler" (`renderLiquidaciones()` → RPC por token) |
| **Recordatorio de cierre** | Cron los días **2 y 3** de cada mes, 12:00 ART → email "no cerraste <mes>" al usuario del módulo (1 por mes, dedupe por `audit_log`) |
| **Dueño del contrato → propietario del CRM** | La clave del mapeo es la **carpeta**, no el código de la doc: el doc `k='l'` trae el `cod` de la **primera** propiedad del grupo → hay que derivar la clave con el mismo `split(/[^0-9a-zA-Z]+/)[0]` que usa `own(p)` |

### Edge Functions y cron

| Función | `verify_jwt` | Auth | Rol |
|---|---|---|---|
| `alquileres-month-reminder` | **OFF** (está en `NO_VERIFY` de `deploy.yml`) | `x-sync-secret` contra `zernio_config(key='sync_secret')` (patrón del fix 20261015000004; **nunca** `current_setting('app.settings.*')`, que es NULL en este proyecto) o `Authorization` | Avisa por Brevo a los usuarios con **administración activa** (`props>0` **AND** `corr.n` cargado — fix 18/11) cuyo mes anterior **no** está en `state.hist`; dedupe por `audit_log` (`action='alq_month_reminder'`) |
| `alquileres-portal-publish` | **ON** (la llama el operador con su JWT) | `requireAdmin` + rate limit 10/min | Valida owner existente/activo/no eliminado + período `YYYY-MM` + `data.k === 'l'`; upsert `owner_id,period`; audit `alq_portal_publish`; email Brevo con link al portal; tope 50 items por llamada |

Crons:

| Cron | Schedule | Qué hace |
|---|---|---|
| `alquileres-month-reminder` | `'0 15 2,3 * *'` (jobid 34, activo) | Email "no cerraste <mes>" a las administraciones activas. **Primera corrida real: 2/12/2026** (se creó el 15/11) |
| `bh-alquileres-snapshots-retention` | `'15 11 * * *'` (jobid 39, activo) | Retención de respaldos: conserva los 30 más recientes por usuario y **archiva antes de borrar** los >180 días (`bh_archive_alquileres_snapshots(30, 180)`) |

### Migraciones del módulo

| Migración | Qué hace |
|---|---|
| `20261114000001_alquileres_state.sql` | Tabla `alquileres_state` + RLS + policy `own state` + `revoke` a anon |
| `20261114000002_alquileres_state_seed.sql` | Seed del estado real (lookup **por email**, `ON CONFLICT DO NOTHING` → inocuo en un proyecto fresco; **sin adjuntos**) |
| `20261114000003_alquileres_state_policy_select.sql` | Fix advisor `auth_rls_initplan`: `auth.uid()` envuelto en `(select …)` |
| `20261114000004_alquileres_snapshots.sql` | Tabla de respaldos inmutables (RLS select+insert propias, sin update/delete) |
| `20261114000005_badge_alquileres_v3.sql` | `get_sidebar_badge_counts` v3 con `alq_contracts_expiring` |
| `20261115000001_alquileres_dashboard_kpis.sql` | RPC `alquileres_dashboard_kpis()` (`SECURITY DEFINER`, `search_path=''`) |
| `20261115000002_alquileres_month_reminder_cron.sql` | Cron del recordatorio (URL hardcodeada + `x-sync-secret` de `zernio_config`) |
| `20261115000003_alquileres_portal_liquidaciones.sql` | Tabla de liquidaciones publicadas + RPC `portal_get_liquidaciones(p_token)` |
| `20261115000004_alquileres_adj_storage.sql` | Bucket privado `alquileres-adj` + 4 policies por carpeta de usuario |
| `20261118000001_alquileres_snapshots_hardening_retention.sql` | **Hardening + retención** (auditoría 18/11): `revoke update, delete` a `authenticated` en `alquileres_snapshots`; tabla espejo `alquileres_snapshots_archive` (RLS ON sin policies, sólo service_role); función `bh_archive_alquileres_snapshots(p_keep=30, p_max_age_days=180)` (`SECURITY DEFINER`, `search_path=''`, sólo service_role) que **archiva antes de borrar**; cron `bh-alquileres-snapshots-retention` (`'15 11 * * *'`) |
| `20261118000002_alquileres_dashboard_kpis_active_admin.sql` | **RPC de KPIs v2** (auditoría 18/11): exige `state->'corr'->>'n'` (administración configurada) además de `props>0` + `kpis` → la fila de prueba no puede tapar al operador real; desempate por `user_id` |

### Las 9 ediciones quirúrgicas del core (historial)

1. `EMB=null` (sin estado embebido en el HTML) + cero referencias a `#datos`.
2. `save()` con hook `if(window.__ALQ_SYNC)window.__ALQ_SYNC()` + guard `if(!S)return`.
3. Boot final `if(S){render();tot();est();restaurarAdj()}` (sin `S` no renderiza → sin pantalla en blanco).
4. `mesMas(d<0)` restaura el mes anterior desde el Historial (**bug fix del dueño**).
5. `mesMas(>0)` dispara `__ALQ_SNAPSHOT(S.m,S.y)` al cerrar.
6. `mesMas(>0)` dispara `__ALQ_PUBLISH(S.m,S.y)` al cerrar (liquidaciones al portal).
7. `idbDo` dispara `__ALQ_ADJ_UP` / `__ALQ_ADJ_DEL` (adjuntos a Storage).
8. `mesMas(>0)` ya **no** cambia `FID` (edición #9: `FID=nid()` rompía la carpeta de Storage tras cada cierre).
9. `mesMas` con `S.live` + `capturarMes()` (navegación sin pérdida) y la **firma por mes** (`S.sig`) que impide pisar el Historial sin cambios.

### Operación: qué tiene que hacer el dueño

1. **Abrir el módulo** desde el panel (Panel → Alquileres). La sesión es la del admin; si no hay sesión, aparece el gate de login.
2. **Cargar los datos de la inmobiliaria** ("Datos de la inmobiliaria" → salen en los PDF: nombre, dirección, teléfono/mail, CBU, vencimientos, recargo %).
3. **Cargar las propiedades** (+ Propiedad) y, si quiere, importar el archivo original desde **"Cargar datos de otro archivo"** (el HTML de 12 MB con datos de clientes está **fuera del repo** — `.gitignore`).
4. **Vincular los propietarios** con el CRM (botón "Propietarios") → habilita la publicación automática de liquidaciones en sus portales.
5. **Cerrar el mes** cuando termine (genera el Historial + respaldo + publicación al portal). Antes de eso, los datos ya están guardados.
6. **Los comprobantes** (contratos, facturas, pagos) se suben solos a la nube: la primera apertura sube los archivos históricos y después cada agregado/quitado se refleja.

### Decisión pendiente: ¿personal o compartido?

Hoy **cada usuario del panel tiene su propia administración** (una fila por usuario, aislada por RLS). Consecuencias conocidas:

- El **badge** de contratos por vencer usa `coalesce(p_user_id, auth.uid())` → cada uno ve el suyo ✓.
- La **tarjeta de KPIs del Dashboard** usa "la fila no vacía más reciente" → con dos administradores reales, **la tarjeta puede alternar** entre ambas administraciones según quién guardó por último. Es el único punto que hoy asume "un solo operador".
- El **recordatorio por email** avisa a **todo** usuario con `props>0` (incluye filas de prueba).

> **Mitigado el 18/11 (auditoría):** ambos dos puntos ahora exigen que la fila sea una **administración real** (`props>0` **AND** `state->'corr'->>'n'` con el nombre de la inmobiliaria cargado) → la fila de prueba deja de recibir emails y no puede tapar los KPIs del operador real. La decisión de fondo (personal vs compartido) sigue abierta: si mañana hay **dos** administradores reales, la tarjeta de KPIs seguirá mostrando sólo una de las dos administraciones.

Decidir: (a) un solo operador (borrar las filas de prueba) o (b) set compartido con permisos por rol (cambia la tabla, la RLS y la RPC de KPIs).

### Auditoría 2026-11-18 — hallazgos y fixes

> Auditoría de **sólo lectura** (código + repo + base de producción + advisor) el 18/11; **los 12 hallazgos fueron corregidos** ese mismo día (columna "Estado"). Severidad: **P1** urgente · **P2** importante · **P3** medio · **P4** menor.

| # | Sev | Hallazgo | Evidencia | Fix / Estado |
|---|---|---|---|---|
| 1 | **P2** | **La fila de prueba `hfacundo45@gmail.com` recibe los recordatorios de cierre de mes** (tiene `props>0` → el cron la trata como administración activa) | `audit_log`: 2 `alq_month_reminder` (15/11) — uno por usuario | ✅ **RESUELTO**: "administración activa" = `props>0` **AND** `state->'corr'->>'n'` (datos de la inmobiliaria cargados). La fila de prueba tiene `corr.n` vacío → deja de recibir emails. **No se borró ninguna fila** (nada se borra sin OK del dueño). Verificado en producción: `hfacundo45` → `es_administracion_activa = false` |
| 2 | **P2** | **La tarjeta de KPIs del Dashboard muestra "la fila que guardó último"** → con 2 operadores la tarjeta alterna entre administraciones | `alquileres_dashboard_kpis()` = `order by updated_at desc limit 1` | ✅ **RESUELTO** (migración `20261118000002`): la RPC exige `props>0` + `kpis` + `corr.n` y desempata por `user_id`. Verificado: la RPC devuelve la fila de `danilo.arbo@gmail.com` (neto $4.020.856,22) |
| 3 | **P2** | **`importar()` ("Cargar datos de otro archivo") reemplaza el estado SIN respaldo previo** — a diferencia de "Restaurar respaldo", que sí llama `__ALQ_SNAPSHOT_PRE` | `alquileres-core.js:210-215` (sin hook de snapshot) | ✅ **RESUELTO**: ambas ramas del import (`.html` embebido y `.json`) llaman `await window.__ALQ_SNAPSHOT_PRE('Antes de importar <archivo>')` antes de reemplazar `S`; el hook ahora **devuelve la promesa** (antes la descartaba) y el estado importado se normaliza con `bhInitS(S)` |
| 4 | **P3** | **El GRANT de `alquileres_snapshots` a `authenticated` incluía UPDATE y DELETE** (`relacl = authenticated=arwdDxtm`), contradiciendo el comentario de la migración ("sin UPDATE/DELETE"). **No era explotable**: no hay policy de UPDATE/DELETE → la RLS bloqueaba toda fila | `pg_class.relacl` en producción vs `20261114000004` | ✅ **RESUELTO** (`20261118000001`): `revoke update, delete … from authenticated` → el ACL real pasó de `arwdDxtm` a `arDxtm`. `has_table_privilege`: authenticated UPDATE/DELETE = **false**, SELECT/INSERT = **true** |
| 5 | **P3** | **`alquileres_snapshots` no tenía política de purga** — 12 respaldos / 1,34 MB en un día; ~100 KB por cierre | `count(*)` y `sum(length(state))` en producción | ✅ **RESUELTO**: función `bh_archive_alquileres_snapshots(30, 180)` + cron diario `bh-alquileres-snapshots-retention` (`'15 11 * * *'`). **Archiva antes de borrar** (copia a `alquileres_snapshots_archive`) y conserva los 30 respaldos más recientes por usuario |
| 6 | **P3** | **XSS self-inflicted en los "Ítems extra"**: el concepto (`p.ex[].c`) se inyectaba en un atributo **sin `esc()`** → un valor con `"` rompía el atributo. Es la misma clase que se endureció en 4 puntos el 16/11; este quedó fuera | `alquileres-core.js:115` → `value="${e.c}"` | ✅ **RESUELTO**: `esc(e.c)` en el input del ítem extra + `esc(p.ult)` en "Última actualización" (guard en el spec) |
| 7 | **P3** | **El módulo no detectaba una versión vieja cargada** (el panel admin sí lo hace con `checkStaleBuild`). Una pestaña abierta antes de un deploy conserva el core viejo — fue justo lo que podía volver a pisar el Historial | `alquileres.html` no compara su `?v=` con producción; `admin-app.js:1336` sí lo hace | ✅ **RESUELTO**: `alqCheckStaleBuild()` compara el `?v=` del core cargado con el que sirve producción (`fetch` sin caché) y muestra un banner con botón **"Recargar ahora"** |
| 8 | **P3** | **El estado JSONB crece sin límite**: ya va en **133 KB** por fila (`props` ~60-70 KB × `live` por mes + `hist` + `kpis`); cada guardado re-serializa y re-escribe **todo** (y el chequeo de conflicto suma 1 SELECT) | `length(state::text)` en producción | ⏸ **DECIDIDO NO HACER (a medias)**: podar `S.live` automáticamente podría perder las copias exactas de los meses que el dueño pidió conservar. Queda documentado como deuda consciente |
| 9 | **P3** | **El mirror en `localStorage` era el estado completo** (`adm3_<uid>`) en cada `save()`; con 133 KB + adjuntos puede acercarse al límite de 5-10 MB por origen. El `try/catch` lo silenciaba → si falla, se pierde el **espejo local** (no la nube) | `alquileres-core.js:29` | ✅ **RESUELTO**: el espejo ahora es liviano `{saved, kb, props}` (marcador, no copia). En el módulo el estado autoritativo vive en la nube y los respaldos en `alquileres_snapshots`; el único lector del espejo completo era el standalone del dueño (tiene su propia copia del core, no afectado) |
| 10 | **P4** | `firma()` usa dos acumuladores de 32 bits (no es criptográfico): una colisión haría que un cambio real no se detecte | `alquileres-core.js:168` | ⏸ **DOCUMENTADO**: riesgo muy bajo (hash doble + longitud). No se cambia |
| 11 | **P4** | Fila vacía `helmutscheibengraf@yahoo.com.ar` (0 props, 320 B) creada al abrir el módulo; la RPC de KPIs la filtra, pero la fila existe | `alquileres_state` en producción | ⏸ **PENDIENTE DE OK DEL DUEÑO**: no se borra data sin aprobación explícita. Con el criterio nuevo ya no recibe emails ni aparece en los KPIs |
| 12 | **P4** | El recordatorio considera "cerrado" = la clave existe en `state.hist`; un mes cerrado y **modificado** después no vuelve a avisar | `alquileres-month-reminder/index.ts:135` | ⏸ **DECISIÓN CONSCIENTE**: hoy el aviso es orientativo, no de control. No se cambia |

**Verificado sin hallazgos:** RLS y permisos de las 3 tablas (anon sin acceso en todas; `alquileres_portal_liquidaciones` sólo `service_role`), las 4 policies de Storage por carpeta, `verify_jwt` de las 2 edge functions vs `deploy.yml`, el cron (jobid 34, activo, URL hardcodeada + `x-sync-secret`), el `search_path` de las 3 RPC, el CSP de `alquileres.html` contra todo lo que el core carga (pdf.js, ExcelJS, worker, blob, fuentes), el orden de scripts, el lazy-load del iframe y la validación del `postMessage`, el `.gitignore` del HTML de 12 MB con datos de clientes (**no está en el repo**) y las 9 ediciones del core.

**Advisor tras los fixes (18/11)**: `anon_security_definer_function_executable` = **16** (sin cambios — la función nueva no es ejecutable por `anon`), `search_path_mutable` = **0**, `rls_enabled_no_policy` = **18** (baseline 17 + 1 intencional: `alquileres_snapshots_archive`, club "sólo service_role"), sin avisos nuevos.

### Testing

- `tests/alquileres-module.spec.js` → **80 tests** (estáticos + 2 behaviorales con el core real en `vm`/navegador).
- Harnesses: `tests/helpers/alquileres-nav-harness.html` (navegación adelante→atrás→re-cierre con y sin cambios, Dic→Ene) y `tests/helpers/alquileres-comps-harness.html` (subir PDF+imagen → IndexedDB → visor → quitar → render sin basura textual).
- Suite completa del proyecto: **692 passed, 0 failed** (18/11/2026).
- Guardas que no se pueden aflojar sin romper el módulo: anti-IIFE, colisión de nombres, retheme (sin colores claros en el core), `@media print` en blanco, CSP, orden de scripts, RLS/policies, `NO_VERIFY` de la función del cron, semántica del conflicto (`remoteMs !== localMs`), y la regla de la firma (re-cierre sin cambios **no** pisa el Historial).

---

## 🛒 Integración Mercado Libre

1. **Conexión OAuth 2.0** → `mlConnect` (tab Portales). **La suscripción de notificaciones se configura en el gestor de aplicaciones de ML** (applications.mercadolibre.com.ar → editar la app → callback URL `${SUPABASE_URL}/functions/v1/ml-webhook` + tópico **VIS Leads**): ML retiró el registro por API (`POST /users/{id}/topics/{topic}` responde 404). Los tópicos `questions`/`items` NO traen consultas de inmuebles.
2. **Publicación** → `mlPublishProperty` con validación de campos y fotos.
3. **Sincronización** → `ml-sync` (cron cada 5 min): precio, stock y estado, en ambas direcciones.
4. **Auto-reply** → plantillas por tipo de pregunta con variables.
5. **Webhook** → responde 200 inmediato y procesa en background (`EdgeRuntime.waitUntil` — ML desactiva tópicos si el callback tarda >~500 ms). Barrera real: binding (`application_id` + `user_id` de `ml_connection`) + re-fetch del recurso con el token del vendedor (los tópicos **no vienen firmados**). Parseo tolerante + `logRejectedPayload` guarda en `ml_webhook_events` todo lo que falle validación.
6. **Flujo de consultas de inmuebles** (2026-10-13): llegan como `vis_leads` (`/vis/leads/{uuid}`) y se procesan en `handleVisLeads`. **Claim atómico** entre topics: `questions` y `vis_leads` compiten por INSERT en el ledger `ml_questions` (UNIQUE `question_id`); quien pierde (23505) no actúa por su cuenta. La vía `questions` **nunca crea leads** (ML anonimiza la identidad en inmuebles): claima el ledger, responde con la plantilla y nada más. Los leads se crean solo desde `vis_leads` **con identidad** (nombre o email/teléfono/whatsapp); la misma persona en otra publicación se consolida en el lead existente (`mergeMlEventIntoLead` rellena campos, vincula la propiedad en `lead_properties` y deja traza en el historial) — nunca sobre etapas terminales.
7. **Importación inversa** → `mlImportFromML` trae publicaciones que existen en ML pero no en el CRM (⚠️ duplica las huérfanas DA-P0019/21/22/03 — cerrarlas antes de republicar).
8. **Acceso a leads de inmuebles — YA HABILITADO (verificado 14/12/2026)**: la suscripción dispara el webhook y **la lectura del detalle (`GET /vis/leads/{id}`) y del listado (`/vis/users/{id}/leads/buyers`) FUNCIONA**: el barrido `ml-vis-sweep` responde **200** (`days=30` → `found:5, missing:0`) y trae las consultas con nombre/teléfono/email. Ya no hay que pedirle nada a ML (el 403 `PA_UNAUTHORIZED_RESULT_FROM_POLICIES` era de 2026-10 y está resuelto). La red de seguridad es el propio barrido: `ml-vis-sweep` (cron cada 30 min) + `ml-vis-sweep-reconcile-daily` re-inyectan al webhook las consultas que ML no notificó (si ML vuelve a "dar de baja" los tópicos, las consultas siguen entrando con ≤30 min de demora). Señal de vida: `captura_heartbeats.canal='ml'` + `ml_webhook_events` topic `vis_leads` en `processed`.

Los tokens se guardan cifrados (AES-256-GCM) y nunca llegan al frontend. Estados de `ml_questions` en minúsculas (`unanswered`/`answered`); `ml_listings` usa `ml_status`/`last_sync`.

### ⚠️ Dos tablas trackean el estado ML — y el estado guardado es una conjetura

`ml_listings.ml_status` es lo que lee el módulo Propiedades; `property_ml_meta.status` lo refresca `ml-sync`.
**Las dos divergen con facilidad** (sólo `ml-publish` escribía la primera; sólo `ml-sync` la segunda).

- **Regla**: el estado guardado vale **sólo hasta el siguiente evento de ML**. Sin verificación continua es
  una conjetura → nunca se escribe el estado a mano: se encola `ml_enqueue(property_id,'update',ml_item_id)`
  y ML re-reporta su estado real a **ambas** tablas.
- **Re-sync de divergencias (auditoría 02/12/2026):** había 7 filas con `ml_listings.ml_status` ≠
  `property_ml_meta.status` (6 con meta NULL + 1 `closed`/`active`). Se encolaron los jobs 180538–180544
  (traza `ml_divergence_resync` en `audit_log`) y el resultado **verificado** fue **0 divergencias**: 6
  activas/activas + DA-P0001 cerrada/cerrada (ML confirma el item `closed`; ya estaba dada de baja).
- ⚠️ Un meta con `ml_item_id=NULL` (PR-P0001, publicación fallida) **no es sincronizable**: no hay item que
  consultar → su fix está en el **bloqueo de publicación**, no en el sync.
- **Items CERRADOS en ML** rechazan updates con 400 engañosos (`field_not_updatable` 240 /
  `item.price.not_modifiable` 339), idénticos a los de pre-activación → `ml-sync` parsea las `references`,
  reintenta sin los campos bloqueados y, ante fallo, hace un GET best-effort para registrar el estado REAL.
- **Quitar un item sin activar**: DELETE → 405 (no "closed" mentiroso) → `fetchItemStatus` hace GET
  best-effort, `closeMlItem` lanza `close_blocked_unactivated:<estado>:<mensaje>` y el remove path responde
  **409** `{code:'ML_ITEM_NOT_ACTIVATED'}` (accionable); el 404 conserva el clean-close.
- **Emojis en la descripción = update muerto**: ML rechaza `plain_text` con emojis/pictogramas (400
  `DESCRIPTION_PLAIN_TEXT_NOT_ALLOWED`) y el update llega **sin descripción**. `toMlPlainText()` en
  `_shared/ml.ts` se aplica en **todos** los envíos; el CRM/ficha/landing conservan el texto original.
- **Cola `ml_sync_queue` con dedup**: el eco sync→ML→webhook→enqueue generaba 42.676 jobs para **una**
  propiedad (la cola procesa 120/hora y los updates nunca llegaban). `ml_enqueue`/`ml_enqueue_batch` ahora
  ignoran el insert si ya hay un job `pending`/`processing` para la misma propiedad+operación. Cola sana:
  `count(*) WHERE status='pending'` < 20.
- **⚠️ `supabase-js` upsert = UPDATE PARCIAL (regla dura del módulo ML)**: el cliente manda
  `Prefer: missing=default` en los upserts ⇒ **las columnas que NO están en el payload se pisan con su
  default (NULL si no tienen default)**. Ejemplo real (corregido el 09/12/2026): el path de fallo de `ml-sync`
  hacía `upsert({property_id, last_sync_at, last_sync_status})` ⇒ **borraba `ml_item_id`, `status`, `permalink`
  y `price`** → al fallar un job se perdía el id del item (el sync siguiente decía "no tiene item en Mercado
  Libre") y el panel perdía el link a la publicación. **Reglas**: (1) todo upsert de `property_ml_meta` /
  `ml_listings` lleva el **set completo** (o el código que lo llama devuelve los valores previos); (2) para
  escribir UNA columna usar `.update()` — **nunca** un upsert parcial; (3) al agregar una columna nueva a esas
  tablas, revisar **todos** los upserts que las escriben (el guard `tests/ml-sync-convergencia.spec.js` falla
  si algún upsert de `property_ml_meta` omite `last_push_at`).
- **Borrado manual pendiente del dueño**: cerrar las publicaciones huérfanas DA-P0019/21/22/03 en el panel
  de ML antes de republicar. **"Importar desde ML" duplica propiedades** → no usar para esas.

---

## 📰 Integración Clasificados La Voz (publicación asistida + automatizada)

**La Voz no tiene API ni carga masiva** (verificado 2026-11-04: no hay API en FAQ/Términos/sitemap ni en los bundles del front; la única ruta JSON real es `/api/auth/me`; el portal está detrás de Cloudflare Turnstile). Por eso la publicación se automatiza con un **navegador real** (Playwright headed + perfil persistente): el CRM arma el aviso completo y el asistente lo publica en el panel de La Voz, sin API.

| Paso | Dónde | Qué hace |
|---|---|---|
| 1. Preparar | Botón de La Voz en la fila de Propiedades (o "Preparar todas" en Portales, o el propio asistente) | `lavoz-proxy` arma el aviso: título con el barrio, descripción, tipo, operación, ciudad/barrio mapeados, medidas, precio, fotos reescaladas a JPG (máx. 25) y avisos de lo que falta |
| 2. Copiar | Modal "Publicar en Clasificados La Voz" | Cada campo con botón de copiar + la ficha completa en un textarea |
| 3. Fotos | "Descargar fotos" | ZIP con `01-portada` (la foto portada del sistema = `image_urls[0]`) + `aviso-lavoz.txt` |
| 4. Publicar | **Asistente automático** (`npm run lavoz`) o, a mano, el panel de La Voz | El asistente abre el panel con tu sesión, llena el formulario campo por campo, sube las fotos (**portada de primera**) y publica |
| 5. Registrar | Automático (el asistente confirma) o "Marcar publicado" + URL | Queda `status='published'`, `published_at` y `expires_at` (avisos de 10 o 30 días) |

### 🎨 Estado del aviso en el ícono (2026-11-26)

El ícono de La Voz en la fila de Propiedades **pinta el estado real** del aviso (se lee de `lavoz_listings`, la misma tabla del panel de Portales):

| Color | Significado |
|---|---|
| 🔴 rojo | todavía **no** se publicó (falta subirlo y marcarlo publicado) |
| 🟢 **verde** | **ya fue publicado** (con link; si no se pudo capturar, el tooltip lo avisa) |
| 🟡 ámbar | publicado pero **vence en ≤ 7 días** |
| ⚪ gris | **vencido** → hay que renovarlo |

El ícono se refresca solo al confirmar o despublicar desde Portales (`window.adminApp.refreshLavozIcons`).

> **El panel de Portales usa la MISMA regla** (`lavozStatusEfectivo`): un aviso con link + fecha de publicación se muestra **"Publicado"** aunque su `status` guardado diga `ready`/`failed` (lo degradó un `prepare` viejo). Antes el panel decía "Listo para subir" mientras el ícono de Propiedades ya estaba verde — los dos paneles se contradecían (a fin de 11/2026: DA-P0002 y DA-P0013).
>
> Las dos reglas son **idénticas entre sí y a la del server** (`expireVencidos` + `prepare`): `expired` (o la fecha ya pasada sobre un aviso publicado/con link) → **Vencido**; `ready`/`failed` con link + fecha de publicación → **Publicado**; si no, el estado guardado. El chip "Vencido" de Portales es **gris** (como el ícono): el ámbar queda reservado para "publicado pero vence en ≤7 días". Hay un guard que corre las dos funciones sobre las mismas filas y falla si se contradicen (`tests/lavoz-estado-visual.spec.js`).
>
> **Los CONTADORES del panel usan la misma regla** (RPC `lavoz_portal_status`, migraciones `20261126000002` y `20261126000003`): antes contaban por el `status` crudo mientras la tabla mostraba el estado efectivo → el panel se contradecía solo ("3 publicados" arriba, 5 filas "Publicado" abajo). Ahora la RPC arma un `eff_status` con la misma fórmula que el front y el server. Verificado contra los 8 avisos reales: **5 publicados / 3 listos** en los tres lugares (tabla, contadores y CLI).
>
> **La CLI (`npm run lavoz:estado`) también**: `estadoEfectivo()` en `scripts/lavoz-publisher.mjs` aplica la misma regla (decía "3 publicados · 5 por publicar" con los mismos avisos que el panel mostraba como "5 publicados · 3 listos"). Además la cola de publicación ya no encola un aviso que en realidad está publicado.

### 📅 Fecha real de vencimiento (2026-11-26)

El modal "Marcar publicado" tiene un campo **"Vence el (fecha real en La Voz)"**: se escribe la fecha que muestra el portal (*Finaliza dd/mm/aaaa*) y **esa manda** sobre la duración (10/30 días). El aviso queda vigente hasta el final de ese día; si se deja vacío, se calcula con la duración. El server valida que la fecha sea futura y no pase de 400 días (`validarVencimiento` en `lavoz-proxy`). Antes el vencimiento siempre era `publicado + 10/30 días`, así que cualquier diferencia con el portal dejaba al CRM mintiendo.

- El día se toma en **hora Argentina** (`T23:59:59-03:00`): el aviso vence a la medianoche del día escrito, no a las 20:59.
- El panel avisa **antes** de mandar si la fecha no está en rango (`min` = hoy, `max` = hoy + 399 días, y el mismo chequeo en el confirm) → no llega un error 400 del server sin contexto. El límite real es **399 días** porque el server exige que el día entero entre en la ventana de 400.

### 🤖 Publicación automática en lote

```bash
npm run lavoz          # publica toda la cola de avisos
npm run lavoz:renovar  # renueva los avisos vencidos (o que vencen en 7 días)
npm run lavoz:discover # vuelca el esquema del formulario real (para ajustar el mapeo)
npm run lavoz:estado   # sólo lectura: la cola de avisos en la terminal

# Flags: --only DA-P0018  --limit 5  --dry (llena sin publicar)
```

- **La cola sale del CRM**: el asistente llama a `lavoz-proxy` (`list` → `prepare` → `confirm`); si no hay avisos preparados, él mismo hace `prepare_all`. No hay archivos sueltos ni pasos manuales en el panel.
- **Es auto-sanable**: los avisos con datos incompletos se re-preparan en cada corrida; si el dueño completa el dato en el CRM, se publican solos. Si siguen incompletos, el asistente los omite con el motivo.
- **Login humano, una sola vez**: la primera corrida pide iniciar sesión en La Voz y en el panel del CRM; el perfil persistente (`~/.lavoz-publisher-profile`) lo recuerda para siempre. El Turnstile de La Voz bloquea headless, por eso el navegador va headed. También se puede pasar `BH_ACCESS_TOKEN` para el CRM.
- **Mapeo del formulario**: `scripts/lavoz-mapping.mjs` (puro, testeado) llena los controles por palabras clave (label/placeholder/name/id) y los `<select>` por texto de la opción. Se ajusta con `npm run lavoz:discover` si La Voz cambia los labels.
- **Moneda (defensiva, 2026-11-22)**: el mapper expone `payload.moneda` y el asistente intenta completar "Moneda" en el Paso 4 sólo cuando confirma un control visible (evidencia de bundles públicos: `filters[price_currency]`). Si el wizard autenticado real difiere, lo loguea y no bloquea la publicación; no se cambia el contrato de moneda sin evidencia del flujo autenticado.
- **Lo que La Voz exige y nosotros no tenemos**: se completa con defaults editables (provincia = Córdoba, tipo de barrio = "Abierto", tipo de vendedor = "Inmobiliaria", duración = la de `lavoz_config`).
- **La portada manda**: las fotos se numeran `01-portada`, `02-foto`… y se suben en ese orden.
- **Verificación**: capturas de cada paso en `lavoz-shots/` (ignorado por git).
- **¿Se puede programar?** Sí (Programador de tareas de Windows → `npm run lavoz:renovar` cada semana), pero queda a mano a propósito: renovar un aviso puede tener costo según el pack y el navegador necesita la sesión viva.

- **La PORTADA es siempre la primera foto**: en el panel la estrella "usar como foto de portada" reordena `image_urls` y la ficha pública usa ese mismo orden; el mapper no reordena nada.
- **Avisos bloqueantes**: sin operación (venta/alquiler), sin precio o sin tipo mapeado → el aviso queda en `failed` con el motivo, no se publica a ciegas. La operación sale de `listing_type` y, si ese campo está vacío (datos viejos), del estado comercial `status` (`venta`/`alquiler`).
- **Taxonomía**: 9 subrubros de La Voz; 10 de nuestras 22 zonas existen como barrio (las 6 restantes se publican en Córdoba con la zona real en el texto y el aviso `sin_equivalencia`).
- **Costos**: sin pack, cada aviso muestra **1 sola foto** (básico). 12 fotos ⇒ Premium ($13.435/aviso) o la mejora "12 Fotos" ($3.183,51); 25 fotos ⇒ Súper Premium. El plan sugerido se calcula por cantidad de fotos.
- **Mapeos y contacto** en `lavoz_config` (editables por `super_admin` sin deploy). La cuenta de La Voz se dio de alta como Particular/Comercio: el tipo **Inmobiliaria** (y el logo CPI del convenio) lo habilita La Voz a pedido.
- **Tests**: unitarios del mapper (`tests/unit/lavoz-mapper.test.mts`) + guards del módulo (`tests/lavoz-module.spec.js`).

### 📥 Captación de consultas de La Voz (2026-12-14)

> **La Voz no tiene API, no tiene carga masiva y NO linkifica las URLs de la descripción.** Verificado el 14/12/2026 contra un aviso de otro anunciante con `http:www.krainmobiliaria.com.ar` en el texto: la URL queda como **texto plano**, sin `<a href>`. O sea: un "link de captura" dentro de la descripción no lleva a nadie a ningún lado.
>
> El canal real de las consultas es el bloque **"Contactar al Anunciante"** de La Voz (botones **Whatsapp** y **Teléfono** con los datos del anunciante, embebidos en el JSON de la página) o el **email**: la consulta llega a un WhatsApp/email y **nunca entra sola al CRM**. Sin WABA de Meta no hay forma de leer ese WhatsApp, y sin API no hay webhook ⇒ **la captación es ASISTIDA**, no automática.

La solución tiene dos partes:

**1. El aviso se publica con los canales correctos + la referencia del aviso.**
`lavoz_config.contacto` (WhatsApp + teléfono + email, cada uno opcional) se edita desde **Portales → La Voz → "Editar"** (`config_set`, sólo `super_admin`). **Decidido el 14/12/2026: se publica el `3516 15-8064`** (el de la cuenta de La Voz / el broker), NO el canónico del negocio (`3516 37-9651`): así el WhatsApp del botón "Contactar al Anunciante" y el de la descripción son **el mismo número** (una sola bandeja). El mapper (`_shared/lavoz.mapper.ts`) arma el bloque de consultas al final de la descripción con **TODOS** los canales configurados (antes era un `if/else-if`: salía uno solo) y agrega la **referencia del aviso** (`Ref. DA-P0023`) ⇒ el mensaje que llega por WhatsApp/email trae de qué aviso se trata, que es lo que permite atribuir la consulta a su propiedad. El corte por `MAX_DESC` se hace **antes** de pegar ese bloque, así el bloque de consultas nunca queda recortado a la mitad.

> ⚠️ Los avisos **ya publicados** siguen con la descripción vieja (sólo email, sin código): hay que **renovarlos** (`npm run lavoz:renovar`) o editarlos en La Voz para que lleven el teléfono y el `Ref. DA-P0000`. El panel permite elegir el aviso a mano, así que la captura asistida funciona igual mientras tanto.

**2. La consulta se registra en el CRM con un clic.**
Botón **"Registrar consulta"** en Portales → La Voz (general o el de cada aviso) → modal con aviso, teléfono, nombre, email opcional y **el mensaje pegado**. Si el mensaje trae el link del aviso (`/avisos/inmuebles/casa/5676473/...`) o nuestro código (`DA-P0023`), **el aviso se detecta solo**.

Server: `lavoz-proxy` action **`lead_create`** → `_shared/lavoz-leads.ts` (módulo puro, el mismo patrón de ingesta que RELA):

- crea o **consolida** el lead (`source='lavoz'`, `stage='nuevo'`, `property_id` + `lead_properties`);
- deja la nota en `lead_activities` (título "Consulta de La Voz · Aviso DA-P0023");
- arranca el **SLA de primer contacto** (`ensureFirstContactTask`) y el `next_followup_at`;
- **dedupe** por email o últimos 10 dígitos del teléfono, primero dentro de `source='lavoz'` y después en cualquier canal (la misma persona no queda con dos leads) — **nunca** sobre etapas terminales (`cerrado_ganado`/`cerrado_perdido`);
- resuelve la propiedad por código interno, por id de aviso de La Voz o por la fila de `lavoz_listings`;
- deja traza en `audit_log` (`action='lavoz_lead_create'`).

Los leads de La Voz son los que cuenta `bh_captacion_lavoz()` (canal sin API) en el panel de captación.

> **Lo que sigue siendo manual**: el paso de leer el WhatsApp/email y pegar el mensaje. Todo lo demás (alta del lead, vínculo con la propiedad, timeline, SLA, dedupe, auditoría) lo hace el CRM.

---

## 🔗 Integración RELA (ZonaProp)

> Sección agregada el 02/12/2026. RELA tenía 20 menciones sueltas en el README pero **ninguna sección**:
> es un módulo completo (5 tablas, 4 edge functions, preflight, catálogo, callbacks y SLA de primer contacto).

**Estado (02/12/2026, medido contra producción):** la integración está **implementada, publicada y
verificada**: hay **29 avisos `PUBLISHED`/`ONLINE`** en `rela_listings`, **3 `PENDING`**, **2 `UNPUBLISHED`/
`OFFLINE`** y **13 `BLOCKED`** (12 por propiedades ya vendidas = no publicables + 1 por zona sin mapear).
`rela_config` ya apunta a **producción** (`environment='production'`, `base_url=https://api-zp-open.navent.com`,
`codigo_inmobiliaria=30662083`, `plan_default=SIMPLE`, `contacto_telefono` **configurado**,
`dry_run=false`). Ver "Lo que sigue pendiente" más abajo.

### Componentes

| Componente | Ubicación | Rol |
|---|---|---|
| Proxy API | `supabase/functions/rela-proxy` | Operaciones RELA desde el panel (OAuth, catálogo, sync, preflight, publish) |
| Callbacks | `supabase/functions/rela-callbacks` | Recibe los callbacks de publicación de RELA |
| Ingesta de contactos | `supabase/functions/rela-contacts` | **Único** punto de ingesta de consultas de RELA → CRM |
| Sync periódico | `supabase/functions/rela-sync` | Cron de sincronización de avisos |
| Mapper canónico | `supabase/functions/_shared/rela.mapper.ts` | `esPublicable()` + `preflightRela()` (puro, testeado) |
| Ventanas de fecha | `supabase/functions/_shared/rela-dates.ts` | Rango ART del polling de contactos (puro, testeado) — `toDate` EXCLUSIVO |
| Ingesta de leads | `supabase/functions/_shared/rela-leads.ts` | `ingestRelaContact()` → crea/consolida el lead |
| Tablas | `rela_config`, `rela_tokens`, `rela_catalog_cache`, `rela_listings`, `rela_webhook_events` | 5 tablas con RLS |
| Panel | tab **Portales** → sección RELA (`admin-portales.js`) | Preflight, catálogo, sincronización, estado |
| Guías | `docs/integrations/RELA.md` · `docs/integrations/RELA-CORTE-A-PRODUCCION.md` | Estado, configuración y corte a producción |

### El preflight (sólo lectura) y la regla "publicable"

El botón **"Validar todos"** (Portales → RELA) llama a la action `preflight` de `rela-proxy`: **no llama a
RELA, no publica y no escribe** `rela_listings`. Clasifica en **listos / bloqueados (con el motivo exacto) /
fuera de cola** y agrupa las zonas sin mapear con los avisos que dependen de cada una.

> ⚠️ **"Bloqueado" ≠ "no publicable"** (fix 07/11/2026): el panel decía "18 bloqueados" cuando el problema
> real eran **5 avisos** — 13 filas eran propiedades ya vendidas (nunca se publican → quedan fuera de la
> cola, no son un error). Además, un dry-run sobre una propiedad vendida **pisaba a `BLOCKED` una fila
> `PUBLISHED`** (se perdía el estado de un aviso vivo). Corregido en 3 capas: la RPC `rela_portal_status()`
  (nueva métrica `not_publishable`), el `rela-proxy` (guard `esPublicable()` **antes** del upsert + nunca
> pisar `PUBLISHED`) y el mapper canónico. **Guard de drift**: `tests/rela-preflight.spec.js` falla si las
> dos copias de la regla se divergen.

**Zonas resueltas (09/11/2026):** la sandbox volvió (venía caída con HTTP 521) y se caminó el árbol de
Córdoba → **Villa Carlos Paz = `V1-C-1002226`**. En sus 39 barrios **no existen** `loma del tigre`,
`la alfonsina` ni `san javier del lago` → patrón `sin_equualencia`: los 3 se mapean a la ciudad y el barrio
real queda en la descripción del aviso. `ubicacion_map` quedó en **20 zonas**. Para leer la API desde la
base, `net.http_get` **exige** `timeout_milliseconds := 30000` (el default de 5 s de pg_net expira).

### Lo que sigue pendiente (comercial, no técnico)

- **La publicación funciona** (auditoría del 02/12/2026): 29 avisos `PUBLISHED`/`ONLINE` (19 `SIMPLE`,
  9 `DESTACADO`, 1 `HOME`), con **6 publicaciones exitosas el 01–02/12**. DA-P0001 quedó `UNPUBLISHED`/
  `OFFLINE` (ya había perdido su slot).
- **⚠️ Los "3 zombies" se resolvieron solos**: DA-P0002 y HS-P0002 hoy están `PUBLISHED`/`ONLINE` y son
  gestionables → son avisos importados legítimos de propiedades activas: **no pedir su borrado a Navent**.
- **⚠️ `ERR-0500` ("Elige el tipo de transaccion") en HS-P0003 es el engaño documentado de "sin créditos"**
  (lógica en `rela-proxy` L702-723): el mapper **siempre** manda `operacion: VENTA` derivado de
  `properties.status` → no es un problema de payload ni de `listing_type`.
- **Token de sandbox contra API de producción**: `rela_tokens.access_token` (obtenido el 30/11/2026, vigente
  hasta 2036) es del ambiente **sandbox**, pero `rela_config.base_url` ya es **producción** → las consultas
  directas desde la base dan **401 `invalid_token`**. La única forma de consultar la disponibilidad real es el
  botón **Stock** del panel (200 = binding OK).
- **Créditos/pack**: QuintoAndar cerró el ticket `SP-61526` como *"Resuelta — Esperando por el cliente"*
  (esperan que se contrate el pack). El borrador de seguimiento está en
  `docs/integrations/RELA-EMAIL-SP61526-SEGUIMIENTO-20261202.md`; el plan, en
  `docs/integrations/RELA-PLAN-20261202.md`.
- **Binding con QuintoAndar**: `GET /v1/inmobiliarias/30662083/disponibilidad` → 409 *"no pertenece a la
  integracion 20354"*; `GET /v1/inmobiliarias` → `{"total":0}`; `GET /v1/configuracion/callbacks` → 500 (falta
  permiso de administración de la integración). Se verifica con el botón **Stock** del panel → 200 = binding OK.
- **API**: el host de **producción** es `https://api-zp-open.navent.com` (401 sin token; los tokens son por
  ambiente). Configuración: `RELA_BASE_URL` + `environment=production` + credenciales de producción.
- **El token de RELA está en claro** en `rela_tokens.access_token` → se consulta el catálogo **desde la base**
  con `net.http_get`; el token nunca sale al navegador.
- **Hilo con el proveedor**: email enviado el 09/11/2026 con asunto exacto
  `SP-61526 Fwd: Solicitud de información para integración con Zonaprop` (firmado por Facundo Herrera
  Orquera). Copia: `docs/integrations/RELA-EMAIL-QUINTOANDAR.md`.

### SLA de primer contacto (02/12/2026)

**Hallazgo P1**: los leads RELA nacían **sin tarea ni `next_followup_at`** (11 de 12 en `nuevo` sin tarea,
12/12 sin plazo) → el motor de alertas los ignoraba por diseño y nadie los atendía.

- **Fix**: `ingestRelaContact()` (en `_shared/rela-leads.ts`) es el **único** punto de ingesta (callbacks +
  cron `rela-sync` + botón `rela-contacts` pasan por ahí) → ahora llama a `ensureFirstContactTask()` en
  **ambos** caminos (lead nuevo y consolidado) con `channelLabel: 'ZonaProp'`. **NO** se pasa `assignedTo`:
  el helper relee el `assigned_to` real del lead (el reparto puede haberlo cambiado).
- **Backfill de los existentes**: `docs/auditoria/rela-sla-backfill-20261202.sql` (idempotente, ejecutado
  con OK del dueño: 6 tareas + 2 `next_followup_at`, traza `rela_sla_backfill` en `audit_log`). Semántica
  idéntica al helper: no terminales, `last_contacted_at IS NULL`, con teléfono o email, dedup por tarea
  "Primer contacto%" viva.
- **Chip "Sin primer contacto"**: filtro en el CRM (`crmNoContactWrap` en `admin.html` +
  `_noContactFilter` en `admin-crm.js`) → leads abiertos con `last_contacted_at IS NULL`, **cualquier
  origen**, con conteo GLOBAL en el chip (head count, no hereda los otros filtros; en 0 se oculta salvo que
  esté activo). El badge de Bandeja ya contaba los `nuevo` sin contacto (4º componente de `mi_bandeja`).
- **Guards**: `tests/rela-contacts-poll.spec.js` (SLA en `ingestRelaContact`) + `tests/crm-no-contact.spec.js`.
  ⚠️ `tests/tipo-cliente-colega.spec.js` evalúa `applyBaseFilters` en sandbox → si se agrega una flag nueva
  de filtro hay que declararla en su sandbox.

### Errores en el panel

`relaFriendlyError()` en `admin-portales.js` traduce el crudo a un mensaje accionable ("La API de ZonaProp
está caída…"). Se aplica en el embudo único `relaApiCall` (401/409/521/red), en el toast de Catálogos (los 5
fallando a la vez muestra el motivo real, no "5 con error") y en el de Reconciliar (si **toda** la lista vino
con error ya no dice "N avisos consultados" — mentía).

### Incidente 08/12/2026: el día en curso NUNCA entraba (`toDate` exclusivo)

**Síntoma**: el empleador reportó *"HOLA FACU 3516 74-4170, NO INGRESO AL CRM"* — una consulta de
ZonaProp del **08/12/2026 12:41 ART** (Lucrecia, `lucreciarindertsma@gmail.com`, aviso `DA-P0023`,
`id` 324617238) no existía en `leads` ni en `rela_webhook_events`.

**Causa raíz (medida contra la API real, no inferida)**: el rango de `GET /v1/inmobiliarias/{codigo}/mensajes`
es **`[fromDate, toDate)` → `toDate` es EXCLUSIVO**, y la API fecha los contactos por el día **ART (UTC-3)**.
El poll pedía `toDate = hoy` ⇒ **el día en curso quedaba fuera siempre** (el lead entraba recién al día
siguiente). Evidencia medida el 08/12/2026:

| Consulta | Filas |
|---|---|
| `fromDate=20261208&toDate=20261208` | **0** (mismo día → exclusivo) |
| `fromDate=20261208&toDate=20261209` | trae el contacto del 08/12 |
| `fromDate=20261124&toDate=20261125` | trae el del 24/11 22:18 ART (= 25/11 01:18 UTC → **el día es ART**) |
| `fromDate=20261201` (sin `toDate`) | 9 filas → `fromDate` es inclusivo |

**Fix (3 capas, todas en `_shared/rela-dates.ts` + `_shared/rela-leads.ts`)**:

1. **Ventana exacta calculada en cliente** (`relaDateRange`): `toDate` = **el día siguiente** ⇒ la ventana
   cubre hoy + los `days` días previos (superset de la ventana vieja: nunca se pierde un contacto anterior).
2. **Rango pedido al servidor con margen ±2 días** (`relaServerRange`): absorbe un cambio de semántica del
   API (exclusivo/inclusivo, UTC vs ART).
3. **Filtro DEFINITIVO en el cliente** (`artDayStartMs` + `enVentanaRela`): recorte exacto por día ART.
   Sin `fecha` no se puede clasificar → **se conserva** (preferimos importar de más antes que perder un lead).

**Red de seguridad**: si el rango server-side vuelve **vacío**, el poll reintenta **sin rango** (trae el
histórico reciente, que el API ordena por fecha desc) y el filtro del cliente decide. Así, si Navent cambia o
rompe el filtro por fecha, el módulo **no se queda ciego** (justo lo que pasó el 08/12).

**Módulo puro y testeado**: `supabase/functions/_shared/rela-dates.ts` (sin I/O) + `tests/unit/rela-dates.test.mts`
(`node --test`, 8 casos: exclusividad, ART vs UTC, margen del servidor, días inválidos, sin-fecha).
Guards estáticos en `tests/rela-contacts-poll.spec.js` (4 checks nuevos). La lógica de fechas **no** se
duplica en el motor: `rela-leads.ts` la importa.

**Backlog (medido)**: **1 solo lead perdido** (el de Lucrecia). Los 38 anteriores sí entraron.

---

## 💬 Chat omnicanal (Zernio)

**Estado:** API key activa en producción (envío saliente operativo). Entrada de mensajes vía `zernio-sync` (cron cada 2 min): pull incremental de conversaciones con actividad nueva → los INSERT disparan el realtime del panel. El webhook push (`zernio-webhook`) está construido y verificado, pero requiere configuración manual en el dashboard de Zernio (acceso del dueño) — ver `CONECTAR_ZERNIO_CHAT.md` §4.

| Componente | Ubicación | Estado |
|---|---|---|
| Webhook receptor | `supabase/functions/zernio-webhook` | ✅ `verify_jwt` OFF |
| Proxy API | `supabase/functions/zernio-proxy` | ✅ `verify_jwt` ON |
| Frontend | tab Chat Redes (`admin-app.js`) | ✅ `super_admin` y `broker` |
| Base de datos | 5 tablas `zernio_*` | ✅ RLS + triggers |
| Guía | `docs/integrations/CONECTAR_ZERNIO_CHAT.md` | ✅ |

**Acciones del inbox:** ver contexto lateral (propiedad/lead/visitas), crear lead, agendar visita, asignar broker, marcar leído y enviar mensaje.

**Auto-curación y diagnóstico del sync (03/12/2026):** el cron solo traía mensajes de conversaciones con actividad nueva → las importadas antes quedaban vacías para siempre ("Sin mensajes aún"). Ahora `zernio-sync` también importa mensajes de conversaciones con 0 mensajes en DB (máx 3 por corrida). Acciones manuales con `x-sync-secret`: `backfill_messages` (trae mensajes de todas las conversaciones, dedup por `platform_message_id`), `diagnose` (respuesta cruda de la Inbox API + prueba de upsert) y `diagnose_messages` (mensajes crudos de una conversación). Guards: `tests/zernio-chat.spec.js` + `tests/chat-redes-ui.spec.js` (harness con datos reales).

**Media y mejoras del módulo (03/12/2026):** adjuntos IG **inline** (imágenes/GIFs/videos/audios + lightbox en la app + refresco de assets vencidos vía proxy), composer **siempre habilitado**, **avatares** de contacto (`contact_avatar`, migración `20261203000001`), **badge de no leídos preciso** (se corrige aunque no cambie la conversación), **typing indicator** en el composer, y **linkify + preview de fichas** propias en los mensajes. **Bugs reales del envío corregidos**: campo `message` (no `text`), `accountId` en el body (no en query), y `attachments` como array. **Limitación de Meta**: para IG business no se puede escribir primero fuera de la ventana de 24 h (verificado con envío real, subcode 2534022) — la única vía oficial para contactos viejos es **WhatsApp con plantillas**.

---

## 🛡️ Centro de Supervisión

- **Reglas configurables** ejecutadas con `pg_cron` cada 5 min (`evaluate_supervision_rules`); el motor soporta `filter.contains` (changed_fields) y `filter.equals` con whitelist de campos (`status`, `table_name`) — un `equals` con campo desconocido no filtra pero no rompe. `role_change_detection` quedó deshabilitada por duplicar a `privilege_escalation_attempt`.
- **Alertas** con severidad y asignación. Las que no vienen de reglas: `lead_followup_overdue` (las genera `crm_queue_followup_alerts()`) y `crm_email_broken` (las genera `notify-new-lead`).
- **Anomalías** estadísticas/ML vía cron SQL `supervision-anomalies-15min` + baselines hourly.
- **Risk scoring** por usuario con factores explicables.
- **Notificaciones**: canal actual = **digest semanal vía Brevo** (cron `supervision-digest-weekly`, lunes 11:00 UTC = 08:00 ART) a la casilla compartida de los dueños (`bienenhaus.propiedades@gmail.com`, en `app_settings.integrations.supervision_digest_recipients`). `supervision-notify`, `supervision-notifications` y `supervision-ml-anomaly` quedaron como stubs 410.
- **API de consulta** (`supervision-api`, `verify_jwt` **OFF** en producción — valida `super_admin` + rol dentro de la función, límite 60 req/min; el README decía "ON" y era stale).
- **Retención y purga**: `purge_supervision_daily` (usa `COALESCE(resolved_at, dismissed_at, created_at)` — la tabla no tiene `updated_at`).
- **UI**: `admin-supervision-panel.js` es un shim (gate `super_admin` + delegación); la UI real vive en `admin-supervision.js` (Equipo/Feed/Errores/Alertas). El panel viejo de ~90 KB fue retirado.
- **Stats SIN truncación (auditoría global 19/12/2026, M1)**: las 6 consultas de KPI/tarjetas que leían `audit_log` desde el cliente con `.limit(1000..3000)` (que con ~5.000 filas/día de ingesta quedaban **siempre** truncadas — y PostgREST capa a 1000 de todos modos) ahora pasan por 6 RPCs `SECURITY DEFINER` con agregación server-side y gate interno `is_super_admin(auth.uid())` (EXECUTE: sólo `authenticated`; anon ✗): `bh_sup_today_stats` · `bh_sup_last_activity` · `bh_sup_user_summary` · `bh_sup_week_comparison` · `bh_sup_top_entities` · `bh_sup_user_7day`. La regla de "activo" (`computeActiveMs`: gaps ≤ 30 min + 5 min) vive en el SQL (`active_ms`). Migraciones `20261219000003` (+ fixes `...004`/`...005`, detectados por la verificación del path de permiso antes del push). Guard: `tests/auditoria-global-20261219.spec.js`.

---

## ⚡ Edge Functions

### Helpers compartidos (`_shared/`)

| Archivo | Propósito |
|---|---|
| `auth.ts` | `requireAdmin` / `isAdmin`: valida Bearer JWT + rol |
| `cors.ts` · `http.ts` | Headers CORS, `jsonResponse`, `optionsResponse`, allowlist de origins |
| `crypto.ts` | AES-256-GCM (clave PBKDF2 derivada de `CRYPTO_SECRET`) |
| `ml.ts` · `ml.schemas.ts` | Cliente API Mercado Libre + schemas Zod |
| `rate-limit.ts` | Sliding window log en `rate_limit_logs` |
| `audit.ts` | `auditEvent`, `auditSensitiveAction`, `trackToolUsage`, `auditError` |

### Funciones versionadas en el repo (68) y estado de deploy

**Estado al 19/12/2026** (auditoría global): **68 funciones en el repo** (`supabase/functions/*` con
`index.ts`) y **73 desplegadas** = **67 del repo** + **6 legacy** que viven **solo en el dashboard**: los
stubs 410 (`tmp-gen-jwt`, `cta-test`, `visits-reminders`) y el **trío ML legacy eliminado del repo el
19/12/2026** (`ml-api`, `ml-auth`, `ml-callback` — 0 llamadores, reemplazados por `ml-oauth` self-contained;
su borrado en producción es manual, pendiente del dueño). `convert-image` está en `EXCLUDED_FUNCTIONS` →
nunca se deploya. (Verificado contra producción el 02/12/2026 con `list_edge_functions`: 70 deployables
en el repo de ese momento.)
El CI deploya todas las demás en cada push a `main` con el mapa `verify_jwt` de `deploy.yml`.
**Guard global**: `tests/functions-deploy.spec.js` falla si una función queda excluida sin motivo documentado, si una función
llamada sin JWT (cron/trigger/webhook/callback/pre-login) falta en `NO_VERIFY`, o si alguna de las dos
listas tiene nombres zombie.

> ⚠️ **Semántica del flag `verify_jwt` (trampa del CLI)**: `supabase functions deploy` **sin**
> `--no-verify-jwt` **NO resetea** un flag ya existente (producción conservó el OFF de un deploy manual
> durante 5 corridas de CI aunque el repo decía ON) y una función **nueva** sin flag nace con
> `verify_jwt` ON. La lista `NO_VERIFY` de `deploy.yml` es la **única fuente de verdad** del mapa real.

> 📋 **Tabla completa: una fila por función (68)**, con el `verify_jwt` real leído de `deploy.yml` y el
> propósito de cada una. El guard `tests/readme-freshness.spec.js` (check 10) falla si esta tabla y
> `deploy.yml` dejan de coincidir. Las 6 legacy que sólo viven en el dashboard (`tmp-gen-jwt`, `cta-test`,
> `visits-reminders`, `ml-api`, `ml-auth`, `ml-callback`) **no** están en la tabla porque no tienen código
> en el repo (las 3 últimas se eliminaron el 19/12/2026 — auditoría global N1/N2).

| Función | `verify_jwt` | Propósito |
|---|---|---|
| `agent-daily-digest` | **OFF** (cron) | Digest diario por agente ("Mi día": tareas, visitas, leads) — 08:00 ART, `x-sync-secret` |
| `alquileres-contract-reminder` | **OFF** (cron) | Avisos de vencimiento de contratos de alquiler → tareas del CRM (08:00 ART) |
| `alquileres-month-reminder` | **OFF** (cron) | Recordatorio de cierre de mes de la administración de alquileres (días 2 y 3, 12:00 ART) |
| `alquileres-portal-publish` | **ON** | Publica la liquidación de alquiler en el portal del propietario (el controlador lo llama con el JWT del operador) |
| `backup-snapshot` | **OFF** (cron) | Snapshot lógico diario 04:00 ART → bucket privado `backups` (retención 30 días) |
| `check-password-hash` | **OFF** (pre-login) | HIBP k-anonymity: consulta el hash de la contraseña antes del login (sin exponerla) |
| `cloudinary-sign` | **OFF** (valida el JWT dentro) | Firma de uploads a Cloudinary con allowlist de carpetas (subida directa desde el navegador) |
| `contact-submit` | **OFF** (pública, pre-login) | **ÚNICO punto de entrada de leads públicos**: honeypot, rate limit 5/h por IP, dedup 60 días (email / últimos 8 dígitos), `consent_at`, UTMs y `kind: 'whatsapp'`. NUNCA revocar su RLS de INSERT |
| `convert-image` | — (excluida) | Conversor de imágenes. Única función en `EXCLUDED_FUNCTIONS` → **no se deploya desde CI** |
| `cron_exclusivity_renewals` | **OFF** (cron) | Renovaciones de exclusividad (avisa y crea tareas) |
| `exclusive-expiry-alert` | **OFF** (cron) | Aviso de exclusividad por vencer + tarea al agente (excluye propietarios inactivos) |
| `ficha` | **OFF** (legado) | Redirector `/ficha?code=X` → la ficha estática (`/fichas/CODE.html`) |
| `ficha-publish` | **ON** (stub 410) | **Stub 410** deprecado (2026-10-11): el pipeline canónico es `scripts/generate-ficha.mjs` vía CI |
| `ics-feed` | **OFF** (token en la URL) | Calendario ICS por agente — los clientes externos (Google/Apple/Outlook) piden `?token=<agents.ics_token>` y no pueden mandar JWT |
| `lavoz-proxy` | **ON** | Clasificados La Voz — publicación **asistida**: arma el aviso (texto + fotos con la portada primero) y trackea estado/vencimiento (La Voz no tiene API) |
| `lead-tasks-reminder` | **OFF** (cron) | Recordatorio real de tareas de lead (`lead_tasks.remind_before_minutes` + `reminder_sent_at`), cada 15 min |
| `manage-users` | **OFF** (valida JWT + rol dentro) | Usuarios: `invite`, `create-direct`, `set-role`, `update-user`, `update-self` |
| `ml-answer-question` | **ON** | Responde una consulta de ML con la plantilla de auto-reply |
| `ml-bulk-enqueue` | **ON** | Encola en lote operaciones de sync/publicación (`ml_sync_queue`) |
| `ml-categories` | **ON** | Catálogo de categorías de ML (cacheado en `ml_listings`) |
| `ml-config` | **ON** | Configuración de la conexión ML (incluye auto-reply y settings) |
| `ml-disconnect` | **ON** (valida JWT/rol dentro) | Desconecta la cuenta de ML y revoca los tokens |
| `ml-import-listings` | **ON** | Importa listings de ML a propiedades (**duplica**: no usar en publicaciones huérfanas) |
| `ml-listing-types` | **ON** | Catálogo de tipos de publicación de ML |
| `ml-metrics` | **ON** | Métricas de ML para el panel (consultas, publicaciones, sincronizaciones) |
| `ml-oauth` | **OFF** (OAuth) | Conexión OAuth 2.0 con Mercado Libre — flujo **self-contained** (inicia y recibe el callback vía `ml_oauth_states`; el legacy `ml-callback` se eliminó el 19/12/2026) |
| `ml-portal-status` | **OFF** (panel) | Estado del portal ML (credenciales, estado de sync, consulta de listings; con `leads=1&import=1` reinyecta el historial) |
| `ml-publish` | **OFF** (panel) | Publicación y actualización de items en ML (valida descripción sin emojis: `toMlPlainText`) |
| `ml-questions-sweep` | **OFF** (cron) | Barrido de consultas ML cada 10 min (**red de seguridad** si ML cae: reinyecta al webhook) |
| `ml-revoke-tokens` | **ON** | Revoca los tokens guardados de la conexión ML |
| `ml-sync` | **OFF** (cron) | Sync bidireccional de publicaciones (cola `ml_sync_queue`, dedup por propiedad+operación) |
| `ml-sync-import` | **ON** (JWT o `x-sync-secret`) | Importación inversa desde el panel admin |
| `ml-vis-sweep` | **OFF** (cron) | Barrido de `vis/leads` de los últimos 3 días (red de seguridad de las consultas con identidad). Ventana ampliable por body (`{"days":30}`) para la pasada diaria de reconciliación |
| `ml-webhook` | **OFF** (webhook externo) | Notificaciones de ML: `questions` (claim + auto-reply, **nunca** crea leads) y `vis_leads` (identity gate + consolidación) |
| `monthly_commission_liquidation` | **OFF** (cron) | Liquidación mensual de comisiones (día 1, 02:00 UTC) |
| `notify-new-lead` | **OFF** (trigger SQL) | Email de lead nuevo al agente (Brevo). La llama el trigger `notify_new_lead()` vía pg_net, **sin JWT** → con `verify_jwt` ON el gateway responde 401 y los emails mueren en silencio |
| `owner-tasks-reminder` | **OFF** (cron) | Recordatorio de tareas de propietarios (`owner_tasks`), cada 15 min; excluye propietarios inactivos |
| `process-retention-policies` | **OFF** | **Stub aspiracional**: requiere la tabla `trash_retention_policies` que nunca existió — documentada, no usar |
| `rela-callbacks` | **OFF** (callback de QuintoAndar) | Callbacks de RELA (publicación, consultas, stock) → ingestión al CRM |
| `rela-contacts` | **ON** (panel) | Ingesta de contactos de RELA → CRM con **SLA de primer contacto** (`ensureFirstContactTask`). El cron `rela-contacts-poll` llama a `rela-sync` con `x-sync-secret` |
| `rela-proxy` | **ON** | Proxy de la API de RELA para el panel (preflight, prepare, confirm, unpublish) |
| `rela-sync` | **OFF** (cron) | Sync de avisos RELA (publicables vs. bloqueados) |
| `social-auth-facebook` | **OFF** (OAuth (callback sin JWT)) | OAuth de Meta para **Páginas de Facebook** (misma app que Instagram) |
| `social-auth-instagram` | **OFF** (OAuth (callback sin JWT)) | OAuth de Meta para Instagram (mismo patrón: `state` firmado + `requireAdmin`) |
| `social-auth-tiktok` | **OFF** (OAuth (callback sin JWT)) | OAuth de TikTok (Login Kit + Content Posting API) |
| `social-auth-youtube` | **OFF** (OAuth (callback sin JWT)) | OAuth de Google (YouTube): popup + `postMessage`; el callback vuelve por redirect sin JWT → se protege con `state` firmado (HMAC) + `requireAdmin` en el `start` |
| `social-comments` | **ON** | **Bandeja de Consultas** (FB/IG/YT): `list`, `reply`, `moderate`, `sync`, `create_lead`, `webhook_info`, `subscribe` |
| `social-comments-sweep` | **OFF** (cron) | **Barrido horario de comentarios FB/IG** (mismo motor que el botón "Sincronizar", extraído a `_shared/social-comments.ts`): red de seguridad cuando Meta deja de entregar comentarios por webhook. Idempotente (`upsert` con `ignoreDuplicates`) |
| `social-facebook` | **ON** | Publicación en **Páginas** de Facebook: `profile`, `upload_temp`, `create`, `status`, `media_info`, `delete`, `cleanup_temp` |
| `social-instagram` | **ON** | Publicación y administración en Instagram (`profile`, `media`, `upload_temp`, `create`, `status`, `publish`, `media_info`, `delete`, `cleanup_temp`) |
| `social-publish-youtube` | **ON** | Subida **resumable** a YouTube (bytes directo del navegador a Google, nunca por Supabase/Cloudinary): `init` → `complete` / `fail`, más `dry_run` |
| `social-tiktok` | **ON** | Publicación en TikTok: `profile`, `upload_temp`, `create`, `status`, `cleanup_temp` (**no** hay endpoint de borrado en TikTok) |
| `social-webhook-meta` | **OFF** (webhook externo) | Webhook de Meta (FB + IG): verificación GET + POST firmado con `X-Hub-Signature-256` (HMAC timing-safe). **Nunca crea leads**: deja el comentario en la bandeja |
| `social-youtube-comments` | **ON** | Comentarios del canal: `comments_list`, `comments_inbox`, `comment_reply`, `comment_heart`, `comment_moderate`, `comment_lead` |
| `social-youtube-studio` | **ON** | Backend del Studio de YouTube (`channel`, `videos`, `analytics`, `playlists`, `videos_sync_public`, `settings_*`, `audit_log`, …) |
| `supervision-api` | **OFF** (valida `super_admin` dentro) | API externa del Centro de Supervisión (rate limit 60/min) |
| `supervision-digest` | **OFF** (cron) | **Digest semanal** (lunes 08:00 ART) a `bienenhaus.propiedades@gmail.com` vía Brevo |
| `supervision-ml-anomaly` | **OFF** (stub 410) | **Stub 410** deprecado: la detección ML la hace el cron SQL `supervision-anomalies-15min` |
| `supervision-notifications` | **OFF** (stub 410) | **Stub 410** deprecado: las preferencias viven en `app_settings`, no en `notification_preferences` |
| `supervision-notify` | **OFF** (stub 410) | **Stub 410** deprecado (Fase 2, 2026-10-12): lo reemplaza el digest semanal |
| `tasacion-submit` | **OFF** (pública, pre-login) | Pedido de tasación del sitio público: crea **lead** (`source='tasacion'`) + actividad. **NUNCA** inserta en `tasaciones` (el wizard es del agente) |
| `track-event` | **OFF** (pública, pre-login) | Medición first-party sin cookies: recibe los eventos de `assets/js/tracking.js` (whitelist de 19, rate limit 60/min, sin IP/PII) y los escribe en `page_events` |
| `trigger_commission_on_close` | **OFF** (evento / cron) | Genera la comisión del agente al cerrar una operación |
| `visits-process-reminders` | **OFF** (cron) | Procesa los recordatorios de visita (24 h y 2 h antes) y las reprogramaciones |
| `zernio-proxy` | **OFF** (valida JWT + rol staff dentro) | Chat: `send_message`, `mark_read`, `typing`, `list_accounts`, `backfill_*`, `diagnose` (super_admin; broker: send/typing/mark_read en conversaciones propias) |
| `zernio-sync` | **OFF** (cron) | Pull incremental de Zernio cada 2 min → INSERTs que disparan el realtime del panel (secret `x-sync-secret` en `zernio_config`) |
| `zernio-webhook` | **OFF** (webhook externo) | Recibe webhooks de Zernio (HMAC timing-safe, dedup, persistencia) — **pendiente registrar** en el dashboard de Zernio |

### Crons activos verificados (15/12/2026, `pg_cron` — 43 jobs, todos activos)

| Grupo | Jobs |
|---|---|
| **Mercado Libre** | `ml-sync-every-5-min` (`*/5`) · `ml-questions-sweep` (`*/10`) · `ml-vis-sweep-every-30-min` (`*/30`, red de seguridad de leads ML) · `ml-vis-sweep-reconcile-daily` (03:35 UTC, ventana 30 d) · `ml-webhook-events-purge-daily` (07:45) |
| **Zernio** | `zernio-sync-every-2-min` (`*/2`) |
| **Visitas y encuestas** | `visits-reminders` (`*/15` → llama a `visits-process-reminders`) · `survey-reminders-daily` (15:00 UTC) |
| **Tareas y leads** | `owner-tasks-reminder` (`*/15`) · `lead-tasks-reminder` (`*/15`) · `lead-reparto-daily` (12:05 ART) · `agent-daily-digest` (11:00 UTC) · `crm-followup-alerts` (12:00) · `crm-stale-leads` (lunes 12:00) · `crm-overdue-visits` (`15 * * * *`) · `crm-operacion-proactiva` (14:30) |
| **Alquileres** | `alquileres-month-reminder` (`0 15 2,3 * *` = días 2 y 3, 12:00 ART) · `alquileres-contract-reminder` (11:00 UTC) · `bh-alquileres-snapshots-retention` (11:15 UTC) |
| **Supervisión** | `evaluate-supervision-rules` (`*/5`) · `supervision-anomalies-15min` (`*/15`) · `supervision-baselines-hourly` (`5 * * * *`) · `supervision-digest-weekly` (lunes 11:00 UTC) · `purge-supervision-daily` (06:00) · `bh-baselines-archive-daily` (04:15) · `bh-cron-health-15min` (`*/15`, guardián de crons) |
| **RELA** | `rela-contacts-poll` (`*/10`, ingesta de consultas → CRM con SLA) · `rela-contacts-reconcile-daily` (03:25 UTC, ventana 30 d) |
| **Exclusividad y comisiones** | `exclusive-expiry-alert-daily` (12:00) · `monthly-commission-liquidation` (día 1, 02:00 UTC) |
| **Retención / Disk IO** | `bh-archive-retention-daily` (`15 */6 * * *`, lotes) · `bh-io-budget-check-hourly` (`30 * * * *`) · `bh-audit-log-partitions-daily` (`10 5 * * *`) · `purge-rate-limit-logs` (03:30) · `bh-db-size-check-hourly` (`40 * * * *`, alarma de tamaño ≥5.000/6.500 MB — calibrada para el **plan Pro**: disco de 8 GB con autoescalado al 90 % y read-only al 95 %) · `bh-job-run-details-purge-weekly` (domingos 09:00 UTC, telemetría pg_cron >30d — **antes del compactado**) · `bh-db-analyze-weekly` (domingos 09:30 UTC, `ANALYZE` de las tablas grandes — el VACUUM FULL real **no puede** correr en pg_cron: vive en el CI, ver abajo) |
| **Captación** | `bh-captacion-health-hourly` (`20 * * * *`, alarma ML/RELA/web con auto-resolve) · `bh-captacion-reconciliacion-15min` (`*/15`, **heartbeat + reconciliación + ledger de intentos**) |
| **Redes (comentarios)** | `social-comments-sweep-hourly` (`10 * * * *`, barrido FB/IG cuando Meta deja de entregar comentarios) |
| **Backups** | `backup-snapshot-daily` (07:00 UTC → bucket privado `backups`, retención 30 días) |

> ⚠️ Los jobs HTTP de `pg_cron` se crean **después** del deploy de la edge function que llaman: si el job
> existe y la función todavía no está deployada, la llamada da 404 **en silencio**.

> ⚠️ **Patrón obligatorio en crons con `net.http_post`** (fix 2026-10-15, migración `20261015000004`): URL **hardcodeada** + auth por `x-sync-secret` leído de `zernio_config(key='sync_secret')` en runtime. `current_setting('app.settings.*')` es NULL en este proyecto y rompió 4 crons en total (ml-questions-sweep 2026-10-08, digest semanal con 401 silencioso, owner-tasks-reminder con 3.999 fallos, monthly-commission en no-op). Verificar la entrega con la respuesta real en `net._http_response`, no con el estado del cron (el SQL solo encola el request).

> Las funciones huérfanas `qr-checkin`, `admin-user-invite`, `audit-log`, `chat-ai`, `chat-upload` se eliminaron de producción el 2026-08-30; `tmp-gen-jwt` y `cta-test` quedan neutralizadas como stubs 410 hasta su borrado manual. **Nueva huérfana viva (2026-11-11)**: `visits-reminders` existe deployada pero nadie la llama (el cron del mismo nombre apunta a `visits-process-reminders`) — borrado manual pendiente, mismo patrón que tmp-gen-jwt/cta-test.

---

## 🧬 Migraciones

`supabase/migrations/` (orden cronológico):

| Migración | Contenido |
|---|---|
| `20260824000001_audit_system_foundation` | Base de auditoría (`audit_log`, usuarios, sesiones) |
| `20260824000002_supervision_rules_defaults` | Reglas por defecto |
| `20260824000003_pg_cron_supervision_rules` | Cron de reglas |
| `20260824000004_risk_scoring_system` | `user_risk_scores` |
| `20260824000005_audit_integrity_chain` | Cadena de integridad del log |
| `20260824000006_notification_preferences` | Preferencias de notificación |
| `20260824000007_ml_metrics_dashboard` | Métricas ML |
| `20260824000008_supervision_repair` | Ajustes de supervisión |
| `20260824000009_supervision_alert_assignment` | Asignación de alertas |
| `20260824000010_supervision_notify_integration` | Integración de notificaciones |
| `20260824000011_purge_policy` | Retención y purga |
| `20260824000012_supervision_digest` | Digest diario |
| `20260824000013_supervision_anomaly_detection` (+ part1/part2) | Detección de anomalías |
| `20260824000016_api_key_audit_sessions` | Auditoría de API keys y sesiones |
| `20260826_propietarios_100pct` | Módulo propietarios completo |
| `20260826000001_cms_complete_landing` | CMS del landing |
| `20260827_chat_broker_access` | Acceso de brokers al chat |
| `20260827_fix_visits_rls` | Fix RLS de visitas |
| `20260827_unify_agent_ids` | Unificación de IDs → `agents.id` |
| `20260827_zernio_chat_completo` | Schema Zernio completo |
| `20260828_fix_owners_rls` | RLS de owners |
| `20260830_fix_properties_public_read` | Lectura pública de propiedades |
| `20260901000001_fix_p0_security_and_functional` | Hardening P0 (RLS, REVOKEs, vistas, policies anon) |
| *(…migraciones intermedias, ver `supabase/migrations/` — **204 archivos** en total)* | ML completo (sync, webhooks, questions, tokens cifrados), Zernio chat (5 tablas + realtime + publication), CRM revamp (stages canónicos, scoring, tareas), Agenda v2 (QR, recordatorios cron), RELA, encuesta de visita (`visit_surveys` + RPC por token + archivado + set v3), portal del propietario v2 (RPCs por token hardening), crons (backup, reminders, crm-*), deal room (`lead_offers`), historial de precios, lost reason |
| `20261012000001_supervision_engine_fixes` | Motor de reglas: `filter.equals` con whitelist + fix de purga (`COALESCE` de fechas) |
| `20261012000002_portal_tasaciones_type` | Portal lee tasaciones según `type` (alquiler=ARS / venta=USD) |
| `20261012000003_survey_questions_v3` | Set de preguntas v3 de la encuesta (RPC replace full-set) |
| `20261015000001_hardening_anon_execute_p1` | Hardening P1 de la auditoría: EXECUTE por grupos en 12 funciones internas (2 excepciones justificadas por INSERT anónimo del landing) |
| `20261015000002_realtime_publication_crm` | Publicación realtime del CRM versionada (4 tablas, DO block idempotente) |
| `20261015000003_supervision_digest_stats` | RPC de KPIs exactos del digest (agregación server-side; fix de los 3 bugs de `fetchDigestData`) |
| `20261016000001_leads_lost_reason` | Columna `lost_reason` en leads — razón estructurada de pérdida (presupuesto, ubicación, encontró otra, no responde, financiamiento, otro) |
| `20261016000002_lead_offers_deal_room` | Deal room: tabla `lead_offers` para ofertas y contraofertas (tipo, monto, moneda, condiciones) con RLS scoped al agente |
| `20261016000003_property_price_history` | Historial de precios: tabla `property_price_history` + trigger automático en cada cambio de `price_usd` |
| `20261016000004_owner_notifications_legal` | Trail legal de notificaciones a propietarios (tabla `owner_notifications`) para la notificación de exclusividad |
| `20261016000005_leads_consent_at` | Columna `consent_at` en leads — consentimiento Ley 25.326 rastreado desde el formulario del landing |
| `20261017000001_sidebar_badge_counts_v2` | RPC `get_sidebar_badge_counts` v2: TODOS los badges del sidebar en una sola llamada (leads 24h, tareas vencidas leads/owners/total, chat unread, propiedades estancadas con la lógica del dashboard, salud ML, visitas hoy ART). SECURITY DEFINER, EXECUTE authenticated-only |
| `20261118000003_captacion_health.sql` | **Estado de captación** (Fase 1): RPC `bh_captacion_status()` (lectura, authenticated+service_role) + RPC `bh_check_captacion_health(p_umbral, p_horas)` (`SECURITY DEFINER`, `search_path=''`, sólo service_role) + cron `bh-captacion-health-hourly` (`'20 * * * *'`) |
| `20261118000004_captacion_health_fix.sql` | **Fix de tipos** de la 003 (ya aplicada → migración nueva): `to_char(text, …)` daba ERROR 42883 |
| `20261118000005_page_events.sql` | **Medición first-party** (Fase 2): tabla `page_events` (RLS ON sin policies, sólo service_role) + RPC `bh_web_metrics(p_dias)` (`SECURITY DEFINER`, `search_path=''`, authenticated+service_role) |
| `20261118000006_web_metrics_days_fix.sql` | **Fix del clamp de días**: la 005 escribía `GREATEST(LEAST(x,1),90)` → siempre 90 días, ignorando el parámetro |
| `20261118000007_web_metrics_event_filter_fix.sql` | **Fix del filtro de evento**: el `FROM` de la agregación filtraba por `event='page_view'` → los contadores de WhatsApp y formularios daban **siempre 0** |
| `20261117000001_disk_io_retention_indexes.sql` | **Retención de logs + índices** (Disk IO): tablas `*_archive` espejo, funciones `bh_archive_*`, índices críticos de `ml_sync_queue`/`ml_webhook_events`/`audit_log`, `bh_check_io_budget()` + alarma propia |
| `20261117000002_io_alarm_retention_loop.sql` | Alarma de IO con auto-resolve + retención cada 6 h con **lotes** (`p_batches`) |
| `20261117000003_audit_log_partitioning.sql` | **`audit_log` particionado por mes**: PK `(id, created_at)`, 7 particiones + `default`, RLS por partición, `bh_ensure_audit_log_partitions()`, `purge_audit_log` con `security_invoker`, copia de rollback `audit_log_pre_part` |
| `20261129000005_*.sql` | Corrección de FKs sin índice (`unindexed_foreign_keys` → 0) |
| `20261201000003_survey_requiere_visita_completada.sql` | **Regla dura (01/12/2026)**: la encuesta exige una visita `completada` del mismo (lead, propiedad) — trigger `trg_visit_surveys_completed_visit` |
| `20261201000004_visits_nacen_agendadas.sql` | **Regla dura (01/12/2026)**: toda visita **nace agendada** — trigger `trg_visits_scheduled_birth` rechaza el INSERT fuera de `pendiente`/`confirmada` |
| `20261201000005_*.sql` | **RLS de visitas por handoff**: el agente **asignado al lead** ve y gestiona las visitas de ese lead (el histórico conserva su `agent_id`; `DELETE` sigue siendo `super_admin`-only) |
| `20261130000001_*.sql` · `20261130000002_*.sql` · `20261201000001_*.sql` · `20261201000002_*.sql` | **RELA**: RPC de preflight (`rela_portal_status` con `not_publishable`), reglas de publicabilidad, `contacto_telefono` y **SLA de primer contacto** (`ingestRelaContact` → `ensureFirstContactTask`) |
| `20261205000001_db_size_alarm_vacuum_crons.sql` | Alarma de tamaño de la base (`bh_check_db_size`) + crons de `VACUUM FULL` y purga de `cron.job_run_details` |
| `20261209000005_ml_sync_convergencia.sql` | Columna `property_ml_meta.last_push_at` (señal del eco) + cron `ml-status-refresh-30min` (barrido de estado real contra ML) |
| `20261209000006_db_size_alarm_pro.sql` | Recalibra `bh_check_db_size` al **plan Pro** (aviso 5.000 MB / crítico 6.500 MB sobre 8 GB de disco con autoescalado) |
| `20261209000001_retention_cron_restore_3_calls.sql` | **Fix (09/12/2026)**: `cron.alter_job` reemplaza el command ENTERO → el cron de retención había perdido 2 de sus 3 llamadas. Se re-declara el command completo + guard en `tests/disk-io-retention.spec.js` |
| `20261209000002_captura_blindaje.sql` | **Blindaje de captación (09/12/2026)**: tabla `captura_heartbeats` (4 canales sembrados), RPC `bh_check_captacion_reconciliacion()` (dead-man + lead sin crear + ledger de intentos), `bh_captacion_status()` con la sección `reconciliacion`, `bh_check_captacion_health()` **recalibrada** (288 h / 12 d) y 4 crons nuevos (`bh-captacion-reconciliacion-15min`, `rela-contacts-reconcile-daily`, `ml-vis-sweep-reconcile-daily`, `social-comments-sweep-hourly`) |
| `20261209000003_captura_lavoz.sql` | Estado de La Voz (canal sin API) para el panel: RPC `bh_captacion_lavoz()` (avisos publicados/vencidos + leads de carga manual `source='lavoz'`) |
| `20261209000004_cron_health_ultima_corrida.sql` | **Fix (09/12/2026)**: el guardián de crons miraba la corrida **en vuelo** (`start_time = NULL`, `status = 'connecting'`) en vez de la última corrida **completa** → las alertas `cron_failed` de los jobs rápidos (`ml-sync-every-5-min`, `zernio-sync-every-2-min`) NUNCA se auto-resolvían. Fix: `ORDER BY r.start_time DESC NULLS LAST` + `r.start_time IS NOT NULL` |
| `20261209000007_visitas_no_show_revierte_etapa.sql` | **Visitas (10/12/2026)**: la reversa de etapa dispara también con `no_show` ("No fui") y no con sólo `cancelada`; `count_pending_visits_for_lead` cuenta `en_curso` como visita viva; reconciliación de los leads en `visita_agendada` sin visitas vivas (traza `visita_stage_revert`) |
| `20261215000001_vacuum_full_fuera_de_pg_cron.sql` | **Mantenimiento físico fuera de pg_cron (15/12/2026)**: da de baja `bh-vacuum-full-weekly` (el VACUUM no puede correr en una transacción: *"VACUUM cannot run inside a transaction block"* y *"VACUUM cannot be executed from a function"*), cierra su alerta `cron_failed`, mueve la purga de telemetría a domingos 09:00 UTC, crea `bh-db-analyze-weekly` (09:30 UTC, `ANALYZE` de las tablas grandes) y expone `public.bh_vacuum_full_targets()` (lista de tablas para el VACUUM FULL del CI) |
| `20261215000002_vacuum_targets_tamano_particiones.sql` | La lista de targets del VACUUM FULL calcula el tamaño real de las tablas **particionadas** (suma de sus particiones) en vez de "0 bytes" del padre |
| `20261215000003_analyze_supervision_anomalies.sql` | El cron `bh-db-analyze-weekly` suma `supervision_anomalies` (la última tabla grande con estadísticas viejas) y queda con el horario definitivo **domingos 09:30 UTC** — **verificado en producción**: 5 corridas `succeeded` con el schedule de prueba `* * * * *` (~8 s cada una) |

> ⚠️ **Drift conocido (auditoría 2026-10-15)**: la publicación realtime de `lead_properties`, `lead_tasks`, `lead_activities` y `owner_tasks` se aplicó directo en producción vía MCP **sin archivo de migración** (el cambio está activo y verificado en `supabase_realtime`, pero no es reproducible desde el repo). Pendiente: crear la migración equivalente para que un rebuild desde cero quede idéntico.

```bash
supabase migration list     # ver estado
supabase db push            # aplicar pendientes
```

---

## 🔄 Flujos end-to-end

### 1. Lead → Visita → Cierre

```mermaid
flowchart LR
    A[Landing / ML / Chat] --> B[Lead<br/>stage: nuevo]
    B --> C[Broker asignado<br/>contactado]
    C --> D[Visita agendada<br/>+ confirmation_token]
    D --> E[Cliente confirma<br/>confirmar-visita.html]
    E --> F[Check-in / Check-out]
    F --> G[Completada<br/>lead → oferta]
    G --> H[Cierre:<br/>vendida / alquilada]
    H --> I[Comisión<br/>automática]
```

### 2. Consulta y publicación en Mercado Libre

```
Propiedad → mlPublishProperty → validación → ml-sync (cron cada 5 min) → API ML
   → ml_listings → sync bidireccional (precio / stock / estado)
   → Webhook ML (binding + re-fetch; VIS Leads configurado en el gestor de apps de ML)
   → vis_leads: claim atómico en ml_questions → lead en CRM (con identidad) + consolidación
   → questions: claim + auto-reply con plantilla (nunca crea lead: ML anonimiza identidad)
   → Importación inversa: mlImportFromML (⚠️ cerrar huérfanas DA-P0019/21/22/03 antes)
```

### 3. Tasación → Captación

```
tab-tasaciones → iframe tasacion.html?id= → ACM (comparables, mapa, coeficientes)
   → guardar en tasaciones → finalizar → postMessage al admin
   → Lead de captación → visita → contrato → propiedad publicada
```

### 4. Chat omnicanal

```
WhatsApp / IG / FB / Web → zernio-webhook (HMAC + dedup)
   → conversación + mensaje → Realtime → Inbox unificado
   → crear lead · agendar visita · asignar broker
```

### 5. Portal del Propietario

```
Admin: Propietarios → generateOwnerPortalLink → owner_portal_tokens
   → Propietario abre ?token= → propiedades, documentos, comisiones
   → Token vencido o inválido → mensaje de error
```

### 6. Supervisión

```
pg_cron → supervision_rules + baselines + ml-anomaly → alertas / anomalías
  → supervision-notify → supervision-notifications (push/email)
  → supervision-digest (Brevo) → tab Supervisión / supervision-api
```

### 7. Encuesta de visita (HOJA DE VISITA)

```
Lead (Contacto / tab Propiedades / check-out de la Agenda)
  → botón Encuesta → visit_surveys (token único por lead+propiedad, se reusa al reenviar)
  → wa.me con link → encuesta.html?token= → visitante responde con autoguardado
  → Enviar = finalizada (lock) → nota automática en historial del lead
  → portal_get_surveys → Portal del Propietario: "Opiniones de visitas" (anónimo)
  → Reiniciar archiva la respondida y habilita token nuevo (segunda visita)
```

### 8. Publicación en Clasificados La Voz

```
Propiedad publicada → botón La Voz en la fila (o "Preparar todas" en Portales)
  → lavoz-proxy (service_role) → _shared/lavoz.mapper.ts arma el aviso
     (mapea tipo → subrubro, zona → barrio/ciudad; fotos JPG con la PORTADA primero)
  → lavoz_listings (status ready | failed con el motivo)
  → modal: copiar campos + ficha · ZIP (01-portada…)
  → AUTOMATIZACIÓN: npm run lavoz → navegador headed con tu sesión
     (llena el wizard por keywords, sube fotos con la portada de primera,
      publica, captura la URL) → lavoz-proxy confirm → status published + expires_at
  → Portales muestra los KPIs y los avisos que vencen en 7 días
```

---

## 🧱 Patrones técnicos

### `mutate(table, fn)`

Wrapper de escrituras: ejecuta la mutación, invalida la caché de búsqueda y emite un evento de cambio.

```js
await mutate('properties', () =>
  supabaseClient.from('properties').update(data).eq('id', id)
);
```

### Realtime

La publicación `supabase_realtime` de producción tiene **17 tablas** (verificado el 02/12/2026 contra
`pg_publication_tables`): los 14 del núcleo + las 3 de Zernio.

| Canal | Tablas suscritas | Dónde |
|---|---|---|
| `bh-core-realtime` (`setupCoreRealtime`) | **14**: `visits`, `leads`, `properties`, `agents`, `owners`, `owner_tasks`, `lead_properties`, `lead_tasks`, `lead_activities`, `tasaciones`, `commissions`, `commission_liquidations`, `commission_payments`, `rela_listings` | `assets/js/admin-app.js` |
| Canal de Chat Redes | **2**: `zernio_messages`, `zernio_conversations` | `admin-app.js` (`loadChatRedes`) |
| `bh-social-inbox` | **1**: `social_comments` (sólo `INSERT`) | `assets/js/social-inbox.js` |

> ⚠️ **Cada tabla va en su propio `.on()`**: supabase-js v2 ya no acepta `table: [array]` en un solo `.on()` —
> la suscripción muere en silencio y el canal desaparece de `getChannels()` (bug real: murió el realtime de todo
> el admin). El canal core se crea **en el top-level del IIFE** y se llama desde `showApp` con `try/catch`
> (nunca rompe el boot).

El CRM refresca con **debounce de 500 ms** (`debouncedCRMRefresh`) y con guards de modo (`loadLeads` no pisa la
vista de propietarios y viceversa). Patrón actual: full-refresh por cambio (evitar N+1 en renders grandes —
deuda conocida).

> ⚠️ **Observación 02/12/2026**: `social_comments` **no está** en la publicación `supabase_realtime` de
> producción (las 17 tablas verificadas no la incluyen) → el canal `bh-social-inbox` no debería recibir eventos
> `INSERT` en vivo y la bandeja de Consultas refresca por polling/pulso, no en tiempo real. Verificado contra
> `pg_publication_tables`; pendiente de confirmar en el panel.

### Helpers de seguridad (`window.BHUtils`)

`esc`, `escAttr`, `safeUrl` (http/https/mailto/tel/relativos), `safeImageUrl`, `safeCssUrl`.

### Validación con Zod

Solo en el admin, para formularios (ej. Agente con `commission_sale` / `commission_rent`).

### Reglas de negocio compartidas

| Regla | Fuente |
|---|---|
| Tipo de cambio USD | `app_settings.preferences.usd_rate` |
| Roles | `profiles.role` + RLS |
| Responsable | `agent_id` / `assigned_to` / `broker_id` → `agents.id` |
| Estados de propiedad | `properties.status` |
| Pipeline | `leads.stage` |
| Estado de visita | `visits.status` |
| Feature flags | `app_settings.features` |

---

## 🌥️ Deploy

### Cloudflare Pages (configuración correcta — migración 31/12/2026)

| Ajuste | Valor |
|---|---|
| Build command | `node scripts/build-public.mjs` |
| Output directory | `dist` |
| Production branch | `main` |
| Dominios | `bienenhaus.com.ar` + `www.bienenhaus.com.ar` (custom domains del proyecto) |

**⚠️ Motivo de la migración (descubierto el 31/12/2026):** el sitio estaba servido por **GitHub Pages** desde la raíz del repo (`build_type: legacy`, source `main:/`) — NO por Cloudflare Pages como decía esta documentación. GitHub Pages servía **el repo ENTERO**: `AGENTS.md`, `README.md`, `supabase/` (código de las edge functions), `docs/`, `scripts/` y `tests/` eran descargables por cualquiera desde el dominio (verificado: 7 URLs internas respondían 200). La migración a Cloudflare Pages + `scripts/build-public.mjs` **sirve SOLO la superficie pública** (lista blanca: 16 HTML raíz + `assets/` + `fichas/` + `.well-known/` + estáticos) y permite poner el repo en **privado** (Cloudflare Pages soporta repos privados; GitHub Pages en plan Free exige repos públicos).

**`scripts/build-public.mjs`**: copia la lista blanca a `dist/` (gitignored). Regla: al agregar una página pública al repo, sumarla a `PUBLIC_ROOT_FILES` en el MISMO commit — el guard `tests/build-publico.spec.js` (4 tests) falla si un `*.html` versionado en la raíz no está en la lista, si el build publica algo interno o si `dist/` no está en `.gitignore`.

**Estado de la migración**: script + guards listos; pendiente el cutover en el dashboard de Cloudflare (crear el proyecto Pages conectado al repo, build command/output de arriba, custom domains) y recién DESPUÉS de verificar el sitio poner el repo en privado. Guía detallada: [`docs/CLOUDFLARE_SETUP.md`](docs/CLOUDFLARE_SETUP.md).

### Cache busters

Al modificar un JS o CSS, correr `npm run bump` (sube automáticamente el `?v=N` de los assets con cambios en todos los HTML del root) o subirlo a mano en el HTML correspondiente.

### Edge Functions

```bash
supabase functions deploy <slug>                  # verify_jwt ON (por defecto)
supabase functions deploy <slug> --no-verify-jwt  # webhooks y cron
```

---

## 🧪 Testing y CI

```bash
npm run lint        # node --check sobre admin-app.js y landing-app.js
npm test            # Playwright: 107 specs (los de admin requieren BH_TEST_ADMIN_EMAIL / BH_TEST_ADMIN_PASSWORD)
npm run test:unit   # tests unitarios node --test (5 archivos: utils.js, mapper de La Voz, etc.)
npm run syntax      # node --check de TODOS los JS del repo (scripts/syntax-run-all.mjs)
```

**Estado real (03/12/2026, corrida completa): 1.167 tests · 1.164 passed · 3 skipped · 0 failed.**
El repo tiene **107 specs** Playwright (100 previos + el
guard anti-drift de este README + 2 de Chat Redes) + **5 suites**
unitarias `node --test` + **17 harnesses** de browser (HTML que evalúan el JS real contra un cliente Supabase
falso).

> Los 3 skipped son tests que dependen de credenciales del panel (`BH_TEST_ADMIN_EMAIL` /
> `BH_TEST_ADMIN_PASSWORD`): sin sesión de admin no se pueden correr.

### Qué cubre la suite

| Área | Specs |
|---|---|
| **Páginas públicas** | `pages.spec.js` (catálogo, formularios, CSP), `captacion-medicion.spec.js` (tracking + handoff), `captacion-blindaje.spec.js` (heartbeat + reconciliación + ledger de intentos), `seo-estatico.spec.js` (hub, fichas, CSP, beacon, navbar único), `canal-publico.spec.js` (canal: grilla, navbar y menú móvil), `tasacion-request.spec.js` |
| **CRM / leads** | `crm-lead-panel.spec.js` (behavioral con acorn), `mi-dia.spec.js`, `mi-bandeja.spec.js`, `lead-batch.spec.js`, `lead-espera.spec.js`, `siguiente-accion.spec.js`, `lead-origins.spec.js`, `tipo-cliente-colega.spec.js`, `crm-no-contact.spec.js`, `crm-owners-status.spec.js`, `crm-owners-ui.spec.js`, `crm-owners-modal.spec.js`, `crm-personas-unificadas.spec.js`, `crm-schema-contract.spec.js` (contrato de columnas de owners/crm_personas/persona_links), `idea2-personas.spec.js` (trial Idea 2: esquema aditivo + RLS super_admin, captura obligatoria, guards de modo y vínculo humano) |
| **Agenda / visitas / encuestas** | `survey-merge.spec.js`, guards de la encuesta y de la Agenda, `tasacion-print.spec.js`, `tasacion-from-lead.spec.js` |
| **Alquileres** | `alquileres-module.spec.js` (80 guards + 2 behaviorales) |
| **ML** | `ml-publication-fixes.spec.js`, `stage-enum-contract.spec.js`, guards de sync/webhook |
| **Portales** | `lavoz-module.spec.js`, `rela-preflight.spec.js`, `rela-contacts-poll.spec.js` |
| **Contenido / redes** | `contenido-facebook.spec.js` (28), `contenido-tiktok.spec.js` (33), `contenido-social-leads.spec.js`, `contenido-consultas.spec.js`, `yt-reconcile.spec.js` |
| **Infraestructura** | `functions-deploy.spec.js` (mapa `verify_jwt`), `disk-io-retention.spec.js` (50), `css-structure.spec.js` (parseo real en CSSOM), `security.spec.js`, `admin-auth-client.spec.js` (singleton GoTrue), `readme-freshness.spec.js` (anti-drift de este README) |

> ⚠️ **Deuda conocida**: al ser read-only, los flujos de **escritura** (CRUD, estados de modales, realtime) no
> tienen cobertura automatizada — los últimos bugs (stacking z-index del confirm, shorthand `expires_at`,
> realtime CRM) ocurrían en esa zona ciega y se detectaron a mano. Desde 2026-11 el proyecto的趋势 es
> sumar **harnesses con cliente Supabase falso** (`tests/helpers/fake-postgrest.js`) para cubrir lógica de UI
> sin tocar producción.

**CI** (`.github/workflows/deploy.yml`): `node --check` + `npm test` con Chromium headless; luego deploya
TODAS las Edge Functions del repo (mapa `verify_jwt` en `NO_VERIFY`/`EXCLUDED_FUNCTIONS`) y auto-bumpea los
cache busters. `html-validate` corre como informativo. `ficha-generate.yml` corre aparte (cada 30 min +
`repository_dispatch`).

### ⚠️ Guard anti-drift de documentación

`tests/readme-freshness.spec.js` falla si este README declara un número que **ya no coincide con el repo**
(migraciones, edge functions, specs, tablas del catálogo, funciones de la tabla de Edge Functions, etc.).
Es la red que evita que las cifras envejezcan otra vez.

---

## 📏 Convenciones de desarrollo

- Scripts clásicos IIFE + globals (`BH_CONFIG`, `supabaseClient`, `BHUtils`, `BH_Cloudinary`, `adminApp`); sin ES Modules ni bundler.
- **Siempre** `esc()` antes de `innerHTML`; `safeUrl` / `safeImageUrl` en `href` / `src`.
- `async/await` con `try/catch` en cada llamada a Supabase o Edge Functions.
- Escrituras del admin con `mutate()` en lugar de `.insert/.update/.delete` directos.
- Suscripciones Realtime centralizadas en `setupCoreRealtime`.
- Subir el cache buster tras tocar JS/CSS.
- Ejecutar `npm run lint` antes de cada commit.
- Secretos únicamente en Edge Functions.

---

## 🧾 Deudas técnicas y roadmap

> Refrescado por la **auditoría completa del 2026-10-15** (ver `docs/audit/`). Ordenado por prioridad.

| Ítem | Impacto | Estado |
|---|---|---|
| ~~11 funciones internas `SECURITY DEFINER` ejecutables por `anon`~~ | Seguridad | **RESUELTO 2026-10-15** (`20261015000001_hardening_anon_execute_p1`): restricción por grupos con 2 excepciones justificadas (`compute_lead_score`/`notify_new_lead`, triggers sobre `leads` anon-writable); advisor 25 → 15 |
| ~~Migración faltante de la publicación realtime (`lead_properties`, `lead_tasks`, `lead_activities`, `owner_tasks`)~~ | Reproducibilidad | **RESUELTO 2026-10-15** (`20261015000002_realtime_publication_crm`, idempotente) |
| ~~KPIs del digest con queries flojas~~ | Reporting | **RESUELTO 2026-10-15** (`20261015000003_supervision_digest_stats`): RPC de agregación exacta server-side — eran 3 bugs (cap 1000 de PostgREST, columna `severity` inexistente en `audit_log`, sample que anulaba uniqueUsers). Verificado: 17.842 acciones vs 1.000 antes |
| `tmp-gen-jwt` y `cta-test` siguen desplegadas como stubs 410 | Higiene del dashboard | **Permanece manual** — no hay tool MCP para borrar Edge Functions; lo hace el dueño desde Supabase Studio (el stub neutraliza el riesgo P0 original) |
| Vaciar bucket Storage `fichas` (29 fichas stale del viejo flujo `ficha-publish`) | Higiene estética | **Permanece manual** — desde Storage (bloqueado por `storage.protect_delete`); sin tool MCP de Storage |
| 83 policies RLS con `auth.uid()` directo (advisor `auth_rls_initplan`) | Performance a escala (hoy imperceptible con el volumen actual) | P3: reemplazar por `(select auth.uid())` en policies calientes |
| ~~Botón "Imprimir cartel" de `qr-visita.html` bloqueado por su propia CSP~~ | Bug funcional | **RESUELTO 2026-10-15**: la CSP bloqueaba TODO el script inline (página en "Cargando…" eterno, sin QR). Migrado a `assets/js/pages/qr-visita-page.js` externo + botón por listener |
| Publicaciones huérfanas ML DA-P0019/21/22/03 | Operativa ML | Cerrarlas desde el panel antes de republicar ("Importar desde ML" duplica) |
| Leaked Password Protection (Supabase Auth) | Seguridad | Activar en Dashboard → Auth (manual); mitigado mientras tanto con HIBP check en el alta |
| Zernio webhook push sin registrar (solo el dueño tiene el dashboard) | Chat opera con pull cada 2 min | Si el dueño completa `CONECTAR_ZERNIO_CHAT.md` §4, el push instantáneo se suma solo; rotar el secret tras registrar |
| Mojibake cosmético: `admin.css` (57 chars en comentarios) y `AGENTS.md` (1) | Estético | P3: limpieza puntual con script node (nunca PowerShell) |
| 48 índices sin uso / 25 FKs sin índice (advisor) | Info | Revisar con `pg_stat_user_indexes` antes de borrar |
| Realtime full-refresh por cambio | Performance en listados grandes | Documentado; optimizar si crece el equipo |
| `admin.html` de ~181 KB (20 modales inline) | Mantenibilidad | Candidato a seguir dividiendo (los módulos JS ya están splitteados) |
| Notificaciones push reales (Web Push / VAPID) | Futuro | Service Worker pendiente |
| `usd_rate` sin uso en tarjetas del landing | Feature | Conectar `fmtARS` cuando se necesite |
| Advisor: `pg_net`/`pg_trgm` en schema `public` | Info | Requeridas por Edge Functions / búsqueda trigram |
| Advisor: **22 tablas RLS sin policies** (club service_role: `alquileres_portal_liquidaciones`, `alquileres_snapshots_archive`, `audit_log_archive`, `audit_log_default`, las 7 particiones `audit_log_p202609…audit_log_p202703`, `bh_io_samples`, `captura_heartbeats`, `ml_oauth_states`, `ml_sync_history_success_archive`, `ml_sync_queue_failed_archive`, `ml_sync_queue_success_archive`, `ml_webhook_events_archive`, `page_events`, `rela_tokens`, `supervision_baselines_archive`, `zernio_webhook_events`) | Intencional | Sólo `service_role`. Las tablas de archivo y las de auditoría por partición están bloqueadas a propósito; `page_events` escribe sólo la edge function `track-event` y se lee por la RPC `bh_web_metrics`; `captura_heartbeats` la escriben las edge functions de barrido (service role) y la leen las RPC de panel |
| **ALQUILERES — 12 hallazgos de la auditoría 2026-11-18** (ver la sección del módulo) | Varios | **9 RESUELTOS** el 18/11: (P2) la fila de prueba deja de recibir recordatorios y de tapar los KPIs (criterio "administración activa" = `props` + `corr.n`); `importar()` ahora deja respaldo previo; (P3) `revoke update, delete` a `authenticated` en `alquileres_snapshots`; purga de snapshots **archivando antes de borrar** (cron diario); `esc()` en el concepto de los ítems extra y en `p.ult`; detección de build viejo con banner "Recargar ahora"; espejo de `localStorage` liviano. **3 siguen abiertos a propósito**: podar `S.live` automáticamente (perdería las copias exactas de los meses que el dueño pidió conservar), hash no criptográfico de la firma (riesgo muy bajo) y el recordatorio que no re-avisa de un mes cerrado y modificado (el aviso es orientativo, no de control). **PENDIENTE DE OK DEL DUEÑO**: borrar la fila vacía de `helmutscheibengraf@yahoo.com.ar` y la fila de prueba de `hfacundo45@gmail.com` (ya neutralizadas por el criterio nuevo; no se borra data sin aprobación) |
| **ALQUILERES — decisión "personal vs compartido"** | Producto / arquitectura | Abierta desde el 14/11: hoy cada usuario tiene su propia administración (1 fila por usuario). El badge ya es por-usuario, pero la tarjeta de KPIs del Dashboard usa "la fila no vacía más reciente" → con 2 operadores puede alternar. Decidir: un solo operador (limpiar filas de prueba) o set compartido con permisos por rol |
| **RELA — sin pack/créditos de producción** | Comercial (no técnico) | QuintoAndar cerró el ticket `SP-61526` como *"Resuelta — Esperando por el cliente"*. **La publicación YA funciona** (29 avisos ONLINE medidos el 02/12) → lo que falta es el contrato de pack/créditos. Hilo abierto con Bryan Díaz (jira@navent.atlassian.net) |
| **Meta (IG/FB) y TikTok — cuentas sin conectar** | Producto | Las 3 plataformas tienen backend + UI listas; falta que el dueño cree la app y autorice la cuenta. Guías: `CONECTAR_INSTAGRAM_FACEBOOK.md` · `CONECTAR_TIKTOK.md` |
| **ROOMIX — sólo un email-borrador preparado** | Producto | No hay integración ni API; hoy no es un módulo |
| **ROOMIX / `process-retention-policies`** | Limpieza | La segunda es un **stub aspiracional** (requiere la tabla `trash_retention_policies` que nunca existió) — dejar documentada, no usar |
| **Tablas declaradas en el repo pero no aplicadas en producción** | Reproducibilidad | `user_risk_scores`, `api_key_audit`, `ml_model_metrics`, `ml_predictions_log` (y sus 6 vistas) se crearon por dashboard y **no** tienen `CREATE TABLE` en las migraciones → un rebuild desde cero quedaría incompleto. Mapa: `docs/audit/MAPA_MIGRACIONES.md` |
| **`audit_log_pre_part` (159.952 filas, 282 MB)** | Espacio en disco | Tabla de rollback del particionado. El dueño puede dropearla cuando quiera (no se borra sin OK) |
| **`social_comments` fuera de la publicación `supabase_realtime`** | Funcional (Consultas) | El canal `bh-social-inbox` suscribe `INSERT` sobre `social_comments`, pero la tabla **no** está en la publicación (verificado 02/12/2026 contra `pg_publication_tables`) → la bandeja de Consultas no debería refrescar en vivo. Confirmar en el panel y, si es el caso, agregar la tabla a la publicación + migración idempotente |
| **`docs/integrations/ROOMIX-EMAIL-BORRADOR.md` sin versionar** | Documentación | El archivo existe en el working tree pero está **untracked** → el link de este README rompería para quien clonee el repo. Versionarlo o sacar el link |

---

## 📚 ADRs (Architecture Decision Records)

| ADR | Decisión | Razón |
|---|---|---|
| 001 | Vanilla JS + scripts clásicos IIFE | Deploy simple, sin build |
| 002 | Supabase como backend único | RLS nativo, DX unificada |
| 003 | `agent_id` en todas las entidades (→ `agents.id`) | Trazabilidad, comisiones, permisos |
| 004 | `source` + `tags` en leads | Flexibilidad de origen |
| 005 | Realtime centralizado | UI instantánea multi-tab |
| 006 | Config en `app_settings` + `site_content` | Fuente única de USD, branding y flags |
| 007 | Edge Functions para secretos | Nada sensible en el frontend |
| 008 | Chat Zernio opcional (feature flag) | No bloquea releases |
| 009 | Soft delete en `properties` y `agents` | Auditoría y recuperación |
| 010 | `price_ars` como columna generada | Consistencia ARS/USD |
| 011 | `confirmation_token` único en `visits` | Confirmación sin login |
| 012 | Idempotency keys en webhooks | Procesamiento exactly-once |
| 013 | Cache busters `?v=N` | Control total de caché |
| 014 | Wrapper `mutate()` | Invalida caché y mantiene Realtime consistente |
| 015 | Zod (UMD) solo en admin | Validación runtime de formularios |
| 016 | Portal/Visita por token URL | Acceso público sin credenciales |
| 017 | Encuesta: token por (lead, propiedad) + autoguardado continuo + archivado para re-encuesta | 1 link registrado reutilizable, cero pérdida de datos del visitante, historial preservado |
| 018 | Moneda por destino en tasaciones (Alquiler→ARS, Venta→USD) con `currencySymbol()` | El mismo pipeline sirve ambos mercados sin columnas dobles en displays |
| 019 | Claim atómico ML (`ml_questions` UNIQUE) + identity gate: `questions` nunca crea leads | ML anonimiza identidad en inmuebles: sin esto se duplicaban leads o quedaban filas vacías |
| 020 | Diálogos confirm/prompt a `z-index` mayor que modales (`calc(var(--z-modal)+10)`) | Al mismo z-index el último del DOM pinta encima y la confirmación quedaba invisible detrás del modal padre |
| 021 | Tokens de portal: reutilizar el vigente, regenerar solo con confirmación | Un upsert ciega invalidaría al instante el link que el propietario ya tiene |
| 022 | Encoding: nunca PowerShell 5.1 para archivos con acentos (usar tools/Node `fs` utf8) | Incidentes reales de doble-encoding en admin.html (2026-10-12); scripts de recovery/resolución con Node |
| 023 | Lost reason obligatoria: modal con 6 opciones predefinidas, cancelar revierte el dropdown | 36 leads perdidos sin registro de por qué; en 2 meses el dueño sabe exactamente dónde se le escapan los clientes |
| 024 | Motor de match lead↔propiedad: scoring por criterios (zona 30 + presupuesto 30 + tipo 20 + ambientes 20), filtro duro por operación | Convierte el CRM de registro pasivo en herramienta de venta activa: el agente abre el lead y ya ve qué propiedades ofrecer |
| 025 | Deal room: tabla `lead_offers` separada (no notas en activities) para ofertas y contraofertas | La negociación necesita estructura (monto, tipo, estado) — las etapas visita_realizada→negociacion→cerrado_ganado existían pero nadie las usaba |
| 026 | Campaña WhatsApp: matching reverso propiedad→leads con wa.me links individuales | WhatsApp no soporta batch sends vía wa.me; el agente ve la lista ordenada por score y envía uno por uno con click |
| 027 | Sidebar v2: despliegues flotantes JAMÁS inline (popover/context-menu/hover-card/tooltip body-level) + una sola RPC para todos los badges (`get_sidebar_badge_counts` v2, cache en `__BH.lastBadgeCounts`) + bus `scheduleBadgeRefresh()` con debounce | Un despliegue inline en el menú plano empuja todos los ítems (bug reportado por el empleador) y viaja mal con `applyMenuOrder`; una ráfaga realtime de 5 inserts eran 5 RPCs seguidas pidiendo lo mismo. Hallazgos que motivan la ADR: el canal core murió en silencio por `table: [array]` (supabase-js v2 ya no lo acepta) y el hashchange quedó atrapado en un IIFE con early-return |

---

## 📖 Documentación complementaria

### Guías de integración (para el dueño)

| Documento | Contenido |
|---|---|
| [`docs/integrations/CONECTAR_INSTAGRAM_FACEBOOK.md`](docs/integrations/CONECTAR_INSTAGRAM_FACEBOOK.md) | **Instagram + Facebook (una sola app de Meta)**: checklist dividido dueño/agente, redirect URIs exactas, productos y permisos, cuenta IG Business/Creator, página de Facebook donde el dueño sea admin, piloto con 1 post real y troubleshooting |
| [`docs/integrations/CONECTAR_TIKTOK.md`](docs/integrations/CONECTAR_TIKTOK.md) | **TikTok (app propia)**: Login Kit + Content Posting API (Direct Post), redirect URI exacta, credenciales en `app_settings.social_tiktok`, **dominio verificado** (obligatorio sólo para fotos), auditoría de posts públicos y troubleshooting |
| [`docs/integrations/RELA.md`](docs/integrations/RELA.md) | **RELA / ZonaProp**: arquitectura, configuración, catálogo, publicación y estado del vínculo con QuintoAndar |
| [`docs/integrations/RELA-CORTE-A-PRODUCCION.md`](docs/integrations/RELA-CORTE-A-PRODUCCION.md) | **RELA: paso a producción** (de sandbox a `api-zp-open.navent.com`) |
| [`docs/integrations/RELA-EMAIL-QUINTOANDAR.md`](docs/integrations/RELA-EMAIL-QUINTOANDAR.md) | Hilo `SP-61526` con QuintoAndar (pack/créditos, credenciales de producción, 3 zonas extra) |
| [`docs/integrations/RELA-PLAN-20261202.md`](docs/integrations/RELA-PLAN-20261202.md) | Auditoría RELA del 02/12/2026: 29 avisos ONLINE, 3 PENDING, plan de publicación |
| [`docs/integrations/RELA-EMAIL-SP61526-SEGUIMIENTO-20261202.md`](docs/integrations/RELA-EMAIL-SP61526-SEGUIMIENTO-20261202.md) | Borrador del email de seguimiento a Navent (SP-61526) |
| [`docs/integrations/CONECTAR_ZERNIO_CHAT.md`](docs/integrations/CONECTAR_ZERNIO_CHAT.md) | **Zernio**: conectar la API key y registrar el webhook push (§4 — lo hace el dueño desde el dashboard) |
| [`docs/integrations/VERIFICAR_GSC.md`](docs/integrations/VERIFICAR_GSC.md) | Verificación de Google Search Console por DNS TXT (paso pendiente del dueño) |
| [`docs/integrations/ROOMIX-EMAIL-BORRADOR.md`](docs/integrations/ROOMIX-EMAIL-BORRADOR.md) | Borrador de email para ROOMIX — **no hay integración**: es sólo un contacto comercial preparado |
| [`docs/marketing/GOOGLE_BUSINESS_PROFILE.md`](docs/marketing/GOOGLE_BUSINESS_PROFILE.md) | Ficha de Google Business Profile |

### Auditorías y Diagnósticos

| Documento | Contenido |
|---|---|
| [`docs/audit/AUDITORIA_COMPLETA_2026-10-15.md`](docs/audit/AUDITORIA_COMPLETA_2026-10-15.md) | **Auditoría completa del proyecto** (score 79/100 con desglose por dimensión, hallazgos P1/P2/P3 y roadmap priorizado) |
| [`docs/audit/AUDITORIA_CONTENIDO_2026-11-11.md`](docs/audit/AUDITORIA_CONTENIDO_2026-11-11.md) | **Auditoría del módulo Contenido & Redes** (IG v2, Facebook v3, TikTok v4, bandeja de Consultas) |
| [`docs/audit/AUDITORIA_YOUTUBE_50_MEJORAS_2026-10-30.md`](docs/audit/AUDITORIA_YOUTUBE_50_MEJORAS_2026-10-30.md) | **Auditoría de las 50 mejoras del módulo Contenido/YouTube** (Studio v2, comentarios, analítica, canal público, cola de publicación) |
| [`docs/audit/MAPA_MIGRACIONES.md`](docs/audit/MAPA_MIGRACIONES.md) | **Mapa de migraciones**: qué está en el repo y qué se creó por dashboard (gap de reproducibilidad) |
| [`docs/auditoria/modulos-2026-11-24/`](docs/auditoria/modulos-2026-11-24/) | Auditorías por módulo (4 documentos) |
| [`docs/auditoria/modulos-2026-11-26/`](docs/auditoria/modulos-2026-11-26/) | Auditorías por módulo (2 documentos) |
| [`docs/auditoria/rela-sla-backfill-20261202.sql`](docs/auditoria/rela-sla-backfill-20261202.sql) | Backfill idempotente del SLA de primer contacto de RELA (ejecutado con OK del dueño) |
| [`docs/leads-duplicados-2026-11-08.md`](docs/leads-duplicados-2026-11-08.md) | Análisis de duplicados de leads (48 de 124 en 38 grupos) |
| [`docs/audit/`](docs/audit/) · [`docs/auditoria/`](docs/auditoria/) | Todas las auditorías históricas del sistema |

### Operación y entregables

| Documento | Contenido |
|---|---|
| [`docs/BACKUPS.md`](docs/BACKUPS.md) | Qué se respalda, dónde y cómo restaurar (snapshots de Alquileres, backup-snapshot diario, tablas `*_archive`) |
| [`docs/alquileres/MEJORAS_PROPUESTAS.md`](docs/alquileres/MEJORAS_PROPUESTAS.md) | **Módulo de Alquileres**: revisión técnica del 14/11/2026 + las 8 mejoras propuestas (A–H) y su estado. La referencia completa está en la [sección del README](#-administración-de-alquileres-módulo-alquileres) |
| [`docs/CIERRE_PROYECTO_2026-10.md`](docs/CIERRE_PROYECTO_2026-10.md) | **Cierre del proyecto para el dueño**: entregables, cómo usar cada módulo nuevo y pendientes que sólo él puede resolver |
| [`docs/GUIA_ENCUESTA_VISITA.md`](docs/GUIA_ENCUESTA_VISITA.md) | Guía de uso de la Encuesta de Visita (HOJA DE VISITA) para el equipo |
| [`docs/AGENDA_CALENDARIO.md`](docs/AGENDA_CALENDARIO.md) · [`docs/AUDITORIA_PORTALES_APIS.md`](docs/AUDITORIA_PORTALES_APIS.md) · [`docs/AUDITORIA_USUARIOS_CONFIG.md`](docs/AUDITORIA_USUARIOS_CONFIG.md) | Guías y auditorías por módulo |
| [`docs/GUIA_GOOGLE.md`](docs/GUIA_GOOGLE.md) · [`docs/COTIZACION_PLATAFORMA_BH.md`](docs/COTIZACION_PLATAFORMA_BH.md) | Google Business / cotización de plataforma |
| [`docs/COTIZACION_PROYECTO_COMPLETA_2026-10.md`](docs/COTIZACION_PROYECTO_COMPLETA_2026-10.md) | Valoración completa módulo por módulo (octubre 2026) |
| [`docs/CLOUDFLARE_SETUP.md`](docs/CLOUDFLARE_SETUP.md) | Configuración de Cloudflare Pages |
| [`docs/referencias/`](docs/referencias/) | Material de referencia del dueño (especificaciones originales) |

> Los backups con datos reales viven **fuera del repo** (`docs/backups/` está en `.gitignore`) por la
> doctrina "nada se borra sin copia" y la Ley 25.326.

---

## 📝 Changelog

| Fecha | Versión | Cambios |
|---|---|---|
| 2026-12-31 | — | **T4 APLICADO: migración `20261231000001_rls_hardening_money_tables.sql`** (versión registrada `20261231100104`) — quita las políticas `FOR ALL USING(true) WITH CHECK(true)` de producción en `commissions`/`commission_liquidations`/`commission_payments`/`owner_notifications`/`document_requirements`/`owner_tasks`/`owner_timeline_entries`/`property_documents` + storage `property-documents` (verificado contra `pg_policies` el 31/12: RLS activado que no restringía nada). Matriz rol×tabla×operación deducida de un grep exhaustivo del frontend (28 accesos verificados uno por uno) + chequeo previo de que NINGUNA vista lee esas tablas + 0 triggers + las 5 funciones que las referencian son SECURITY DEFINER: dinero = SELECT super_admin/broker y CERO escrituras autenticadas (el frontend no escribe; service_role/RPCs definer intactas); el resto queda con `is_active` (cuenta desactivada = sin acceso); DELETE del timeline → seniors. **Verificación post-aplicación**: 13 políticas nuevas exactas + 13 crons sanos en 15 min (0 fallos). Decisiones D1-D3 documentadas en el archivo; reversión en segundos (sin pérdida de datos). |
| 2026-12-31 | — | **T9: PII de terceros anonimizada en docs versionados** — `leads-duplicados` (10 emails + 15 teléfonos), `RELA.md` (3 teléfonos del ledger, incl. formato internacional), `01-alquileres.md`, `05-herramientas`, `AUDITORIA_USUARIOS_CONFIG`, `AUDITORIA_CHECKLIST`. Emails de empresa y casillas departamentales de vendors conservados (allowlist documentada). `docs/backups/` y ROOMIX son untracked (gitignore). Guard T9: escanea `git ls-files docs` buscando emails no-empresa y teléfonos estrictos (10 y 12 dígitos). |
| 2026-12-31 | — | **Correcciones de la auditoría externa 31/12 (T1/T2/T3/T5/T7/T8/T10 verificadas contra el código y producción)**. (T1) Scrub de los literales de `sync_secret` en `20261010000001`/`20261010000002`: siembra pgcrypto aleatoria + `ON CONFLICT DO NOTHING` (el original hacía `DO UPDATE` y pisaba el secret en cada re-ejecución) + headers de cron leídos en runtime (patrón 20261128000005). **La rotación del secret sigue pendiente (acción del dueño)** — el valor viejo vive en el historial de git. (T2) El secret del webhook de Zernio salió de `docs/integrations/CONECTAR_ZERNIO_CHAT.md` (2 apariciones → marcador `<ZERNIO_WEBHOOK_SECRET>` + nota de rotación). (T3) `monthly_commission_liquidation`: filtro `owner_id` nulo con `.is()` (antes un grupo sin propietario matcheaba/borraba liquidaciones ajenas del mismo broker+período), detección de duplicados (antes elegía una al azar), errores chequeados en TODA operación, sin cotización `|| 1000` silenciosa (error claro), conversión ARS/USD **fila por fila** (el `suma \|\| fallback` todo-o-nada subcontaba filas mixtas) y liquidaciones no editables (`pagada`) ya no se pisan ni se borran. La tabla de producción está en 0 filas: el bug no dañó nada todavía. (T5) `notify-new-lead`: idempotencia por lead (un 'enviado' en `crm_envios` bloquea reenvíos; los errores SÍ reintencen), anti-replay de leads con +30 días, rate-limit por IP **fail-open** (nuevo parámetro opcional en `_shared/rate-limit.ts`; el default fail-closed de los demás no cambia) y sigue SIN verify_jwt (el trigger pg_net no manda JWT). (T7) `r.ldngts.com` fuera de la CSP de `admin.html` (entrada muerta: no la carga ningún código). (T8) `admin-supervision.js` y `alquileres-core.js` escapaban el apóstrofe ❌ → ahora delegan en BHUtils / escapan `'` (las otras 6 copias ya estaban bien). (T10) CI: CLI de Supabase **fijada a v3.8.0** (antes `latest`), lint `node --check` pasa de 6 archivos a **TODO assets/js** (47), y los **unitarios entran al gate** de CI. Guards: `tests/auditoria-20261231-correcciones.spec.js` (11 tests). **Pendientes con el dueño**: rotar `sync_secret` + webhook secret de Zernio; migración RLS de las 7 tablas permisivas (T4, preparada por separado); anonimizar PII de `docs/` (T9). Suite **1541 passed / 0 failed**. |
| 2026-12-28 | — | **Auditoría del módulo Sitio Web (CMS): 7 bugs corregidos + 7 guards (el módulo no tenía NI UN test)**. (1) Globales rotas: `ml_connected`/`ml_configured`/`currentUser`/`currentProfile` se leían naked → ReferenceError tragado por el catch de `loadConfig` (chips/sesión/completitud nunca renderizaban) → puente `window.__BH.mlStatus()` en `admin-portales.js` + `cmsSession()` sobre `window._bhCurrentProfile`. (2) Listas anidadas: vaciarlas no se podía guardar y se reescribían en cada guardado → dirty por contenedor. (3) Reinicio global: borraba los 12 registros y dejaba la tabla vacía hasta un guardado manual (sitio público sin contenido) → acotado a las 5 secciones con defaults + re-siembra inmediata. (4) `urlFields` validaba `hero_video_url` (inexistente; el real es `hero_video`) + focus/anillo en el primer campo inválido. (5) Config no crea filas de sección vacías. (6) Glifos rotos y `cmsPopulateNested` duplicada fuera. (7) Gate de rol: la pestaña era visible para todos pero la escritura es solo `super_admin` (RLS) → ahora se oculta/redirige como `tab-usuarios`. (8) Guard `tests/cms.spec.js` (8 tests). Suite **1526 passed / 0 failed**; CI verde. |
| 2026-12-28 | — | **Pasada de auditoría 28/12 (d): la caché de búsqueda global (TTL 5 min) ya se invalida tras merge/vínculo/fusión**. Antes, `personas_merge`, `personas_link_merge` (vía `_setPersonaLink`) y `fusionar_leads` repuntaban personas y borraban leads, pero la caché de la búsqueda global (`getSearchCache` en admin-app.js, TTL 5 min) seguía mostrando la persona vieja y el dedup desfasado hasta 5 min. Helper `bhInvalidateSearchCache()` (la función vive en el IIFE de admin-app.js, expuesta vía `window.__BH`) invocado en los tres caminos. Guards: +2 tests (`idea2-personas.spec.js`: triggers de ingesta + invalidación). Suite verde. |
| 2026-12-28 | — | **Pasada de auditoría 28/12 (b): dos bugs de la Idea 1 + dos de la Idea 2, todos con guard**. (1) **Idea 1**: la columna "Propiedades" de la lista unificada mostraba "—" en TODA fila de propietario — los ids de las propiedades de los owners nunca se sumaban a `allPropIds`, así que `propsById` no los resolvía (bug preexistente; lo cazó el guard conductual nuevo con el chip "Propietarios"). (2) **Idea 1**: el enriquecimiento leía `jr[0]/jr[1]/jr[2]` por posición fija pero los jobs se arman condicionalmente — con el chip "Propietarios" (sin leads en la página) `jr[2]` quedaba `undefined`; ahora índices dinámicos. (3) **Idea 2**: la búsqueda del merge manual de personas sanitizaba `%` pero no `[,()]` (misma clase que vetó el hallazgo C1) — pin de sanitizaciones 5→6. (4) **Guard de schema extendido** a `personas` y `personas_resumen` (columnas verificadas contra information_schema). Verificación: 176 personas con rama viva; simulación del detector de la Idea 1 con datos reales reproduce EXACTAMENTE los 2 cruces medidos (Gaston↔Gaston, Lucía↔Lucía) con `link=0`. Suite verde. |
| 2026-12-28 | — | **Idea 2: etiquetado simétrico Idea 1 / Idea 2 para que el empleador compare con el mismo criterio**. Pedido del empleador: el modo Idea 2 se identificaba ("Personas · Idea 2 (trial)") pero el Idea 1 no tenía etiqueta equivalente. Ahora el switcher del CRM muestra `Personas · Idea 1` (default) y `Personas · Idea 2`; el título del módulo y el subtítulo identifican cada modo igual (`… (lista unificada)` / `… (registro madre)` + conteo). Sin cambios de lógica ni de datos. Guard: `idea2-personas.spec.js` (aserciones de labels). |
| 2026-12-28 | — | **Idea 2 para producción (ronda 3): vista sin personas huérfanas + la fusión absorbe la persona**. Migración `20261228000003`: (a) `personas_resumen` exige al menos UNA rama viva (lead o owner no borrados) — las personas cuyo único lead/propietario pasó a la papelera o fue absorbido ya no aparecen como "0 lead · 0 prop" en la lista ni en la búsqueda global; una persona nueva nunca nace huérfana (el trigger la crea con su rama en la misma sentencia). (b) `fusionar_leads` (paso 8.6) soft-deleta la persona que no quedó con las ramas (antes dejaba una huérfana viva: la primera fusión en producción habría creado una); la traza `lead_merged` guarda `persona_absorbida` (reversible). Verificado en producción: 0 huérfanas antes y después, 176 personas con rama viva, 1 sola firma de `fusionar_leads`, `anon` sin EXECUTE. Guard: `idea2-personas.spec.js` (+1 test). Suite verde. |
| 2026-12-28 | — | **Idea 2 para producción (ronda 2): merge manual de personas + KPI "Identidad incompleta" + identidad sin cadenas vacías**. Migración `20261228000002`: (a) `owners.email`/`dni_cuit` con `''` normalizados a NULL (1 fila medida) + CHECKs `owners_no_empty_email`/`owners_no_empty_dni` anti-regresión (el form del owner manda `null` desde el cliente) — el predicado del filtro/KPI es SOLO NULL y ahora casa con el dato normalizado; (b) `personas_merge(p_source, p_target)` (RPC super_admin, idempotente, traza `persona_merge` reversible): une manualmente dos personas — cubre las personas partidas por leads SIN nombre (handoff de WhatsApp no casa por teléfono+nombre) y corrige identidades equivocadas; UI: "Unir con otra persona" en la ficha con búsqueda por nombre/DNI/teléfono + confirmación humana. (c) KPI 8° slot del padrón "Identidad incompleta" (owners activos sin email o DNI) clickeable → filtra el padrón: empuja el prerrequisito de captura desde la propia pantalla del padrón. Guards: `idea2-personas.spec.js` (+2 tests). Suite verde. |
| 2026-12-28 | — | **Idea 2 lista para producción: búsqueda global con UNA fila por persona + enlaces inversos + modo sin "trial"**. Migración `20261228000001`: `personas_resumen` expone `lead_id`/`owner_id` y la búsqueda global suma el grupo **personas** con deduplicación (un hit de lead/owner cuya persona ya está en los resultados se omite; la fila de persona abre la ficha unificada vía `BH_CRM.openPerson`) — para brokers el grupo viene vacío por RLS y los grupos de siempre siguen igual. Enlaces inversos: panel del lead "Ver persona" y expediente del propietario "Ver persona unificada" (cierra el modal y abre la ficha unificada). El label del modo persona pierde la palabra "trial" (default del CRM sigue siendo la vista unificada de la Idea 1 hasta la decisión del empleador) y su estado vacío explica el acceso super_admin a quien no lo tiene. Verificado en producción: 176 personas (el trigger siguió sembrando: 1 lead nuevo el 28/12). Guards: `idea2-personas.spec.js` (+3 tests). |
| 2026-12-27 | — | **Idea 2: confirmar un vínculo unifica las personas + bancarios enmascarados en la ficha**. Migración `20261227000006`: `personas_link_merge` (RPC `SECURITY DEFINER`, sólo super_admin/service_role, idempotente, gate `is_super_admin`): al confirmar "es la misma persona" (`persona_links = vinculado`) las ramas se repuntan a la persona más vieja, la absorbida se soft-deleta, se copian los campos de identidad vacíos y queda traza `persona_link_merge` en `audit_log` (reversible). Antes el modo persona mostraba DOS filas con el link como único puente. La ficha de persona ahora además muestra los datos bancarios del owner **enmascarados** (salvo últimos 4; el CBU completo vive en el expediente). **Límite documentado**: lead sin nombre (handoff WhatsApp) no casa por teléfono+nombre → nace persona nueva; la red es el banner de la Idea 1 + confirmación humana (que ahora sí une). Guards: `idea2-personas.spec.js` (+2 tests). |
| 2026-12-27 | — | **Idea 2 redonda: contacto preferido en la identidad madre, nombre sin tildes en el emparejamiento y autoservicio del portal (G1-G4)**. Migración `20261227000004`: `personas.preferred_contact` (que existía en el esquema pero NUNCA se poblaba) se siembra desde el trigger (`leads.preferred_contact_method`/`owners.preferred_contact`), se completa al reusar y un backfill llenó 144 personas; `bh_norm_name` (lower + translITERación de diacríticos + colapso de espacios; no hay `unaccent` en el proyecto) en la comparación teléfono+nombre de `personas_resolve` — "María González" y "Maria Gonzalez" eran personas DISTINTAS; `portal_update_identity` (club por token, anon-SECDEF 18→19 justificada): el propietario completa/corrige email/DNI/CUIT/preferido desde su portal con valores actuales ENMASCARADOS (link compartible), campos vacíos = conservar, sync de la persona madre y traza sin PII; la ficha de persona ahora muestra qué busca/presupuesto/notas/tareas del lead y comisiones+exclusividad con fechas del owner. Verificado en producción con ROLLBACK: cruce por teléfono+nombre con tildes resuelve a la MISMA persona; RPC con token inválido → `token_invalido`; positiva con token real aplicada en tx y deshecha (0 zombies); 144 personas con contacto preferido. Guards: `idea2-personas.spec.js` (+3 tests). **La `20261227000005` dropeó la firma MUERTA de 5 args de `personas_resolve`** (hallazgo del guard anti-sobrecarga: `CREATE OR REPLACE` no reemplaza firmas de distinta aridad; el estado final auditado —UNA firma— quedó registrado en `ALLOWED_OVERLOADS`). |
| 2026-12-27 | — | **Idea 2 COMPLETA: la ingesta siembra la persona madre (P2) + la fusión repunta persona + resolución determinista**. Migraciones `20261227000002`/`003`: triggers `BEFORE INSERT` en `leads`/`owners` → `personas_resolve` (`SECURITY DEFINER`, `search_path=''`, `anon` fuera): email exacto → DNI exacto → teléfono normalizado (`bh_norm_phone`, espejo EXACTO de `normalizeArPhone`, verificado 12/12 vectores JS↔SQL en producción) **y** nombre → reusa, si no crea; **sin rewirar** las 8+ funciones de ingesta. `fusionar_leads` (paso 8.5) repunta la persona del duplicado al principal. Relleno retroactivo conservador (solo `persona_id` NULL). Hallazgo de auditoría corregido en el mismo commit: `personas_resolve` elegía el match con `LIMIT 1` SIN orden (003 → `ORDER BY created_at`). Verificado en producción: triggers presentes, 0 leads/owners vivos sin persona, grants correctos, 175 personas. Guards: `idea2-personas.spec.js` (+3 tests). Suite verde. |
| 2026-12-27 | — | **Idea 2 (trial en paralelo): registro madre por persona conviviendo con la Idea 1, para que el empleador decida cuál se queda**. **(1) Esquema aditivo** (migración `20261227000001`): tabla `personas` (identidad madre + `origin_ref` como puente del backfill) + FK nullable `persona_id` en `leads`/`owners` (las 23 FK existentes no se repuntan; triggers y RLS de las ramas intactos) + vista `personas_resumen` (`security_invoker`) + RLS **super_admin-only** (el trial no expone identidades a brokers; `anon` sin acceso) + backfill 1:1 idempotente (175 personas: 149 leads + 26 owners, verificado en producción). Los 2 cruces medidos el 14/12 **no se fusionan solos**: la ficha propone vía `persona_links` y un humano confirma (regla del dueño). **(2) UI**: 4° segmento del switch del CRM ("Persona única · trial", modo `_viewMode === 'persona'`, loader `loadPersonasV2`) con lista por persona (roles combinados + búsqueda por DNI/CUIT), KPIs neutros y ficha de persona con las dos ramas reales + cruces registrados + acciones vincular/desvincular que **reusan `_setPersonaLink`** (confirmación humana, traza en ambas fichas). La Idea 1 sigue siendo el default; nada de la Idea 1 se modificó. **(3) Prerrequisito de captura**: `email` + `dni_cuit` **obligatorios** en el formulario de propietario + chip "IDENTIDAD INCOMPLETA" en el padrón (medido: 0/26 tenían email o DNI; 22/26 teléfono). **(4) Lo que el trial NO hace**: no rewiréa ingesta (P2 diferida), no escribe en `leads`/`owners` desde su UI, no crea un segundo mecanismo de vínculo. **(5) Reversible**: `DROP VIEW personas_resumen` + `DROP COLUMN persona_id` ×2 + `DROP TABLE personas`. **(6) Docs y guard**: README/AGENTS + `tests/idea2-personas.spec.js`. Suite completa verde. |
| 2026-12-25 | — | **CRM: fix del detector de personas (Idea 1, bonus D) + guard de contrato de columnas + hardening de iniciales**. **(1) Fix**: `_loadOwnerPhoneIndex` seleccionaba `owners.whatsapp` — columna que **no existe** en producción (verificado contra information_schema) — PostgREST devolvía error de columna, el loader ignoraba `r.error`, `data` quedaba null y el índice de teléfonos se vaciaba **en silencio**: el detector lead↔propietario (22/12) nunca propuso un vínculo en producción (evidencia: `persona_links` con 0 filas y los 2 cruces medidos el 14/12 sin resolver). El select ahora es `id, full_name, phone, status`, `r.error` se lee (throw → `__BH.logError`) y se quitó la lectura muerta `o.whatsapp` del map (el cruce del lado propietario es solo teléfono). **(2) Guard**: `tests/crm-schema-contract.spec.js` (4 tests) — extrae estáticamente cada encadenado `.from('owners'\|'crm_personas'\|'persona_links')` de los admin-*.js (select con embeds balanceados + claves literales de insert/update/upsert, ventana acotada al próximo `.from(`) y exige subconjunto de la lista de columnas congelada contra producción (25/12/2026); más los tests de regresión del incidente y de `getInitials`. **(3) Hardening**: `getInitials` escapa su retorno — las iniciales entraban CRUDAS a `innerHTML` en 7 avatares (filas de personas/owners/leads + agente); un nombre que empiece por `<` rompía el markup de la tabla. **(4) Docs**: README y AGENTS actualizados. Suite completa verde. |
| 2026-12-23 | — | **Cierre de la landing pública: hub y canal con la identidad + navbar exacto de la landing, sin acceso público a Tasación**. **(1) Rediseño**: `propiedades.html` (generado por `buildIndexHtml()` en `scripts/generate-ficha.mjs`) y `/canal.html` + `assets/js/pages/canal-page.js` adoptan la identidad visual de la landing y su **navbar exacto**: 6 ítems (Propiedades, Videos, Servicios, Equipo, Proceso, Contacto), WhatsApp canónico, `#mobileToggle` + `#mobileMenu` > `.mobile-nav-items`, links de sección a `/#...` y activo por página (Propiedades en el hub, Videos en el canal). **(2) Sin Tasación pública**: se quitaron todos los enlaces a `tasacion.html` de las páginas públicas (header, CTA y footer del hub; menú desktop/mobile del canal) y del `sitemap.xml` (32 URLs, sin tasación); `tasacion.html` sigue existiendo como herramienta de agentes (CRM / QR) con su modo público accesible sólo por URL directa. La regeneración por CI commiteó `propiedades.html` y `sitemap.xml` actualizados. **(3) Docs**: README y AGENTS actualizados; guards `tests/seo-estatico.spec.js` (navbar del hub, `not.toContain('tasacion.html')`, sitemap sin tasación) y `tests/canal-publico.spec.js` (navbar del canal + menú móvil). Verificado en producción con Playwright: navbar 94px, padding 64px, 6 labels, activo correcto, menú móvil abre/cierra, 0 overflow, 0 errores de consola, 0 links a tasacion en hub/canal/fichas. Suite 1.491 passed / 3 skipped; unit 108/108. |
| 2026-12-22 | — | **CRM: personas unificadas (Idea 1, pasos 1-3) — una sola lista, una sola búsqueda y una ficha por rol, SIN mover un solo dato**. Pedido del dueño sobre `docs/UNIFICAR-LEADS-PROPIETARIOS-20261214.md` (Opción A + bonus D). **(1) Capa de datos**: vista `crm_personas` (`WITH (security_invoker = true)`, migración `20261222000001`) = leads + owners vivos con columna `tipo`; la migración `20261222000002` dejó la vista en sólo lectura por contrato (los `ALTER DEFAULT PRIVILEGES` de Supabase habían dejado INSERT/UPDATE/DELETE a `authenticated`). Tabla `persona_links` (lead↔propietario, `propuesto\|vinculado\|descartado`, UNIQUE lead+owner) con RLS que **hereda** `owners_select` por recursión. Verificado en producción: 146/146 y 26/26 filas casan con las tablas base; super_admin ve 172; `anon` recibe 42501. **(2) UI**: switch segmentado `Personas · Leads · Propietarios` (default `personas`, se respetan las elecciones guardadas), chips con conteo, búsqueda única sanitizada C1, filas con badge de rol, KPIs neutros y ficha por rol (lead → panel lateral; propietario → expediente); `refresh`/`refreshOwners` despachan por modo con anti-ráfaga. **(3) Bonus D como sugerencia humana**: detector por teléfono normalizado (`normalizeArPhone`, el mismo del dedup del alta) contra propietarios visibles; diálogo al alta manual (sólo leads nuevos), banner en el panel del lead ("Vincular / No es la misma persona") y chips cruzados en las dos fichas; el "al revés" (propietario consulta su propiedad) avisa en el banner y al confirmar anota en su ficha de propietario — **la ingesta pública NO se toca** y nunca hay vinculación automática silenciosa (los 2 cruces medidos el 14/12 tienen nombres distintos). **Suite 1.488 passed / 3 skipped**; guard `tests/crm-personas-unificadas.spec.js` (12 tests, conductuales con harness de la vista unificada sobre `admin-crm.js` REAL). 6 guards viejos actualizados al switch (no borrados); 6 harnesses pinean su modo. **Reversible**: `DROP VIEW` + `DROP TABLE` y nada más. |
| 2026-12-19 | — | **Auditoría global del proyecto: fixes M1/M2/M3/L1/L2/B1-B4/N1/N2/I1/I2 (0 críticos)**. **M1**: las 6 stats de Supervisión que leían `audit_log` con `.limit(1000..3000)` (siempre truncadas — la ingesta es ~5.000 filas/día y PostgREST capa a 1000) ahora pasan por 6 RPCs `SECURITY DEFINER` con agregación server-side y gate `is_super_admin(auth.uid())` (`bh_sup_today_stats`/`bh_sup_last_activity`/`bh_sup_user_summary`/`bh_sup_week_comparison`/`bh_sup_top_entities`/`bh_sup_user_7day`; migraciones `20261219000003-4-5` — los 2 fixes de runtime los detectó la verificación del path de permiso ANTES del push). **M2**: 24 `confirm()`/`prompt()` nativos → diálogos del panel en 8 módulos (incl. el borrado PERMANENTE de tasaciones y el RESET global de CMS; el guard del form de visita en el pasado sigue siendo síncrono + `requestSubmit` con bandera de bypass). **M3/L2/B3**: `esc()` en el modal Asignar broker (XSS), vencimientos del dashboard y tick-icon del chat. **L1**: paginación real con `.range()` en export leads/propiedades/tasaciones, dedup de leads y backup social (el `.limit(5000)` viejo truncaba en silencio a 1000). **N1/N2**: eliminado del repo el trío ML legacy (`ml-api`/`ml-auth`/`ml-callback` — 0 llamadores; `ml-callback` tenía verify_jwt OFF + XSS reflejado + vector de borrado dormido) — su borrado en **producción es manual** (pendiente del dueño). **B1/B4**: catches mudos con trazo. **I1**: AGENTS.md corregido (la CSP de admin.html SÍ tiene `'unsafe-inline'`). Guard: `tests/auditoria-global-20261219.spec.js` (10 tests). Verificación empírica de las RPCs contra producción (JWT simulado de super_admin, sólo lectura): datos reales correctos |
| 2026-12-17 | — | **Portal del Propietario ronda 7: el KPI "PORTALES DONDE ESTÁ PUBLICADA" cuenta portales reales + "Pendientes" fuera del Inicio** (2 pedidos del empleador el mismo día). **(1) El KPI mostraba 1 con la propiedad publicada en 4 portales** ⇒ causa raíz: `nPortales = props.filter(isOnPortal).length` contaba **propiedades publicadas en algún portal**, no portales. Ahora `portalesPublicados()` cuenta **canales** (`sitio` = `is_published` · `ml` = `ml_item_id` con `ml_status !== 'closed'` · `lavoz` / `rela` = mapas de `portal_get_portal_links`) ⇒ **máx. 4** y el `title` del botón lista dónde ("Publicada en: Nuestro sitio, Mercado Libre, La Voz, ZonaProp"). Como los links de La Voz/ZonaProp llegan **por RPC después** del primer render, el resumen se arma en una **función** (`buildSummaryHtml()`, no un string fijo) y al llegar los links `refreshPortalesKpi()` actualiza **sólo el número** (sin re-renderizar la lista ⇒ no pierde la card expandida). **(2) "Pendientes de tu parte" eliminado del portal** (el dueño: *"además sacale, porque alguna vez puede que se ponga algo indebido y trae problemas"*): se borran el `#tasksSlot` del HTML, `renderTasks()` del JS (y sus llamadas), el CSS `.task-*` y la regla `#tasksSection` ⇒ **la RPC `portal_complete_task` y los `owner_tasks` NO se borran** (reversible), sólo dejó de mostrarse. Verificado con Playwright y token real Z9FV3: KPI = **4**, card con "Publicada en: ML · Sitio · La Voz · ZonaProp", 0 apariciones de "Pendientes de tu parte" en el Inicio, 0 errores de consola. Guard: describe "ronda 7" en `tests/propietarios.spec.js` (3 tests, uno **conductual**). **Sin cambios de datos ni de RPCs, sin migraciones.** |
| 2026-12-17 | — | **Ingesta de logs: el monitor diario v6 — "RELA: no se pudo verificar" era un bug del monitor, NO una regresión.** La alarma v5 (`aut_27c55a54a0011YrerxDj2OSn6o`) reportaba todos los días *"RELA: no se pudo verificar la escritura de rela_listings"* ⇒ **2 bugs del propio monitor**: (1) el SQL usaba `INTERVAL 24 HOUR` **sin comillas** ⇒ `42601 invalid syntax` en Postgres (exige `interval '24 hours'`); (2) el `parse()` sólo entendía el wrapper de `query_logs`, no el de `execute_sql` (`<untrusted-data>[…]</untrusted-data>`). **Medición manual (24 h, sólo lectura)**: **125 corridas** de `rela-sync` · **32 PATCHes** a `rela_listings` = **0,26 POR CORRIDA** · **16/47 filas** tocadas · **21 respuestas 5xx** de la API de RELA ⇒ **el fix del 15/12 sigue vivo** (un revert escribiría **~25 por corrida** ≈ 3.600/día). Las 16 filas tocadas se explican **exactamente** por **2 caídas transitorias de la API de ZonaProp** (17/12 07:30 UTC: 1×520 + 8×521; 19:10 UTC: 12×500) ⇒ por cada aviso cuyo GET de detalle falló, el sync escribió su `last_error` (PATCH de 76 bytes) y la corrida siguiente lo limpió (PATCH grande con `remote_snapshot`) ⇒ **2 escrituras por aviso**. Con la API sana no hay escrituras (el 16/12 no registró **ningún** 5xx). **Regla nueva: medir escrituras POR CORRIDA, nunca filas por día** (las caídas de RELA producen picos que el umbral por día no distingue de un revert). **v6 instalada y verificada**: parse + SQL corregidos · umbral **>5 escrituras por corrida** · conteo de **5xx de RELA** como contexto · si el chequeo vuelve a fallar muestra **el error real** en vez de un texto genérico · umbrales de ingesta intactos (piso 35 · aviso 70 · alerta 120 MB/día). Medición del día: **50.677 eventos / 11,5 MB** de mensajes ⇒ **~46 MB/día con metadata** (normal, bajo el piso). Sin cambios de código de la app ni de datos. |
| 2026-12-16 | — | **CRM: el follow-up vencido deja de duplicar la gestión del lead (una sola cosa por lead)** (pedido textual: *"acordate de sacarle al lead, que se cargue un follow de vencimiento o que se cargue como nota, sin fecha gestion, porque sino tengo que ingresar a dos gestiones a darle completado, ej. stefano, tengo más actividades de cosas vencidas que de gestiones"*). **Diagnóstico (medido en producción, sólo lectura)**: el cron `crm-operacion-proactiva` (11:30 ART) → `crm_alertas_a_tareas()` convertía **cada** alerta `lead_followup_overdue` en una tarea **NUEVA** "Follow-up vencido: \<nombre\>" — **aunque el lead ya tuviera su tarea real** ⇒ **47 tareas auto-generadas** (34 completadas + 13 pendientes), de las cuales **10 de las 13 pendientes duplicaban** otra gestión viva (1 lead duplicado 2 veces, 2 leads sin ninguna otra gestión); `crm_queue_followup_alerts()` además abría la alerta aunque el lead tuviera una tarea vencida ⇒ el bucle se alimentaba solo. Caso medido (**Stefano**, `f9002cfa…`, RELA): 15 actividades, 1 visita completada, la nota "Follow-up vencido: stefano" **y** su tarea real ⇒ **dos gestiones para el mismo lead**. **Decisión del dueño**: (1) las 13 follows pendientes → **cancelarlas y sacarlas del lead** (UPDATE reversible, **0 borrados**); (2) los leads **sin otra gestión** → el follow queda como **nota sin fecha de gestión**; (3) las **34 notas viejas** "Follow-up vencido: …" (el registro de lo que hizo el agente) → **se dejan**. **Fix (3 capas, migración `20261216000001_follow_vencido_unico.sql` aplicada en producción ANTES del push)**: (a) `crm_queue_followup_alerts()` **no abre alerta** si el lead ya tiene una tarea vencida y resuelve las de leads terminales / `en_espera` / al día; (b) `crm_alertas_a_tareas()` **ya NO inserta en `lead_tasks`** — con gestión viva la alerta **se apoya en ella** (`status='assigned'` + `notes='Cubierto por la tarea …'` + `next_followup_at` recalculado con la tarea real) y sin gestión inserta **1 nota idempotente** ("Seguimiento vencido" · *"… Queda como nota, sin fecha de gestión."*) + `next_followup_at = NULL` + alerta resuelta; (c) **limpieza reversible** (UPDATE, **0 DELETE/TRUNCATE/DROP**): 13 follows canceladas con `completed_note` explicativo, 1 nota por lead sin otra gestión, recálculo de `next_followup_at` y traza `audit_log.action='lead_follow_vencido_limpieza'`. Las 2 RPCs siguen `SECURITY DEFINER` + `search_path=''` + `REVOKE PUBLIC/anon/authenticated` + `GRANT service_role` (verificado: anon ✗ · authenticated ✗ · service_role ✓). **Cliente**: `admin-crm.js` (`buildUnifiedTimeline`) **no muestra** las follows vencidas canceladas (helper `esTareaFollowVencidoCancelada`: `status='cancelada'` + marca `[alert:`) ⇒ las canceladas a mano siguen visibles; `admin-supervision.js` (`alertToTask`) **no crea una segunda gestión** (si el lead tiene tarea viva, la alerta se apoya en ella y el toast lo explica) —idem `task_overdue_escalated`, que tenía el mismo bug—. **Verificado en producción**: 13 follows canceladas · 0 vivas · 4 notas · 0 alertas `lead_followup_overdue` abiertas (211 resueltas) · 34 notas viejas conservadas · advisor sin cambios (18/0/23). **Guards**: `tests/follow-vencido-unico.spec.js` (8 estáticos) + test **conductual** en `tests/crm-lead-panel.spec.js` (feed real en Chromium). |
| 2026-12-16 | — | **Ingesta de logs: MEDICIÓN POST-DEPLOY de 24 h completos — la tormenta de realtime de RELA está cortada (−56 %)**. Con los 3 fixes vivos (servidor `rela-sync` no escribe si nada cambió · throttle real en `admin-app.js` · token de RELA cacheado), la ventana de **24 h** da **50.822 eventos / 11,6 MB** de mensajes contra la línea base del 15/12 (115.849 ev / ~40 MB) ⇒ **−56 % de eventos y −28,4 MB**. Fuentes: `edge_logs` 35.760 ev / 10,20 MB · `function_logs` 7.446 ev / 0,93 MB · `postgres_logs` 5.370 ev / 0,26 MB · `function_edge_logs` 1.740 ev / 0,13 MB · `auth_audit_logs` 98 ev / 0,05 MB · `auth_logs` 121 ev / 0,04 MB. **RELA escrito desde el deploy** (15/12 19:36:45 UTC): **2 filas** de 47 (16/12 07:40 y 15:10) ⇒ **2 escrituras/24 h** contra las **25 por corrida** (≈3.600/día) del código viejo; `max(last_sync_at)` = 16/12 15:10:10 y **46 de 47 filas conservan su `last_sync_at`** ⇒ la tabla dejó de disparar realtime. El **heartbeat global** (`rela_config.last_sync_at`) avanza: 16/12 19:50:12 ⇒ la corrida corre pero no escribe. **No hay otro producer**: `ml_webhook_events` **0 eventos/24 h** (el eco autoalimentado no volvió), `ml_sync_queue` **0 jobs/24 h y 0 pendientes**, `rate_limit_logs` **517 filas/24 h** (ruido bajo y controlable, no es realtime) ⇒ **la ingesta bajó de verdad**. Monitor diario v5 (`aut_27c55a54a0011YrerxDj2OSn6o`): piso 35 MB/día · aviso >70 · alerta >120. |

| 2026-12-13 | — | **Portal del Propietario ronda 6: se elimina el comparador de propiedades** (pedido del dueño: *"sabes que quiero quitar y recién lo veo el botón para comparar propiedades de este módulo… no lo veo útil en el módulo de portal de propietarios"*). El comparador venía del catálogo público (donde comparar 2 propiedades sí tiene sentido) y en el portal del propietario no aporta nada (el dueño tiene 1 o 2 propiedades y la card expandida ya muestra el detalle completo). Se borra **la función completa**: check circular de cada card (`.cmp-check`), barra flotante de selección (`.compare-bar` con "0/2 seleccionadas" / "Comparar" / "Limpiar"), modal de comparación lado a lado (`showCompareModal` + `.compare-table`) y su CSS muerto (`.compare-bar*`, `.compare-table*`, `.cmp-check*`, `.cmp-go`, `.cmp-clear`, `.compare-close:hover`, `@keyframes bar-up`). ⚠️ El modal de **Consultas** reusaba `.compare-modal` / `.compare-modal-inner` ⇒ **renombrados a `.portal-modal` / `.portal-modal-inner`** (CSS, JS y guards actualizados; el modal de Consultas queda intacto y con nombres propios). `propCardHtml` ya no emite el botón de selección (expandir, lightbox, enlaces a portales y prefetch quedan igual). **Sin cambios de datos ni de RPCs, sin migraciones.** Verificado con Playwright (token Z9FV3): en "Mis Propiedades" → 0 checks, 0 barra, 0 overflow, 0 errores; el modal de Consultas abre con el overlay renombrado (`portal-modal`, fondo `rgba(0,0,0,0.85)`) y lista las consultas. Guard: test "comparar propiedades: eliminado del portal" (exige que no quede rastro de `compareSelection` / `toggleCompare` / `updateCompareBar` / `showCompareModal` / `.cmp-*` / `.compare-*`). |
| 2026-12-13 | — | **Portal del Propietario ronda 5: rediseño COMPLETO del tab Exclusividad** (pedido del dueño: *"no agregues nada a 'mis propiedades' ahora, sigamos con el apartado de 'exclusividad' quiero que lo mejores totalmente que quede a la altura de los otros 2 apartados"*). Diagnóstico: el tab era **una columna larga de 1.840px** (a 1440px) con un banner de 689px, **3 cajas de countdown** (meses/días/horas), **DOS grids con los MISMOS números** y la timeline suelta al final. Rediseño (mismo contenido, mejor jerarquía, **sin tocar datos ni RPCs**): (1) **hero con UN número grande** (54px) de días restantes — o "días desde que venció" si ya venció, ámbar si faltan ≤30; (2) **KPIs con la variación vs. el período anterior INTEGRADA en cada tarjeta** (+100% con flecha y color) → se elimina el segundo grid que repetía las cifras; (3) **participación en el portfolio con barras y %** (adiós los dos "100%" sueltos); (4) **hitos verticales con estado** (adiós los chips); (5) **2 columnas** (Qué incluye + Eventos \| Portfolio + Honorarios + Hitos), 1 columna a ≤980px; (6) **barra de acciones** (WhatsApp · Copiar resumen · Descargar resumen) e impresión a 1 columna sin la barra; (7) **banda de renovación** ámbar/roja para `por_vencer`/`vencida` con CTA "Quiero renovar"; (8) **empty state** con hero, 3 beneficios y CTA "Consultar por exclusividad". **CSS muerto eliminado** (`.excl-banner`, `.excl-countdown*`, `.excl-deltas/.excl-delta*`, `.excl-share-card`, `.excl-stats-grid`, `.excl-semaforo/.sem-*`, `.hitos-row/.hito-chip*`, `.excl-renew-note`, wrapper `.excl-contract`); todo el CSS nuevo en **un bloque único "RONDA 5" al final del 2º `<style>`** (1 sola definición por selector). Verificado con Playwright (token Z9FV3 + exclusividad simulada interceptando la RPC): los 3 estados (activa/por_vencer/vencida) y el empty state real, 0 overflow y 0 errores en 1440/1280/900/360px, 2 columnas a 1440/1280. Guard: describe "ronda 5" (6 tests, uno de ellos **balance de llaves CSS**). **Sin migraciones.** Suite: **1.348 passed · 3 skipped · 0 failed** + 94 unitarios. |
| 2026-12-13 | — | **Portal del Propietario ronda 4.5: la card de "Mis Propiedades" se abre A TODO el ancho** (reporte del dueño: *"no me gusta cómo se abre; me gustaría que se vea todo a lo ancho… así se ve toda la información de la propiedad"*). La card era un ítem del grid de 330px ⇒ al expandirse el detalle quedaba en una tira angosta de texto minúsculo. Fix: la expandida ocupa **todas las columnas** (`grid-column: 1 / -1`), el header pasa a **fila** (foto 380px + título/precio más grandes) y el detalle se arma en **2 columnas** (`.prop-detail-main` = características/consultas/descripción/calidad/video/actividad · `.prop-detail-side` = galería/alquiler/Compartir/Ver en mapa) — mismo contenido, reordenado. Al expandir **scrollea** al detalle con el offset real del header sticky + barra de tabs (respeta `prefers-reduced-motion`). ≤900px: detalle a 1 columna; ≤640px: header a columna con foto completa. Verificado con Playwright: card abierta = ancho completo de la lista (1192px a 1440px), 2 columnas (620+496), 13 características, 6 fotos, con 4 cards la abierta ocupa la fila entera y las otras 3 quedan de 385px, 0 overflow y 0 errores en 1440/1280/900/360px. Guard: describe "ronda 4.5" (4 tests). **Sin migraciones.** |
| 2026-12-13 | — | **Portal del Propietario ronda 4.4: la banda de pestañas a TODO el largo** (reporte del dueño: *"mira los lados, está cortado y se ve feo a la derecha y a la izquierda"*). La barra heredaba `max-width: min(1280px, visible-w)` + `margin: 0 auto` → su fondo se cerraba en la columna de contenido mientras el header (full-bleed) iba de borde a borde: banda "recortada". Fix: **full-bleed** (`max-width:none; width:100%; margin:0`) y las píldoras no se mueven (la columna de 1280px también está centrada + `justify-content:center`). **Chip "Sesión" realineado** al borde derecho del `.portal-header-inner` (`max(24px, (100vw - 48px - min(1280px,visible-w))/2 + 24px) + 100vw - visible-w`, el último término compensa el scrollbar): medido 1440px a 1600px, 1256px a 1280px, 1000px a 1024px = badge de usuario. Verificado con Playwright: `tabsLeft:0` y `tabsRight:viewport` en 1600/1280/1024/360px, chip = `headerInnerRight`, 0 overflow. Guard: describe "ronda 4.4" (2 tests). **Sin migraciones.** Suite: **1.338 passed · 3 skipped · 0 failed** + 94 unitarios. |
| 2026-12-13 | — | **Portal del Propietario ronda 4.3: header, píldoras y chip de sesión** (reporte del dueño con 2 capturas: "Sesión: 4h 0m" cortado, cuadro negro detrás de las píldoras y píldoras cortadas al scrollear). **(1) Píldoras cortadas**: el header `.compact` CRECÍA (77px → 93px) porque la regla compact agregaba padding → tapaba el tope de las píldoras sticky a `top:76px`; fix `.portal-header.compact .portal-header-inner { padding: 0 }` (header siempre 77px). **(2) Cuadro negro**: la banda era plana (`#05070A`); la primera versión de la ronda le copió la foto del header, pero el dueño pidió **sacarle la imagen de la casa** a las píldoras → barra con gradiente oscuro liso (`#0d1219` → `#070a10`) + hairline teal, opaca y sin foto. **(3) Chip "Sesión"**: estaba en `absolute; top:68px` con z-index 50 → el header (z-index 100) le tapaba la mitad; ahora `fixed; top:96px; z-index:95` vive dentro de la barra y se oculta a ≤900px. **Tema claro**: header `#eef0f3` opaco + barra del mismo color + chip blanco; la mini-KPI en claro pasa de píldora oscura (rótulos con contraste pobre) a blanca con valores teal `#0f9e97`. Verificado con Playwright: `elementFromPoint` devuelve el propio `.tab-btn` y el propio `.session-chip` (nadie los tapa), 0 overflow, mobile 360px con las 3 píldoras alcanzables. Guard: describe "ronda 4.3" (4 tests). **Sin migraciones.** Suite: **1.336 passed · 3 skipped · 0 failed** + 94 unitarios. |
| 2026-12-13 | — | **Portal del Propietario ronda 4.2: la card expandida deja de ser un muro de texto** (pedido del dueño: *"cuando le hago click a la card baja y es mucho texto, se hace incómodo"*). **Descripción larga → clamp de 3 líneas + toggle "Leer descripción completa"** (`descText.length > 180` → `prop-desc--clamp`; toggle con `prop-desc--full` + `aria-expanded`, reversible, sin re-render ni disparar el expand del header; bind en `bindPropEvents` con `dataset.bound`). **Actividad reciente COLAPSADA** en `<details class="portal-more prop-activity">` ("Ver actividad reciente" + contador), reutilizando el patrón `.portal-more`. **Resultado medido con el token real Z9FV3**: detalle expandido de **1656px → 937px** (−43%); descripción 60px (3 líneas) que crece a 685px sólo al pedirla. Guard: describe "ronda 4.2" (2 tests). **Sin migraciones.** Suite: **1.332 passed · 3 skipped · 0 failed** + 94 unitarios. |
| 2026-12-13 | — | **Portal del Propietario ronda 4.1: reparaciones de INICIO (superposición al scrollear + secciones pegadas)** — reporte del dueño con 3 capturas. **(1) Superposición al scrollear**: la mini-KPI estaba a `top:76px` = el mismo lugar que las píldoras sticky, y la barra de tabs tenía fondo semitransparente → los textos se mezclaban. Fix: `.tabs-bar` **opaca** + `.mini-kpi { top:152px }` con fondo casi opaco y **oculta en mobile**. **(2) Secciones pegadas**: `#tasksSection` sin ningún margen + `.broker-card` sólo con margin-bottom → 0px entre "Pendientes" y "Tu asesor". Fix: `#tasksSection { margin-bottom:24px }` + `margin-bottom:24px` en la definición BASE de `.module-section` (no duplicada). Guard: describe "ronda 4.1" (3 tests). Probe con scroll (420px): tabs opaca, mini-KPI 152 ≥ 139, gap 24.0px, mobile sin overflow. **Sin migraciones.** Suite: **1.330 passed · 3 skipped · 0 failed**. |
| 2026-12-13 | — | **Portal del Propietario ronda 4: REDISEÑO TOTAL — grid de tarjetas verticales + nada cortado** (pedido del dueño: *"hagamos un rediseño total porque no me termina de gustar, además se ven cortados muchos elementos"*). **Propiedades en grid vertical** (`.prop-list` = `repeat(auto-fill,minmax(min(100%,330px),1fr))`) con la foto a **ancho completo 16/10** (adiós thumb 120×100 recortado y scroll horizontal); el markup de `propCardHtml` no cambió (todo por CSS al final del segundo `<style>`). Esquinas de la foto sin colisiones: chevron arriba-der / check comparar arriba-izq / portada abajo-izq / contador abajo-der. **Tabs píldoras** (`border-radius:999px`) que a ≤400px se apilan (nunca scroll). **Tipografía y espaciado fluidos** con `clamp()`. **Nada cortado**: `overflow-wrap:anywhere` + `.doc-name` a 2 líneas. **Bug real en mobile (screenshot 360px)**: el WA flotante tapaba el título de la card → ambos flotantes a la derecha (WA abajo, scroll-top a 88px). **2 bugs de CSS descubiertos**: `--glow-soft` usada en 3 box-shadows sin declarar (el navegador descartaba el shadow) y `body.print-excl-only` sin regla (imprimía los 3 paneles) — ambos corregidos. **Consolidación** de ~150 líneas duplicadas (`:root`/`html` repetidos, chunk detail-actions/map-link/excl-urgency/wa-float y las ~96 líneas de ronda 5 repetidas en el segundo bloque). **Cobertura** de clases usadas sin estilo (`.prop-list`, `.prop-table-wrap`, `.pt-name`, `.wg-excl-sub`, `.excl-delta-title`, `.mk-sep`, `.tl-text`, `.bank-copy:hover`…). Guard: describe "rediseño total" en `tests/propietarios.spec.js` (8 tests). Verificado con Playwright + token real Z9FV3: 0 overflow en 320→1920, zoom 90/100/125 centrado, foto 16:10, detalle expandido sin recorte, tabs alcanzables. **Sin migraciones.** Suite: **1.327 passed · 3 skipped · 0 failed** + 94 unitarios. |
| 2026-12-12 | — | **Portal del Propietario ronda 3: centrado en cualquier zoom + barra fantasma + micro-interacciones** — reporte del dueño (*"a 100% se ve mal, al 90% se ve bien, a más de 100% también"* + la barra "0/2 seleccionadas" sin haber seleccionado nada). **Causa raíz del zoom** (medida con Playwright: `innerWidth 1582`, `screen.availWidth 1280`, `clientWidth 1563`): `syncVisibleWidth()` usaba `screen.availWidth` con `dpr ≥ 1` → la columna de 1280px quedaba pegada a la izquierda con ~283px vacíos a la derecha; a 90% usaba `innerWidth` y por eso se veía bien. **Fix**: `--visible-w` = **siempre `documentElement.clientWidth`** (sin barra de scroll, sin comparar contra `screen`) + `orientationchange`/`visualViewport.resize`; desaparece también el descentrado de 19px por la scrollbar. **Centrado**: `.portal-header-inner`/`.tabs-bar`/`.portal-main` y el skeleton pasan a **`margin: 0 auto`** (el cálculo manual ignoraba el padding de 24px). **Barra de comparación**: `updateCompareBar()` no crea la barra vacía y **la elimina del DOM** al vaciar (`bar.remove()`); CSS `visibility:hidden`/`pointer-events:none` fuera de `.show` + `animation: bar-up` al aparecer. **Micro-interacciones** (dentro del `prefers-reduced-motion` existente): elevación de tarjeta + zoom de foto (`scale(1.06)`) + glow radial 7%; iconos del resumen con escala; CTA de WhatsApp con elevación/sombra; glow del icono de tab activa; `:active` en botones; overlays con `overlay-in`/`modal-pop`; filas de consultas escalonadas; `<details class="portal-more">` con `fadeInUp`. **Sin migraciones.** Guard: bloque "ronda 3" en `tests/propietarios.spec.js` (5 tests). Verificado en browser (1400px): centrado simétrico, sin barra fantasma (aparece/desaparece con `bar-up`), links reales ML/Sitio/La Voz/ZonaProp, modal de consultas con nombre + chip de etapa + motivo (`"Rechazado"`, `"Motivo: Perdió interés"`), hover con `translateY(-3px)` + `scale(1.06)`. |
| 2026-12-12 | — | **Portal del Propietario ronda 2: simplificar SIN perder información (post-auditoría)** — auditoría del 11/12 (sólo lectura) con 11 hallazgos; el dueño pidió arreglarlos todos sin quitar información. **Fixes**: (1) métricas sin duplicar (la única tira es "Resumen general" navegable; el welcome ya no repite las 6 cifras) y Ronda 5 al pie de Inicio (`#extrasSlot`); (2) **"Pendientes de tu parte"** — `owner_tasks` visibles y completables desde el portal (`portal_complete_task` existía sin UI; 17/26 propietarios con pendientes invisibles; el CSS `.task-card`/`.task-check` ya estaba diseñado y se reutiliza); (3) **"Notas para mi asesor"** — `portal_send_note` wired (existía sin UI) + historial de notas propias (`nota_propietario`); (4) **"Actividad del portal" con datos reales** — tabla `portal_access_log` (club RLS sin policies), `portal_get_portal_data` loggea cada carga (fail-soft) y `portal_log_access` el ingreso manual; la RPC estaba ROTA (insertaba en columnas inexistentes de `rate_limit_logs`) y las 2 secciones muertas ("Accesos recientes" leía un `access_log` que la RPC ya no devolvía) se unifican en una — **primera medición de uso del portal**; (5) Documentación sin el gate de exclusividad (0 vigentes → invisible para todos); (6) **privacidad**: nombre del visitante enmascarado ("Juan P.") en visitas/novedades/ICS — misma doctrina que teléfonos en encuestas; (7) **Datos para transferencias**: CBU/alias que viajaban sin mostrarse, ahora card con copiado; (8) toolbar de Propiedades: filtros/orden/búsqueda/vista sólo con >3 propiedades (summary buttons siguen filtrando + "Ver todas" de escape); (9) jerga: "Última sync ML" → "Actualizado en Mercado Libre", estados de tasación en cristiano; (10) **token de 10 caracteres** (los de 5 ≈28,6M quedaban cortos sin rate limit) + `<meta referrer no-referrer>`. **Migración aplicada ANTES del push**: `20261212000001_portal_accesos_tareas.sql` — verificado end-to-end (payload con token real: tasks 7, access_log OK; privilegios anon/authenticated/service_role; baseline **anon-SECDEF 18 / search_path 0 / club 23**). Guard: bloque "ronda 2" en `tests/propietarios.spec.js`. |
| 2026-12-11 | — | **Portal del Propietario: simplificación completa (4 pedidos del empleador)** (pedido textual: *"esto pareciera que son enlaces pero no cargan nada · en vez de Mercado Libre pondría Portales donde está publicada · acá pondría los enlaces · acá, si lo apretás y hacen algo, un resumen de las consultas (Juan estado contactado, Pedro rechazado por el motivo…) · y en visitas las visitas y las encuestas, porque hay mucha info y muchas veces se pueden marear"*). **Diagnóstico**: los "enlaces" del resumen eran tarjetas de sólo lectura (no clickeables), "Mercado Libre" no representaba a los demás portales, los links a las publicaciones no existían por propiedad, las consultas se veían sólo como un número sin estado/motivo y visitas/encuestas apilaban todo el detalle sin jerarquía. **Fix**: (1) **resumen accionable** — "Portales donde está publicada" (cuenta ML activo \|\| sitio publicado \|\| La Voz \|\| ZonaProp) y cada ítem es un **botón**: Consultas abre el modal, Visitas/Próximas llevan a Inicio y Portales/Propiedades/En venta/En alquiler aplican el filtro de la lista (`bindSummaryClicks`); (2) **enlaces por tarjeta, siempre visibles** — "Publicada en **ML · Sitio · La Voz · ZonaProp**" fuera del detalle colapsable (`stopPropagation`): ML exige `ml_item_id` y `ml_status !== 'closed'` (URL con el guion real `MLA-2126241311`), Sitio apunta a la **ficha estática** `/fichas/<code>.html` (la home **no** lee `?q=` — el link viejo abría la home sin filtrar, bug preexistente corregido), ZonaProp usa `veclapin-<id_aviso_navplat>.html` (formato real verificado con el id 60742746); (3) **modal "Consultas"** — **una fila por persona** (dedupe server-side email → últimos 8 dígitos de teléfono/whatsapp → id), avatar con iniciales, chip de **etapa**, **motivo del rechazo** (`lost_reason`, fallback "Sin motivo"), códigos de propiedad, origen y fecha; **nunca teléfono ni email** (el link del portal es compartible); encabezado "N personas consultaron · M rechazadas"; verificado con el token real de DA-P0021 → **7 consultas** (los 2 "Sergio Calvo" colapsaron en 1); (4) **visitas y encuestas más simples** — agenda e historial+estadísticas detrás de `<details class="portal-more">` ("Ver agenda completa", "Ver historial y estadísticas") y encuestas agrupadas en **una card por propiedad** con chips (valoración + "Compraría") y "Ver respuestas"; **nada se elimina, sólo se colapsa**. **⚠️ Los links de La Voz/ZonaProp van por RPC por token** (`portal_get_portal_links`), nunca con `.from()`: el portal corre con el rol **anon** y `lavoz_listings`/`rela_listings` tienen RLS SELECT **sólo para `authenticated`** → un SELECT directo devolvía **0 filas en silencio**. **Migraciones aplicadas en producción ANTES del push**: `20261211000001_portal_consultas_resumen.sql` (RPC `portal_get_consultas`, dedupe + LIMIT 200) y `20261211000002_portal_links.sql` (RPC `portal_get_portal_links` → `{lavoz:{property_id:ad_url}, rela:{property_id:id_aviso_navplat}}`; La Voz sólo `published` con `ad_url`, RELA sólo `PUBLISHED` con `id_aviso_navplat`) — ambas `SECURITY DEFINER` con `search_path=''`, `REVOKE` a PUBLIC y GRANT explícito (club RPC por token; anon-SECDEF **16→18**). **Guard**: bloque "simplificación 2026-12-11" en `tests/propietarios.spec.js` (5 tests: resumen/rename, RPC por token + no `.from()`, privacidad del modal, `<details>`, contratos de las migraciones). Verificado en browser con RPCs mockeadas: 0 errores de consola. Suite completa: **1.293 passed · 3 skipped · 0 failed** + 94 unitarios. |
| 2026-12-10 | — | **Alquileres: el ciclo de actualización del alquiler queda como lo define el empleador (MOD-ACT v4)** (pedido: *"quiero que arregles el CICLO que está en Actualización cuatrimestral/trimestral del alquiler, no refleja correctamente los datos"* + 13 audios + la planilla manuscrita). **Diagnóstico**: el panel usaba una **ventana rolling** (los N meses previos al mes actual) que venía del standalone de Dani — no los bloques del contrato. **Regla confirmada** (audio 7 + 9/10/13 + planilla + notificaciones históricas): los **bloques de N meses se anclan al inicio del contrato** (`p.ini`), la actualización se aplica **al inicio de cada bloque** (k≥1) con los **índices del bloque anterior**, **total compuesto**, y *"repetir mes anterior"* si el índice aún no se publicó. **Colores**: 🔴 ROJO = bloque k−1 (da el alquiler vigente) · 🟡 AMARILLO = bloque k (se cobra ahora; su % es la próxima actualización) · 🔵 AZUL = bloque k+1. **Fix**: `actBloques()` nuevo (único modelo: k/U/prox/R/Y/B, `aplicado`, `vigente`, `r`, `atrasado`) consumido por `actPlan/actCalc/actTexto/actNuevo/restoAct/actPanel/actRefresh/actAplicar/indView/avisosAuto/snapO/mesMas`; **la ventana ROJA queda CONGELADA al aplicar** (`p.actSnap`, viaja en `p.actUndo`); **"Aplicar actualización"** aplica sólo el ciclo ROJO y sólo cuando corresponde (se eliminó el "aplicar antes"); **contrato que nunca actualizó → no se exige aumento retroactivo** (caso 5-2); el selector/resumen marcan "⚠ ACTUALIZAR" por el modelo (`actVence`). **Verificado con los datos reales de producción** (dic 2026): 4-0 ROJO [Sep Oct Nov*] = **6,40 %** (920.701 → 979.717,93) · 5-1 ROJO [May Jun Jul Ago] = **8,04 %** y su próxima actualización es **Ene 2027** · 3-0 → **Mar 2027** · 2-1 ROJO [Jul Ago Sep Oct] / AMARILLO [Nov Dic Ene Feb] / AZUL [Mar Abr May Jun] — **la planilla fila por fila**. **Guard nuevo**: `tests/alquileres-act-ciclo.spec.js` (8 behaviorales con el core real) + `tests/alquileres-module.spec.js` actualizado a v4. **Sin migraciones** (todo en el JSONB `alquileres_state`). |
| 2026-12-10 | — | **Alquileres: el módulo es (verificadamente) el HTML delstandalone del empleador + se restaura "⬇ Descargar copia"** (pedido: *"quiero que el HTML que me dio Dani sea el nuevo módulo de alquiler, que funcione exactamente como está actualmente y todas sus funciones"*, 225 KB). **Diagnóstico (sólo lectura)**: el módulo YA era el port de `alquileres2.html` (07/12: MOD-REC/MOD-ACT/MOD-OK · 08/12: auditoría con 14 fixes) — el diff función-por-función contra el standalone dio **34 funciones con diferencias, todas mejoras del cloud** (esc/XSS, `actUndo`, `saveSoon`, snapshots, `S.live`/`S.sig`, preview A4, `bhInitS`) y **0 funciones del standalone ausentes**. Lo que faltaba era **una sola**: el botón **"⬇ Descargar copia"** (el export a HTML autocontenido), que se había perdido en el port porque `guardarArchivo()` del core quedó **muerta** bajo el override del controlador (que guarda en la nube) y el shell no tenía el `#datos` que el standalone usa. **Fix**: (1) **`guardarArchivo0()` + `descargarCopia()` en el core** (nombres que el override de la nube NO pisa) con el guardado del standalone: progreso, **timeout de 10 s** al leer los adjuntos, aviso *"¿guardo sin los adjuntos?"* y nombre de archivo con timestamp; (2) **`docExportable()`** arma la copia **autocontenida**: el core va **inline** (transformado por `coreParaStandalone()` → `EMB` ← `#datos`, `RECUP`, `bhInitS`), se sacan los scripts de la nube, el gate, los overlays y la **CSP** (la CSP del módulo bloquearía el `fetch(data:)` de los adjuntos y los scripts inline), y los datos + adjuntos van embebidos en `#datos`; (3) botón **"⬇ Descargar copia"** en el header + `<script type="application/json" id="datos">` en el shell. **"💾 Guardar" sigue guardando en la nube** (el controlador re-declara `guardarArchivo()` → `syncNow()`). **Paridad verificada**: `scripts/alquileres-paridad.mjs` compara **función por función y botón por botón** el standalone contra el módulo → **131/131 funciones y 14/14 botones** (0 sin portar) + `docs/alquileres/standalone-alquileres2.json` (hash sha256 del standalone portado: si Dani manda una versión nueva, el script avisa). **Guard**: `tests/alquileres-module.spec.js` → **109 tests** (era 102), con **behavioral nuevo**: el archivo exportado **se abre solo en el browser y muestra los datos** y la **descarga real** lleva los adjuntos propios pero **NO** los de otro usuario (`adm_files` es una base local única del navegador → la copia usa el mismo filtro `alqOwnedAdjKeys()` que usa el upload a Storage) (`tests/helpers/alquileres-export-harness.html`). Sin migraciones. |
| 2026-12-10 | — | **Visitas en el CRM: un único camino de cierre + la etapa la manda la DB** (pedido del empleador: *"después quiero que hablemos de lo de visita en crm, hay una cosa que no entiendo bien el funcionamiento"*). **Diagnóstico (sólo lectura)**: el módulo se contradecía según **dónde** se cerraba una visita ⇒ 3 incoherencias reales: (1) **"No fui" (`no_show`) dejaba el lead CLAVADO en `visita_agendada`** — el trigger de reversa `trg_visits_lead_cancel_revert` sólo miraba `cancelada` (caso vivo: Olga Sosa Ponssa, RELA, `visita_agendada` desde el 24/11 con su visita en `no_show` del 26/11 ⇒ 13 días mintiendo); (2) **dependía del lugar del clic**: ficha del lead ("Completar…" / "Fui") → `visita_realizada` sin preguntar nada; modal de la Agenda → `confirm()` **nativo** + salto DIRECTO a `negociacion` (sin pasar por `visita_realizada`) y con un update **sin filtro de etapa**; check-out de la Agenda → ni negociaba ni preguntaba; (3) **el frontend pisaba la etapa a la fuerza** (`update({stage:'visita_realizada'})` sin filtro ⇒ marking "Fui" en una visita vieja **bajaba** al lead de `negociacion` a `visita_realizada`). **Fix (3 capas)**: (a) **migración `20261209000007_visitas_no_show_revierte_etapa.sql`** (aplicada en producción ANTES del push): la reversa dispara con `cancelada` **y `no_show`** → el lead vuelve a `contactado` **si no le quedan visitas vivas**; `count_pending_visits_for_lead` ahora cuenta `en_curso` como visita viva (una visita en curso no dispara la reversa); **reconciliación** del dato histórico (leads en `visita_agendada` sin visitas vivas → `visita_realizada` si hay visita `completada`, si no `contactado`) con traza `audit_log.action='visita_stage_revert'` ⇒ se reparó **1 lead** (Olga Sosa Ponssa → `contactado`); `search_path=''` + `REVOKE PUBLIC/anon` + `GRANT authenticated/service_role` en las 2 funciones; (b) **el JS ya NO pisa la etapa al cerrar una visita** — la mueve el trigger `trg_visits_lead_completed_auto` (sólo `visita_agendada` → `visita_realizada`, nunca pisa `negociacion` ni un cierre); (c) **helper único `trasCerrarVisita()`** (`admin-crm.js`, exportado como `window.BH_CRM.trasCerrarVisita`): los **4 caminos** de cierre (ficha "Completar…", ficha "Fui", Agenda 1-clic, modal y check-out de la Agenda) hacen lo mismo — preguntar con el **diálogo del panel** (nunca `confirm()` nativo) si el lead pasa a `negociacion` (update **filtrado** por `.in('stage', ['visita_realizada'])` para no pisar la carrera de otro usuario) y ofrecer la **encuesta de visita**. La pestaña de WhatsApp se abre **antes del primer `await`** y antes del diálogo (popup blocker) y se reutiliza vía `sendSurveyForProperty(..., popupPre)`. **Guard**: `tests/visitas-flujo-unico.spec.js` (16 tests: estáticos + conductuales sobre la función real). Suite: **1.271 passed · 3 skipped · 0 failed** + 94 unitarios. |
| 2026-12-09 | — | **Ingesta de logs: cortada la causa raíz — el eco autoalimentado `sync → ML → webhook → sync`** (la alarma reportaba 42,9 MB/24 h de mensajes ⇒ ~172 MB/día con metadata). **Diagnóstico (sólo lectura)**: el sync empujaba un PUT **idéntico** a Mercado Libre cada 5 min por propiedad → ML notificaba `items` (~2 s después) → `ml-webhook.handleItems` reencolaba vía `ml_enqueue` → otro PUT. El loop se autoalimentaba: **14.058 jobs / 24 props en 28 días**, 2.880 `ml_sync_history` update success/día, 6.394 eventos `items`/día (29.258/7 d) y **~60k requests/día al API Gateway** (35 MB/día de `edge_logs` = el 80 % de la ingesta del proyecto). Top paths 24 h: `GET ml_webhook_events` 19.329 · `GET properties` 8.551 · `GET ml_connection` 7.197 · `POST+GET rate_limit_logs` ~6.9k cada · `GET property_ml_meta` 6.900 · `PATCH+POST ml_webhook_events` ~6.4k · `POST rpc/ml_enqueue` 6.435. **Dato de contexto corregido**: el plan es **Pro** ⇒ la cuota de Log Ingestion es de **20 GB/ciclo** (no 5 GB — el dato que circulaba en README/AGENTS/monitor era viejo; verificado en `supabase.com/pricing`). **Corte en 3 capas** (migración `20261209000005_ml_sync_convergencia.sql`, aplicada en producción ANTES del push): (1) **el webhook NO reencola el eco de nuestro propio push** — nueva columna `property_ml_meta.last_push_at` que se escribe **ANTES** de cada llamada a ML (en `ml-sync` y en `ml-publish`); toda notificación `items` posterior dentro de una ventana de **180 s** se reconoce como eco (`esEcoDeNuestroPush`) y se corta **antes** del `ml_enqueue`; (2) **`ml-sync` convergente** — GET del item **antes** del PUT (el estado de ML es la verdad) y sólo empuja si nuestra DB cambió (`property.updated_at > meta.last_sync_at` con `last_sync_status='success'`) o si ML derivó del precio/moneda ⇒ si no hay cambios, **no hay PUT** (ni subida de fotos: `prepareImagesForML` sólo corre cuando hay push) y se **eliminó el GET post-PUT** (el PUT ya devuelve el item ⇒ 1 request menos por job); un item `closed` ya no se empuja (estado real + error visible); (3) **nueva action `refresh` + cron `ml-status-refresh-30min`** (jobid 62): verifica el estado REAL de cada publicación contra ML y actualiza `ml_listings.ml_status` + `property_ml_meta.status` **sin tocar `last_sync_at`/`last_sync_status`** (esa pareja es la señal del sync) ⇒ el badge "Pendiente ML"/"cerrado" no se congela y la cola recupera un propósito real (corregir drift de precio). **La cola la alimentaba EXCLUSIVAMENTE el webhook** (`ml-publish`, el botón del panel, empuja directo a ML sin cola) ⇒ cortar el eco NO rompe el flujo del dueño. **Extra**: `logWebhookEvent` pasó de SELECT+INSERT/PATCH (3 requests/evento) a **un solo upsert** (`onConflict: 'user_id,resource,topic,sent_at'`). **Bug preexistente encontrado de paso**: el path de fallo de `ml-sync` hacía un **upsert parcial** de `property_ml_meta` (`property_id` + `last_sync_at` + `last_sync_status`) ⇒ con `Prefer: missing=default` (lo que manda `supabase-js`) **borraba `ml_item_id`, `status`, `permalink` y `price`** → al fallar un job se perdía el id del item (el sync siguiente decía "no tiene item en Mercado Libre") y el panel perdía el link a la publicación. Ahora es un `.update()` (sólo toca el estado del intento) y la marca del push se escribe con UPDATE/INSERT (nunca upsert parcial) ⇒ **todos** los upsert de esas tablas llevan el set completo. **Alarma `db_size` recalibrada al plan Pro** (migración `20261209000006_db_size_alarm_pro.sql`): los umbrales 400/460 MB eran del plan FREE y con la base en 837 MB la alarma crítica era un **falso positivo** abierto desde el 07/12; ahora aviso **5.000 MB** / crítico **6.500 MB** sobre el disco de 8 GB con autoescalado al 90 % y read-only al 95 %. **Guard**: `tests/ml-sync-convergencia.spec.js` (9 tests) + `tests/ml-sla.spec.js` actualizado para verificar la **invariante** del `processed_at` (no la forma del código). Suite: **1.255 passed · 3 skipped · 0 failed** + 94 unitarios. |
| 2026-12-09 | — | **Blindaje de captación: que no se vuelva a perder un lead de NINGÚN canal (ML, ZonaProp, web, redes, tasación, La Voz)**. **Contexto**: el 08/12/2026 se perdió el lead de ZonaProp del día en curso (Lucrecia, `DA-P0023`) y nadie se enteró. La causa inmediata (rango `[fromDate, toDate)` de la API RELA con `toDate` EXCLUSIVO + día ART) ya estaba corregida, pero el **hallazgo de fondo** es que **no había ninguna señal**: `pg_cron` marca "succeeded" porque lo que ejecutó fue el `SELECT` de `net.http_post` (la edge function puede fallar por dentro sin que el cron lo note ⇒ `bh_check_cron_health` no ve nada) y una **alarma por silencio NO detecta la pérdida de un solo día** (cadencia real: ML 15,3 leads/mes, RELA 13,3 leads/mes, gaps de hasta 9 días ⇒ el umbral de 48 h era ruido y el dueño terminó ignorándolo). **5 lotes**: (1) **heartbeat + reconciliación** — tabla `captura_heartbeats` (1 fila por canal: `rela` 45 min · `ml` 90 · `ml_questions` 45 · `social` 120; guarda el **resultado real** de la pasada, no sólo que corrió) + RPC `bh_check_captacion_reconciliacion()` (SECDEF, `search_path=''`, sólo `service_role`, cron `*/15`) con 4 ramas: dead-man, **consulta procesada sin lead**, silencio **reportado** (la alarma vive en `bh_check_captacion_health`, **recalibrada a 288 h / 12 días**) y **ledger de intentos**; (2) **barridos diarios de 30 días** para recuperar lo ya perdido (`rela-contacts-reconcile-daily` 03:25 UTC, `ml-vis-sweep-reconcile-daily` 03:35 UTC; `ml-vis-sweep` ahora parametrizable por body, máx 90 d); (3) **ledger de intentos web/tasación** — `contact-submit` y `tasacion-submit` registran **CADA** intento (`ok\|duplicado\|validacion\|rate_limit\|error\|ignorado`) vía `insert_audit_log` (`action='captura_intento'`), **sin PII ni IP ni user-agent**; el cliente emite `form_submit_error` (whitelist de `track-event` 17→19); (4) **barrido horario de comentarios FB/IG** con el motor extraído a `_shared/social-comments.ts` (lo usan el botón "Sincronizar" y el barrido: feature duplicada = bug) + edge `social-comments-sweep` (`NO_VERIFY`, `x-sync-secret`); (5) **guards + docs** — `tests/captacion-blindaje.spec.js` (28 tests) que falla si el sistema queda como **única** defensa. **Además**: `ml-webhook` marca el evento vinculado (`marcarEventoVinculado`) y el merge cae a la nota `'Evento ML vinculado: <uuid>'` si el UNIQUE de `ml_lead_id` rechaza (sin esto, las preguntas ya respondidas generaban huérfanos falsos); **La Voz** (canal sin API) aparece en el panel como "carga manual" con su propia RPC `bh_captacion_lavoz()`; el panel "Estado de captación" gana la sección **Reconciliación** (heartbeats, consultas sin lead, intentos). **Aplicado en producción antes del push** (2 migraciones: `20261209000002_captura_blindaje.sql` + `20261209000003_captura_lavoz.sql`; advisor sin cambios: **16/0/22**; crons **38→42**; funciones **148→150**; tablas **93** con RLS 100 %). Suite: **1.243 passed · 3 skipped · 0 failed** + 94 unitarios. |
| 2026-12-09 | — | **Guardián de crons: las alertas `cron_failed` de los jobs rápidos NUNCA se auto-resolvían (2 rojas pegadas desde el 04/12)**. Al verificar el blindaje de captación aparecieron 2 alertas abiertas para jobs que encadenan `succeeded`: `ml-sync-every-5-min` (`*/5`) y `zernio-sync-every-2-min` (`*/2`). **Causa raíz**: el auto-resolve hacía `SELECT r.status ... ORDER BY r.start_time DESC LIMIT 1` y en Postgres **`DESC` pone los NULLs PRIMERO**: la fila de la corrida **en vuelo** (`start_time = NULL`, `status = 'connecting'`) ganaba siempre el `LIMIT 1` ⇒ el guardián veía `connecting` (nunca `succeeded`) ⇒ la alerta jamás se cerraba. Con un job cada 5 minutos, la probabilidad de que haya una corrida en vuelo cuando corre el guardián (cada 15 min) es altísima ⇒ las alertas de los jobs rápidos quedaban **pegadas para siempre**. **Fix** (1 línea, migración `20261209000004_cron_health_ultima_corrida.sql`, aplicada en producción): `ORDER BY r.start_time DESC NULLS LAST` + `r.start_time IS NOT NULL` ⇒ manda la última corrida **completa**. **Verificado**: la corrida de `bh_check_cron_health()` devolvió `alertas_resueltas: 2` y quedan **0** alertas `cron_failed` abiertas. **Por qué no es cosmético**: una alarma que nunca se cierra **enseña a ignorar las alarmas** — es exactamente el motivo por el que la alarma de captación de 48 h terminó ignorada (y por lo que ahora hay reconciliación y no sólo silencio). **Guard**: `tests/cron-health.spec.js` (+3 tests) falla si la **última** definición de `bh_check_cron_health` vuelve al `ORDER BY` sin `NULLS LAST` (la spec recorre TODAS las migraciones y se queda con la última, que es la que manda en producción). Suite: **1.246 passed · 3 skipped · 0 failed** + 94 unitarios. |
| 2026-12-08 | — | **Alquileres: auditoría completa del módulo + 14 fixes aplicados (1 bloqueante, 7 importantes, 6 menores)**. Auditoría del módulo cloud (core + controlador + shell) contrastada contra el **standalone del empleador** (`alquileres2.html`, untracked) y verificada en runtime con el core real: **1 bug bloqueante, 7 importantes y 6 menores**, todos corregidos en este commit. **B-1 (BLOQUEANTE) — importar el archivo del standalone y cerrar el mes DESTRUÍA el historial**: la firma del mes se sembraba dentro de `bhInitS()`, **antes** de `mezclarHist()` (que completa teléfono y alquiler de las props) → la firma quedaba desfasada → al cerrar se detectaba un "cambio" falso → `S.hist[mes]=docsMes()` **pisaba el historial importado** (más rico que el que regenera la app: se perdían notas como "NOTIFICACION: DETALLE DE SERVICIOS…"); lo mismo pasaba en el **path de carga normal** de la nube. **Fix**: `sembrarFirma()` aparte (después de `mezclarHist()`, en los 3 call sites del controlador y los 2 del import) y `cambio` pasó a ser **comprobable** (`cambio=!!refV2&&firmaDocs()!==refV2`) → **sin firma de referencia NUNCA** se reescribe un historial archivado (el confirm lo dice: "se conserva tal cual (no se pisa)"). **Firma v2 = firma del DOCUMENTO** (`firmaDocs()` = `'v2:'+firma(docsMes())`), no de la prop completa: subir un comprobante/factura o tildar "orden terminada" generaba cambios falsos; las firmas viejas se migran a línea base v2 al llegar al mes. **I-1 / I-2 — `actualizar()` (%, suelto)**: el banner decía "antes X → ahora X" (guardaba `alqPrev` con el valor NUEVO) y "↩ Deshacer" no deshacía nada (no se guardaba `actUndo`) → ahora se captura el valor anterior y se guarda `actUndo={alq,ult,ultYM,pend}`. **I-3 — la notificación se anunciaba como "ya incluida en la orden" con el texto VACÍO** (no llegaba al PDF; si se cargaba un índice, `actRefresh()` metía placeholders `___`) → el **% suelto ya no se mete solo** (`actNt=false` + texto real precargado) y el panel lo dice con honestidad ("NO se incluye en la orden de este mes — tildá *Incluir*…"); al tildarlo **sí llega al PDF**. **I-4 — se subían a Storage los adjuntos de OTRO usuario** (`adm_files` es una DB local única del navegador) → `alqOwnedAdjKeys()` (mapa claves→archivo del estado de este usuario: contrato, facturas `f:`, comprobantes `pc:`, pagos `pg:`) y la subida sólo sube lo que el estado referencia. **I-5 — IndexedDB abría una conexión nueva por operación y nunca cerraba** (decenas de conexiones vivas; otra pestaña podía quedar bloqueada) → conexión **cacheada** con `onversionchange` que la libera. **I-6 — `pagoQuitar()` sin `try/catch`**: si IndexedDB fallaba, la metadata del comprobante quedaba colgando → try/catch. **I-7 — importar perdía `S.ownerMap`** → el Portal del Propietario dejaba de recibir liquidaciones → el import conserva `ownerMap`, recalcula las firmas y descarta `S.live`. **Menores**: `actMantener()` limpia la notificación del mes · escape hatch **"Empezar de cero (guarda una copia antes)"** cuando el estado de la nube es ilegible (antes el módulo quedaba trabado sin salida) · guardado con **rebote** de 500 ms en las rutas por tecla (`saveSoon()` + flush al ocultar la pestaña) · `mezclarHist()` tolera un mes `null`. **Tests**: `tests/alquileres-module.spec.js` → **102** (2 nuevos: 1 **behavioral** con el nuevo `tests/helpers/alquileres-audit-harness.html` — 24 aserciones sobre el core y el controlador REALES — + 1 de contratos estáticos); los guards estáticos **no detectaban ninguno** de los 8 bugs de lógica → el harness nuevo **verificado contra el código viejo** (con HEAD fallan `b1HistIntacto`, `i7OwnerMap`, `i5UnaConexion` y `b1FirmaV2` → el guard tiene dientes). Sin migraciones: los datos nuevos viajan en el JSONB de `alquileres_state`. |
| 2026-12-07 | — | **Ingesta de logs: el monitor diario informaba "OK: 0 MB" y era falso.** El alarmín `aut_24d92159…` (v2, "parseo robusto") hacía `Object.values()` sobre el `result` de `query_logs`, que vuelve como **string** con wrapper (`{"result":[…]}` dentro de `<untrusted-data>`) → `Object.values` devuelve **caracteres**, cada "fila" queda con `f.mb = undefined` y el total da **0**: la alarma daba OK con **183k eventos / 37,5 MB de mensajes (≈150 MB/día con metadata)** detrás. **Medición real** (24 h, `query_logs`): 183.018 eventos · 37,5 MB → **~150 MB/día** (el día anterior: 468.753 eventos · 60,7 MB → ~243 MB/día) — **4× el umbral de 40 MB/día** de la propia alarma, aunque el proyecto ya está en **plan Pro** (cuota 5 GB/ciclo, no 1 GB de free). **No es tormenta de errores** (91k/122k de `edge_logs` son 200; ~1,7k 4xx/5xx): es volumen legítimo de la **máquina de sync de ML** (~52k requests/día) + el **registro de rate-limit** (~12k escrituras + 12k lecturas/día). **Monitor corregido (v3)**: `aut_252c78da7001hpzQVOIdkRkZNH` — parsea el JSON embebido, ventana ISO explícita de 24 h, reporta MB + eventos + top de fuentes, y **nunca dice "OK" si no midió** (parse fallido o 0 eventos → avisa que no pudo medir). Umbrales: **>120 MB/día** = alerta (ciclo >3,6 GB sobre la cuota Pro), **>40 MB/día** = ritmo de free. La v2 queda pausada. Sin cambios de código de la aplicación ni migraciones. |
| 2026-12-07 | — | **Alquileres: el preview de la orden de pago se ve desde el principio (sin scroll)** (reporte del empleador: "cuando toco Orden de pago tengo que hacer scroll hacia arriba para ver el recibo"). **Causa raíz**: el módulo vive embebido en un iframe del alto **total** del módulo y el scroll real es del **parent**; `#print.on{position:fixed;inset:0}` se posiciona contra el viewport del iframe → el overlay quedaba anclado al **inicio** del iframe, fuera de la zona visible. **Fix** (en `assets/js/alquileres-core.js`): `alqPvArea()` mide la **región visible** del iframe (contra `window.parent.innerHeight` y `window.frameElement`, descontando el topbar sticky del admin), `alqPvScrollParent()` trae el módulo a la vista (scroll instantáneo), `alqPvPosition(e)` ubica el overlay sobre esa región y `escalarPreviewA4(e)` escala la hoja A4 por **ancho Y alto** (antes sólo por ancho → ahora entra completa, piso 0,42); un listener en el parent y un `ResizeObserver` sobre el iframe reposicionan el overlay si el panel se scrollea o el dueño cambia de tab. Al **imprimir** se anula el escalado y el posicionamiento de pantalla (`@media print`) para que el documento salga a tamaño real. Tests: **100** en `tests/alquileres-module.spec.js` (4 guards + behavioral con dos harnesses nuevos que simulan el admin: iframe alto + topbar + scroll del padre). Sin migraciones. |
| 2026-12-07 | — | **Alquileres: port de `alquileres2.html` al módulo cloud** (pedido del empleador: "reemplazá lo viejo por el nuevo, que repara errores y trae mejoras"). Se integran **MOD-REC** (recibos/honorarios sin propiedad fija con el mismo dibujo de la orden + historial en `S.recs`), **MOD-ACT** (panel de actualización por índices en la ficha: ciclo desde `p.ultYM`/`p.ini`, índices generales `S.ind` con pantalla 📈 + override por propiedad `p.idx`, acumulado compuesto, "= mes anterior", Aplicar/Deshacer/Mantener/% suelto y notificación editable en la orden) y **MOD-OK** (orden terminada/parcial/modificada por mes con snapshot de totales en `p.okM`). **Cambio de comportamiento**: al avanzar de mes con actualización debida el alquiler **ya no se borra** — queda el valor anterior marcado (`p.pend`) en selector/Resumen y **imprimir/WhatsApp piden confirmación** (`actPendConf`); `actFix` recupera alquileres en blanco desde el historial. Se **excluye** el bootstrap standalone (EMB/RECUP, seeds embebidos, descarga de HTML, `FID=nid()`, boot sin `if(S)`) y se conserva la arquitectura cloud (`S.live`/`S.sig`, snapshots, portal, adjuntos, sync). `alquileres.html` suma el CSS MOD-ACT re-tematizado dark + botones 🧾/📈. Tests: **95** en `tests/alquileres-module.spec.js` (13 guards nuevos + behavioral de `actCalc`/`recNum` en Node + nuevo `tests/helpers/alquileres-port-harness.html` con el core real en el browser); el harness detectó y blindó un bug del propio port (`String.replace` colapsaba `$$` al insertar bloques → inserción con función de reemplazo). Sin migraciones: los datos nuevos viajan en el JSONB de `alquileres_state`. |
| 2026-12-02 | — | **README: auditoría de cobertura + documentación completa de los módulos faltantes** (sólo documentación; **cero cambios de código y cero migraciones**). Se auditó el README línea por línea contra el repo y contra **producción** (SQL de sólo lectura vía MCP) y se encontraron **3 clases de problemas**: módulos enteros sin documentar, cifras desactualizadas y contradicciones internas. **Lo que se agregó**: (1) **sección "🧭 Estado del sistema (verificado)"** al inicio, con las cifras medidas contra producción el 02/12/2026 (**93 tablas** con RLS 100 %, **153 policies**, **146 funciones**, **34 crons**, **17 tablas realtime**, **70 edge functions** en el repo / **72** desplegadas, **204 migraciones**, **101 specs** + 5 unitarios + 15 harnesses, **1.159 tests** (1.156 passed + 3 skipped), **15 tabs** del panel) + el baseline del advisor (**anon-SECDEF 16**, `search_path_mutable` 0, `rls_enabled_no_policy` **21** con la lista exacta de las 21 tablas del club). (2) **Secciones nuevas**: "**🧹 Archivado, retención y Disk IO**" (`audit_log` **particionado** con PK `(id, created_at)`, las 4 tablas `*_archive`, la doctrina "nada se borra sin copia", la alarma `bh_check_io_budget` con sus umbrales, los límites de `.limit()` en KPIs), "**🔗 Integración RELA (ZonaProp - QuintoAndar)**" (estado real, preflight vs. "publicable", el bloqueo comercial del pack, las 5 tablas, las 4 edge functions y el **SLA de primer contacto** del 02/12), y la reescritura de "**Contenido & Redes**" (Instagram con UI, **Facebook v3**, **TikTok v4**, **Bandeja de Consultas** con `social_comments` + `social-webhook-meta` + `social-inbox.js`, tabla de las 10 funciones sociales con su `verify_jwt`). (3) **Reglas duras del 01/12/2026** en Encuesta/Visitas (toda visita **nace agendada**, la encuesta exige visita **`completada`**, RLS del handoff, las 10 encuestas archivadas) y el **modelo público "PIDE, no HACE"** de las tasaciones (`tasacion-submit` crea lead, **nunca** tasación). (4) **Catálogo exhaustivo de las 93 tablas** con el número real de policies por tabla, agrupadas por dominio (núcleo, CMS, redes, Zernio, supervisión, ML, RELA, La Voz, Alquileres, captación) + las 4 vistas reales en producción y las 7 declaradas pero no aplicadas. (5) **Cifras corregidas**: 114→**204** migraciones, 48/58/65→**70** edge functions, 63→**93** tablas, 32 specs→**100**, "65 tests"→**1.076**, 21→**34** crons (con la tabla completa por grupo), "14/15 módulos"→**15 tabs** (con `tab-alquileres` que faltaba), advisor 15/16→**16/21**. (6) **Contradicciones internas resueltas**: Zernio ("fuera de alcance" vs. "API key activa"), `supervision-api` (`verify_jwt` ON vs. OFF), Contenido (IG/FB/TikTok marcados como no implementados), el conteo de módulos y el de tests. (7) **Páginas QR** (`qr-propiedad.html`, `qr-tasacion.html`) agregadas a "Páginas y URLs", al árbol del proyecto y a la lista de scripts públicos; `cookie-banner.js`, `analytics.js`, `tracking.js`, `wa-handoff.js`, `tasacion-calc.js`, `disable-search-autocomplete.js` y `social-inbox.js` documentados; `qr-tasacion` y `qr-propiedad` con su UTMs de canal offline. (8) **Los 15 módulos del panel** con su tabla real (líneas exactas), el **orden de carga** de los 33 `<script>` de `admin.html` y la lista de los 9 scripts de tooling. (9) **Documentación complementaria** reorganizada en 3 bloques (guías de integración para el dueño · auditorías · operación) e indexadas las 12 guías que faltaban (IG/FB, TikTok, RELA ×3, ROOMIX, GSC, Google Business, BACKUPS, MAPA_MIGRACIONES, auditorías por módulo). (10) **Changelog** y **tabla de deudas** actualizados con lo que quedó abierto (pack de RELA, `contacto_telefono`, cuentas Meta/TikTok sin conectar, ROOMIX sin integración, las 4 tablas del repo no aplicadas, `audit_log_pre_part`). (11) **Nuevo guard**: `tests/readme-freshness.spec.js` (**10 checks estáticos**, sólo leen el repo) → falla si (a) las cifras del bloque de estado no coinciden con el repo (migraciones, edge functions, specs, tabs), (b) una Edge Function del repo no está documentada, (c) una tabla creada por migración no está documentada, (d) un script de `assets/js` no está documentado, (e) una página HTML del root no está en "Páginas y URLs", (f) un tab del panel no está documentado, (g) queda una cifra vieja flotando (fuera del Changelog, que es histórico), (h) un link interno del índice no resuelve, (i) el índice no lista todas las secciones y (j) el **`verify_jwt`** que declara la tabla de Edge Functions no coincide con `deploy.yml` → **las cifras no vuelven a envejecer**. (12) **Tabla de Edge Functions completa**: se reemplaza la tabla agrupada por **una fila por función (70)**, con su `verify_jwt` real (generada desde `deploy.yml`, la fuente de verdad) y su propósito — antes faltaban **16 funciones** en la tabla (`contact-submit`, `convert-image`, `exclusive-expiry-alert`, `ml-vis-sweep`, las 4 de OAuth social, `social-webhook-meta`, `social-comments`, `social-facebook`, `social-instagram`, `social-publish-youtube`, `social-tiktok`, `social-youtube-comments`, `social-youtube-studio`) y 6 tenían el flag ambiguo ("mixto"/"—"). (13) **Sección "Realtime" corregida**: el canal core `setupCoreRealtime` suscribe **14** tablas (no 16) y las 3 de Zernio van en su propio canal; se documentó el **hallazgo de que `social_comments` no está en la publicación `supabase_realtime`** → el canal `bh-social-inbox` no debería recibir eventos en vivo (queda anotado en la tabla de deudas para confirmar en el panel). (14) Índice con **37 entradas = 37 secciones H2** (verificado con un slug estilo `github-slugger`) y `supervision-api` corregido (`verify_jwt` OFF en producción, no ON). (15) **Sección RELA reescrita con la medición real del 02/12/2026** (contra producción): la publicación **SÍ funciona** → **29 avisos `PUBLISHED`/`ONLINE`** (19 `SIMPLE` / 9 `DESTACADO` / 1 `HOME`), 3 `PENDING`, 2 `UNPUBLISHED`, 13 `BLOCKED` (12 por propiedades vendidas + 1 por zona sin mapear); `rela_config` ya en **producción** con `contacto_telefono` **configurado** (el README decía `null`); el `ERR-0500` de HS-P0003 es el engaño documentado de "sin créditos"; DA-P0002 y HS-P0002 **no** son zombies que haya que borrar. **Sin cambios de código de la aplicación, sin migraciones, sin deploy.** |
| 2026-11-29 | — | **Cierre de auditoría: bug del cron proactivo, mejoras de agente y triaje de performance**. **P0 corregido** — `crm-operacion-proactiva` (jobid 46) fallaba desde el 28/11 con `supervision_alerts_assigned_to_fkey`: `supervision_alerts.assigned_to` apunta a `auth.users.id` pero `crm_alertas_a_tareas()` escribía un `agents.id`; la conversión de alertas en tareas no producía ninguna tarea. Migración `20261129000004`: mapeo `agents.profile_id` con fallback al `super_admin`, join corregido en `crm_escalar_tareas_vencidas()`, misma firma/permisos. Verificado: dry-run 5/13, 13/13 agentes con `profile_id` válido, `BEGIN…ROLLBACK` con 11+13+13 escrituras temporales y 0 persistentes; corrida real del 29/11 14:30 UTC `succeeded`: 13 tareas `[alert:]`, 13 alertas en `assigned`, 0 en `open`, `cron_failed` resuelta y 11 escaladas abiertas (vs 5 del dry-run previo, mismo fix, sin regresión). **P2/P3/P6/P9** — vencimientos de contratos de alquiler a tareas del CRM (jobid 48, edge `alquileres-contract-reminder` con `verify_jwt:false`; 2 tareas reales para `5-2` y `3-0`, la segunda con `ownerMap` cerrado y snapshot/auditoría), dudas de alta en el CRM resueltas por el agente sin fusión automática, by-pass legado de encuestas y panel solo lectura de divergencias/tour/coordenadas/ML. Suite `TZ=UTC`: **1076 passed, 3 skipped, 0 failed**. **Sólo lectura** — 233 eventos ML `failed` del 14–16/11 son timeouts ya reconciliados (items `active`, cola sana: 14 pendientes); no se borró nada. **Aplicado con OK del dueño** — migración `20261129000005` + 7 guards: retención de `supervision_baselines` (266k filas / 101 MB) con copia previa, conservación de 5.386 baselines referenciadas por anomalías, cron jobid 49 y los 4 índices de FK del advisor (advisor `unindexed_foreign_keys` 0) |
| 2026-11-26 | — | **CRM: tipo de cliente "Colega / Corredor" + filtro por tipo; La Voz: ícono con estado real y fecha de vencimiento** (3 pedidos del empleador en un día). **(1) Tipo de cliente `colega`**: los colegas/corredores nos ingresan un lead porque buscan una propiedad **para un cliente propio**; hasta ahora ese lead se mezclaba con compradores/inquilinos. Nuevo valor en `leads.tipo_cliente` (CHECK migrado de forma aditiva en `20261126000001_leads_tipo_cliente_colega.sql`, aplicada en producción: **0 filas tocadas**), opción en el alta (`admin.html` + Zod `LeadSchema`), en el panel lateral del CRM y en el chip de la lista (etiqueta "Colega / Corredor", color propio). **No deriva operación** (un colega puede buscar en venta o en alquiler) → la `operation_type` del lead **se conserva** en vez de pisarse con `null` (fix en el alta y en `collectSideForm`). Las sugerencias de propiedades no filtran por operación cuando el lead es `colega`. **(2) Filtro por tipo de cliente** en la barra de filtros del CRM (`#crmTipoClienteFilter`, `eq('tipo_cliente')`) — el export CSV respeta el mismo filtro. **(3) Ícono de La Voz con estado real**: la fila de Propiedades leía `lavoz_listings`? No: el ícono era **rojo fijo** (`#E4002B`) y el estado vive en otra tabla → nunca podía distinguir un aviso publicado. Ahora la fila lee `lavoz_listings` (si la tabla no se puede leer, la lista NO se rompe) y el ícono pinta **rojo = sin publicar, verde = ya publicado, ámbar = vence en ≤7 días, gris = vencido**; un aviso con link + fecha de publicación cuenta como publicado aunque un `prepare` viejo lo haya degradado a `ready` (misma regla que el server). Se refresca solo al confirmar/despublicar desde Portales (`window.adminApp.refreshLavozIcons`). **(4) Fecha real de vencimiento**: el modal "Marcar publicado" tenía sólo "Duración (10/30 días)" y el server calculaba `publicado + días`, así que cualquier diferencia con el portal dejaba al CRM mintiendo. Nuevo campo **"Vence el (fecha real en La Voz)"** (`input type=date`, prefilled con el vencimiento vigente o hoy + duración): se escribe la fecha que muestra el portal (*Finaliza dd/mm/aaaa*) y **manda** sobre la duración (si el campo está vacío, se usa la duración). El server valida (`validarVencimiento`: fecha futura, ≤400 días, 'YYYY-MM-DD' = fin de ese día). Tests: `tests/tipo-cliente-colega.spec.js` (7), `tests/lavoz-estado-visual.spec.js` (7, behavioral de la función de color), más guards nuevos en `tests/lavoz-module.spec.js`, `tests/lavoz-confirm.spec.js` y `tests/lead-cliente-operacion.spec.js` |
| 2026-11-18 (3) | — | **Captación: el sitio deja de perder el tráfico y el contacto en WhatsApp** (Fases 1 y 2 de un frente nuevo, con auditoría de fondo previa). **Diagnóstico (lo importante: el dato de partida era FALSO)**: el README decía "landing 0/mes"; en realidad los 34 leads con `source='landing_page'` eran **35 filas importadas de GVAmax el 26/9 mal etiquetadas** — el lead real de la web es **1 en 12 semanas** (3/11/2026). Sin tráfico indexado (`site:bienenhaus.com.ar` → 0 resultados; la home no enlaza las fichas en HTML estático → 27 huérfanas para el crawler) y **sin medición** (GA4/Clarity sólo con consentimiento `'all'` → `bhTrack` era un no-op). Y lo peor: las 27 fichas tenían **1 link a `wa.me`, 0 teléfono y 0 formulario** → todo el contacto se perdía en el chat. **Fase 1 — estado de captación**: RPC `bh_captacion_status()` (ML/RELA/web: consultas reales, no "conectado"), RPC `bh_check_captacion_health()` (`SECURITY DEFINER`, `search_path=''`, sólo `service_role`, auto-resolve) + cron `bh-captacion-health-hourly` (`'20 * * * *'`) + panel en Portales. La alarma real `ml_sin_consultas` (severity high) se abrió el 18/11 y **se auto-resolvió el mismo día** (volvieron las consultas de ML: 17 leads en 30 días, último 18/11 10:21). **Fase 2 — medición first-party**: tabla `page_events` (RLS ON sin policies, sólo `service_role`; **sin** IP, user-agent, email ni teléfono), edge function pública `track-event` (whitelist de 17 eventos, rate limit 60/min, rechaza eventos inventados con 400), cliente `assets/js/tracking.js` (sin cookies, `session_id` UUID en `sessionStorage`, opt-out `bh_track_optout` + botón "No medirme" en el pie), RPC `bh_web_metrics(p_dias)` y panel "Métricas del sitio" (7/30 días). **Handoff de WhatsApp**: `assets/js/wa-handoff.js` — modal con **1 campo** (teléfono) + consentimiento → lead (`source='whatsapp'`, propiedad resuelta por código `DA-P0002`) → chat precargado; con **"Prefiero no dejar mis datos"** que sigue al chat sin registrar (**la conversión nunca se frena**); el chat se abre **antes** del POST (popup blocker). `contact-submit` acepta `kind:'whatsapp'` (no exige email, exige `consent:true`). **Re-etiquetado GVAmax** (autorizado): 35 leads `landing_page` → `gvamax` (33 activos + 2 en papelera); **nada se borró**; registro de reversión (sólo IDs, sin PII) en `docs/auditoria/leads-gvamax-relabel-20261118.json`. **Bugs propios detectados al verificar en producción** (los 3 van en migraciones nuevas — una migración aplicada NO se edita): el clamp de días de `bh_web_metrics` estaba al revés (`GREATEST(LEAST(x,1),90)` → siempre 90 días, `20261118000006`) y su `FROM` filtraba por `event='page_view'` → los contadores de WhatsApp y formularios daban **siempre 0** (`20261118000007`). **Aviso de privacidad** actualizado (sección 7 "Medición propia" + 7 bis del handoff). **Tests**: `tests/captacion-medicion.spec.js` (22), `tests/captacion-panel.spec.js` (10), `tests/wa-handoff.spec.js` (9 behavioral + estáticos) → suite completa **733 passed, 0 failed, 3 skipped**. **Pendiente del dueño**: activar el beacon de Cloudflare Web Analytics (la CSP ya lo permite) y revisar el panel de ML |
| 2026-11-19 (5) | — | **Captación: Fase 3 — SEO estático + GSC** (alcance acordado: *datos + hub + teléfono*, sin adivinar keywords). **Diagnóstico**: `robots.txt` OK (Googlebot no bloqueado, `Sitemap:` presente) y las 27 fichas con canonical + OG + JSON-LD `RealEstateListing` — pero (1) la **home no tenía NI UN link** a las fichas en el HTML inicial (el catálogo se arma por JS → un crawler sin JS no descubría nada, las 27 quedaban huérfanas para el link juice interno), (2) **cero links `tel:`** en fichas y home (el teléfono existía en el JSON-LD y en la rotación A/B, pero no era clickeable ni "llamable" desde Google), (3) el sitemap usaba la **fecha de generación** como `lastmod` en las 32 URLs → Google lo ignora, y (4) no hay **GSC** → `site:bienenhaus.com.ar` da 0 resultados y no hay forma de saber qué se busca. **Implementación**: (a) **`/propiedades.html`**, hub estático generado por el **mismo** generador de las fichas (`buildIndexHtml()` → se regenera en cada corrida, nunca queda viejo): HTML real con un `<a href="/fichas/CODE.html">` por propiedad, agrupada por zona (cada zona = sección con id + ancla → sirve de landing por zona), JSON-LD `ItemList` + `BreadcrumbList`, CSP propia con `connect-src` de Supabase, tracking + handoff + opt-out; el workflow `ficha-generate.yml` lo stagea (si no, nunca se publicaba); la home lo enlaza en el catálogo y en el footer. (b) **Teléfono visible**: `<a href="tel:+5493516379651">` en fichas (CTA + footer), home (contacto) y hub. (c) **`lastmod` real** por ficha (`updated_at`). (d) **La rotación A/B NO desincroniza el link de llamada**: la rotación es para WhatsApp; el texto de un `<a href="tel:">` no se toca, y el CMS (`site_content`, que **reconstruye** el bloque del footer con `innerHTML`) ahora arma un `<a href="tel:">` en vez de un `<span>` → texto y href siempre coinciden (antes el texto del footer era una lotería entre el canónico y el rotado). **Pendiente del dueño**: verificar el dominio en GSC por DNS TXT (guía paso a paso en `docs/integrations/VERIFICAR_GSC.md`). **Cloudflare Web Analytics**: ya está activo (verificado) — lo que estaba roto era la CSP de las fichas/hub. **Tests**: `tests/seo-estatico.spec.js` (14 guards) → suite completa **749 passed, 0 failed, 3 skipped** |
| 2026-11-19 (6) | — | **Captación: la CSP de las fichas y del hub bloqueaba el beacon de Cloudflare Insights** (detectado en el smoke test en producción del hub: error de consola `Loading the script 'https://static.cloudflareinsights.com/beacon.min.js' violates the following Content Security Policy directive: "script-src ..."`). Cloudflare inyecta ese beacon en **todas** las páginas; si la CSP no lo lista en `script-src`, el navegador lo bloquea y **la medición no existe en esa página** (cero datos, sin aviso). La home/canal/encuesta/confirmar-visita/portal/admin ya lo permitían, pero **las 27 fichas y el hub NO** → se perdía la medición justo en las páginas con más tráfico. **Fix**: el generador (`scripts/generate-ficha.mjs`) ahora incluye `https://static.cloudflareinsights.com` en `script-src` y `https://static.cloudflareinsights.com https://api.cloudflareinsights.com` en `connect-src` en **ambas** CSP (ficha y hub), copiando la forma de la home. Guard en `tests/seo-estatico.spec.js` (3 tests nuevos). **Regla para adelante**: al agregar una página, copiar la CSP de `index.html` y no armar una a mano |
| 2026-11-19 (7) | — | **Captación: el beacon de Cloudflare postea a `/cdn-cgi/rum` (mismo origen), no a `api.cloudflareinsights.com`** → con `default-src 'none'` y sin `'self'` en `connect-src`, el POST se bloqueaba aunque el script cargara (error `Connecting to 'https://bienenhaus.com.ar/cdn-cgi/rum?' violates the following Content Security Policy directive: "connect-src ..."`). Detectado en el smoke test en producción del hub (con el opt-out activado, para no contaminar `page_events`). **Fix**: `connect-src 'self' https://*.supabase.co https://static.cloudflareinsights.com https://api.cloudflareinsights.com ...` en las CSP de ficha y hub — idéntico a la home, que sí tenía `'self'`. **Consecuencia práctica**: hasta ahora **las 27 fichas y el hub no enviaban NINGÚN dato a Cloudflare Web Analytics** (solo cargaban el script bloqueado o, ahora, posteaban bloqueado) → la medición del tráfico de las páginas más vistas era cero |
| 2026-11-18 (4) | — | **Captación: la medición first-party dejó de medir los tests** (el mismo día, en la verificación post-deploy). Al deployear la Fase 2, `page_events` mostró **436 eventos** con "132 visitas a la landing" y "68 clics a WhatsApp" — **todos de los tests de Playwright del repo**: corren en `http://localhost:8788` y el beacon mandaba a la función **real** de producción (los POST de `contact-submit` estaban mockeados, por eso hubo 19 "handoffs enviados" y **0 leads**). El panel de métricas iba a mostrar **datos falsos** → exactamente el tipo de dato que se acaba de corregir con el "landing 0/mes". **Fix**: `tracking.js` no mide en `localhost` (`isLocalHost()` + `trackingAllowed()`), con escape hatch `window.BH_TRACKING_ALLOW_LOCAL = true` para el test que verifica el tracking. La tabla se **limpió (436 → 0) con OK explícito del dueño** (copia previa en `docs/backups/page-events-prelimpieza-20261118.json`, fuera del repo por `.gitignore`; son eventos sin PII). Verificado: una corrida de tests completa dejó la tabla en 0. Además, **las fichas ahora versionan sus assets con el hash del contenido** (`assetVersion()` en el generador): Cloudflare sirve los `.js` con `cache-control: max-age=14400` (4 h) y las fichas los cargaban sin `?v=` → un fix en `tracking.js` no llegaba a las 27 fichas hasta 4 h después. Suite: **735 passed, 0 failed, 3 skipped** |
| 2026-11-18 (2) | — | **Alquileres: los 12 hallazgos de la auditoría quedan corregidos** (el mismo día de la auditoría; el README ya tenía el detalle de cada uno). **P2** — (1) el recordatorio de cierre y la tarjeta de KPIs del Dashboard ahora exigen una **administración real** (`props>0` **AND** `state->'corr'->>'n'`): la fila de prueba `hfacundo45` deja de recibir emails y no puede tapar los KPIs del operador (criterio aplicado en la edge function `alquileres-month-reminder` y en la RPC `alquileres_dashboard_kpis`, esta última en la migración nueva `20261118000002`; **no se borró ninguna fila** — nada se borra sin OK del dueño). (2) `importar()` ("Cargar datos de otro archivo") ahora deja un **respaldo previo** (`__ALQ_SNAPSHOT_PRE('Antes de importar …')`) antes de reemplazar el estado, en las dos ramas (`.html` y `.json`); el hook pasó a **devolver la promesa** (antes la descartaba) y el estado importado se normaliza con `bhInitS(S)`. **P3** — (3) `revoke update, delete` a `authenticated` en `alquileres_snapshots`: el ACL real pasó de `arwdDxtm` a `arDxtm` (no era explotable —no había policy de UPDATE/DELETE y la RLS bloqueaba toda fila— pero el ACL no coincidía con la intención de la migración). (4) **Retención de respaldos**: función `bh_archive_alquileres_snapshots(p_keep=30, p_max_age_days=180)` (`SECURITY DEFINER`, `search_path=''`, sólo `service_role`) + tabla espejo `alquileres_snapshots_archive` (RLS ON sin policies, club service_role) + cron `bh-alquileres-snapshots-retention` (`'15 11 * * *'`, jobid 39): **archiva antes de borrar** (copia primero, borrado después — misma doctrina que las tablas de log del proyecto) y conserva los 30 respaldos más recientes por usuario. (5) **XSS**: `esc(e.c)` en el input del ítem extra y `esc(p.ult)` en "Última actualización" (misma clase que se endureció en 4 puntos el 16/11). (6) **Detección de build viejo**: `alqCheckStaleBuild()` compara el `?v=` del core cargado con el que sirve producción (fetch sin caché) y muestra un banner con botón "Recargar ahora" — el panel admin ya lo hacía; el módulo no. (7) **Espejo de `localStorage` liviano**: pasa de guardar el estado completo (133 KB escritos de forma síncrona en cada edición) a un marcador `{saved, kb, props}`; en el módulo el estado autoritativo vive en la nube y los respaldos en `alquileres_snapshots` (el único lector del espejo completo era el standalone del dueño, que tiene su propia copia del core). **Sin cambios de UI** salvo el banner nuevo. **Verificado en producción**: 2 migraciones aplicadas vía MCP (`20261118000001_alquileres_snapshots_hardening_retention`, `20261118000002_alquileres_dashboard_kpis_active_admin`) · `has_table_privilege`: authenticated UPDATE/DELETE en snapshots = **false**, SELECT/INSERT = **true**, `anon` sin acceso a nada · RPC de KPIs → fila de `danilo.arbo@gmail.com` (neto $4.020.856,22) · filtro "administración activa": danilo **true**, hfacundo45 **false**, helmutscheibengraf **false** · función de retención ejecutada: 0 purgados (nada tiene 180 días), 12 respaldos intactos · cron jobid 39 activo · advisor sin regresiones (anon-SECDEF **16**, `search_path_mutable` **0**, `rls_enabled_no_policy` **18** = 17 + 1 intencional) · **80 tests** del módulo en verde + suite completa **692 passed, 0 failed**. **Gotcha encontrada al aplicar**: con `CREATE OR REPLACE` + argumentos por defecto, Postgres **no** crea la firma corta `(integer)` — los `revoke/grant` van contra `(integer, integer)`. **3 hallazgos quedan abiertos a propósito** (poda de `S.live`, hash no criptográfico, recordatorio que no re-avisa de un mes ya cerrado y modificado) + el borrado de las 2 filas huérfanas, que espera OK del dueño |
| 2026-11-18 | — | **Alquileres: auditoría completa del módulo + documentación total en el README** (revisión de **sólo lectura**: código, repo, base de producción, advisor y edge functions — **sin tocar código**). **Se agrega la sección completa "🏘️ Administración de Alquileres" al README** (antes sólo existía en el changelog): qué hace, arquitectura de los 2 scripts (core + controlador, sin IIFE, hooks `window.__ALQ_*`), flujo de datos completo, modelo de datos (3 tablas + bucket + 3 RPC con su RLS y sus permisos), la **regla de la firma** del cierre de mes, la navegación sin pérdida (`S.live`), la convergencia IndexedDB⇄Storage, los documentos que produce (orden/liquidación/rendición/Excel/WhatsApp), las 4 integraciones con el CRM (KPIs del Dashboard, badge, Portal del Propietario, recordatorio por email), las 2 edge functions + el cron, las 9 migraciones, **las 9 ediciones quirúrgicas del core**, la guía de operación para el dueño, la decisión pendiente "personal vs compartido" y los **12 hallazgos** con severidad/evidencia/recomendación. **Datos verificados en producción (18/11)**: 3 filas en `alquileres_state` (danilo.arbo: 10 props, 10 meses de hist, 133 KB, `kpis`+`ownerMap`; hfacundo45: fila de prueba con 1 prop; helmutscheibengraf: fila vacía) · 12 snapshots / 1,34 MB · Storage: 69 objetos / 20,6 MB / 1 carpeta · audit: 16 `alq_portal_publish` + 2 `alq_month_reminder` · RPC de KPIs: órdenes $3.546.913,60 · honorarios $329.108,81 · neto $3.208.978,05 · 8/9 cobradas · 9/9 liquidadas · 2 vencimientos (30/11/2026) · badge: 2. **Hallazgos abiertos**: **P2** (3) la fila de prueba `hfacundo45` recibe los recordatorios de cierre (tiene `props>0`); la tarjeta de KPIs del Dashboard muestra "la fila que guardó último" (con 2 operadores puede alternar); `importar()` reemplaza el estado **sin** respaldo previo (a diferencia de "Restaurar respaldo"). **P3** (6) el GRANT de UPDATE/DELETE a `authenticated` en `alquileres_snapshots` contradice la migración (no explotable: no hay policy → la RLS bloquea toda fila); `alquileres_snapshots` sin purga; `p.ex[].c` (concepto de los ítems extra) inyectado en un atributo **sin `esc()`** → XSS self-inflicted (misma clase que se endureció en 4 puntos el 16/11; este quedó fuera); el módulo no detecta un build viejo cargado (el panel admin sí lo hace con `checkStaleBuild`) → una pestaña vieja conserva el core previo; el JSONB del estado ya va en 133 KB sin tope; el espejo de `localStorage` es el estado completo. **P4** (3) hash de la firma no criptográfico; fila vacía de un usuario; el recordatorio no re-avisa de un mes cerrado y modificado. **Verificado SIN hallazgos**: RLS/permisos de las 3 tablas, 4 policies de Storage por carpeta, `verify_jwt` de las 2 funciones vs `deploy.yml`, cron (jobid 34, URL hardcodeada + `x-sync-secret`), `search_path` de las 3 RPC, CSP vs pdf.js/ExcelJS/worker/blob/fuentes, orden de scripts, lazy-load del iframe + validación del `postMessage`, `.gitignore` del HTML de 12 MB con datos de clientes (**no está en el repo**) y las 9 ediciones del core. Además se actualiza el índice (18 → 32), la tabla de deudas técnicas y el roadmap con los 12 hallazgos y la decisión pendiente |
| 2026-11-17 (5) | — | **Alquileres: el cierre de mes ya NO pisa el historial, y los mensajes se entendieron** (caso real reportado por el empleador: volvió de Octubre a Septiembre, presionó "Cerrar mes" y ACEPTÓ el aviso "Septiembre YA está en el Historial: cerrarlo de nuevo REEMPLAZA ese historial…"). **Forensics (SQL, sólo lectura)**: el historial de Septiembre fue pisado — 9.237 → 9.136 chars (16 docs en ambos); el diff exacto muestra que **los importes NO se perdieron** (las líneas `L` de las órdenes 2-0 y 2-1 son idénticas byte a byte) — lo que cambió fue el campo **N (notas)** de la orden **2-0**: el original tenía `NOTIFICACION: DETALLE DE SERVICIOS POR CONSUMO SE PAGA A MES VENCIDO` + el texto de actualización acumulado (FEB→MAY, 11,94 %) y quedó el actual (JUN→SEP, 7,52 %). El original quedó a salvo en el snapshot "Historial previo Septiembre 2026" (`831a9ffe`). **Causa raíz**: `mesMas(>0)` reescribía `S.hist[ym()]=docsMes()` siempre que el mes ya estuviera en el Historial, aunque nadie lo hubiera modificado (navegar ≠ modificar) → el historial archivado (importado del standalone, más rico) se degradaba. **Fix**: firma del mes `S.sig = {'YYYY-MM': firma}` (hash **order-independent** — el jsonb reordena las claves al guardar), registrada **al llegar** al mes y actualizada **al cerrarlo** → el historial se reescribe **sólo si el mes realmente cambió** (`!yaHist \|\| cambio`), y el aviso de "ya estaba cerrado" sale **sólo si hubo cambios reales**. **Textos reescritos**: fuera la palabra "REEMPLAZA" y el ⚠ → "• Septiembre ya estaba cerrado y lo modificaste: se actualiza su historial con los datos de ahora. El historial anterior queda en Respaldos (☁), así que no se pierde nada."; el cierre y el retroceso ahora aclaran "**lo que cargues se guarda solo, no hace falta cerrar**" (el empleador preguntaba si Noviembre se borraba al no cerrarlo) + hint visible en el header. Tests: guard de la edición #11 actualizado + 3 guards nuevos + el harness behavioral cubre los DOS casos (re-cierre sin cambios → no avisa y `S.hist` queda idéntico; con cambios → avisa y reescribe) — 73 passed en el módulo |
| 2026-11-17 (4) | — | **Alquileres: "Comprobantes de pago" como card propia a la DERECHA de "Facturas cargadas"** (pedido del dueño: "al lado, a la derecha, que se vea bien"). Las dos cards van en un wrapper `<div class="duo">` — **grid de 2 columnas** (`gap:12px`, `align-items:start`) que en pantallas angostas (`max-width:900px`) se apila en 1 columna. La card de comprobantes tiene **su propio selector de mes** (mismo `FM`) con el listado compartido vía helper `mesesDoc(p)` = unión de `ym()` + meses con facturas + meses con comprobantes. CSS: los nombres de archivo largos parten por palabra (`overflow-wrap:break-word`) y los botones de la fila no (`white-space:nowrap;width:1%` → el nombre toma todo el ancho). **Bug encontrado y corregido por screenshot (no por los tests)**: el template de la card quedaba con el literal sin cerrar y se imprimía `})()}` como texto en pantalla bajo la tabla — corregido y blindado con un guard nuevo (el harness behavioral ahora renderiza `ficha()` y falla si aparece cualquier basura textual). Verificado con screenshot real: 2 columnas de 698px en escritorio, 1 columna en 700px, sin overflow horizontal. Tests: +1 guard estático y nuevas aserciones en el behavioral (71 passed en el módulo) |
| 2026-11-17 (3) | — | **Alquileres: comprobantes de pago (PDF o imagen) al lado de Facturas cargadas** (pedido del dueño). Nueva familia de claves **`pc:<pid>:<mes>:<uid>`** (sin colisión con `pg:` pagos de inquilinos / `f:` facturas / contrato) — los archivos van a IndexedDB y viajan a Storage `alquileres-adj/<uid>/` por los hooks `__ALQ_ADJ_UP/__ALQ_ADJ_DEL` **sin tocar el controlador** (no filtran por prefijo; guard en el spec). **Metadata en el estado**: `p.comprobantes = {'YYYY-MM': [{k, arch, tipo}]}` — lista plana por mes, múltiples archivos, lazy (`p.comprobantes\|\|{}`) para estados viejos; viaja en el JSONB **sin migración**. **UI**: sección "Comprobantes de pago" dentro de la card "Facturas cargadas", mismo selector de mes `FM` (subir con FM en otro mes va a ESE mes), botón "Subir comprobante (PDF o imagen)" (`input id="pc"`, `accept=".pdf,image/*"` multiple), filas con `esc(c.arch)`. **Visor** comparte `CV` con contrato/facturas: imagen → `<img>` (decidido por el tipo REAL del blob, no la metadata), resto → `<iframe>`; **revoca el blob URL viejo antes de reemplazar**. `quitarComp`: confirm + borrado real de IndexedDB y Storage (hook `__ALQ_ADJ_DEL`) + splice. NO afecta totales ni liquidaciones (respaldo del operador). Tests: 5 guards estáticos + 1 behavioral (`tests/helpers/alquileres-comps-harness.html`, core real: subir PDF+imagen → read-back IndexedDB → visor → scoping por mes → quitar; gotcha: IndexedDB `get` de clave borrada devuelve `undefined`, no `null`) — 70 passed en el spec del módulo |
| 2026-11-17 (2) | — | **Alquileres: navegación entre meses SIN pérdida (Bloque 5)** (pedido del dueño: "quiero poder ir a meses anteriores y siguientes sin perder ningún dato"). **Modelo `S.live`**: mapa `{'YYYY-MM': props}` con la copia EXACTA de los props de cada mes visitado — vive en el JSONB del estado (viaja en cada upsert/snapshot **sin migración**; `bhInitS` la semilla para estados viejos). **`capturarMes()` corre en TODA navegación efectiva** (tras los confirm, antes de tocar props): el mes que se deja queda guardado sí o sí, en cualquier dirección. **Llegada**: `S.live` primero (copia exacta, sin roundtrip por docs — el roundtrip hist→props→docs puede perder fidelidad), si no `restaurarMes` desde `S.hist`, si no la derivación de siempre (alquileres repetidos, muni/rentas conservan, resto 0, luz ka=kc). **Confirms**: el retroceso ya no dice "queda descartado" — dice "✔ Lo cargado queda guardado: volvé cuando quieras sin perder nada"; el avance avisa si el destino tiene datos guardados ("al llegar se restauran tal como los dejaste"). **Guardado incondicional** al final de `mesMas` (antes sólo al cerrar) — el `S.live` del mes que se deja llega a la nube sí o sí. `nextMes()`/`prevMes()` simétricos (nav entre años verificado). **Snapshots/Respaldos ahora incluyen `S.live`** (la copia viva de todos los meses viaja en cada respaldo). Alcance: el alta/baja/definición de propiedades queda asociada al mes en que se hace; la vista Historial sigue mostrando los docs del cierre. **Harness behavioral** (`tests/helpers/alquileres-nav-harness.html`): el core REAL con el SEED corre adelante → atrás → re-cierre (el flujo exacto del incidente) → Dic→Ene 2027 — Octubre y Noviembre se restauran byte a byte. Tests: +2 estáticos + 1 behavioral en `tests/alquileres-module.spec.js` (676 passed) |
| 2026-11-17 | — | **Alquileres: recuperación de datos + respaldo previo en acciones destructivas** (incidente real: el operador retrocedió 3 meses Nov→Oct→Sep→Ago y **re-cerró Agosto** → `mesMas(>0)` pisó `S.hist['2026-08']` con una reconstrucción `docsMes()` más pobre que el historial REAL importado del standalone (10.301 → 8.938 chars, docs de `nueva` desaparecidos) y cada retroceso **descartó lo cargado en Noviembre**; los `pagos` sobrevivieron por ser un mapa global que `restaurarMes` no toca). **Recuperación en producción** (con OK del dueño): backup del estado pisado en `alquileres_snapshots` (`'Backup pre-recuperación 17/11 17:07'`) → UPDATE al snapshot "Cierre Octubre 2026" @16:40 **mergeando `pagos`** (actual gana por clave — conservó Sep/Oct/Nov); fila final en Octubre con el hist real de Agosto. **Fix de código (ediciones #11/#12 del core, sin cambios de UI)**: (1) re-cerrar un mes ya en el Historial ahora lo avisa en el confirm (`⚠ YA está en el Historial: cerrarlo de nuevo REEMPLAZA ese historial`) y corre el hook `__ALQ_SNAPSHOT_PRE('Historial previo …')` ANTES de pisar; (2) el retroceso ahora advierte `⚠ Lo cargado en <mes> … NO está en el Historial y queda descartado` y respalda el estado completo antes de `restaurarMes`. **Hook único en el controlador**: `alqSnapshotPre(label)` inserta en `alquileres_snapshots` con copia profunda inmediata (best-effort, jamás bloquea) — visible en "☁ Respaldos" y restaurable desde ahí; `alqSnapsRestore` también respalda el estado vigente antes de reemplazarlo ("no se puede deshacer" ya no es literal). **Lección de forensia**: al buscar el dato anterior a una pisada, ir SIEMPRE al snapshot ANTERIOR al cierre en cuestión (el snapshot "Cierre Agosto" capturó el hist ya reescrito; el real estaba en "Cierre Septiembre"). Tests: 4 guards nuevos en `tests/alquileres-module.spec.js` (62 passed) |
| 2026-11-05 | — | **La Voz: publicación AUTOMATIZADA en lote** (el empleador pidió "automatiza la publicación todo lo que sea posible"). Nuevo motor `scripts/lavoz-publisher.mjs` (Playwright **headed** + perfil persistente `~/.lavoz-publisher-profile`, porque el Turnstile de La Voz bloquea headless): **la cola sale del CRM** (`lavoz-proxy`: `list` → `prepare` → `confirm`; si está vacía hace `prepare_all`), llena el **wizard multi-paso** campo por campo, **sube las fotos con la PORTADA de primera**, publica, **captura la URL** y la confirma en el CRM (queda `published` + `expires_at`). Comandos: `npm run lavoz` (publica todo), `npm run lavoz:renovar` (renueva vencidos), `npm run lavoz:estado` (cola en la terminal, sólo lectura), `npm run lavoz:discover` (vuelca el esquema del formulario); flags `--only`, `--limit`, `--dry`. El mapeo formulario↔aviso vive en `scripts/lavoz-mapping.mjs` (**puro**, unitarios): coincidencia exacto→prefijo→contenido sobre label/placeholder/name/id, exclusiones mutuas ("Tipo" ≠ "Tipo de barrio", "Ciudad" ≠ "Provincia"), **defaults editables** para lo que La Voz exige y no tenemos (provincia Córdoba, tipo de barrio "Abierto", tipo de vendedor "Inmobiliaria", duración) y aceptación automática de los términos (el Turnstile nunca se toca). La **cola es auto-sanable**: re-prepara los avisos y omite (con el motivo) los que siguen bloqueantes. **Bug corregido**: 9 de las 29 propiedades publicadas tenían `listing_type = NULL` (dato viejo) y quedaban bloqueadas como "Falta la operación", aunque su estado comercial sí la decía → el mapper ahora usa `status` (`venta`/`alquiler`) como fallback. `lavoz-proxy` ahora devuelve el `payload` en `list` y auto-venece los avisos (`expireVencidos`, self-healing). El panel de Portales muestra la guía de 3 pasos con botón de copiar. Tests: 64 unitarios + 24 guards. **Pendiente del empleador**: el login en La Voz (una vez) para mapear el formulario real |
| 2026-11-04 | — | **Integración Clasificados La Voz — publicación asistida** (pedido del empleador: "que la foto que se suba sea la que tenemos como principal/portada y que sea lo más fácil de conectar para mi empleador"). **La Voz NO tiene API ni carga masiva** (verificado 2026-11-04 contra el portal: sin API en FAQ/Términos/sitemap/bundles, la única ruta JSON del front es `/api/auth/me`, el portal está detrás de Cloudflare Turnstile y su robots.txt bloquea AI crawlers) ⇒ **no se scrapea y no se promete publicación por API**: el CRM arma el aviso completo (texto + fotos + los campos del formulario) y **un asistente con navegador real lo publica en el panel** (la automatización es total salvo el login, que es humano y se hace una vez). **La PORTADA es `image_urls[0]`** (la misma que usa la ficha pública): el mapper no reordena las fotos y el ZIP las numera `01-portada`, `02-foto`… **Módulo**: edge function `lavoz-proxy` (verify_jwt ON, no está en `NO_VERIFY` ni en `EXCLUDED_FUNCTIONS` del CI) con la lógica pura en `_shared/lavoz.mapper.ts` (unitarios con `node --test`), tablas `lavoz_config` (días 10/30, mapa de tipos y de barrios/ciudades, contacto) y `lavoz_listings` (estado `draft`/`ready`/`published`/`expired`/`failed`, URL, plan, payload, vencimiento) con RLS, panel en **Portales** (`#lavozPortalPanel`, sección 13D de `admin-portales.js`) con KPIs + avisos que vencen en 7 días, y botón de La Voz en la fila de Propiedades. **Avisos bloqueantes** (sin operación, sin precio o sin tipo mapeado) dejan la fila en `failed` con el motivo. **Taxonomía medida contra el portal**: 9 subrubros; 10 de nuestras 22 zonas existen como barrio y 6 no (se publican en Córdoba con la zona real en el texto, avisos `sin_equivalencia`). **Costos**: sin pack cada aviso muestra 1 sola foto (12 fotos ⇒ Premium o la mejora "12 Fotos"); el plan se calcula por cantidad de fotos. **Asistente local `scripts/lavoz-publisher.mjs`**: Playwright headed + perfil persistente (el Turnstile bloquea headless), `--discover` vuelca el formulario real, `--run` publica la cola (lee la cola del CRM vía `lavoz-proxy`, llena el wizard multi-paso, sube las fotos con la portada de primera, publica, captura la URL y la confirma en el CRM), `--renew` renueva los vencidos; flags `--only/--limit/--dry`. Tests: 64 unitarios (mapper + mapeo del formulario) + 24 guards del módulo. **Pendiente**: login del empleador en La Voz para mapear el formulario; pedir el tipo de cuenta **Inmobiliaria** (y el logo CPI del convenio) y confirmar si hay cupo de avisos gratis sin pack; **definir el WhatsApp del aviso** (si el aviso muestra un número, las consultas llegan por WhatsApp y no entran al CRM) |
| 2026-10-31 (2) | — | **Propiedades: descarga de TODAS las fotos de una propiedad en un ZIP** (pedido del empleador). Botón de ícono ZIP en la fila de cada propiedad **que tenga fotos** (también en la papelera) → `DA-P0026 - Terreno 787 m²….zip` con una carpeta del mismo nombre, `01-foto.jpg`… en el orden de `properties.image_urls` (portada primero) y `_ficha.txt` (código, título, ubicación, estado, precio). **Se arma en el navegador**: `assets/js/zip.js` (`window.BHZip`) es un generador de ZIP **modo STORE** sin dependencias (JPEG/PNG no se comprimen), con CRC32 propio, bit 11 (UTF-8) y `sanitizeFilename` (Windows). Fotos en **JPG real** vía `f_jpg,q_auto` (mismo peso que el WebP del panel, universal para portales/WhatsApp/impresión); la transformación cubre las **dos formas de URL** de Cloudinary (542 con `f_auto,q_auto` y 13 sin transformaciones). `admin.html`: `connect-src` += `https://res.cloudinary.com` (sin eso el `fetch` queda bloqueado por la CSP). Concurrencia 4; si una foto falla el ZIP sale con el resto avisando cuántas faltaron. **100 % lectura** (no escribe ni dispara triggers). Tests: `tests/propiedades-zip.spec.js` (13) — ZIP validado con un parser independiente + CRC recalculado bit a bit, descarga real en browser con la misma CSP de `admin.html` y fotos reales de Cloudinary, y el módulo real `admin-propiedades.js` contra un cliente Supabase falso (`tests/helpers/propiedades-zip-harness.html`) |
| 2026-10-31 | — | **Documentación del módulo Contenido & Redes** (solo `README.md`, sin cambios de código). El módulo ya estaba documentado (arquitectura de los 8 módulos `window.BH_YT.*`, Edge Functions, persistencia, canal público, privacidad fail-closed, sincronización canal→CRM, scopes y cliente autenticado singleton); el delta que faltaba: **corrección** — "todas las Edge Functions con `verify_jwt` ON" era falso: `social-auth-youtube` y `social-auth-instagram` se despliegan con **verify_jwt OFF** (lista `NO_VERIFY` de `deploy.yml`) porque el callback de Google/Meta vuelve por redirect sin JWT; se autoprotegen con `state` firmado (HMAC) + `requireAdmin`. **Instagram documentado** (OAuth vía Meta + `social-instagram` con 7 acciones: `profile`, `media`, `upload_temp`, `create`, `publish`, `delete`, `cleanup_temp`; requisitos IG Business/Creator + página de Facebook; bucket temporal `social-temp` con cleanup; sin Cloudinary) y su **estado real**: la tarjeta "Conectar" funciona pero no hay pantalla de publicación (el flujo de subida del panel es el de YouTube) — Facebook y TikTok siguen en "Próximamente". **Tour en video por propiedad** (`assets/data/property-videos.json`: badge "Tour" en el catálogo + poster click-to-load en la ficha + JSON-LD `VideoObject` + `frame-src youtube-nocookie`). **OAuth**: dónde viven las credenciales (`app_settings.social_<plataforma>` + fallback env), redirect URI, scopes y el aviso de que la app de Google debe estar en **Producción con consentimiento externo publicado** (en "Pruebas" el refresh token muere a los 7 días). **Studio**: catálogo completo de actions (incluye `platforms_config` y `video_promote`). **Auditoría desde el cliente** (`audit_log` no es insertable por RLS → todo pasa por la action del Studio). **Cola compartida** (local + `app_settings`, merge por id) y **HUD de cuota = estimación local, no cuota real de Google**. Ficha HTML: los dos índices generados que el CI stagea |
| 2026-10-30 (2) | — | **Propietario DESACTIVADO (sin eliminar)** — feature pedida por el empleador: un propietario que vendió su única propiedad y con el que ya no hay contacto no puede quedar "activo" (genera alertas, cuenta en los KPIs, recibe recordatorios) ni se lo puede eliminar (se pierde el historial de sus datos y de la propiedad vendida, y puede volver a vender con nosotros). Nuevo estado comercial explícito `owners.status` (`activo`/`inactivo`) + `status_reason` + `status_changed_at` (migración `20261030000001_owner_status`, **aditiva: 0 de los 28 propietarios alterados**), con trigger que revoca el token del portal y `portal_validate_token` que ya no valida tokens de inactivos. **UI**: filtro Activos/Desactivados/Todos en la vista Propietarios del CRM (la búsqueda ignora el filtro "activos" a propósito: si no, el historial de un dueño que vendió quedaría inaccesible), chip `DESACTIVADO` con el motivo en el tooltip, botón Desactivar/Reactivar **solo para super_admin** (RLS: UPDATE de `owners`), modal propio con **motivo obligatorio** + consecuencias + aviso de propiedades publicadas y de tareas abiertas + **opt-in** para despublicarlas (nunca automático), traza en `owner_timeline_entries` (`type='status'`) y chip de estado en el expediente. **KPIs/alertas del padrón cuentan solo activos** + nuevo KPI "Desactivados" (clickeable, filtra por estado); la fila de KPIs de leads pasa a 8 slots (se rellenan "Tareas pendientes" y "Propiedades", que estaban muertos) y sus 3 filtros KPI fantasma (conversión / tareas pendientes / propiedades) ahora filtran de verdad. **Notificaciones**: `owner-tasks-reminder`, `cron_exclusivity_renewals` y `exclusive-expiry-alert` dejan de avisar a los inactivos (las tareas NO se borran: vuelven a contar si se reactiva; la comisión de una venta vieja se liquida igual). Tests: 7 guards estáticos + 16 tests funcionales en browser con harnesses de cliente Supabase falso (corren el JS real sin tocar la DB) |
| 2026-10-18 | — | **Proyecto Sidebar completo — 50/50 mejoras en 5 fases + auditoría crítica**. **F1 Infraestructura**: RPC `get_sidebar_badge_counts` v2 (todo en una llamada: leads 24h, tareas vencidas leads/owners/total, chat unread, estancadas, ML, visitas hoy), bus `scheduleBadgeRefresh()` con debounce 800ms (antes: una ráfaga de ML = 5 RPCs), delegación de eventos (eliminó el doble-bind histórico), tooltips premium `data-bh-tip`, navegación persistente (último módulo `bh_last_tab`, último modo del CRM `bh_crm_viewmode`, sub-vistas `#tab-leads/owners`, back/forward real con pushState + guard de rol en la restauración). **F2 Señales**: chat sin leer (badge verde al boot vía RPC, relevo del módulo con su realtime), Agenda "0 Citas · 30 venc." en rojo (las 27 tareas de leads vencidas eran invisibles), Propiedades "· N estanc." ámbar, count-up animado, ML "Live" con tooltip del último evento del webhook, pulso de Supervisión, "+N hoy" en leads, **modo offline** (badges grises + toast + refresco al reconectar, estado del canal vía callback SUBSCRIBE), **anillo del avatar** = realtime vivo. **Hallazgo crítico y resucitado**: el canal core (`setupCoreRealtime`) estaba MUERTO — `table: [array]` en un solo `.on()` ya no funciona en supabase-js v2 (la suscripción muere en silencio y el canal desaparece); vivía anidado dentro de `loadChatRedes` (el boot nunca lo creaba) — movido al top-level del IIFE + un `.on()` por tabla + blindado con try/catch (jamás rompe el boot). **F3 Acciones**: búsqueda global `Ctrl+K` revivida (motor completo existía sin UI — al agregarle el DOM resucitó el hashchange que estaba atrapado en el IIFE de resultados: el back/forward cambiaba la URL pero la UI no seguía), favoritos con pin (flotan arriba de su categoría, baseline original capturada al boot para que quitar el pin restaure), orden por rol (agente→leads+agenda, broker→propiedades), botón "+" de alta rápida (reusa los chips del dashboard), menú contextual (click derecho: fijar, alta, padrón, refrescar, compacto, acento), `Alt+1..9`, tag NUEVO con dismiss persistido, badges clickeables con desglose en hover. **F4 Contexto**: widget "Hoy" colapsable bajo el Dashboard (citas del día clickeables → panel de visita, tareas del agente → panel del lead, dots de servicios realtime/ML/Zernio con "hace N" legible — ya señala real: 6 días sin mensajes de Zernio), dirty check con lista blanca de 5 forms + confirm con "navegar igual" (el modal sobrevive) + MutationObserver de limpieza, ítems de sistema solo super_admin, build `v.NNN` en el footer (leído del propio script), hover card de chats sin leer, prefetch de la caché de búsqueda con throttle. **F5 Pulido**: skeleton shimmer de badges (solo primer boot), ripple, micro-bounce, modo compacto, acento del menú por usuario (teal/violeta/ámbar — solo sidebar, la identidad del sistema queda teal), separadores degradados, barra de scroll del menú, stagger del drawer móvil, breadcrumb contextual "CRM › <lead>", handle del borde estilo VSCode, quick-stats al hover de los ítems. **Auditoría crítica final**: popover de canales de chat como flotante body-level (el despliegue inline empujaba TODO el menú — bug reportado por el empleador; verificado cero movimiento por medición), convivencia tooltip/hover-card resuelta, accesibilidad real (tabindex + Enter/Espacio + aria-current + focus-visible + prefers-reduced-motion en 4 familias de animación), 5 specs nuevos (35 guards), AGENTS.md con la sección de gotchas. localStorage: 9 keys `bh_*` documentadas. **Deuda declarada**: "recientes" quedan como tracking sin reordenar el menú (decisión: el pin es la herramienta explícita; reordenar automático = menú inestable) |
| 2026-10-17 | — | **Propietarios vive en el CRM** (pedido del empleador: "el apartado Propietarios es inútil, todos están en el CRM"): el CRM ya tenía una vista Propietarios completa (listado, filtros de exclusividad/tareas/agente, orden server-side, token de portal) — el item del sidebar duplicaba el acceso. Removidos el nav-item y la sección `#tab-propietarios` (86 líneas); el engine `admin-propietarios.js` queda intacto como editor (CUIT con dígito verificador, dedupe, papelera, exports). Migrado al modo Propietarios del CRM: papelera propia (chip ELIMINADO + restaurar, filtros deshabilitados, orden por fecha de baja), exports .csv/.pdf en el header (reusan las funciones del engine), banner de alertas del padrón (valor en exclusividad, vencimientos, DNI/CUIT), alta "Expediente de Propietario" con título correcto (`openNewOwner`). Sidebar reorganizado: Agentes & Brokers pasa a "Equipo & Sistema", modo colapsado desktop (84px, tooltips, persistido), indicador activo con barra glow. **Selector de propiedad para encuesta** (el empleador tenía que QUITAR propiedades del lead para mandar una encuesta): botón "Encuesta" con múltiples propiedades abre modal premium con un botón "Enviar" verde por propiedad — cero quites. Fix `ensureSurveyToken`: filtro `archived_at IS NULL` (sin él, `maybeSingle()` reventaba con encuestas archivadas del mismo par) |
| 2026-10-16 | — | **Día más productivo del proyecto — 8 features de negocio + fixes UI + visual overhaul**. **CRM**: tareas se quedan en pestaña tras crear + editar tareas pendientes con modal premium (título, descripción, prioridad, vencimiento). **Propiedades**: botón 📋 historial de encuestas por propiedad (visitante, puntuaciones, compraría, textos libres) + código y título clickeables → ficha pública (botón "Ver ficha" removido). **Mejoras de negocio (8 de 12 de la auditoría)**: (1) **Razón de pérdida obligatoria** — columna `lost_reason` + modal premium con 6 opciones (presupuesto, ubicación, encontró otra, no responde, financiamiento, otro) al marcar perdido desde chip o dropdown, widget en dashboard con conteo agrupado; (2) **Alerta de estancamiento** — widget en dashboard: 30 días para nunca visitadas, 60 para sin visitas recientes, badges color-codificados, "N bajó precio"; (3) **Funnel de conversión** — sección full-width en dashboard: embudo visual de 7 etapas, Lead→Visita %, Lead→Ganado %, tasa de pérdida, conversión por fuente (Landing/ML/Manual), rendimiento por agente; (4) **Motor de match lead↔propiedad** — al abrir un lead en la pestaña Propiedades aparecen automáticamente las propiedades del inventario que encajan (zona 30 + presupuesto 30 + tipo 20 + ambientes 20), con score badge, razones y botón vincular; (5) **Deal room** — tabla `lead_offers` + botón 🤝 "Ofertar" en cada propiedad vinculada, modal de oferta (monto, moneda, cliente/contrario, condiciones), historial de negociación con aceptar (→ lead GANADO + estimated_value) y rechazar, al registrar primera oferta el lead pasa a negociación; (6) **Alertas de exclusividad** — sección en recomendaciones con countdown por propietario, color-codificado (rojo ≤7d, amarillo ≤15d, naranja ≤30d); (7) **Historial de precios** — tabla `property_price_history` + trigger automático en cada cambio de price_usd, widget estancadas muestra badge "↓N%" si la propiedad bajó precio; (8) **Campaña WhatsApp masiva** — botón 📢 en cada propiedad publicada, matching reverso propiedad→leads, score de encaje, links wa.me con mensaje personalizado, registro automático en lead_activities. **Fix adicional**: botón WhatsApp individual en propiedades estaba sin handler (solo funcionaba en tasaciones) — corregido. **Visual overhaul de todos los elementos nuevos**: botones aceptar/rechazar premium (32px, gradientes, glow, uppercase), sugerencias con hover lift, btn-ghost unificado en los 4 modales nuevos |
| 2026-10-15 (4) | — | **Hallazgo mayor durante la verificación del P2 — 3 crons de entrega rotos por `current_setting` NULL** (extensión del bug del incidente 2026-10-08): digest semanal con 401 silencioso en cada corrida (nunca llegó por cron), `owner-tasks-reminder` con **3.999 fallos consecutivos** (URL NULL), `monthly-commission-liquidation` en no-op (guard de vault con secret inexistente — **las liquidaciones de septiembre nunca se generaron**, pendiente de decisión del dueño). Fix (migración `20261015000004`): gate `x-sync-secret` contra `zernio_config` en las 3 funciones + crons con URL literal y secret leído en runtime. **Verificado end-to-end**: digest 401 sin secret / 200 con secret + email real con KPIs correctos; owner-tasks-reminder 200 (dedup nativo, sin ráfaga) |
| 2026-10-15 (3) | — | **Fix de los P2 de la auditoría**: (1) KPIs del digest — eran 3 bugs (cap de 1000 filas de PostgREST, filtro por `severity` inexistente en `audit_log`, sample que anulaba uniqueUsers) → RPC `supervision_digest_stats` con agregación exacta server-side + rewrite de `fetchDigestData` (verificado: 17.842 acciones reales vs 1.000 mostradas antes, uniqueUsers 3, successCount 17.841); el digest ahora resuelve nombres de todos los usuarios y corta los días en ART. (2) `qr-visita.html` — la CSP bloqueaba TODO el script inline (página en "Cargando…" eterno, sin QR) → migrado a `assets/js/pages/qr-visita-page.js` + botón imprimir por listener, verificado en browser. (3) Borrado de `tmp-gen-jwt`/`cta-test`/bucket `fichas` queda documentado como manual (sin tool MCP) |
| 2026-10-15 (2) | — | **Fix de los 2 hallazgos P1 de la auditoría**: (1) hardening de EXECUTE en 12 funciones internas `SECURITY DEFINER` ejecutables por `anon` (`20261015000001`) — clasificación por invocador real en 4 grupos (triggers de tablas anon-writable / triggers de tablas authenticated-only / crons / RPC de edge functions), con 2 excepciones documentadas que conservaron anon por el INSERT público del landing (`compute_lead_score`, `notify_new_lead`); advisor 25 → 15. (2) publicación realtime del CRM versionada (`20261015000002`, idempotente — cierra el drift DB↔repo). Verificación completa con `has_function_privilege` × 4 roles |
| 2026-10-15 | — | **Auditoría completa del proyecto** (read-only + verificación en producción: 63 tablas 100 % RLS, 117 policies, 49 Edge Functions, 17 crons activos, 16 tablas realtime; hallazgos: 11 funciones internas anon-executable, migración realtime faltante, botón print de qr-visita, link XSS_REVIEW removido) + documentación puesta al día. Fixes UI: confirm/prompt pintan por encima del modal padre (z-index+10; el confirm de "Generar nuevo" del portal quedaba invisible), X en confirm resuelve la promesa pendiente, fix shorthand `expires_at` que arrojaba ReferenceError tras generar el token (el upsert funcionaba pero el modal no refrescaba), banner ✓ con el código nuevo al generar |
| 2026-10-14 | — | Realtime CRM completo: `lead_properties`/`lead_tasks`/`lead_activities`/`owner_tasks` en la publicación realtime, debounce 500 ms para el refresh del CRM, guards de modo en `loadLeads`/`loadOwners` (el realtime ya no pisa la vista equivocada). X de cierre auto-inyectado en los 20 modales. Modal "Acceso al Portal" premium con reutilización del token vigente |
| 2026-10-13 | — | ML leads dedup: claim atómico entre `questions`/`vis_leads` vía UNIQUE(`question_id`) en el ledger, identity gate (solo `vis_leads` con identidad crea leads), consolidación de la misma persona en un lead con todas sus propiedades (`mergeMlEventIntoLead`), nunca sobre etapas terminales |
| 2026-10-12 | — | Centro de Supervisión Fase 1+2: fix del motor de reglas (`filter.equals` + whitelist, purga con `COALESCE`), 51 falsos positivos dismissados, panel viejo de ~90 KB retirado (shim), **Brevo operativo end-to-end** (digest semanal lunes 08:00 ART a la casilla de los dueños), stubs 410 de notify/notifications/ml-anomaly, regla duplicada deshabilitada. Tasaciones: moneda por destino (Alquiler→ARS). Encuesta: set v3 (Ubicación/Superficie/Distribución/Estado Conservación/General, compraria Sí/No). PDF tasaciones: 3 comparables por página. WhatsApp: mensaje de compartir en texto plano |
| 2026-10-12 (previo) | — | Ficha HTML: deprecado `ficha-publish` como stub 410 (duplicaba la generación hacia Storage con template inferior y divergente — ej. HS-P0004 faltante), CSP propia en las 30 fichas públicas, reconciliación de fichas huérfanas en la CI (al despublicar una propiedad su ficha se borra) + guard anti-wipe, documentación del pipeline |
| 2026-10-10 (3) | — | Camino al 90: `backup-snapshot` (Edge Function + cron 04:00 → bucket privado, retención 30 días), recordatorio de encuestas sin responder a las 48h (cron → tarea al agente con link de reenvío), HIBP check en login (mitiga Leaked Password Protection pendiente), test E2E del keepalive del autoguardado |
| 2026-10-10 (2) | — | Hardening de cierre: **P0 neutralizado** (stubs con verify_jwt sobre `tmp-gen-jwt`/`cta-test` — ya no generan links sin auth; eliminarlas del dashboard queda como pendiente estético), estrategia de **backups** (snapshot lógico verificado + runbook `pg_dump` en `docs/BACKUPS.md`), **brokers pueden responder el chat** en sus conversaciones (proxy con verificación de dueño), código muerto eliminado (`checkoutVisit` duplicado) |
| 2026-10-10 | — | Chat Redes: auditoría completa + `zernio-sync` (Edge Function + cron cada 2 min) — pull incremental de Zernio con realtime en el panel sin depender del webhook push; recuperación de mensajes perdidos; portal: quitados el botón "Coordiná una por WhatsApp" y el beneficio "Comisión preferencial"; encuesta rediseñada con identidad de marca (teal, Plus Jakarta Sans, logo) + mejoras de accesibilidad; documentación de cierre y cotización completa |
| 2026-10-09 | — | Encuesta de visita (HOJA DE VISITA): tabla `visit_surveys` + RPC por token, página pública con autoguardado, botones en el panel del lead (Contacto/Propiedades), oferta al completar visita, resultados anónimos en el portal del propietario, re-encuesta por archivado |
| 2026-09-01 | — | Migración `20260901000001`: hardening P0 aplicado a producción |
| 2026-08-30 | — | Suite E2E Playwright; fix RLS `properties_public_read`; RLS de `tasaciones`; REVOKE en 44 funciones; 8 vistas `security_invoker`; policies anon para `leads` y `visits`; `portal_settings` sin fuga de secretos; 9 Edge Functions huérfanas eliminadas; `acorn` removido |
| 2026-08-28 | — | Limpieza de repo y documentación |
| 2026-08-27 | v2.3.0 | Chat Zernio 100 %; auditoría P0/P1/P2; unificación de IDs de agente; Realtime en tablas core; `mutate()`; split de comisiones venta/alquiler |
| 2026-08-26 | — | Módulo Propietarios y CMS completo |
| 2026-08-25 | v2.2.0 | Fixes visuales del landing, CMS consolidado en un solo tab |
| 2026-08-24 | v2.1.0 | Ficha HTML + Centro de Supervisión + paquete de migraciones de auditoría |

---


**BIENENHAUS PROPIEDADES** · Mantenedor: [@facuherrera23](https://github.com/facuherrera23)

*Documento vivo: actualizar con cada release.*

</div>
