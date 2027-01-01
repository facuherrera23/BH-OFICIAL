/* ============================================================
   BIENENHAUS PROPIEDADES — Admin Panel App (Luxury v2)
   Matches admin.html luxury design system
   ============================================================ */

const _usdFormatter = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const _arsFormatter = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
const _numFormatter = new Intl.NumberFormat('es-AR');

(function () {
  'use strict';
  document.body.dataset.bhIifeStarted = 'true';

  /* Modularización: window.adminApp y los helpers DOM se publican
     acá (antes que cualquier asignación) porque los módulos
     admin-*.js se cargan después de este archivo y los leen. */
  window.adminApp = window.adminApp || {};
  window.$ = window.$ || ((sel, ctx = document) => ctx.querySelector(sel));
  window.$$ = window.$$ || ((sel, ctx = document) => Array.from(ctx.querySelectorAll(sel)));

  /* P1-8 (2026-11-27): `navigateTo` es la función que cambia de módulo del
     panel. Hasta ahora era privada del IIFE y los módulos externos no tenían
     forma de llevar al usuario a otra pestaña (la Agenda, el Dashboard).
     Se publica como API: los overlays que se arman en runtime (Mi día, Mi
     bandeja) la usan para "Ver agenda" sin depender de un data-action
     estático (el delegation de data-action sólo resuelve window.adminApp). */
  window.adminApp.navigateTo = function (section, opts) { return navigateTo(section, opts); };
  /* 28/11: botón del panel "Mi día" del Dashboard → abre la bandeja completa
     del CRM (visión global), que es la misma que abre el botón del sidebar. */
  window.adminApp.openMiDiaPanel = function () {
    if (window.BH_CRM && typeof window.BH_CRM.openMiDia === 'function') return window.BH_CRM.openMiDia();
    return navigateTo('tab-leads');
  };
  /* 28/11: ídem para las 4 colas del "Cierre de día". */
  window.adminApp.openCierreDiaPanel = function () {
    if (window.BH_CRM && typeof window.BH_CRM.openCierreDia === 'function') return window.BH_CRM.openCierreDia();
    return navigateTo('tab-leads');
  };

  /* ------------------------------------------------
     DEBUG FLAG — false en producción, true solo en desarrollo
     ------------------------------------------------ */
  const DEBUG = false;

  function logError(...args) {
    if (DEBUG) console.error(...args);
  }

  function logWarn(...args) {
    if (DEBUG) console.warn(...args);
  }

  /* ------------------------------------------------
     PASSWORD SECURITY — HIBP k-anonymity check
     Fail-open: si la verificación falla, permite (no bloquear usuarios legítimos)
  ------------------------------------------------ */
  async function checkPasswordPwned(password) {
    try {
      const res = await fetch('https://rnldqiwwzhjnurkguihu.supabase.co/functions/v1/check-password-hash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': window.location.origin },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) return { pwned: false, count: 0, source: 'http_error' };
      const data = await res.json();
      return { pwned: !!data.pwned, count: data.count || 0 };
    } catch (err) {
      // Fail-open: error de red, CORS, timeout, etc.
      console.warn('[checkPasswordPwned] fail-open:', err);
      return { pwned: false, count: 0, source: 'error' };
    }
  }

  /* ------------------------------------------------
     0. STATE & REFS
     ------------------------------------------------ */
  let currentUser = null;
  let currentProfile = null;
  let currentSection = 'tab-dashboard';
  let editingPropertyId = null;
  let _submittingProperty = false;
  let _pendingPropertyNotes = [];
  let _submittingAgent = false;

  let _ownerFormSourcePropertyModal = false;

  let _createdOwnerId = null;

  let _submittingPortal = false;
  /* Pagination state */
  let _propPage = 1;
  let _propPageSize = 25;
  let _propTotalCount = 0;
  /* Propiedades: búsqueda server-side, filtros, papelera, selección masiva */
  let _propSearchQuery = '';
  let _propStatusFilter = '';
  let _propPubFilter = '';
  let _propAgentFilter = '';
  let _propTypeFilter = ''; /* Declarado aquí (scope del panel): admin-propiedades.js lo usa y admin-app.js lo expone por __bhAccessor. Sin esta declaración, 'use strict' tira ReferenceError al cargar propiedades. */
  let _propViewTrash = false;
  let _propTrashCount = 0;
  let _propPaginationBound = false;
  const _propSelected = new Set();
  let _crmPage = 1;
  let _crmPageSize = 25;
  let _crmTotalCount = 0;
  let _tasacionesPage = 1;
  let _tasacionesPageSize = 25;
  let _tasacionesTotalCount = 0;

  /* ------------------------------------------------
     EVENT LISTENER REGISTRY (for cleanup on tab switch)
     ------------------------------------------------ */
  const _listenerRegistry = [];

  function on(el, event, handler, options) {
    if (!el) return;
    el.addEventListener(event, handler, options);
    _listenerRegistry.push({ el, event, handler, options });
  }

  function offAll() {
    _listenerRegistry.forEach(({ el, event, handler, options }) => {
      if (el) el.removeEventListener(event, handler, options);
    });
    _listenerRegistry.length = 0;
  }

function esc(s) {
    if (s == null) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  // Timezone selector (AR/UTC) for supervision module
  let _supTimezone = 'America/Argentina/Buenos_Aires';

  function getSupTimezone() {
    return _supTimezone;
  }

  function setSupTimezone(tz) {
    _supTimezone = tz;
  }

  function formatDateWithTZ(dateStr, options = {}) {
    if (!dateStr) return '—';
    const defaultOpts = { timeZone: getSupTimezone(), ...options };
    return new Date(dateStr).toLocaleDateString('es-AR', defaultOpts);
  }

  function formatDateTimeWithTZ(dateStr, options = {}) {
    if (!dateStr) return '—';
    const defaultOpts = { timeZone: getSupTimezone(), hour: '2-digit', minute: '2-digit', ...options };
    return new Date(dateStr).toLocaleString('es-AR', defaultOpts);
  }
  let editingAgentId = null;
  let editingOwnerId = null;
  let editingLeadId = null;
  let editingVisitId = null;
  let toastTimer = null;
  let ml_connected = false;
  let ml_user = null;
  let ml_listings = [];
  let ml_configured = false;

  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];

  /* ------------------------------------------------
     ZOD VALIDATION SCHEMAS
     ------------------------------------------------ */
  const z = window.Zod;

  // Property validation
  const PropertySchema = z.object({
    title: z.string().min(3, 'El título debe tener al menos 3 caracteres').max(120, 'Máximo 120 caracteres'),
    description: z.string().min(10, 'La descripción debe tener al menos 10 caracteres').max(5000, 'Máximo 5000 caracteres').optional().nullable(),
    property_code: z.string().max(30, 'Máximo 30 caracteres').optional().nullable(),
    price_usd: z.number().min(0).default(0),
    price_ars: z.number().min(0).default(0),
    price_currency: z.enum(['USD', 'ARS'], { errorMap: () => ({ message: 'Moneda debe ser USD o ARS' }) }).default('USD'),
    property_type: z.enum(['casa', 'departamento', 'terreno', 'local', 'oficina', 'galpon', 'quinta', 'ph', 'otro'], { errorMap: () => ({ message: 'Tipo de propiedad inválido' }) }).default('casa'),
    status: z.enum(['venta', 'alquiler', 'vendido', 'alquilado', 'pausado'], { errorMap: () => ({ message: 'Operación debe ser venta o alquiler' }) }).default('venta'),
    /* zone es NOT NULL en la DB: si el form la deja vacia, Zod avisa aca
       (antes el error llegaba tarde, como un fallo de PostgREST). */
    zone: z.string({ required_error: 'Zona/barrio requerido' }).min(2, 'Zona/barrio requerido').max(80, 'Máximo 80 caracteres'),
    locality: z.string().max(80, 'Máximo 80 caracteres').optional().nullable(),
    address: z.string().max(200, 'Máximo 200 caracteres').optional().nullable(),
    bedrooms: z.number().int().min(0).max(20).default(0),
    bathrooms: z.number().int().min(0).max(20).default(0),
    full_bathrooms: z.number().int().min(0).max(20).optional().nullable(),
    has_storage: z.boolean().default(false),
    surface_covered: z.number().min(0).max(999999).default(0),
    surface_total: z.number().min(0).max(999999).default(0),
    garage_spaces: z.number().int().min(0).max(10).default(0),
    rooms: z.number().int().min(0).max(20).default(0),
    year_built: z.number().int().min(1800, 'Año inválido').max(2100, 'Año inválido').optional().nullable(),
    inscription_number: z.string().max(80, 'Máximo 80 caracteres').optional().nullable(),
    maintenance_fee: z.number().min(0).optional().nullable(),
    pets_allowed: z.boolean().default(false),
    furnished: z.boolean().default(false),
    video_url: z.string().url('URL de video inválida').optional().nullable(),
    is_published: z.boolean().default(false),
    facebook_url: z.string().url('URL de Facebook inválida').optional().nullable(),

    tiktok_url: z.string().url('URL de TikTok inválida').optional().nullable(),

    featured: z.boolean().default(false),
    is_retasada: z.boolean().default(false),
    is_oportunidad: z.boolean().default(false),
    is_shared: z.boolean().default(false),
    is_vendida: z.boolean().default(false),
    is_reservada: z.boolean().default(false),
    owner_id: z.string().uuid('ID de propietario inválido').optional().nullable(),
    agent_id: z.string().uuid('ID de broker inválido').optional().nullable(),
  });

  // Lead validation
  const LeadSchema = z.object({
    full_name: z.string().min(2, 'Nombre completo requerido').max(100, 'Máximo 100 caracteres'),
    email: z.string().email('Email inválido').max(150).optional().nullable(),
    phone: z.string().max(30).optional().nullable(),
    whatsapp: z.string().max(30).optional().nullable(),
    /* Lista canónica de orígenes — tiene que coincidir con ORIGINS de
       admin-crm.js y con el <select name="source"> de admin.html
       (guard: tests/lead-origins.spec.js). Si falta un valor, el alta
       falla con "Origen inválido". */
    source: z.enum(['landing_page', 'newsletter', 'manual', 'landing', 'ml', 'rela_zonaprop', 'lavoz', 'youtube', 'facebook', 'instagram', 'tiktok', 'gvamax', 'chat', 'referido', 'tasacion', 'walkin', 'contacto', 'propiedad', 'whatsapp', 'web']).default('manual'),
    /* `en_espera` (P1-6) es un estado operativo real del enum `lead_stage`
       (lead colgado). El <select> del alta NO lo ofrece (una consulta nueva
       nunca nace en espera), pero el esquema tiene que aceptar todos los
       labels reales del enum: si no, cualquier flujo que lo use revienta con
       "Etapa inválida". */
    stage: z.enum(['nuevo', 'contactado', 'calificado', 'visita_agendada', 'visita_realizada', 'negociacion', 'cerrado_ganado', 'cerrado_perdido', 'en_espera']).default('nuevo'),
    property_id: z.string().uuid('ID de propiedad inválido').optional().nullable(),
    assigned_to: z.string().uuid('ID de broker inválido').optional().nullable(),
    budget_usd: z.number().min(0).max(10000000).default(0),
    preferred_zone: z.string().max(80).optional().nullable(),
    preferred_type: z.string().max(50).optional().nullable(),
    preferred_rooms: z.number().int().min(0).max(20).optional().nullable(),
    tipo_cliente: z.enum(['propietario','comprador','inversor','inquilino','colega']).optional().nullable(),
    operation_type: z.enum(['compra','venta','alquiler']).optional().nullable(),
    notes: z.string().max(2000).optional().nullable(),
  });

  /* Un solo dato cargado: TIPO de cliente manda y la OPERACIÓN se deriva.
     Los leads viejos que sólo tenían operation_type se conservan (no se
     borra nada). Mismo mapa en admin-crm.js y admin-propiedades.js —
     guard: tests/lead-cliente-operacion.spec.js. */
  const TIPO_CLIENTE_OPERATION = { propietario: 'venta', comprador: 'compra', inversor: 'compra', inquilino: 'alquiler' };
  /* 'colega' NO está en el mapa a propósito: un colega/corredor consulta por
     un cliente propio y puede buscar en venta O en alquiler → la operación
     queda sin derivar (se conserva la que ya tenía el lead, si alguna). */
  const OPERATION_TIPO_CLIENTES = { compra: ['comprador', 'inversor'], venta: ['propietario'], alquiler: ['inquilino'] };
  const operationFromTipoCliente = tipo => TIPO_CLIENTE_OPERATION[tipo] || null;
  /* Los filtros heredados por operación también encuentran leads que nunca
     cargaron operation_type: si está NULL, se cae al tipo de cliente.
     'colega' (corredor) no tiene operación definida → aparece en los TRES
     filtros de operación en vez de desaparecer de todos (mismo criterio
     que admin-crm.js: si el filtro de tipo dice "colega" + una operación,
     la lista no puede quedar vacía). */
  const operationFilter = op => ['operation_type.eq.' + op]
    .concat((OPERATION_TIPO_CLIENTES[op] || []).map(t => 'and(operation_type.is.null,tipo_cliente.eq.' + t + ')'))
    .concat(['and(operation_type.is.null,tipo_cliente.eq.colega)'])
    .join(',');

  // Visit validation
  const VisitSchema = z.object({
    lead_id: z.preprocess(v => (v === '' || v == null ? null : v), z.string().uuid('ID de lead inválido').optional().nullable()),
    property_id: z.string().uuid('Seleccioná una propiedad'),
    agent_id: z.string().uuid('ID de broker inválido').optional().nullable(),
    client_name: z.string().min(2, 'Nombre del cliente requerido').max(100),
    client_phone: z.string().max(30).optional().nullable(),
    client_email: z.string().email('Email inválido').max(150).optional().nullable(),
    visit_date: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/, 'Fecha de visita inválida').transform(v => new Date(v).toISOString()),
    duration_minutes: z.number().int().min(15).max(480).default(60),
    status: z.enum(['pendiente', 'confirmada', 'completada', 'cancelada']).default('pendiente'),
    notes: z.string().max(1000).optional().nullable(),
  });

  // Tasación validation
  const TasacionSchema = z.object({
    property_id: z.string().uuid('ID de propiedad inválido').optional().nullable(),
    owner_id: z.string().uuid('ID de propietario inválido').optional().nullable(),
    broker_id: z.string().uuid('ID de broker inválido').optional().nullable(),
    type: z.enum(['venta', 'alquiler', 'hipotecario', 'judicial']),
    status: z.enum(['draft', 'finalized']).default('draft'),
    data: z.record(z.unknown()).default({}),
    valuation_usd: z.number().min(0).max(50000000).optional().nullable(),
    report_url: z.string().url('URL de reporte inválida').optional().nullable(),
    expires_at: z.string().datetime({ offset: true }).optional().nullable(),
  });

  // Agent validation
  const AgentSchema = z.object({
    full_name: z.string().min(2, 'Nombre completo requerido').max(100),
    email: z.string().email('Email inválido').max(150).optional().nullable(),
    phone: z.string().max(30).optional().nullable(),
    matricula: z.string().max(30).optional().nullable(),
    bio: z.string().max(2000).optional().nullable(),
    commission_rate: z.number().min(0).max(100).default(3),
    specialties: z.array(z.string()).default([]),
    status: z.enum(['activo', 'inactivo', 'licencia']).default('activo'),
    profile_id: z.string().uuid('ID de usuario inválido').optional().nullable(),
  });

  // Owner validation
  const OwnerSchema = z.object({
    full_name: z.string().min(2, 'Nombre completo requerido').max(100),
    dni_cuit: z.string().min(8, 'DNI/CUIT requerido').max(20).optional().nullable(),
    email: z.string().email('Email inválido').max(150).optional().nullable(),
    phone: z.string().max(30).optional().nullable(),
    address: z.string().max(200).optional().nullable(),
    preferred_contact: z.enum(['whatsapp', 'phone', 'email']).optional().nullable().default('whatsapp'),
    bank_name: z.string().max(100).optional().nullable(),
    cbu_cvu: z.string().max(30).optional().nullable(),
    alias_cbu: z.string().max(50).optional().nullable(),
    exclusive: z.boolean().default(false),
    exclusive_start: z.string().optional().nullable(),
    exclusive_end: z.string().optional().nullable(),
    commission_sale: z.number().min(0).max(100).optional().nullable(),
    commission_rent: z.number().min(0).max(100).optional().nullable(),
    commission_split: z.string().optional().nullable(),
    contract_notes: z.string().max(2000).optional().nullable(),
    dni_expiry: z.string().optional().nullable(),
    cuit_expiry: z.string().optional().nullable(),
    notes: z.string().max(1000).optional().nullable(),
    agent_id: z.string().optional().nullable(),
  });

  // Helper: parse and validate form data
  function zodBaseType(field) {
    let t = field;
    while (t?._def && ['ZodOptional', 'ZodNullable', 'ZodDefault'].includes(t._def.typeName)) t = t._def.innerType;
    return t?._def?.typeName || null;
  }

  function validateForm(schema, formData) {
    const data = {};
    let unwrapped = schema;
    while (unwrapped && unwrapped._def && unwrapped._def.innerType) unwrapped = unwrapped._def.innerType;
    while (unwrapped && unwrapped._def && unwrapped._def.schema) unwrapped = unwrapped._def.schema;
    const shape = unwrapped && typeof unwrapped.shape === 'object' ? unwrapped.shape : {};

    for (const [key, value] of formData.entries()) {
      if (value === '' || value === undefined) continue;

      const fieldType = zodBaseType(shape[key]);

      // HTML checkboxes send "on" when checked; unchecked ones are absent from FormData
      if (value === 'on') {
        data[key] = true;
      }
      else if (fieldType === 'ZodNumber' && !isNaN(value) && !isNaN(parseFloat(value))) {
        data[key] = parseFloat(value);
      }
      // Boolean strings
      else if (value === 'true' || value === 'false') {
        data[key] = value === 'true';
      }
      else {
        data[key] = value;
      }
    }
    
    const result = schema.safeParse(data);
    if (!result.success) {
      const errors = result.error.flatten().fieldErrors;
      const messages = Object.entries(errors).map(([field, msgs]) => `${field}: ${msgs.join(', ')}`).join('; ');
      throw new Error('Validación fallida: ' + messages);
    }
    return result.data;
  }

  /* La rueda del mouse sobre un <input type=number> enfocado cambia el valor sin
     intención (ej: precio, superficies). Al girar se quita el foco y la página
     scrollea normal; se pierde un solo notch de scroll, no el valor ingresado. */
  document.addEventListener('wheel', (e) => {
    const el = e.target;
    if (el instanceof HTMLInputElement && el.type === 'number' && document.activeElement === el) {
      el.blur();
      e.preventDefault();
    }
  }, { passive: false });

  /* ------------------------------------------------
     1. AUTH
     ------------------------------------------------ */
  async function initAuth() {
    if (!window.supabaseClient) {
      logError('[BH] Supabase client not available — CDN may be blocked by browser extension');
      const loginScreen = $('#loginScreen');
      const errorEl = $('#loginError');
      if (loginScreen) loginScreen.classList.remove('is-hidden');
      if (errorEl) { errorEl.textContent = 'Error: No se pudo conectar. Desactivá el bloqueador de anuncios para este sitio.'; errorEl.style.display = 'block'; }
      hidePreloader();
      return;
    }

    try {
      /* Link de invitacion: #access_token=..&type=invite. Capturo el
         fragmento ANTES de getSession porque supabase-js lo consume y
         crea la sesion durante su inicializacion; el hash se limpia
         recien despues, para no romper esa deteccion. */
      const hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
      const isInviteLink = hashParams.get('type') === 'invite';
      const inviteError = hashParams.get('error_description');

      const { data: { session } } = await window.supabaseClient.auth.getSession();

      if (hashParams.get('access_token') || inviteError) {
        window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
      }

      if (session) {
        currentUser = session.user;
        showApp();
        /* El perfil falló: la UI queda con el usuario/menú de la sesión anterior.
           Nunca frena el boot, pero deja trazo (antes catch mudo). */
        loadProfile().then(() => { updateUserInfo(); applyMenuOrder(); applyRoleVisibility(); }).catch((e) => { console.warn('[boot] loadProfile:', e && e.message); });
        if (isInviteLink && !inviteError) {
          openInvitePasswordModal(session.user?.email || '');
        }
      } else {
        showLogin();
        if (inviteError) {
          showToast('El enlace de invitación es inválido o ya expiró.', 'error');
        }
      }
    } catch (err) {
      logError('Auth init error:', err);
      showLogin();
    }

    window.supabaseClient.auth.onAuthStateChange(async (event, session) => {
      if (event === 'SIGNED_IN' && session) {
        currentUser = session.user;
        window._bhCurrentUser = currentUser;
        showApp();
        loadProfile().then(() => { updateUserInfo(); applyMenuOrder(); applyRoleVisibility(); }).catch((e) => { console.warn('[boot] loadProfile:', e && e.message); });
        /* Track last sign-in para el módulo Usuarios (fire-and-forget) */
        window.supabaseClient.from('profiles').update({ last_sign_in_at: new Date().toISOString() }).eq('id', session.user.id).then(() => {}, () => {});
      } else if (event === 'SIGNED_OUT') {
        currentUser = null;
        currentProfile = null;
        window._bhCurrentUser = null;
        window._bhCurrentProfile = null;
        /* NO se destruye el cliente autenticado: recrearlo con el mismo
           storageKey dispara "Multiple GoTrueClient instances detected" en el
           próximo login. Se limpian el token cacheado y las cabeceras. */
        authedClientToken = '';
        authedClientTokenExpiry = 0;
        try {
          if (authedSupabaseClient && authedSupabaseClient.headers) delete authedSupabaseClient.headers.Authorization;
        } catch (_) { /* noop */ }
        try {
          if (authedSupabaseClient && authedSupabaseClient.rest && authedSupabaseClient.rest.headers) {
            authedSupabaseClient.rest.headers.delete('Authorization');
          }
        } catch (_) { /* noop */ }
        showLogin();
      }
    });
  }

  /* === BH-AUTH-CLIENT:START ===
     Cliente autenticado: usa el access token de la sesión para queries autenticadas.

     ⚠️ SINGLETON — no recrear el cliente.
     Crear más de un GoTrueClient con el mismo storageKey dispara el warning
     "Multiple GoTrueClient instances detected in the same browser context" y
     Supabase avisa que puede producir comportamiento indefinido al concurrir.
     Bug real (2026-10-30, reportado durante la subida de contenido a YouTube):
     el chequeo de caché estaba ANTES del await de getSession(), así que varias
     llamadas concurrentes a getAuthedClient() (el Studio dispara varias en
     paralelo) pasaban el chequeo y creaban un cliente cada una.

     Ahora: el cliente se crea UNA sola vez (con un guard de promesa para las
     llamadas concurrentes) y, cuando Supabase rota el token, sólo se actualiza
     la cabecera Authorization — nunca se crea otro GoTrueClient.

     El bloque va delimitado con markers porque tests/admin-auth-client.spec.js
     lo evalúa en un sandbox para verificar el comportamiento. */

  let authedSupabaseClient = null;
  let authedClientToken = '';
  let authedClientTokenExpiry = 0;
  let authedClientCreatePromise = null;

  /* Decodifica el payload de un JWT. Los JWT usan base64URL ('-' y '_' en vez
     de '+' y '/'), que atob() estándar rechaza → payload ilegible → exp = 0. */
  function decodeJwtPayload(token) {
    try {
      const part = String(token || '').split('.')[1];
      if (!part) return null;
      let b64 = part.replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return null;
    }
  }

  function parseJwtExpiry(token) {
    const payload = decodeJwtPayload(token);
    const exp = Number(payload && payload.exp);
    return Number.isFinite(exp) && exp > 0 ? exp * 1000 : 0; // exp es en segundos → ms
  }

  /* Propaga el token actual a TODAS las cabeceras del cliente.
     Ojo: PostgrestClient copia las cabeceras al construirse (new Headers) y
     vuelve a copiarlas en cada .from()/.rpc(), así que hay que actualizarlas
     en vivo en `client.rest.headers`; FunctionsClient y StorageClient leen
     `client.headers` en vivo. */
  function applyAuthedToken(client, token) {
    const value = `Bearer ${token}`;
    try {
      if (client && client.headers) client.headers.Authorization = value;
    } catch (_) { /* noop */ }
    try {
      if (client && client.rest && client.rest.headers && typeof client.rest.headers.set === 'function') {
        client.rest.headers.set('Authorization', value);
      }
    } catch (_) { /* noop */ }
  }

  async function getAuthedClient() {
    if (!window.supabaseClient || !currentUser) return window.supabaseClient;

    // 1) Fast path: cliente ya creado y token vigente (30s de margen).
    if (authedSupabaseClient && authedClientToken && authedClientTokenExpiry > Date.now() + 30000) {
      return authedSupabaseClient;
    }

    // 2) Traer el token actual desde el cliente principal (el que persiste la
    //    sesión y rota solo). Si no hay sesión, se usa el cliente principal.
    let token = authedClientToken;
    try {
      const { data: { session } } = await window.supabaseClient.auth.getSession();
      if (session && session.access_token) token = session.access_token;
    } catch (_) { /* best-effort */ }
    if (!token) return window.supabaseClient;

    // 3) Crear el cliente UNA sola vez. El guard por promesa evita que dos
    //    llamadas concurrentes lo creen en paralelo.
    if (!authedSupabaseClient) {
      if (!authedClientCreatePromise) {
        authedClientCreatePromise = (async () => {
          const { createClient } = window.supabase;
          authedSupabaseClient = createClient(window.BH_CONFIG.SUPABASE_URL, window.BH_CONFIG.SUPABASE_ANON_KEY, {
            global: { headers: { Authorization: `Bearer ${token}` } },
            auth: {
              persistSession: false,
              storageKey: 'bh-authed-client',
              autoRefreshToken: false,
              detectSessionInUrl: false,
            },
          });
          authedClientToken = token;
          authedClientTokenExpiry = parseJwtExpiry(token);
          return authedSupabaseClient;
        })().finally(() => { authedClientCreatePromise = null; });
      }
      await authedClientCreatePromise;
      return authedSupabaseClient;
    }

    // 4) El cliente ya existe: sólo rotamos la cabecera si el token cambió.
    if (token !== authedClientToken) {
      authedClientToken = token;
      authedClientTokenExpiry = parseJwtExpiry(token);
      applyAuthedToken(authedSupabaseClient, token);
    }
    return authedSupabaseClient;
  }
  /* === BH-AUTH-CLIENT:END === */

    async function loadProfile() {
    if (!currentUser) return;
    try {
      const client = await getAuthedClient();
      let { data, error } = await client
        .from('profiles')
        .select('*')
        .eq('id', currentUser.id)
        .single();
      if (error && error.code === 'PGRST116') {
        await new Promise(r => setTimeout(r, 500));
        const retry = await client.from('profiles').select('*').eq('id', currentUser.id).single();
        data = retry.data; error = retry.error;
      }
      if (error && error.code === 'PGRST116') {
        try {
          await client.from('profiles').insert([{ id: currentUser.id, email: currentUser.email || null }]);
          const again = await client.from('profiles').select('*').eq('id', currentUser.id).single();
          data = again.data; error = again.error;
        } catch (_) { /* propagamos si sigue fallando */ }
      }
      if (error) throw error;
      currentProfile = data;
      window._bhCurrentProfile = currentProfile;

      /* El estado is_active es real: la edge function espeja el ban de
         GoTrue al desactivar, pero si la sesion ya estaba abierta sigue
         siendo valida hasta que expire; la corto aca tambien. */
      if (currentProfile.is_active === false) {
        showToast('Tu usuario está desactivado. Contactá a un administrador.', 'error');
        setTimeout(() => { window.supabaseClient.auth.signOut(); }, 2000);
        return;
      }

      /* Auto-sync del email: un admin pudo cambiarlo directo en auth.
         El trigger trg_profiles_guard_self solo bloquea rol/estado,
         asi que este update propio de email esta permitido. */
      const sessionEmail = currentUser?.email || '';
      if (sessionEmail && currentProfile.email !== sessionEmail) {
        const { error: syncErr } = await client
          .from('profiles')
          .update({ email: sessionEmail })
          .eq('id', currentUser.id);
        if (!syncErr) currentProfile.email = sessionEmail;
      }

      /* Con perfil y rol ya resueltos: el guard de Configuración evalúa contra el rol real. */
      loadConfig();
    } catch (err) {
      logError('Error loading profile:', err);
      const msg = (err && (err.message || err.hint)) ? String(err.message || err.hint) : 'error desconocido';
      logWarn('loadProfile falló: ' + msg + ' (código: ' + (err && err.code ? err.code : 'n/a') + ')');
      if (err && (err.code === '401' || /jwt|token|unauthorized/i.test(msg))) {
        showToast('No se pudieron cargar los permisos. Acceso denegado.', 'error');
        setTimeout(() => { window.supabaseClient.auth.signOut(); }, 2000);
      } else {
        showToast('Perfil no cargado (' + msg + '). Se reintenta solo; si persiste, recargá la página.', 'warning');
        setTimeout(() => { if (!currentProfile && currentUser) loadProfile(); }, 2000);
      }
    }
  }

  function showLogin() {
    const loginScreen = $('#loginScreen');
    const appLayout = $('#appLayout');
    if (loginScreen) loginScreen.classList.remove('is-hidden');
    if (appLayout) appLayout.style.display = 'none';
    hidePreloader();
  }

  // -- Visit Reminder System ----------------------------------

  function requestNotificationPermission() {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'granted' || Notification.permission === 'denied') return;
    if (localStorage.getItem('bh_notif_permission_asked')) return;
    localStorage.setItem('bh_notif_permission_asked', '1');
    Notification.requestPermission();
  }

  function sendBrowserNotification(title, body, tag) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      new Notification(title, { body, tag, icon: 'assets/images/favicon.ico', renotify: true });
    } catch (_) { /* service worker fallback not available */ }
  }

  function reminderKey(visitId, type) {
    return 'bh_rem_' + visitId + '_' + type;
  }

  function isReminderSent(visitId, type) {
    return !!localStorage.getItem(reminderKey(visitId, type));
  }

  function markReminderSent(visitId, type) {
    localStorage.setItem(reminderKey(visitId, type), '1');
  }

  let _reminderInterval = null;

  function initVisitReminders() {
    if (_reminderInterval) return;
    checkVisitReminders();
    _reminderInterval = setInterval(checkVisitReminders, 5 * 60 * 1000);
  }

  async function checkVisitReminders() {
    if (!window.supabaseClient) return;
    try {
      const now = Date.now();
      const in24h = new Date(now + 24 * 60 * 60 * 1000).toISOString();
      const { data: visits, error } = await window.supabaseClient
        .from('visits')
        .select('id, client_name, visit_date, status, lead_id')
        .in('status', ['pendiente', 'confirmada'])
        .gte('visit_date', new Date(now).toISOString())
        .lte('visit_date', in24h)
        .order('visit_date', { ascending: true });
      if (error || !visits?.length) { updateAgendaBadge(0, null); return; }

      let soonestVisitDate = null;
      visits.forEach(v => {
        const visitTime = new Date(v.visit_date).getTime();
        const diffMs = visitTime - now;
        const diffH = diffMs / (1000 * 60 * 60);
        const clientLabel = v.client_name || 'Sin cliente';

        if (diffH <= 1 && diffH > 0 && !isReminderSent(v.id, '1h')) {
          markReminderSent(v.id, '1h');
          showToast('Visita en 1 hora: ' + clientLabel, 'warning');
          sendBrowserNotification('BH — Visita en 1 hora', clientLabel + ' — ' + new Date(v.visit_date).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }), 'visit-1h-' + v.id);
        } else if (diffH <= 24 && diffH > 1 && !isReminderSent(v.id, '24h')) {
          markReminderSent(v.id, '24h');
          showToast('Visita mañana: ' + clientLabel, 'info');
          sendBrowserNotification('BH — Visita mañana', clientLabel + ' — ' + new Date(v.visit_date).toLocaleString('es-AR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }), 'visit-24h-' + v.id);
        }

        if (!soonestVisitDate || visitTime < soonestVisitDate) {
          soonestVisitDate = visitTime;
        }
      });

      updateAgendaBadge(visits.length, soonestVisitDate);
    } catch (_) { /* silent — reminders are non-critical */ }
  }

  function updateAgendaBadge(count, soonestMs) {
    const badge = $('#agendaReminderBadge');
    if (!badge) return;
    if (count === 0) {
      badge.style.display = 'none';
      return;
    }
    badge.style.display = 'inline-flex';
    let label = count + ' visita' + (count !== 1 ? 's' : '') + ' próxim.';
    if (soonestMs) {
      const diffMs = soonestMs - Date.now();
      const diffH = Math.round(diffMs / (1000 * 60 * 60));
      if (diffH < 1) label += ' (<1h)';
      else if (diffH === 1) label += ' (1h)';
      else label += ' (' + diffH + 'h)';
    }
    badge.textContent = label;
  }

  function cleanupOldReminders() {
    const prefix = 'bh_rem_';
    const cutoff = Date.now() - 48 * 60 * 60 * 1000;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) {
        try {
          const ts = parseInt(localStorage.getItem(key), 10);
          if (!isNaN(ts) && ts < cutoff) localStorage.removeItem(key);
        } catch (_) { /* ignore */ }
      }
    }
  }

  cleanupOldReminders();

  // -- End Visit Reminder System ------------------------------

  /* #21/#36: estado de conexión del realtime. El avatar del sidebar es el
     anillo de vida (verde = suscrito) y en offline los badges bajan a gris —
     no tiene sentido mostrar números que dejaron de actualizarse. */
  let _realtimeOnline = false;
  let _realtimeWasOnline = false; /* evita toast "restablecida" en el boot */
  function setRealtimeOnline(online) {
    const was = _realtimeOnline;
    _realtimeOnline = !!online;
    const avatar = $('#sidebarUserAvatar');
    if (avatar) {
      avatar.classList.toggle('is-live', _realtimeOnline);
      avatar.dataset.bhTip = _realtimeOnline ? 'Conectado en tiempo real' : 'Sin conexión — los datos pueden estar desactualizados';
    }
    if (was && !_realtimeOnline) {
      document.body.classList.add('bh-offline');
      showToast('Conexión en tiempo real perdida — reintentando…', 'warning');
    } else if (!was && _realtimeOnline) {
      document.body.classList.remove('bh-offline');
      if (_realtimeWasOnline) {
        showToast('Conexión restablecida.', 'success');
        scheduleBadgeRefresh(); /* traer lo que pasó mientras estuvimos cortos */
      }
      _realtimeWasOnline = true;
    }
  }
  function handleRealtimeStatus(status) {
    if (status === 'SUBSCRIBED') setRealtimeOnline(true);
    else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setRealtimeOnline(false);
  }
  window.addEventListener('offline', () => setRealtimeOnline(false));
  window.addEventListener('online', () => setRealtimeOnline(true));

  /* PROPS-REFRESH:START (15/12/2026 — ingesta de logs) */
  /* ------------------------------------------------
     15.5 THROTTLE DEL REFRESCO DE PROPIEDADES
     ------------------------------------------------
     Por qué: el sync de RELA escribía 25 filas por corrida aunque no cambiara
     nada (3.600 UPDATEs/día). `rela_listings` está publicada en
     `supabase_realtime` ⇒ cada UPDATE emitía un evento y el panel
     re-renderizaba la tabla COMPLETA (loadProperties = 7 queries + health +
     video-map). Medido: 17 recargas completas en 9 segundos por ráfaga, con
     las dos sesiones del dueño abiertas ≈ 92k requests/día del navegador
     (el 79% de edge_logs).
     El fix de raíz es NO escribir cuando nada cambia (rela-sync), pero el
     cliente se blindó igual (defensa en profundidad):
       · THROTTLE real (leading + trailing, 1 refresh cada 3 s) en vez del
         debounce de 400 ms: los eventos llegan espaciados ~500 ms ⇒ el
         debounce NUNCA coalescía y cada evento recargaba todo.
       · No se refresca con la pestaña oculta (document.hidden).
       · No se refresca si el usuario no está en la tab Propiedades
         (navigateTo ya carga los datos al entrar a la tab).
       · Catch-up: si quedó pendiente, al volver a mirar la pestaña se
         refresca una vez.
     `window.currentSection` (y no la variable local) para que el bloque sea
     evaluable en aislamiento por los tests.
  */
  const PROPERTIES_REFRESH_MS = 3000;
  let _propertiesRefreshTimer = null;
  let _propertiesRefreshLast = 0;
  let _propertiesRefreshPending = false;

  function runPropertiesRefresh() {
    _propertiesRefreshLast = Date.now();
    /* Si la pestaña está oculta o el usuario está en otra tab, NO se
       recarga: queda pendiente y se recupera al volver. */
    if (document.hidden || window.currentSection !== 'tab-propiedades') {
      _propertiesRefreshPending = true;
      return;
    }
    _propertiesRefreshPending = false;
    if (window.__BH && typeof window.__BH.loadProperties === 'function') {
      try { window.__BH.loadProperties(); } catch (e) { logError('realtime: no se pudo refrescar Propiedades:', e); }
    }
  }

  function schedulePropertiesRefresh() {
    if (_propertiesRefreshTimer) return; /* ya hay un trailing pendiente */
    const wait = Math.max(0, PROPERTIES_REFRESH_MS - (Date.now() - _propertiesRefreshLast));
    if (wait === 0) { runPropertiesRefresh(); return; } /* leading edge */
    _propertiesRefreshTimer = setTimeout(() => {
      _propertiesRefreshTimer = null;
      runPropertiesRefresh();
    }, wait);
  }

  /* Catch-up: al volver a mirar la pestaña (o al navegar a Propiedades) se
     recupera el refresco pendiente UNA sola vez. */
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && _propertiesRefreshPending) {
      _propertiesRefreshLast = 0; /* fuerza el leading edge */
      schedulePropertiesRefresh();
    }
  });
  /* PROPS-REFRESH:END */

  /* Realtime core: MOVIDA desde loadChatRedes (vivía oculta ahí — showApp no
     la veía y el canal solo existía al abrir Chat). Sus dependencias resuelven
     por window-globals (admin-agenda.js) o por el IIFE (_coreRealtimeChannel,
     invalidateSearchCache, handleRealtimeStatus). */
  function setupCoreRealtime() {
      if (_coreRealtimeChannel) {
        _coreRealtimeChannel.unsubscribe();
        _coreRealtimeChannel = null;
      }
      /* Todas las tablas que afectan al CRM (los leads ven propiedades, tareas,
         actividades, visitas y propietarios) + las que alimentan los demás tabs. */
      const tables = ['visits', 'leads', 'properties', 'agents', 'owners', 'owner_tasks', 'lead_properties', 'lead_tasks', 'lead_activities', 'tasaciones', 'commissions', 'commission_liquidations', 'commission_payments', 'rela_listings'];

      /* Refresh del CRM con debounce: agrupa ráfagas de cambios (ML puede
         crear 3 leads en 2 segundos) y solo dispara un reload 500ms después
         del último evento. Sin esto, cada cambio pisa al anterior en pleno
         render y el último response en llegar puede ser el más viejo. */
      let _crmRefreshTimer = null;
      function debouncedCRMRefresh() {
        clearTimeout(_crmRefreshTimer);
        _crmRefreshTimer = setTimeout(() => {
          if (window.BH_CRM && typeof window.BH_CRM.refresh === 'function') window.BH_CRM.refresh();
          if (window.BH_CRM && typeof window.BH_CRM.refreshOwners === 'function') window.BH_CRM.refreshOwners();
        }, 500);
      }

      /* Refresh de la tabla de Propiedades con THROTTLE real (ver el bloque
         PROPS-REFRESH:START más arriba): 1 refresh cada 3 s como máximo, sin
         recargar con la pestaña oculta y sólo si el usuario está en la tab
         Propiedades. Antes era un debounce de 400 ms que NUNCA coalescía (los
         eventos llegan espaciados ~500 ms) ⇒ 17 recargas COMPLETAS por
         ráfaga. Se llama por el puente `window.__BH` (y no por la variable
         local) para que el handler sea evaluable en aislamiento por los
         tests del guard de ingesta. */
      function debouncedPropertiesRefresh() {
        if (window.__BH && typeof window.__BH.schedulePropertiesRefresh === 'function') {
          try { window.__BH.schedulePropertiesRefresh(); } catch (e) { logError('realtime: no se pudo refrescar Propiedades:', e); }
        }
      }

      /* supabase-js v2 ya no acepta table: [array] en un solo .on() — la
         suscripción muere en silencio y el canal desaparece (hallazgo F2: el
         realtime core estaba caído). Un .on() por tabla, mismo handler. */
      const coreChannel = window.supabaseClient.channel('core-tables');
      const onCoreChange = payload => {
          const table = payload.table;
          const event = payload.eventType;
          const newRecord = payload.new;
          const oldRecord = payload.old;

          invalidateSearchCache();
          if (table === 'properties') invalidateFichaCache();
          if (window.Bus) window.Bus.emit(table + ':changed', { event, new: newRecord, old: oldRecord });

          switch (table) {
            case 'visits':
              if (event === 'INSERT') {
                upsertVisitRow(newRecord);
                scheduleBadgeRefresh();
              } else if (event === 'UPDATE') {
                upsertVisitRow(newRecord);
                scheduleBadgeRefresh();
              } else if (event === 'DELETE') {
                removeVisitRow(oldRecord.id);
                scheduleBadgeRefresh();
              }
              /* Visita creada/actualizada para un lead → el contexto del CRM cambia */
              if (newRecord?.lead_id) debouncedCRMRefresh();
              break;
            case 'leads':
              if (event === 'INSERT' || event === 'UPDATE') {
                upsertLeadCard(newRecord);
              } else if (event === 'DELETE') {
                removeLeadCard(oldRecord.id);
              }
              debouncedCRMRefresh();
              scheduleBadgeRefresh();
              break;
            case 'properties':
              /* La tabla de Propiedades la dibuja admin-propiedades.js con su
                 propio markup. upsertPropertyRow() (admin-agenda.js) inserta
                 una fila LEGACY de otra forma: como las filas reales no tienen
                 data-id, cada cambio de properties dejaba una fila fantasma
                 arriba. Se delega el redibujado al modulo que la renderiza. */
              debouncedPropertiesRefresh();
              /* Una propiedad vinculada a un lead cambia → el CRM la muestra en el contexto */
              debouncedCRMRefresh();
              scheduleBadgeRefresh();
              break;
            case 'agents':
              if (event === 'INSERT' || event === 'UPDATE') {
                upsertAgentRow(newRecord);
                populateBrokerFilters();
              } else if (event === 'DELETE') {
                removeAgentRow(oldRecord.id);
              }
              scheduleBadgeRefresh();
              break;
            case 'owners':
              if (event === 'INSERT' || event === 'UPDATE') {
                upsertOwnerRow(newRecord);
              } else if (event === 'DELETE') {
                removeOwnerRow(oldRecord.id);
              }
              debouncedCRMRefresh();
              scheduleBadgeRefresh();
              break;
            case 'owner_tasks':
              if (editingOwnerId && $('#ownerModal')?.classList.contains('is-open')) {
                loadOwnerTasks(editingOwnerId);
              }
              debouncedCRMRefresh();
              scheduleBadgeRefresh();
              break;
            case 'lead_properties':
            case 'lead_tasks':
            case 'lead_activities':
              /* Vincular propiedad, crear tarea, agregar nota → el CRM debe enterarse */
              debouncedCRMRefresh();
              scheduleBadgeRefresh();
              break;
            case 'tasaciones':
              if (event === 'INSERT' || event === 'UPDATE') {
                upsertTasacionRow(newRecord);
              } else if (event === 'DELETE') {
                removeTasacionRow(oldRecord.id);
              }
              scheduleBadgeRefresh();
              break;
            case 'rela_listings':
              /* Un publish/update/unpublish cambia el badge y los botones de la
                 fila en Propiedades, y los contadores de Portales → RELA. */
              debouncedPropertiesRefresh();
              if (window.adminApp && typeof window.adminApp.refreshRelaPanel === 'function') {
                try { window.adminApp.refreshRelaPanel(); } catch (e) { logError('realtime: no se pudo refrescar el panel RELA:', e); }
              }
              scheduleBadgeRefresh();
              break;
          }
      };
      tables.forEach(t => { coreChannel.on('postgres_changes', { event: '*', schema: 'public', table: t }, onCoreChange); });
      coreChannel.subscribe(handleRealtimeStatus);
      _coreRealtimeChannel = coreChannel;
    }

  /* La exposición de setupCoreRealtime va en el Object.assign de __BH (abajo):
     acá window.__BH todavía no existe y una asignación top-level tira TypeError
     que mata todo el IIFE (hallazgo real: el login quedaba colgado). */

  /* ------------------------------------------------
     18. SIDEBAR F3 — acciones rápidas y orden del menú
     (#9 alta con +, #10 menú contextual, #11 badges clickeables, #12 Alt+N,
      #13 Ctrl+K, #14 recientes, #15 favoritos, #29 orden por rol, #30 NUEVO)
     ------------------------------------------------ */
  const PINS_KEY = 'bh_sidebar_pins';
  const RECENTS_KEY = 'bh_recent_tabs';
  const NEW_SEEN_KEY = 'bh_new_seen';
  /* #29: prioridad por rol dentro de cada categoría (después de favoritos). */
  const ROLE_PRIORITY = {
    agente: ['tab-leads', 'tab-agenda'],
    broker: ['tab-propiedades', 'tab-leads'],
    super_admin: []
  };
  /* #9: alta rápida — reusa los chips del dashboard como disparadores. */
  const PLUS_BY_TAB = {
    'tab-propiedades': { action: 'openPropertyModal', label: 'Nueva propiedad' },
    'tab-leads': { action: 'openLeadModal', label: 'Cargar lead' },
    'tab-agenda': { action: 'openVisitModal', label: 'Agendar visita' }
  };

  function getPins() { try { return JSON.parse(localStorage.getItem(PINS_KEY) || '[]'); } catch (_) { return []; } }
  function isPinned(tab) { return getPins().some(p => p.tab === tab); }
  function togglePin(tab) {
    let pins = getPins();
    if (pins.some(p => p.tab === tab)) pins = pins.filter(p => p.tab !== tab);
    else pins.push({ tab: tab, at: Date.now() });
    try { localStorage.setItem(PINS_KEY, JSON.stringify(pins)); } catch (_) {}
    applyMenuOrder();
  }

  /* #14: recientes — SOLO tracking en bh_recent_tabs (decisión de producto
     2026-10-18: reordenar el menú automáticamente lo vuelve inestable y el
     usuario pierde el mapa mental; el pin es la herramienta explícita).
     Consumible a futuro desde el context menu o un panel de recientes. */
  function getRecents() { try { return JSON.parse(localStorage.getItem(RECENTS_KEY) || '[]'); } catch (_) { return []; } }
  function trackRecent(tab) {
    if (tab === 'tab-dashboard') return;
    try {
      const r = getRecents().filter(t => t !== tab);
      r.unshift(tab);
      localStorage.setItem(RECENTS_KEY, JSON.stringify(r.slice(0, 6)));
    } catch (_) {}
  }

  function visibleNavItems() {
    return [...document.querySelectorAll('#sidebar .nav-item[data-tab]')].filter(el => el.offsetParent !== null);
  }

  /* Motor de orden (#15/#29): dentro de cada categoría, favoritos (orden de
     pineado) → prioridad del rol → resto en su orden original. El menú es
     plano (labels + items hermanos), así que se reordena por tramos.
     El orden original se captura UNA vez (primer boot, DOM del HTML) — si se
     usara la posición viva del DOM, quitar un pin no restauraría el orden. */
  let _origNavOrder = null;
  function applyMenuOrder() {
    const menu = document.querySelector('#sidebar .sidebar-menu');
    if (!menu) return;
    if (!_origNavOrder) {
      _origNavOrder = [...menu.querySelectorAll('.nav-item[data-tab]')].map(el => el.dataset.tab);
    }
    const pins = getPins();
    const rolePrio = ROLE_PRIORITY[(window.currentProfile && window.currentProfile.role) || ''] || [];
    [...menu.querySelectorAll(':scope > .menu-category')].forEach(label => {
      const siblings = [...menu.children];
      const start = siblings.indexOf(label) + 1;
      let end = siblings.length;
      for (let i = start; i < siblings.length; i++) {
        if (siblings[i].classList.contains('menu-category')) { end = i; break; }
      }
      const items = siblings.slice(start, end).filter(el => el.classList.contains('nav-item') && el.dataset.tab);
      if (items.length < 2) return;
      const score = (el) => {
        const pinIdx = pins.findIndex(p => p.tab === el.dataset.tab);
        if (pinIdx > -1) return pinIdx;
        const rp = rolePrio.indexOf(el.dataset.tab);
        if (rp > -1) return 1000 + rp;
        return 100000 + _origNavOrder.indexOf(el.dataset.tab);
      };
      /* El popover de canales es flotante (body-level) — ya no viaja con los
        ítems (la versión inline necesitaba mover el .nav-sub junto a su
        ítem; con popover ese problema no existe). */
      items.sort((a, b) => score(a) - score(b)).forEach(el => menu.insertBefore(el, siblings[end]));
    });
    menu.querySelectorAll('.nav-item').forEach(el => {
      el.classList.toggle('is-pinned', isPinned(el.dataset.tab));
    });
  }

  function triggerQuickAction(action) {
    const chip = document.querySelector('.quick-action-chip[data-action="' + action + '"]');
    if (chip) { chip.click(); return true; }
    return false;
  }

  /* #9: inyecta el botón + en los items con alta rápida. */
  function injectPlusButtons() {
    Object.keys(PLUS_BY_TAB).forEach(tab => {
      const item = document.querySelector('#sidebar .nav-item[data-tab="' + tab + '"]');
      if (!item || item.querySelector('.nav-plus')) return;
      const conf = PLUS_BY_TAB[tab];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nav-plus';
      btn.dataset.plusAction = conf.action;
      btn.dataset.bhTip = conf.label;
      btn.setAttribute('aria-label', conf.label);
      btn.innerHTML = '<i class="fas fa-plus"></i>';
      item.appendChild(btn);
    });
  }

  /* #11: badges con cursor + tooltip "Ir a X" (el click ya navega por
     propagación — acá se hace explícito y se enseña). A11y: los ítems del
     menú son navegables por teclado (Tab + Enter/Espacio). */
  function injectBadgeTips() {
    document.querySelectorAll('#sidebar .nav-item[data-tab]').forEach(item => {
      const badge = item.querySelector('.nav-badge');
      const label = item.querySelector('.nav-item-left span');
      if (badge && label) badge.dataset.bhTip = 'Ir a ' + label.textContent.trim();
      if (!item.hasAttribute('tabindex')) {
        item.tabIndex = 0;
        item.setAttribute('role', 'link');
      }
    });
  }

  /* #30: items marcados data-sidebar-new="1" muestran NUEVO hasta el primer
     click (visto persistido). Ninguno marcado hoy: mecanismo listo para el
     próximo módulo que aterrice. */
  function getNewSeen() { try { return JSON.parse(localStorage.getItem(NEW_SEEN_KEY) || '[]'); } catch (_) { return []; } }
  function markNewSeen(tab) {
    try {
      const item = document.querySelector('#sidebar .nav-item[data-tab="' + tab + '"]');
      if (!item || !item.hasAttribute('data-sidebar-new')) return;
      const seen = getNewSeen();
      if (!seen.includes(tab)) { seen.push(tab); localStorage.setItem(NEW_SEEN_KEY, JSON.stringify(seen)); }
      item.classList.remove('is-new-module');
      const tag = item.querySelector('.nav-new-tag');
      if (tag) tag.remove();
    } catch (_) {}
  }
  function refreshNewTags() {
    document.querySelectorAll('#sidebar .nav-item[data-sidebar-new]').forEach(item => {
      const tab = item.dataset.tab;
      if (!tab || getNewSeen().includes(tab)) return;
      if (!item.querySelector('.nav-new-tag')) {
        const tag = document.createElement('span');
        tag.className = 'nav-new-tag';
        tag.textContent = 'NUEVO';
        item.appendChild(tag);
      }
      item.classList.add('is-new-module');
    });
  }

  /* #10: menú contextual del sidebar. */
  const navCtx = document.createElement('div');
  navCtx.id = 'navContextMenu';
  navCtx.className = 'nav-context-menu';
  navCtx.setAttribute('role', 'menu');
  document.body.appendChild(navCtx);
  function hideNavCtx() { navCtx.classList.remove('is-visible'); }
  document.addEventListener('contextmenu', function (e) {
    const item = e.target.closest('#sidebar .nav-item[data-tab]');
    if (!item) { hideNavCtx(); return; }
    e.preventDefault();
    const tab = item.dataset.tab;
    const labelEl = item.querySelector('.nav-item-left span');
    const label = labelEl ? labelEl.textContent.trim() : tab;
    const rows = [];
    rows.push({ icon: 'fas fa-thumbtack', text: isPinned(tab) ? 'Quitar de favoritos' : 'Fijar arriba (favorito)', fn: () => togglePin(tab) });
    if (PLUS_BY_TAB[tab]) rows.push({ icon: 'fas fa-plus', text: PLUS_BY_TAB[tab].label, fn: () => triggerQuickAction(PLUS_BY_TAB[tab].action) });
    if (tab === 'tab-leads') rows.push({ icon: 'fas fa-user-tie', text: 'Ver padrón de propietarios', fn: () => navigateTo('tab-leads', { subview: 'owners' }) });
    if (tab === 'tab-dashboard') rows.push({ icon: 'fas fa-rotate', text: 'Refrescar dashboard', fn: () => { const b = document.getElementById('dashRefreshBtn'); if (b) b.click(); } });
    /* #33/#34: preferencias de menú al alcance del click derecho. */
    rows.push({ icon: isDense() ? 'fas fa-compress' : 'fas fa-expand', text: (isDense() ? 'Desactivar' : 'Activar') + ' menú compacto', fn: () => applyDense(!isDense()) });
    rows.push({ icon: 'fas fa-palette', text: 'Acento del menú: ' + getAccent() + ' — cambiar', fn: () => cycleAccent() });
    const idx = visibleNavItems().indexOf(item);
    const hint = (idx > -1 && idx < 9) ? '<div class="nav-ctx-hint">Atajo: Alt+' + (idx + 1) + '</div>' : '';
    navCtx._actions = rows.map(r => r.fn);
    navCtx.innerHTML = rows.map((r, i) =>
      '<div class="nav-ctx-item" data-ctx="' + i + '" role="menuitem"><i class="' + r.icon + '"></i>' + esc(r.text) + '</div>'
    ).join('') + hint;
    navCtx.classList.add('is-visible');
    const mw = navCtx.offsetWidth || 210, mh = navCtx.offsetHeight || 90;
    let x = e.clientX, y = e.clientY;
    if (x + mw > window.innerWidth - 8) x = window.innerWidth - mw - 8;
    if (y + mh > window.innerHeight - 8) y = Math.max(8, window.innerHeight - mh - 8);
    navCtx.style.left = x + 'px';
    navCtx.style.top = y + 'px';
  });
  navCtx.addEventListener('click', function (e) {
    const it = e.target.closest('.nav-ctx-item');
    if (!it) return;
    const fn = navCtx._actions && navCtx._actions[parseInt(it.dataset.ctx, 10)];
    hideNavCtx();
    if (typeof fn === 'function') fn();
  });
  document.addEventListener('click', function (e) {
    if (!e.target.closest('#navContextMenu')) hideNavCtx();
    /* La flechita queda EXCLUIDA: si no, el click que la abre/cierra cae en
       este handler primero (cierra) y el toggle la re-abre — el popover se
       volvía imposible de cerrar con la flechita (bug reportado). */
    if (!e.target.closest('#navSubPopover') && !e.target.closest('.nav-sub-toggle')) hideSubPopover();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { hideNavCtx(); hideSubPopover(); } });
  window.addEventListener('scroll', function () { hideNavCtx(); hideSubPopover(); }, true);
  window.addEventListener('resize', function () { hideNavCtx(); hideSubPopover(); });

  /* #12: Alt+1..9 salta al N-ésimo módulo visible. */
  document.addEventListener('keydown', function (e) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const n = parseInt(e.key, 10);
    if (!(n >= 1 && n <= 9)) return;
    const target = visibleNavItems()[n - 1];
    if (target) { e.preventDefault(); navigateTo(target.dataset.tab); }
  });

  /* A11y: Enter/Espacio opera los microcontroles enfocados y navega desde
     el ítem (Tab recorre el menú completo). */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.closest) return;
    const toggle = e.target.closest('.nav-sub-toggle');
    if (toggle) { e.preventDefault(); toggleSubPopover(toggle); return; }
    const plus = e.target.closest('.nav-plus');
    if (plus) {
      e.preventDefault();
      if (plus.dataset.plusAction) triggerQuickAction(plus.dataset.plusAction);
      return;
    }
    const item = e.target.closest('#sidebar .nav-item[data-tab]');
    if (!item || !item.dataset.tab) return;
    e.preventDefault();
    navigateTo(item.dataset.tab);
  });

  /* #13: Ctrl+K enfoca la búsqueda global (el motor ya existía sin UI). */
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      const input = $('#globalSearchInput');
      if (input) { input.focus(); input.select(); }
    }
  });

  /* ------------------------------------------------
     19. SIDEBAR F4 — contexto "Hoy", roles, dirty check y prefetch
     (#17 citas, #18 tareas, #19 servicios, #20 sync Zernio, #22 build,
      #23 hover card chat, #25 items por rol, #43 dirty check, #44 prefetch)
     ------------------------------------------------ */
  const TODAY_OPEN_KEY = 'bh_today_open';

  /* Sección "Hoy" — colapsable, cerrada por defecto para no engordar el menú.
     Rediseño: integrada al menú como un ítem más (sin caja flotante), con fecha
     en el header, secciones solo cuando tienen contenido y estado "día
     despejado" en vez de dos vacíos apilados. */
  const stWrap = document.createElement('div');
  stWrap.className = 'sidebar-today';
  stWrap.id = 'sidebarToday';
  const stFecha = new Date().toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
  stWrap.innerHTML =
    '<button type="button" class="st-header" id="stToggle" aria-expanded="false">' +
      '<span class="st-label"><i class="fas fa-sun"></i> Hoy</span>' +
      '<span class="st-right"><span class="st-date">' + esc(stFecha) + '</span><i class="fas fa-chevron-down st-chevron-i"></i></span>' +
    '</button>' +
    '<div class="st-body" id="stBody" style="display:none;"></div>';

  let _todayLoadedAt = 0;
  let _todayLoading = false;
  const TODAY_TTL_MS = 3 * 60 * 1000;

  /* Formato legible de antigüedad: ahora / min / h / días (antes: "9504m"). */
  function fmtAgoMins(m) {
    if (m === null || m === undefined) return '—';
    if (m < 1) return 'ahora';
    if (m < 60) return 'hace ' + m + ' min';
    const h = Math.floor(m / 60);
    if (h < 24) return 'hace ' + h + ' h';
    const d = Math.floor(h / 24);
    return 'hace ' + d + (d === 1 ? ' día' : ' días');
  }

  async function loadTodayWidget(force) {
    if (!currentUser || !window.supabaseClient) return;
    if (_todayLoading) return;
    if (!force && _todayLoadedAt && (Date.now() - _todayLoadedAt) < TODAY_TTL_MS) return;
    _todayLoading = true;
    try {
      const hoy0 = new Date(); hoy0.setHours(0, 0, 0, 0);
      const hoy24 = new Date(); hoy24.setHours(23, 59, 59, 999);

      const tasksJob = (async () => {
        try {
          const ag = await window.supabaseClient.from('agents').select('id').eq('profile_id', currentUser.id).maybeSingle();
          if (!ag.data) return [];
          const t = await window.supabaseClient.from('lead_tasks')
            .select('id, title, type, status, due_at, lead_id, leads(full_name)')
            .in('status', ['pendiente', 'en_progreso'])
            .eq('assigned_to', ag.data.id)
            .lte('due_at', hoy24.toISOString())
            .order('due_at', { ascending: true })
            .limit(3);
          return t.data || [];
        } catch (_) { return []; }
      })();

      const [visRes, tasks, zernioRes] = await Promise.all([
        window.supabaseClient.from('visits')
          .select('id, client_name, visit_date')
          .eq('status', 'pendiente')
          .gte('visit_date', hoy0.toISOString())
          .lte('visit_date', hoy24.toISOString())
          .order('visit_date', { ascending: true })
          .limit(3),
        tasksJob,
        window.supabaseClient.from('zernio_conversations')
          .select('last_message_at')
          .order('last_message_at', { ascending: false })
          .limit(1)
      ]);

      /* Render unificado del body: secciones solo cuando tienen contenido
         (nada de vacíos apilados) + formato de tiempo legible para Zernio. */
      const bodyEl = document.getElementById('stBody');
      if (!bodyEl) return;
      const visitas = visRes.data || [];
      let html = '';

      /* #17: citas de hoy (clickeables → panel de la visita). */
      if (visitas.length) {
        html += '<div class="st-title"><i class="fas fa-calendar-check"></i> Citas</div>' +
          visitas.map(v =>
            '<div class="st-item" data-st-visit="' + esc(v.id) + '" data-bh-tip="Abrir en la agenda">' +
              '<span class="st-time">' + new Date(v.visit_date).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) + '</span>' +
              '<span class="st-text">' + esc(v.client_name || 'Cliente') + '</span>' +
            '</div>').join('');
      }

      /* #18: tareas del agente logueado (clickeables → panel del lead). */
      if (tasks.length) {
        var tv = tasks.filter(function (t) { return t.due_at && new Date(t.due_at).getTime() < Date.now(); }).length;
        var tp24 = tasks.filter(function (t) { var d = t.due_at ? new Date(t.due_at).getTime() : 0; return d >= Date.now() && d <= Date.now() + 86400000; }).length;
        var tLabel = tv > 0 ? '<span style="color:var(--danger);">' + tv + ' vencida' + (tv > 1 ? 's' : '') + '</span>' : '';
        if (tLabel && tp24 > 0) tLabel += ' · ';
        if (tp24 > 0) tLabel += '<span style="color:var(--warning);">' + tp24 + ' en 24h</span>';
        if (!tLabel) tLabel = tasks.length + ' pendiente' + (tasks.length > 1 ? 's' : '');
        html += '<div class="st-title"><i class="fas fa-list-check"></i> Tareas — ' + tLabel + '</div>' +
          tasks.map(t => {
            const overdue = t.due_at && new Date(t.due_at).getTime() < Date.now();
            const hora = t.due_at ? new Date(t.due_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : '—';
            return '<div class="st-item" data-st-task="' + esc(t.lead_id || '') + '" data-bh-tip="Abrir el lead">' +
              '<span class="st-time' + (overdue ? ' is-overdue' : '') + '">' + (overdue ? '<i class="fas fa-triangle-exclamation"></i> ' : '') + hora + '</span>' +
              '<span class="st-text">' + esc(t.title || t.type || 'Tarea') + '</span>' +
            '</div>';
          }).join('');
      }

      /* Sin actividad → una sola línea amable, no dos vacíos apilados. */
      if (!visitas.length && !tasks.length) {
        html += '<div class="st-clear"><i class="fas fa-mug-hot"></i> Día despejado — sin citas ni tareas</div>';
      }

      /* #19/#20: salud de servicios + última sync de Zernio (formato legible). */
      const counts = (window.__BH && window.__BH.lastBadgeCounts) || {};
      const rtLive = document.getElementById('sidebarUserAvatar').classList.contains('is-live');
      const mlOk = !!(counts.ml_last_event_at && !counts.ml_failed_24h);
      const zLast = (zernioRes.data && zernioRes.data[0] && zernioRes.data[0].last_message_at) ? new Date(zernioRes.data[0].last_message_at) : null;
      const zMins = zLast ? Math.max(0, Math.round((Date.now() - zLast.getTime()) / 60000)) : null;
      const zOk = zMins !== null && zMins < 30;
      const dot = (ok, tip) => '<span class="st-dot ' + (ok ? 'is-ok' : 'is-warn') + '" data-bh-tip="' + esc(tip) + '"></span>';
      html += '<div class="st-title"><i class="fas fa-heart-pulse"></i> Servicios</div>' +
        '<div class="st-svc-row" data-bh-tip="Ver estado en detalle">' +
          dot(rtLive, 'Realtime: ' + (rtLive ? 'conectado' : 'sin conexión')) +
          dot(mlOk, 'Mercado Libre: ' + (counts.ml_last_event_at ? 'webhook activo' : 'sin eventos')) +
          dot(zOk, 'Zernio: ' + fmtAgoMins(zMins)) +
          '<span class="st-svc-label">Zernio ' + fmtAgoMins(zMins) + '</span>' +
        '</div>';

      bodyEl.innerHTML = html;
      _todayLoadedAt = Date.now();
    } catch (_) { /* el widget nunca rompe el boot */ }
    finally { _todayLoading = false; }
  }

  function setTodayOpen(open) {
    const body = document.getElementById('stBody');
    const btn = document.getElementById('stToggle');
    if (!body || !btn) return;
    body.style.display = open ? '' : 'none';
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.classList.toggle('is-open', open);
    try { localStorage.setItem(TODAY_OPEN_KEY, open ? '1' : '0'); } catch (_) {}
    if (open) loadTodayWidget();
    /* NO llamar autoFitSidebar acá: el widget es contenido OPCIONAL que el
       usuario eligió ver — abrirlo debe permitir un poco de scroll del menú,
       no compactar TODO a 28px (reportado por el empleador como feo).
       El auto-fit solo responde a resize de ventana (viewport real). */
  }

  /* Interacciones del widget por delegación (toggle + items). */
  document.addEventListener('click', function (e) {
    const tog = e.target.closest('#stToggle');
    if (tog) { e.stopPropagation(); setTodayOpen(tog.getAttribute('aria-expanded') !== 'true'); return; }
    const sv = e.target.closest('[data-st-visit]');
    if (sv) { e.stopPropagation(); navigateTo('tab-agenda'); if (window.adminApp && window.adminApp.editVisit) window.adminApp.editVisit(sv.dataset.stVisit); return; }
    const tk = e.target.closest('[data-st-task]');
    if (tk) { e.stopPropagation(); if (tk.dataset.stTask && window.BH_CRM) { navigateTo('tab-leads'); window.BH_CRM.open(tk.dataset.stTask); } else navigateTo('tab-leads'); return; }
    const svc = e.target.closest('#stServices .st-svc-row');
    if (svc) {
      e.stopPropagation();
      const isAdmin = window.currentProfile && window.currentProfile.role === 'super_admin';
      if (isAdmin) navigateTo('tab-supervision');
      else navigateTo('tab-portales');
    }
  });

  /* #22: versión del build — el propio ?v= del script es el número real. */
  function paintSidebarBuild() {
    const el = document.getElementById('sidebarBuild');
    if (!el) return;
    const src = document.querySelector('script[src*="admin-app.js"]');
    const m = src ? /admin-app\.js\?v=(\d+)/.exec(src.src || '') : null;
    el.textContent = m ? 'v.' + m[1] : '';
    el.dataset.bhTip = 'Build ' + (m ? m[1] : '?') + ' — ' + new Date(document.lastModified).toLocaleDateString('es-AR');
  }

  /* Anti-pestaña-vieja (2026-10-20): el admin es un SPA que queda abierto días —
     tras un deploy, el JS viejo sigue VIVO en memoria y los fixes "no llegan nunca"
     (caso real: el empleador siguió viendo el error de lost_reason_detail 12h
     después de que el fix estaba en producción). Al volver a la pestaña,
     comparamos las versiones locales contra el HTML que sirve producción y
     avisamos UNA vez si hay una más nueva. */
  let _staleCheckAt = 0;
  let _staleNotified = false;
  function _runningAssetVersions() {
    const out = {};
    ['admin-app.js', 'admin-crm.js'].forEach(function (name) {
      const s = document.querySelector('script[src*="' + name + '"]');
      const m = s ? new RegExp(name.replace('.', '\\.') + '\\?v=(\\d+)').exec(s.src || '') : null;
      if (m) out[name] = m[1];
    });
    return out;
  }
  function checkStaleBuild() {
    if (_staleNotified) return;
    const now = Date.now();
    if (now - _staleCheckAt < 10 * 60 * 1000) return; /* throttle 10 min */
    _staleCheckAt = now;
    const local = _runningAssetVersions();
    if (!Object.keys(local).length) return; /* sin ?v= no hay nada que comparar */
    fetch('./admin.html', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.text() : null; })
      .then(function (html) {
        if (!html) return;
        const stale = Object.keys(local).some(function (name) {
          const m = new RegExp(name.replace('.', '\\.') + '\\?v=(\\d+)').exec(html);
          return m && m[1] !== local[name];
        });
        if (stale) {
          _staleNotified = true;
          showToast('Hay una versión nueva del panel — recargá la página (F5) para aplicar los últimos cambios.', 'info');
        }
      })
      .catch(function () { /* offline u otro error: silencio, se reintenta en el próximo foco */ });
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') checkStaleBuild();
  });

  /* #23: hover card con los últimos chats sin leer. */
  const hoverCard = document.createElement('div');
  hoverCard.id = 'bhHoverCard';
  hoverCard.setAttribute('role', 'tooltip');
  document.body.appendChild(hoverCard);
  let _hcTimer = null;
  let _hcTarget = null;
  function hideHoverCard() { hoverCard.classList.remove('is-visible'); }
  function showHoverCardAt(target, html) {
    hoverCard.innerHTML = html;
    hoverCard.classList.add('is-visible');
    const r = target.getBoundingClientRect();
    const hw = hoverCard.offsetWidth, hh = hoverCard.offsetHeight;
    let left = r.right + 10, top = r.top;
    if (left + hw > window.innerWidth - 8) left = r.left - hw - 10;
    if (top + hh > window.innerHeight - 8) top = Math.max(8, window.innerHeight - hh - 8);
    hoverCard.style.left = Math.round(left) + 'px';
    hoverCard.style.top = Math.round(top) + 'px';
  }
  document.addEventListener('mouseover', function (e) {
    if (window.matchMedia('(hover: none)').matches) return;
    const t = e.target.closest ? e.target.closest('[data-bh-hover-card]') : null;
    clearTimeout(_hcTimer);
    if (!t) { _hcTarget = null; hideHoverCard(); return; }
    /* Convivencia con el tooltip: si el hover cae en un elemento con su
       propio data-bh-tip (ej. el badge del chat), gana el tooltip — sin esto
       el pill y el card se solapan (hallazgo de auditoría). */
    if (e.target.closest('[data-bh-tip]')) { _hcTarget = null; hideHoverCard(); return; }
    if (t === _hcTarget) return;
    _hcTarget = t;
    _hcTimer = setTimeout(async function () {
      try {
        const counts = (window.__BH && window.__BH.lastBadgeCounts) || {};
        if (!counts.chat_unread_total) return;
        const { data } = await window.supabaseClient.from('zernio_conversations')
          .select('contact_name, platform, last_message_preview, unread_count, last_message_at')
          .gt('unread_count', 0)
          .order('last_message_at', { ascending: false })
          .limit(3);
        if (!data || !data.length || _hcTarget !== t) return;
        const rows = data.map(c =>
          '<div class="hc-row">' +
            '<div class="hc-name">' + esc(c.contact_name || c.platform || 'Contacto') + ' <span class="hc-unread">' + (c.unread_count || 1) + '</span></div>' +
            '<div class="hc-preview">' + esc((c.last_message_preview || '').slice(0, 64)) + '</div>' +
          '</div>').join('');
        showHoverCardAt(t, '<div class="hc-title"><i class="fas fa-comments"></i> Sin leer</div>' + rows + '<div class="hc-foot">Click para abrir el chat</div>');
      } catch (_) { /* silent */ }
    }, 350);
  }, true);
  document.addEventListener('mousedown', hideHoverCard);
  window.addEventListener('scroll', hideHoverCard, true);
  window.addEventListener('resize', hideHoverCard);

  /* #25: ítems de sistema solo para super_admin.
     28/12/2026: + tab-sitio-web — el CMS es solo-escritura para super_admin
     (RLS de site_content y app_settings exigen role='super_admin'); mostrarlo
     a brokers/agents los llevaba a fields editables que daban 403 al guardar. */
  function applyRoleVisibility() {
    const isAdmin = window.currentProfile && window.currentProfile.role === 'super_admin';
    ['tab-usuarios', 'tab-supervision', 'tab-sitio-web'].forEach(tab => {
      const item = document.querySelector('#sidebar .nav-item[data-tab="' + tab + '"]');
      if (item) item.style.display = isAdmin ? '' : 'none';
    });
  }

  /* #43: dirty check — solo los 5 forms críticos y solo con el modal abierto.
     El flag se limpia en submit (delegado) y al cerrar el modal (MO por class). */
  const DIRTY_FORMS = ['propertyForm', 'leadForm', 'visitForm', 'ownerForm', 'newTasacionForm'];
  document.addEventListener('input', function (e) {
    const f = e.target.closest && e.target.closest('form');
    if (f && DIRTY_FORMS.includes(f.id)) f.dataset.bhDirty = '1';
  }, true);
  document.addEventListener('submit', function (e) {
    if (e.target && DIRTY_FORMS.includes(e.target.id)) { delete e.target.dataset.bhDirty; }
  }, true);
  const dirtyMO = new MutationObserver(function () {
    DIRTY_FORMS.forEach(id => {
      const f = document.getElementById(id);
      const modal = f && f.closest('.admin-modal');
      if (f && modal && !modal.classList.contains('is-open')) delete f.dataset.bhDirty;
    });
  });
  DIRTY_FORMS.forEach(id => {
    const f = document.getElementById(id);
    const modal = f && f.closest('.admin-modal');
    if (modal) dirtyMO.observe(modal, { attributes: true, attributeFilter: ['class'] });
  });
  function pendingDirtyForm() {
    return DIRTY_FORMS.some(id => {
      const f = document.getElementById(id);
      const modal = f && f.closest('.admin-modal');
      return !!(f && f.dataset.bhDirty === '1' && modal && modal.classList.contains('is-open'));
    });
  }

  /* #44: prefetch de la caché de búsqueda al primer hover del sidebar
     (throttle 30s). Los loaders RENDERIZAN al llamarse — no son prefetchables
     sin pisar el tab visible; lo que se precarga es la caché compartida
     (8 entidades) que acelera el primer Ctrl+K y los mapas de búsqueda. */
  let _prefetchAt = 0;
  document.addEventListener('mouseover', function (e) {
    if ((Date.now() - _prefetchAt) < 30000) return;
    if (!e.target.closest || !e.target.closest('#sidebar')) return;
    if (typeof getSearchCache === 'function') { _prefetchAt = Date.now(); getSearchCache().catch(() => {}); }
  }, true);

  /* ------------------------------------------------
     20. SIDEBAR F5 — estética & pulido (cierre del plan)
     (#31 bounce, #32 skeleton, #33 compacto, #34 acento, #35 separadores,
      #37 scroll, #38 activo, #39 stagger móvil, #40 ripple, #42 sub-nav,
      #46 breadcrumb, #49 borde)
     ------------------------------------------------ */
  /* #32: skeleton de badges hasta la primera respuesta de la RPC —
     en vez de un "0" falso mientras llega el dato real. */
  const SKELETON_BADGES = ['sideBadgeProps', 'sideBadgeLeads', 'sideBadgeVisits', 'sideBadgeTasaciones', 'sideBadgeChatRedes'];
  function setBadgesSkeleton() {
    /* Solo el primer boot: en re-logins los badges ya tienen valores reales y
        el '···' sería un flash innecesario. */
    if (window.__bhBadgesPainted) return;
    SKELETON_BADGES.forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.classList.add('is-skeleton'); el.textContent = '···'; }
    });
  }

  /* #16: quick-stats al hover del ítem (tooltip premium, solo expandido —
     en colapsado el label del módulo es la info). #24: badge del dashboard. */
  const NAV_STAT_TIPS = {
    'tab-propiedades': function (c) { return (c.properties || 0) + ' publicadas' + (c.properties_stale ? ' · ' + c.properties_stale + ' estancadas' : ''); },
    'tab-leads': function (c) { return (c.leads || 0) + ' activos' + (c.leads_new_24h ? ' · +' + c.leads_new_24h + ' hoy' : ''); },
    'tab-agenda': function (c) { return (c.visits || 0) + ' citas' + (c.tasks_overdue_total ? ' · ' + c.tasks_overdue_total + ' vencidas' : ''); },
    'tab-tasaciones': function (c) { return (c.tasaciones || 0) + ' tasaciones'; }
  };
  function refreshNavStatTips() {
    const c = (window.__BH && window.__BH.lastBadgeCounts) || null;
    if (!c || document.getElementById('sidebar').classList.contains('is-collapsed')) return;
    Object.keys(NAV_STAT_TIPS).forEach(function (tab) {
      const item = document.querySelector('#sidebar .nav-item[data-tab="' + tab + '"]');
      if (item) item.dataset.bhTip = NAV_STAT_TIPS[tab](c);
    });
  }
  /* #24: el badge de Dashboard se inyecta (no existe en el HTML estático). */
  (function ensureDashBadge() {
    const item = document.querySelector('#sidebar .nav-item[data-tab="tab-dashboard"]');
    if (!item || document.getElementById('sideBadgeDash')) return;
    const b = document.createElement('span');
    b.className = 'nav-badge';
    b.id = 'sideBadgeDash';
    b.style.display = 'none';
    item.appendChild(b);
  })();

  /* #33: modo compacto — ítems de altura reducida, todo visible sin scroll. */
  const DENSE_KEY = 'bh_sidebar_dense';
  function isDense() { try { return localStorage.getItem(DENSE_KEY) === '1'; } catch (_) { return false; } }
  function applyDense(on) {
    document.body.classList.toggle('sidebar-dense', !!on);
    try { localStorage.setItem(DENSE_KEY, on ? '1' : '0'); } catch (_) {}
  }

  /* #34: acento del menú (solo el sidebar — la identidad del sistema queda teal). */
  const ACCENT_KEY = 'bh_accent';
  const ACCENTS = ['teal', 'violeta', 'ambar'];
  function getAccent() { try { return localStorage.getItem(ACCENT_KEY) || 'teal'; } catch (_) { return 'teal'; } }
  function applyAccent(name) {
    document.body.dataset.accent = ACCENTS.includes(name) ? name : 'teal';
    try { localStorage.setItem(ACCENT_KEY, document.body.dataset.accent); } catch (_) {}
  }
  function cycleAccent() {
    const next = ACCENTS[(ACCENTS.indexOf(getAccent()) + 1) % ACCENTS.length];
    applyAccent(next);
    showToast('Acento del menú: ' + next, 'info', 1800);
  }

  /* #37: barra de progreso de scroll del menú (visible solo si desborda). */
  (function initMenuScrollbar() {
    const sbMenu = document.querySelector('#sidebar .sidebar-menu');
    if (!sbMenu) return;
    const sbar = document.createElement('div');
    sbar.className = 'sidebar-menu-scroll';
    sbMenu.appendChild(sbar);
    sbMenu.addEventListener('scroll', function () {
      const max = sbMenu.scrollHeight - sbMenu.clientHeight;
      sbar.style.width = (max > 8 ? Math.min(100, (sbMenu.scrollTop / max) * 100) : 0) + '%';
    });
  })();

  /* #40: ripple suave al click. */
  function navRipple(item, e) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const r = document.createElement('span');
    r.className = 'nav-ripple';
    const rect = item.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 1.2;
    r.style.width = r.style.height = size + 'px';
    r.style.left = ((e.clientX || (rect.left + rect.width / 2)) - rect.left - size / 2) + 'px';
    r.style.top = ((e.clientY || (rect.top + rect.height / 2)) - rect.top - size / 2) + 'px';
    item.appendChild(r);
    setTimeout(function () { if (r.parentNode) r.remove(); }, 480);
  }

  /* #42: sub-navegación expandible — Chat Redes por canal. */
  const CHAT_SUBS = [
    { label: 'Todas', icon: 'fas fa-inbox', platform: 'all' },
    { label: 'Instagram', icon: 'fab fa-instagram', platform: 'instagram' },
    { label: 'Facebook', icon: 'fab fa-facebook', platform: 'facebook' },
    { label: 'WhatsApp', icon: 'fab fa-whatsapp', platform: 'whatsapp' }
  ];
  function injectSubNav() {
    const item = document.querySelector('#sidebar .nav-item[data-tab="tab-chat-redes"]');
    if (!item || item.querySelector('.nav-sub-toggle')) return;
    const tog = document.createElement('span');
    tog.className = 'nav-sub-toggle';
    tog.dataset.bhTip = 'Canales';
    tog.setAttribute('role', 'button');
    tog.setAttribute('aria-label', 'Ver canales de chat');
    tog.tabIndex = 0; /* teclado: Tab la enfoca, Enter/Espacio la opera */
    tog.innerHTML = '<i class="fas fa-chevron-down"></i>';
    item.appendChild(tog);
    /* Popover flotante a nivel body: el despliegue NO modifica el flujo del
       menú (bug reportado: la versión inline empujaba todos los ítems). */
    const pop = document.createElement('div');
    pop.id = 'navSubPopover';
    pop.className = 'nav-sub-popover';
    pop.setAttribute('role', 'menu');
    pop.innerHTML = CHAT_SUBS.map(function (s, i) {
      return '<div class="nav-sub-item" data-sub="' + i + '" role="menuitem"><i class="' + s.icon + '"></i>' + esc(s.label) + '</div>';
    }).join('');
    document.body.appendChild(pop);
  }

  function toggleSubPopover(fromToggle) {
    const pop = document.getElementById('navSubPopover');
    const tog = document.querySelector('#sidebar .nav-sub-toggle');
    if (!pop) return;
    if (pop.classList.contains('is-visible')) { hideSubPopover(); return; }
    hideHoverCard();
    hideNavCtx();
    hideBhTip(); /* el tooltip de la flechita no queda latente encima */
    pop.classList.add('is-visible');
    const r = fromToggle.getBoundingClientRect();
    const sbr = document.getElementById('sidebar').getBoundingClientRect();
    const pw = pop.offsetWidth || 190, ph = pop.offsetHeight || 150;
    /* Anclado bajo el item, pegado al borde derecho del sidebar (mismo
       ancho visual que el menú contextual). */
    let top = r.bottom + 6;
    let left = sbr.right - pw - 10;
    if (top + ph > window.innerHeight - 8) top = Math.max(8, sbr.top + 60);
    pop.style.top = Math.round(top) + 'px';
    pop.style.left = Math.round(left) + 'px';
    if (tog) tog.classList.add('is-open');
  }
  function hideSubPopover() {
    const pop = document.getElementById('navSubPopover');
    const tog = document.querySelector('#sidebar .nav-sub-toggle');
    if (pop) pop.classList.remove('is-visible');
    if (tog) tog.classList.remove('is-open');
  }

  /* #46: breadcrumb contextual en el título del topbar (módulo › entidad). */
  function setTopbarContext(label) {
    const t = document.getElementById('moduleTitle');
    if (!t) return;
    let ctx = document.getElementById('topbarContext');
    if (!label) { if (ctx) ctx.remove(); return; }
    if (!ctx) {
      ctx = document.createElement('span');
      ctx.id = 'topbarContext';
      ctx.className = 'topbar-context';
      t.appendChild(ctx);
    }
    ctx.textContent = '› ' + label;
  }

  /* #49: handle en el borde del sidebar (estilo VSCode) — doble affordance. */
  (function initSidebarEdge() {
    const sb = document.getElementById('sidebar');
    if (!sb) return;
    const edge = document.createElement('div');
    edge.className = 'sidebar-edge';
    edge.dataset.bhTip = 'Contraer / expandir menú';
    edge.setAttribute('aria-hidden', 'true');
    edge.addEventListener('click', function () {
      const btn = document.getElementById('sidebarCollapseToggle');
      if (btn) btn.click();
    });
    sb.appendChild(edge);
  })();

  /* Auto-compactado (pedido del empleador: el menú completo se ve SIN scroll):
     si a ritmo normal el menú desborda la ventana, se aplica sidebar-autofit
     (filas 30px). Se miden AMBOS estados cada vez — si la decisión dependiera
     solo del estado actual, la clase oscilaría al aplicar/quitar. El manual
     (context menu → "menú compacto") manda: con dense activo no se mete. */
  function autoFitSidebar() {
    const menu = document.querySelector('#sidebar .sidebar-menu');
    if (!menu || !document.getElementById('appLayout').style.display || document.getElementById('appLayout').style.display === 'none') return;
    if (document.body.classList.contains('sidebar-dense')) { document.body.classList.remove('sidebar-autofit'); return; }
    document.body.classList.remove('sidebar-autofit');
    const overflowNormal = menu.scrollHeight > menu.clientHeight + 2;
    if (overflowNormal) document.body.classList.add('sidebar-autofit');
  }
  let _autofitTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(_autofitTimer);
    _autofitTimer = setTimeout(autoFitSidebar, 150);
  });

  function showApp() {
    const loginScreen = $('#loginScreen');
    const appLayout = $('#appLayout');
    const wasHidden = !appLayout || appLayout.style.display === 'none' || appLayout.style.display === '';
    if (loginScreen) loginScreen.classList.add('is-hidden');
    if (appLayout) appLayout.style.display = 'flex';
    hidePreloader();
    updateUserInfo();
    /* F3: acciones rápidas + orden del menú (favoritos, rol). */
    injectPlusButtons();
    applyMenuOrder();
    refreshNewTags();
    injectBadgeTips();
    /* F4: sección "Hoy" (después del Dashboard), roles, build, hover card. */
    const menuEl = document.querySelector('#sidebar .sidebar-menu');
    const dashEl = document.querySelector('#sidebar .nav-item[data-tab="tab-dashboard"]');
    if (menuEl && dashEl && !document.getElementById('sidebarToday')) {
      menuEl.insertBefore(stWrap, dashEl.nextSibling);
    }
    applyRoleVisibility();
    paintSidebarBuild();
    const chatItem = document.querySelector('#sidebar .nav-item[data-tab="tab-chat-redes"]');
    if (chatItem && !chatItem.dataset.bhHoverCard) chatItem.dataset.bhHoverCard = 'chat';
    let todayOpen = false;
    try { todayOpen = localStorage.getItem('bh_today_open') === '1'; } catch (_) {}
    setTodayOpen(todayOpen);
    /* F5: preferencias (compacto, acento), sub-nav y skeleton de badges. */
    applyDense(isDense());
    applyAccent(getAccent());
    injectSubNav();
    setBadgesSkeleton();
    /* Auto-fit: tras renderizar todo (widget, reorden, badges), medir si
       el menú desborda y compactar si hace falta. Doble pasada: los datos
       del "Hoy" llegan async y cambian la altura. */
    setTimeout(autoFitSidebar, 500);
    setTimeout(autoFitSidebar, 1800);
    /* Canal core del realtime en el boot (antes solo existía al abrir Chat
       Redes). Blindado: si falla, el boot sigue. */
    try { setupCoreRealtime(); } catch (rtErr) { logError('Realtime boot error:', rtErr); window.__bhRtBootError = rtErr; }
    /* mlCheckStatus DESPUÉS de los badges: su updatePortalsBadge lee el cache
       de la RPC (ml_last_event_at) — antes corría en paralelo y leía vacío. */
    updateSidebarBadges().then(() => { mlCheckStatus().catch(() => {}); }).catch(badgeErr => logError('Badge boot error:', badgeErr));
    requestNotificationPermission();
    initVisitReminders();
    if (wasHidden) {
      /* Deep-link #tab-*[/subview] al recargar; sin hash, restaurar el último
         módulo usado (#26). Tabs de sistema requieren super_admin. */
      const h = (location.hash || '').replace(/^#/, '');
      const parts = h.split('/');
      const hEl = document.getElementById(parts[0]);
      let target = (/^tab-[a-z-]+$/.test(parts[0]) && hEl && hEl.classList.contains('tab-module')) ? parts[0] : '';
      let sub = (parts[1] && /^[a-z-]+$/.test(parts[1])) ? parts[1] : '';
      if (!target) {
        try { target = localStorage.getItem('bh_last_tab') || ''; } catch (_) { target = ''; }
        const tEl = target ? document.getElementById(target) : null;
        if (!(/^tab-[a-z-]+$/.test(target) && tEl && tEl.classList.contains('tab-module'))) target = 'tab-dashboard';
        sub = '';
      }
      if ((target === 'tab-usuarios' || target === 'tab-supervision' || target === 'tab-sitio-web') && currentProfile?.role !== 'super_admin') { target = 'tab-dashboard'; sub = ''; }
      navigateTo(target, sub ? { subview: sub } : undefined);
    }
  }

  function hidePreloader() {
    document.body.classList.remove('is-loading');
    const preloader = $('#preloader');
    if (preloader) preloader.classList.add('is-hidden');
    // Debug: add marker to page
    document.body.dataset.bhPreloaderHidden = 'true';
  }

  function updateUserInfo() {
    const nameEl = $('#sidebarUserName');
    const roleEl = $('#sidebarUserRole');
    const avatarEl = $('#sidebarUserAvatar');
    if (nameEl) nameEl.textContent = currentProfile?.full_name || currentUser?.email || 'Admin';
    if (roleEl) {
      const roleLabels = { super_admin: 'Super Admin', broker: 'Broker', agente: 'Agente' };
      roleEl.textContent = roleLabels[currentProfile?.role] || currentProfile?.role || 'Administrador';
    }
    if (avatarEl) avatarEl.textContent = (currentProfile?.full_name || currentUser?.email || 'A')[0].toUpperCase();
  }

  /* Login form */
  $('#loginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#loginEmail')?.value?.trim();
    const password = $('#loginPassword')?.value;
    const errorEl = $('#loginError');
    const btn = $('#btnLoginSubmit');

    if (!email || !password) return;
    if (errorEl) { errorEl.style.display = 'none'; errorEl.textContent = ''; }
    if (btn) btn.disabled = true;

    try {
      const { error } = await window.supabaseClient.auth.signInWithPassword({ email, password });
      if (error) throw error;
      /* HIBP en login (mitiga la falta del toggle Leaked Password Protection
         del dashboard): advertir fuerte y exigir cambio inmediato. */
      const pwned = await checkPasswordPwned(password);
      if (pwned.pwned) {
        showToast(`⚠️ Tu contraseña apareció en ${pwned.count.toLocaleString('es-AR')} filtraciones de datos. Cambiala AHORA desde Configuración → sección Sesión.`, 'error', 12000);
      }
    } catch (err) {
      if (errorEl) { errorEl.textContent = err.message || 'Credenciales incorrectas'; errorEl.style.display = 'block'; }
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  /* Logout */
  $('#logoutBtn')?.addEventListener('click', async () => {
    try {
      await window.supabaseClient.auth.signOut();
    } catch (err) {
      logError('Logout error:', err);
      showToast('No se pudo cerrar sesión, intentá de nuevo', 'error');
    }
  });

  /* ---- Sidebar: modo colapsado (solo desktop) ----
     Contrae el menú a una franja de íconos con tooltips y persiste en localStorage.
     En móvil (≤900px) el sidebar es un drawer off-canvas: el botón se oculta por
     CSS y el estado colapsado nunca se aplica para no romper el menú. */
  const SB_COLLAPSE_KEY = 'bh_sidebar_collapsed';
  function applySidebarCollapsed(collapsed, save = true) {
    const sb = $('#sidebar');
    if (!sb) return;
    const isDesktop = window.innerWidth > 900;
    const effective = isDesktop ? !!collapsed : false;
    sb.classList.toggle('is-collapsed', effective);
    const btn = $('#sidebarCollapseToggle');
    if (btn) {
      const icon = btn.querySelector('i');
      if (icon) icon.className = effective ? 'fas fa-angles-right' : 'fas fa-angles-left';
      btn.dataset.bhTip = effective ? 'Expandir menú' : 'Contraer menú';
      btn.setAttribute('aria-label', effective ? 'Expandir menú' : 'Contraer menú');
    }
    /* Tooltip premium (#45) con el nombre del módulo cuando está colapsado. */
    sb.querySelectorAll('.nav-item').forEach(item => {
      const label = item.querySelector('.nav-item-left span');
      if (!label) return;
      if (effective) item.dataset.bhTip = label.textContent.trim();
      else { delete item.dataset.bhTip; item.removeAttribute('title'); }
    });
    /* Al expandir, ocultar el tooltip que quedó visible del modo colapsado
       y restaurar los quick-stats (#16) que el colapso pisó con el label. */
    if (!effective) {
      const tipEl = document.getElementById('bhTooltip');
      if (tipEl) tipEl.classList.remove('is-visible');
      refreshNavStatTips();
    }
    if (save && isDesktop) { try { localStorage.setItem(SB_COLLAPSE_KEY, collapsed ? '1' : '0'); } catch (_) {} }
  }
  $('#sidebarCollapseToggle')?.addEventListener('click', () => {
    const sb = $('#sidebar');
    applySidebarCollapsed(!(sb && sb.classList.contains('is-collapsed')));
  });
  let _sbWasDesktop = window.innerWidth > 900;
  window.addEventListener('resize', () => {
    const isDesktop = window.innerWidth > 900;
    if (isDesktop !== _sbWasDesktop) {
      _sbWasDesktop = isDesktop;
      let stored = false;
      try { stored = localStorage.getItem(SB_COLLAPSE_KEY) === '1'; } catch (_) {}
      applySidebarCollapsed(isDesktop ? stored : false, false);
    }
  });
  /* Estado persistido al arrancar. */
  try { if (localStorage.getItem(SB_COLLAPSE_KEY) === '1') applySidebarCollapsed(true, false); } catch (_) {}

  /* ---- #45 Tooltip premium global (data-bh-tip) ----
     Reemplaza el title nativo (feo y sin estilo). Flota a la derecha del target
     (ideal para el sidebar colapsado) y se voltea si no hay lugar. Base para los
     desgloses de badges (#3) y quick-stats (#16) de la Fase 3. */
  const bhTip = document.createElement('div');
  bhTip.id = 'bhTooltip';
  bhTip.setAttribute('role', 'tooltip');
  document.body.appendChild(bhTip);
  let _bhTipTarget = null;
  function showBhTip(target) {
    const text = target.dataset.bhTip || '';
    if (!text) { hideBhTip(); return; }
    bhTip.textContent = text;
    bhTip.classList.add('is-visible');
    const r = target.getBoundingClientRect();
    const tw = bhTip.offsetWidth, th = bhTip.offsetHeight;
    let left = r.right + 10;
    let top = r.top + (r.height - th) / 2;
    if (left + tw > window.innerWidth - 8) left = r.left - tw - 10;
    if (top < 8) top = 8;
    if (top + th > window.innerHeight - 8) top = window.innerHeight - th - 8;
    bhTip.style.left = Math.round(left) + 'px';
    bhTip.style.top = Math.round(top) + 'px';
  }
  function hideBhTip() {
    /* Incondicional: el guard de null temprano que había acá se comía el
       hide — el mouseover nullea _bhTipTarget ANTES de llamar y el return
       temprano dejaba la clase is-visible puesta → el tooltip quedaba
       congelado sobre el último ítem (bug reportado por el empleador). */
    _bhTipTarget = null;
    bhTip.classList.remove('is-visible');
  }
  document.addEventListener('mouseover', function (e) {
    if (window.matchMedia('(hover: none)').matches) return; /* touch: sin tooltip */
    const t = (e.target && e.target.closest) ? e.target.closest('[data-bh-tip]') : null;
    if (t === _bhTipTarget) return;
    if (t) { _bhTipTarget = t; showBhTip(t); } else hideBhTip();
  }, true);
  /* El puntero deja la ventana: ningún mouseover va a llegar — ocultar igual. */
  document.documentElement.addEventListener('mouseleave', hideBhTip);
  document.addEventListener('mousedown', hideBhTip);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hideBhTip(); });
  window.addEventListener('scroll', hideBhTip, true);
  window.addEventListener('resize', hideBhTip);

  /* Aceptación de invitación: definir contraseña del usuario invitado */
  function openInvitePasswordModal(email) {
    const emailEl = $('#inviteSetupEmail');
    if (emailEl && email) emailEl.textContent = email;
    const errEl = $('#inviteSetupError');
    if (errEl) { errEl.style.display = 'none'; }
    $('#inviteSetupForm')?.reset();
    openModal('inviteSetupModal');
  }

  $('#inviteSetupForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const pwd = String(fd.get('password') || '');
    const pwd2 = String(fd.get('password2') || '');
    const errEl = $('#inviteSetupError');
    const btn = $('#inviteSetupBtn');
    const fail = (msg) => { if (errEl) { errEl.textContent = msg; errEl.style.display = 'block'; } };
    if (pwd.length < 6) return fail('La contraseña debe tener al menos 6 caracteres.');
    if (pwd !== pwd2) return fail('Las contraseñas no coinciden.');
    if (!btn || !window.supabaseClient) return;

    // HIBP check (fail-open)
    const pwned = await checkPasswordPwned(pwd);
    if (pwned.pwned) {
      return fail(`Esta contraseña apareció en ${pwned.count.toLocaleString('es-AR')} filtraciones de datos. Usa otra más segura.`);
    }

    btn.disabled = true;
    try {
      const { error } = await window.supabaseClient.auth.updateUser({ password: pwd });
      if (error) throw error;
      closeModal('inviteSetupModal');
      showToast('Contraseña definida. ¡Bienvenido al panel!', 'success');
    } catch (err) {
      fail(err.message || 'No se pudo definir la contraseña.');
    } finally {
      btn.disabled = false;
    }
  });

  /* ------------------------------------------------
     3. NAVIGATION
     ------------------------------------------------ */
  /* #47 Delegación de eventos: UN listener para todo el menú. Los ítems que se
     agreguen después (favoritos, recientes) navegan sin re-bind, y desaparece
     el doble-bind histórico (se bindeaba dos veces el mismo ítem). */
  document.addEventListener('click', function (e) {
    /* #9: el + dispara el alta, no la navegación. */
    const plus = e.target.closest('.nav-plus');
    if (plus) {
      e.preventDefault();
      e.stopPropagation();
      if (plus.dataset.plusAction) triggerQuickAction(plus.dataset.plusAction);
      return;
    }
    /* #42: popover de canales (flotante — el menú NUNCA cambia de tamaño). */
    const subTog = e.target.closest('.nav-sub-toggle');
    if (subTog) {
      e.stopPropagation();
      toggleSubPopover(subTog);
      return;
    }
    const subItem = e.target.closest('.nav-sub-item');
    if (subItem) {
      e.stopPropagation();
      hideSubPopover();
      navigateTo('tab-chat-redes');
      const conf = CHAT_SUBS[parseInt(subItem.dataset.sub, 10)];
      if (conf) setTimeout(function () {
        const chip = document.querySelector('.filter-chip[data-platform="' + conf.platform + '"]');
        if (chip) chip.click();
      }, 450);
      return;
    }
    const item = e.target.closest('#sidebar .nav-item[data-tab]');
    if (!item || !item.dataset.tab) return;
    navRipple(item, e); /* #40 */
    navigateTo(item.dataset.tab);
  });

  /* ─── Delegación genérica de data-action (reemplaza los 39 onclick inline
     que violaban la CSP — auditoría 2026-10-20). Un único listener rutea
     TODOS los botones con data-action a window.adminApp[data-action](id, id2).
     Los módulos registran sus funciones en window.adminApp como siempre. ─── */
  document.addEventListener('click', function (e) {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    /* El sidebar tiene su propio delegation — no capturar sus data-tab */
    if (btn.closest('#sidebar')) return;
    e.stopPropagation();
    const fn = window.adminApp && window.adminApp[btn.dataset.action];
    if (typeof fn === 'function') fn(btn.dataset.id, btn.dataset.id2);
  });

  /* Delegación del chat: limpiar preview de attachment (ex-onclick inline). */
  document.addEventListener('click', function (e) {
    const btn = e.target.closest('[data-action="clearAttachment"]');
    if (!btn) return;
    e.stopPropagation();
    const preview = document.getElementById('chatAttachPreview');
    if (preview) preview.style.display = 'none';
    const input = document.getElementById('chatAttachmentInput');
    if (input) input.value = '';
    if (preview) { delete preview.dataset.type; delete preview.dataset.url; delete preview.dataset.name; }
  });

  /* #28: despacho de sub-vistas — busca en __BH (módulos que cargan después de
     admin-app.js) o en BH_CRM (admin-crm.js carga ANTES, ahí __BH no existe). */
  function dispatchSubView(section, subview) {
    let fn = null;
    if (window.__BH && typeof window.__BH.handleSubView === 'function') fn = window.__BH.handleSubView;
    else if (window.BH_CRM && typeof window.BH_CRM.handleSubView === 'function') fn = window.BH_CRM.handleSubView;
    if (fn) fn(section, subview);
  }

  function navigateTo(section, opts) {
    /* Alquileres vive embebido en la <section id="tab-alquileres"> (iframe
       same-origin → alquileres.html): es un tab normal del panel, con el
       sidebar visible. La carga del iframe es LAZY (más abajo) y conserva
       su estado entre cambios de tab. */
    /* #43: form crítico con cambios en un modal abierto → confirmar antes.
       El modal sigue abierto aunque navegues; esto evita perder el hilo. */
    if ((!opts || !opts.force) && section !== currentSection && pendingDirtyForm()) {
      showConfirmDialog({
        title: 'Cambios sin guardar',
        message: 'Tenés un formulario abierto con cambios sin guardar (propiedad, lead, visita, propietario o tasación). Podés navegar igual — el formulario queda abierto — pero conviene guardar primero.',
        icon: 'fas fa-triangle-exclamation',
        confirmText: 'Navegar igual',
        cancelText: 'Quedarme'
      }).then(function (ok) {
        if (ok) navigateTo(section, Object.assign({}, opts, { force: true }));
      });
      return;
    }
    const prevSection = currentSection;
    currentSection = section;
    /* #46: el breadcrumb contextual es del módulo — al navegar se limpia. */
    if (window.__BH && typeof window.__BH.setContext === 'function' && prevSection !== section) window.__BH.setContext(null);
    const subview = (opts && opts.subview && /^[a-z-]+$/.test(String(opts.subview))) ? String(opts.subview) : '';
    /* #28/#41: pushState = entradas reales de historial → el back/forward del
       navegador salta entre módulos. El hash admite sub-vistas compartibles
       (ej: #tab-leads/owners). pushState no dispara hashchange → sin loops. */
    const targetHash = '#' + section + (subview ? '/' + subview : '');
    if (location.hash !== targetHash) {
      /* location.search se conserva: invite/magic links pueden venir en query. */
      history.pushState(null, '', location.pathname + location.search + targetHash);
    }
    /* #26: recordar el último módulo — al recargar se vuelve acá (sin hash). */
    try { localStorage.setItem('bh_last_tab', section); } catch (_) {}
    /* #14: recientes para el orden del menú. #30: tag NUEVO se ve una sola vez. */
    trackRecent(section);
    markNewSeen(section);

    /* Sidebar active + aria-current para lectores de pantalla */
    $$('.nav-item[data-tab]').forEach(el => {
      const active = el.dataset.tab === section;
      el.classList.toggle('is-active', active);
      if (active) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });

    /* Module title */
    const titles = {
      'tab-dashboard': 'Dashboard Principal',
      'tab-propiedades': 'Gestión de Propiedades',
      'tab-leads': 'CRM & Prospectos',
      'tab-agenda': 'Agenda',
      'tab-tasaciones': 'Tasaciones',
      'tab-alquileres': 'Administración de Alquileres',
      'tab-sitio-web': 'Editor del Sitio Web',
      'tab-contenido': 'Contenido & Redes',
      'tab-portales': 'Portales & APIs',
      'tab-chat-redes': 'Chat Redes Sociales',
      'tab-agentes': 'Brokers & Asesores',
      'tab-usuarios': 'Usuarios & Permisos',
      'tab-configuracion': 'Configuración General',
      'tab-ficha-html': 'Ficha HTML',
      'tab-supervision': 'Centro de Supervisión',
    };
    const titleEl = $('#moduleTitle');
    if (titleEl) titleEl.textContent = titles[section] || 'Panel';

    /* Show / hide sections */
    $$('.tab-module').forEach(v => v.classList.remove('is-active'));
    const target = $(`#${section}`);
    if (target) target.classList.add('is-active');

/* Load data */
    const loaders = {
      'tab-dashboard': loadDashboard,
      'tab-leads': loadCRM,
      'tab-chat-redes': loadChatRedes,
      /* módulos extraídos a assets/js/admin-*.js (modularización): registran su loader en window.__BH al cargar */
      'tab-propiedades': () => window.__BH.loadProperties?.(),
      'tab-agenda': () => window.__BH.loadAgenda?.(),
      'tab-tasaciones': () => window.__BH.loadTasaciones?.(),
      'tab-sitio-web': () => window.__BH.loadCMS?.(),
      'tab-contenido': () => window.__BH.loadContenido?.(),
      'tab-agentes': () => window.__BH.loadAgents?.(),
      'tab-usuarios': () => window.__BH.loadUsers?.(),
      'tab-portales': () => window.__BH.loadPortals?.(),
      'tab-ficha-html': () => window.__BH.loadFichaHtml?.(),
      'tab-supervision': () => window.__BH.loadSupervision?.(),
    };
    if (loaders[section]) loaders[section]();
    /* #28: sub-vista explícita (#tab-leads/owners) — el módulo decide qué hacer. */
    if (subview) dispatchSubView(section, subview);

    if (section === 'tab-tasaciones') {
      const editorView = $('#tasacionesEditorView');
      const listView = $('#tasacionesListView');
      const iframe = $('#tasacionesIframe');
      if (editorView) editorView.style.display = 'none';
      if (listView) listView.style.display = 'block';
      if (iframe) iframe.src = '';
    } else if (prevSection === 'tab-tasaciones') {
      const prevFrame = $('#tasacionesIframe');
      if (prevFrame) prevFrame.src = '';
    }

    /* Alquileres: carga LAZY del iframe — el src se setea sólo en el primer
       ingreso al tab (después conserva su estado entre cambios de tab). */
    if (section === 'tab-alquileres') {
      const alqFrame = document.getElementById('alqFrame');
      if (alqFrame && !alqFrame.getAttribute('src')) alqFrame.setAttribute('src', alqFrame.dataset.src);
    }

    /* Close mobile sidebar */
    $('#sidebar')?.classList.remove('is-open');
  }

  /* Auto-height del módulo Alquileres embebido: el documento del iframe
     reporta su altura real (ResizeObserver → postMessage) y el host la
     aplica — sin scroll interno, la página del admin crece y el sidebar
     queda siempre visible. Origen validado (same-origin) y clamp mínimo. */
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin) return;
    const data = e.data;
    if (!data || data.type !== 'bh-alq-height') return;
    const alqFrame = document.getElementById('alqFrame');
    if (!alqFrame || !e.source || e.source !== alqFrame.contentWindow) return;
    const h = Math.max(520, Number(data.h) || 0) + 12;
    if (h > 0) alqFrame.style.height = h + 'px';
  });

  /* Mobile menu toggle */
  $('#mobileMenuToggle')?.addEventListener('click', () => {
    $('#sidebar')?.classList.toggle('is-open');
  });

  /* ------------------------------------------------
     4. DASHBOARD
     ------------------------------------------------ */
  async function loadDashboard() {
    const client = await getAuthedClient();
    if (!client) return;
    renderDashAlquileres(); /* Bloque 2.E + 2.D: independiente — no depende de las demás queries */
    renderDashMiDia();      /* 28/11: cola accionable SOLO propia — fallo aislado del resto */
    renderDashCierreDia();  /* 28/11: 4 colas SOLO propias — fallo aislado del resto */
    try {
      const now = new Date();
      const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);
      const chartYear = _chartYear ?? now.getFullYear();
      const chartYearStart = new Date(chartYear, 0, 1).toISOString();
      const chartYearEnd = new Date(chartYear + 1, 0, 1).toISOString();
      /* OJO con .limit() acá: estas filas alimentan los KPIs (volumen de cartera
         = SUM(price_usd) de TODAS las props) y los widgets (renderDashLeads,
         renderZoneProgress). Un tope trunca en silencio los KPI y la lista.
         La optimización es el select explícito de columnas, no el recorte.
         ⚠️ Leads: NO filtrar por año. El KPI "Leads en proceso" y la lista de
         leads calientes deben reflejar la cartera REAL activa (no cerrados),
         sin importar cuándo entraron. Filtrar por created_at >= inicio de año
         hacía caer el KPI a 0 al cambiar de año (bug real 2027-01-01: 56 leads
         activos en producción mostrados como 0). El chart sí es por año, pero
         usa su propia query (chartLeadsRes). */
      const [propsRes, leadsRes, visitsRes, agentsRes, salesRes, chartLeadsRes] = await Promise.all([
        client.from('properties').select('price_usd, price_currency, zone, status, is_published, created_at, updated_at, agent_id').is('deleted_at', null),
        client.from('leads').select('id, stage, created_at, full_name, budget_usd, assigned_to').is('deleted_at', null),
        client.from('visits').select('id, visit_date, status, client_name, properties(id, title)').is('deleted_at', null).gte('visit_date', todayStart.toISOString()).order('visit_date', { ascending: true }).limit(8),
        client.from('agents').select('id, full_name, matricula').eq('status', 'activo').is('deleted_at', null),
        client.from('leads').select('assigned_to, estimated_value').eq('stage', 'cerrado_ganado').is('deleted_at', null).gte('updated_at', chartYearStart).lt('updated_at', chartYearEnd),
        client.from('leads').select('id, created_at').is('deleted_at', null).gte('created_at', chartYearStart).lt('created_at', chartYearEnd),
      ]);
      const firstError = [propsRes, leadsRes, visitsRes, agentsRes, salesRes, chartLeadsRes].find(r => r.error);
      if (firstError) throw firstError.error;

      const props = propsRes.data || [];
      const leads = leadsRes.data || [];
      const visits = visitsRes.data || [];
      const agents = agentsRes.data || [];
      const chartLeads = chartLeadsRes.data || [];

      /* KPIs: solo en cartera activa (venta/alquiler publicados, no vendidos ni pausados) */
      const activos = props.filter(p => p.is_published && ['venta', 'alquiler'].includes(p.status));
      const propsVenta = activos.filter(p => p.status === 'venta');
      const propsAlquiler = activos.filter(p => p.status === 'alquiler');
      /* Ambas columnas suman price_usd → los KPIs se muestran en USD (no mezclar monedas) */
      const volumenVenta = propsVenta.reduce((sum, p) => sum + (p.price_usd || 0), 0);
      const volumenAlquiler = propsAlquiler.reduce((sum, p) => sum + (p.price_usd || 0), 0);
      const activeProps = activos.length;
      const activeLeads = leads.filter(l => !['cerrado_ganado', 'cerrado_perdido'].includes(l.stage)).length;
      const upcomingVisits = visits.filter(v => v.status === 'pendiente' || v.status === 'confirmada').length;

      setKPI('kpiVolumenVenta', formatPrice(volumenVenta, 'USD'));
      setKPI('kpiVolumenAlquiler', formatPrice(volumenAlquiler, 'USD'));
      setKPI('kpiActivas', activeProps);
      setKPI('kpiLeads', activeLeads);
      setKPI('kpiVisitas', upcomingVisits);
      setKPI('kpiBrokers', agents.length);

      /* Zone progress */
      renderZoneProgress(props);
      renderConsultasVentasChart(props, chartLeads);

      /* Dashboard widgets */
      const salesByAgent = {};
      (salesRes.data || []).forEach(s => {
        if (s.assigned_to) salesByAgent[s.assigned_to] = (salesByAgent[s.assigned_to] || 0) + Number(s.estimated_value || 0);
      });
      (agents || []).forEach(a => { a.sales_ytd = salesByAgent[a.id] || 0; });
      renderDashVisits(visits);
      renderDashLeads(leads);
      renderDashBrokers(agents);
      renderDashStaleProps();
      renderDashLostReasons();
      renderDashRecommendations();
      renderDashConversion();
      const stamp = $('#dashLastUpdated');
      if (stamp) stamp.textContent = 'Actualizado ' + new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
      const refreshBtn = $('#dashRefreshBtn');
      if (refreshBtn && !refreshBtn.dataset.bound) {
        refreshBtn.dataset.bound = '1';
        refreshBtn.addEventListener('click', () => loadDashboard());
      }
      const prevY = $('#chartPrevYear'), nextY = $('#chartNextYear');
      if (prevY && !prevY.dataset.bound) {
        prevY.dataset.bound = '1';
        prevY.addEventListener('click', () => { _chartYear = (_chartYear ?? new Date().getFullYear()) - 1; loadDashboard(); });
      }
      if (nextY && !nextY.dataset.bound) {
        nextY.dataset.bound = '1';
        nextY.addEventListener('click', () => {
          const y = (_chartYear ?? new Date().getFullYear()) + 1;
          if (y > new Date().getFullYear()) return;
          _chartYear = y;
          loadDashboard();
        });
      }
    } catch (err) {
      logError('Dashboard error:', err);
      showToast('Error al cargar el Dashboard: ' + err.message, 'error');
    }
  }

  /* ------------------------------------------------
     Bloque 2.E + 2.D: tarjeta "Administración de Alquileres".
     Los KPIs los calcula el MÓDULO con su propia lógica de negocio
     (alquileres-app.js → S.kpis) y los expone la RPC
     alquileres_dashboard_kpis() (fila no vacía más reciente).
     Sin duplicar lógica de cobranzas acá: solo lectura.
     ------------------------------------------------ */
  async function renderDashAlquileres() {
    const body = $('#alqDashBody');
    if (!body) return;
    const client = await getAuthedClient();
    if (!client) return;
    try {
      const { data, error } = await client.rpc('alquileres_dashboard_kpis');
      if (error) throw error;
      const k = data && data.kpis;
      if (!k || !Array.isArray(k.vencimientos)) {
        body.innerHTML = '<p style="color:var(--text-dim); font-size:12px; padding:8px 0;">Sin datos todavía — abrí el módulo Alquileres y cargá una propiedad: los KPIs aparecen al sincronizar.</p>';
        const per = $('#alqDashPeriodo');
        if (per) per.textContent = 'Resumen del mes en curso del módulo.';
        return;
      }
      const ars = v => '$ ' + (Math.round((+v || 0) * 100) / 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const MES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
      const per = $('#alqDashPeriodo');
      if (per) per.textContent = `${MES[k.m] || ''} ${k.y} · ${k.props} propiedades${data.updated_at ? ' — actualizado ' + new Date(data.updated_at).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : ''}`;
      const vencHtml = k.vencimientos.length ? `
        <div style="margin-top:14px;">
          <div style="font-size:11px; font-weight:700; color:var(--text-dim); text-transform:uppercase; letter-spacing:.04em; margin-bottom:6px;">Vencimientos de contrato</div>
          ${k.vencimientos.map(v => {
            const cuando = v.d === 0 ? '<span style="color:#FFB800;">vence este mes</span>'
              : v.d < 0 ? `<span style="color:#ef4444;">vencido (${v.fin})</span>`
              : `vence en ${v.d} mes${v.d > 1 ? 'es' : ''} (${v.fin})`;
            return `<div style="display:flex; justify-content:space-between; gap:12px; padding:5px 0; border-bottom:1px solid rgba(255,255,255,.06); font-size:12.5px;">
              <span style="color:var(--text-main);">${esc(v.cod)} ${esc(v.dir)}</span><span>${cuando}</span>
            </div>`;
          }).join('')}
        </div>` : '';
      body.innerHTML = `
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:12px;">
          <div><div style="font-size:11px; font-weight:700; color:var(--text-dim); text-transform:uppercase; letter-spacing:.04em;">Órdenes del mes</div><div style="font-size:18px; font-weight:800; color:var(--text-main);">${ars(k.orden)}</div></div>
          <div><div style="font-size:11px; font-weight:700; color:var(--text-dim); text-transform:uppercase; letter-spacing:.04em;">Honorarios</div><div style="font-size:18px; font-weight:800; color:var(--accent);">${ars(k.hon)}</div></div>
          <div><div style="font-size:11px; font-weight:700; color:var(--text-dim); text-transform:uppercase; letter-spacing:.04em;">Neto a propietarios</div><div style="font-size:18px; font-weight:800; color:var(--text-main);">${ars(k.neto)}</div></div>
          <div><div style="font-size:11px; font-weight:700; color:var(--text-dim); text-transform:uppercase; letter-spacing:.04em;">Cobranza / Liquidación</div><div style="font-size:14px; font-weight:700; color:var(--text-main); margin-top:2px;">${k.cobrados}/${k.cobrables} cobradas<br>${k.liquidadas}/${k.cobrables} liquidadas</div></div>
        </div>${vencHtml}`;
    } catch (err) {
      logError('Alquileres KPIs:', err);
      body.innerHTML = '<p style="color:var(--text-dim); font-size:12px; padding:8px 0;">No se pudieron cargar los KPIs de administración.</p>';
    }
  }

  /* 28/11/2026 — "Mi día" en el Dashboard. No reimplementa las acciones:
     delega en el CRM (BH_CRM.mountMiDiaPanel) y su RPC con p_solo_propio=true. */
  async function renderDashMiDia() {
    const body = $('#dashMiDiaBody');
    if (!body) return;
    try {
      if (!window.BH_CRM || !window.BH_CRM.mountMiDiaPanel) {
        body.innerHTML = '<p style="color:var(--text-dim); font-size:12px;">Mi día no disponible en este momento.</p>';
        return;
      }
      await window.BH_CRM.mountMiDiaPanel(body, $('#dashMiDiaSub'));
    } catch (err) {
      logError('Dashboard Mi día:', err);
      body.innerHTML = '<p style="color:var(--text-dim); font-size:12px;">No se pudo cargar Mi día.</p>';
    }
  }

  /* 28/11/2026 — "Cierre de día" en el Dashboard: no reimplementa acciones,
     delega en el CRM (BH_CRM.mountCierreDiaPanel) y su RPC con p_solo_propio. */
  async function renderDashCierreDia() {
    const body = $('#dashCierreDiaBody');
    if (!body) return;
    try {
      if (!window.BH_CRM || !window.BH_CRM.mountCierreDiaPanel) {
        body.innerHTML = '<p style="color:var(--text-dim); font-size:12px;">Cierre de día no disponible en este momento.</p>';
        return;
      }
      await window.BH_CRM.mountCierreDiaPanel(body, $('#dashCierreDiaSub'));
    } catch (err) {
      logError('Dashboard Cierre de día:', err);
      body.innerHTML = '<p style="color:var(--text-dim); font-size:12px;">No se pudo cargar el cierre de día.</p>';
    }
  }

  function setKPI(id, value) {
    const el = $(`#${id}`);
    if (el) el.textContent = typeof value === 'number' ? value.toLocaleString('es-AR') : value;
    const card = el && el.closest('.kpi-card');
    if (card && !card.dataset.navBound) {
      card.dataset.navBound = '1';
      card.style.cursor = 'pointer';
      card.title = 'Ver detalle';
      card.addEventListener('click', () => {
        const navMap = { kpiVolumenVenta: 'tab-propiedades', kpiVolumenAlquiler: 'tab-propiedades', kpiActivas: 'tab-propiedades', kpiLeads: 'tab-leads', kpiVisitas: 'tab-agenda', kpiBrokers: 'tab-agentes' };
        const target = navMap[id];
        if (target) navigateTo(target);
      });
    }
  }

  let _chartYear = null;
  function renderConsultasVentasChart(props, leads) {
    const container = $('#consultasVentasChart');
    if (!container) return;
    const now = new Date();
    const year = _chartYear ?? now.getFullYear();

    const pill = $('#chartYearPill');
    if (pill) pill.innerHTML = '<i class="fas fa-calendar"></i> ' + year;

    const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const months = [];
    const lastMonth = year === now.getFullYear() ? now.getMonth() : 11;
    for (let m = 0; m <= lastMonth; m++) months.push(m);

    const inMonth = (iso, m) => {
      if (!iso) return false;
      const d = new Date(iso);
      return d.getFullYear() === year && d.getMonth() === m;
    };

    const consultas = months.map(m => leads.filter(l => inMonth(l.created_at, m)).length);
    const ventas = months.map(m => props.filter(p => ['vendido', 'alquilado'].includes(p.status) && inMonth(p.updated_at, m)).length);

    const max = Math.max(...consultas, ...ventas);
    if (!max) {
      container.innerHTML = `<p style="color:var(--text-dim); font-size:12px; text-align:center; padding:40px 20px;">Sin movimientos registrados en ${year} todavía.</p>`;
      return;
    }

    const legend = `
      <div class="chart-legend">
        <span><i style="background:var(--accent);"></i>Consultas</span>
        <span><i style="background:var(--success);"></i>Ventas</span>
      </div>`;

    const cols = months.map((m, i) => {
      const cH = Math.round((consultas[i] / max) * 100);
      const vH = Math.round((ventas[i] / max) * 100);
      return `
        <div class="chart-col">
          <div class="chart-bars-group">
            <div class="chart-bar-fill is-consultas" style="height:${cH}%;" title="${consultas[i]} ${consultas[i] === 1 ? 'consulta' : 'consultas'}"></div>
            <div class="chart-bar-fill is-ventas" style="height:${vH}%;" title="${ventas[i]} ${ventas[i] === 1 ? 'venta' : 'ventas'}"></div>
          </div>
          <span class="chart-label">${monthNames[m]}</span>
        </div>`;
    }).join('');

    container.innerHTML = legend + `<div class="chart-mock-bar-container">${cols}</div>`;
  }

  function renderZoneProgress(props) {
    const container = $('#zoneProgressContainer');
    if (!container) return;

    const zones = {};
    props.forEach(p => {
      const z = p.zone || 'Sin zona';
      zones[z] = (zones[z] || 0) + 1;
    });

    const entries = Object.entries(zones).sort((a, b) => b[1] - a[1]);
    if (!entries.length) {
      container.innerHTML = '<p style="color:var(--text-dim); font-size:12px; text-align:center; padding:20px;">Las zonas se actualizarán al cargar propiedades.</p>';
      return;
    }
    const totalZona = entries.reduce((sum, [, c]) => sum + c, 0);

    const max = Math.max(...entries.map(e => e[1]));
    container.innerHTML = entries.slice(0, 6).map(([zone, count]) => {
      const pct = Math.round((count / max) * 100);
      return `
        <div style="display:flex; align-items:center; gap:12px; padding:10px 0; border-bottom:1px solid var(--border-subtle);">
          <span style="color:var(--text-secondary); font-size:13px; min-width:120px;">${esc(zone)}</span>
          <div style="flex:1; height:6px; background:rgba(255,255,255,0.05); border-radius:99px; overflow:hidden;">
            <div style="height:100%; width:${pct}%; background:linear-gradient(90deg, var(--accent), var(--glow)); border-radius:99px;"></div>
          </div>
          <span style="color:var(--accent); font-size:13px; font-weight:600; min-width:60px; text-align:right;" title="${Math.round((count / totalZona) * 100)}% de la cartera">${count} <span style="color:var(--text-dim); font-weight:400; font-size:11px;">(${Math.round((count / totalZona) * 100)}%)</span></span>
        </div>`;
    }).join('');
  }

  function renderDashVisits(visits) {
    const el = $('#dashVisitsList');
    if (!el) return;
    const upcoming = visits.filter(v => v.status === 'pendiente' || v.status === 'confirmada').slice(0, 4);
    if (!upcoming.length) {
      el.innerHTML = '<p style="color:var(--text-dim); font-size:12px; padding:16px 0;">Sin visitas registradas</p>';
      return;
    }
    el.innerHTML = upcoming.map(v => `
      <div data-visit-id="${v.id}" style="display:flex; align-items:center; justify-content:space-between; padding:10px 0; border-bottom:1px solid var(--border-subtle); cursor:pointer;">
        <div style="min-width:0;">
          <div style="color:#fff; font-size:13px; font-weight:500;">${esc(v.client_name || 'Sin cliente')}</div>
          <div style="color:var(--text-dim); font-size:11px;">${v.visit_date ? new Date(v.visit_date).toLocaleString('es-AR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-'}${v.properties?.title ? ' · ' + esc(v.properties.title) : ''}</div>
        </div>
        <span class="nav-badge" style="background:${v.status === 'confirmada' ? 'rgba(0,200,120,0.15)' : 'rgba(255,184,0,0.15)'}; color:${v.status === 'confirmada' ? 'var(--success)' : 'var(--warning)'}; font-size:11px;">${esc(v.status || 'pendiente')}</span>
      </div>
    `).join('');
    el.querySelectorAll('[data-visit-id]').forEach(row => {
      row.addEventListener('click', () => window.adminApp && window.adminApp.editVisit(row.dataset.visitId));
    });
  }

  function renderDashLeads(leads) {
    const el = $('#dashLeadsList');
    if (!el) return;
    const hot = leads.filter(l => ['contactado', 'calificado', 'visita_agendada', 'visita_realizada', 'negociacion'].includes(l.stage)).slice(0, 4);
    if (!hot.length) {
      el.innerHTML = '<p style="color:var(--text-dim); font-size:12px; padding:16px 0;">Sin leads registrados</p>';
      return;
    }
    const stageColors = { contactado: '#3B82F6', calificado: '#3B82F6', visita_agendada: '#FFB800', visita_realizada: '#FFB800', negociacion: 'var(--accent)' };
    el.innerHTML = hot.map(l => `
      <div data-lead-id="${l.id}" style="display:flex; align-items:center; justify-content:space-between; padding:10px 0; border-bottom:1px solid var(--border-subtle); cursor:pointer;">
        <div>
          <div style="color:#fff; font-size:13px; font-weight:500;">${esc(l.full_name || 'Sin nombre')}</div>
          <div style="color:var(--text-dim); font-size:11px;">${l.budget_usd ? 'USD ' + l.budget_usd.toLocaleString('es-AR') : 'Sin presupuesto'}</div>
        </div>
        <span class="nav-badge" style="background:${stageColors[l.stage] || 'rgba(255,255,255,0.1)'}; color:#fff; font-size:11px;">${esc(l.stage || 'nuevo')}</span>
      </div>
    `).join('');
    el.querySelectorAll('[data-lead-id]').forEach(row => {
      row.addEventListener('click', () => {
        if (window.BH_CRM && window.BH_CRM.open) { window.BH_CRM.open(row.dataset.leadId); }
      });
    });
  }

  function renderDashBrokers(agents) {
    const el = $('#dashBrokersList');
    if (!el) return;
    const sorted = [...agents].sort((a, b) => (b.sales_ytd || 0) - (a.sales_ytd || 0)).slice(0, 4);
    if (!sorted.length) {
      el.innerHTML = '<p style="color:var(--text-dim); font-size:12px; padding:16px 0;">Sin brokers registrados</p>';
      return;
    }
    el.innerHTML = sorted.map((a, i) => `
      <div style="display:flex; align-items:center; gap:10px; padding:10px 0; border-bottom:1px solid var(--border-subtle);">
        <div style="width:28px; height:28px; border-radius:50%; background:var(--surface-2); display:flex; align-items:center; justify-content:center; color:var(--accent); font-size:11px; font-weight:700;">${i + 1}</div>
        <div style="flex:1;">
          <div style="color:#fff; font-size:13px; font-weight:500;">${esc(a.full_name || 'Sin nombre')}</div>
          <div style="color:var(--text-dim); font-size:11px;">${esc(a.matricula || 'S/M')}</div>
        </div>
        <span style="color:var(--success); font-size:12px; font-weight:600;">${formatPrice(a.sales_ytd)}</span>
      </div>
    `).join('');
  }

  /* ============================================================
     DASHBOARD — Propiedades estancadas, razones de pérdida y recomendaciones
     ============================================================ */

  async function renderDashStaleProps() {
    const el = $('#dashStaleProps');
    if (!el) return;
    const client = await getAuthedClient();
    if (!client) return;
    try {
      /* Publicadas sin soft-delete, con su última visita + historial de precios */
      const [propsRes, visitsRes, priceHistRes] = await Promise.all([
        client.from('properties').select('id, title, property_code, price_usd, price_currency, status, is_published, created_at, agent_id, is_retasada').eq('is_published', true).is('deleted_at', null),
        client.from('visits').select('property_id, visit_date').is('deleted_at', null).order('visit_date', { ascending: false }),
        client.from('property_price_history').select('property_id, old_price_usd, new_price_usd, changed_at').order('changed_at', { ascending: false })
      ]);
      if (propsRes.error) throw propsRes.error;
      if (visitsRes.error) throw visitsRes.error;
      const props = propsRes.data || [];
      const visits = visitsRes.data || [];
      const priceHist = priceHistRes.data || [];

      /* Mapa: última visita por propiedad */
      const lastVisit = {};
      visits.forEach(v => {
        if (!v.property_id) return;
        if (!lastVisit[v.property_id] || new Date(v.visit_date) > new Date(lastVisit[v.property_id])) {
          lastVisit[v.property_id] = v.visit_date;
        }
      });

      /* Mapa: precio original (primer precio registrado) por propiedad */
      const origPrice = {};
      const priceChanges = {};
      priceHist.forEach(h => {
        if (!h.property_id) return;
        if (!priceChanges[h.property_id]) priceChanges[h.property_id] = 0;
        priceChanges[h.property_id]++;
        /* El registro más viejo tiene el precio original */
        if (!origPrice[h.property_id] || new Date(h.changed_at) < new Date(origPrice[h.property_id].changed_at)) {
          origPrice[h.property_id] = h;
        }
      });

      const STALE_NEVER_VISITED = 30;
      const STALE_NO_RECENT = 60;
      const stale = props.map(p => {
        const hadVisit = !!lastVisit[p.id];
        const last = lastVisit[p.id] || p.created_at;
        const days = Math.floor((Date.now() - new Date(last).getTime()) / 86400000);
        const threshold = hadVisit ? STALE_NO_RECENT : STALE_NEVER_VISITED;
        const hist = origPrice[p.id];
        const origP = hist ? Number(hist.old_price_usd) : null;
        const dropPct = origP && origP > 0 ? Math.round(((origP - Number(p.price_usd)) / origP) * 100) : 0;
        return { ...p, last_activity: last, days_stale: days, had_visit: hadVisit, is_stale: days >= threshold,
          has_price_drop: dropPct > 0, drop_pct: dropPct, orig_price: origP, price_change_count: priceChanges[p.id] || 0 };
      }).filter(p => p.is_stale)
        .sort((a, b) => b.days_stale - a.days_stale)
        .slice(0, 6);

      if (!stale.length) {
        el.innerHTML = '<p style="color:var(--success); font-size:12px; padding:16px 0;"><i class="fas fa-check-circle" style="margin-right:6px;"></i>Todas las propiedades publicadas tienen actividad reciente.</p>';
        return;
      }

      const neverVisited = stale.filter(p => !p.had_visit).length;
      const withPriceDrop = stale.filter(p => p.has_price_drop).length;
      const sevColor = p => !p.had_visit && p.days_stale >= 45 ? 'var(--danger)' : p.days_stale >= 120 ? 'var(--danger)' : p.days_stale >= 90 ? 'var(--warning)' : '#FFB800';
      const sevBg = p => !p.had_visit && p.days_stale >= 45 ? 'rgba(239,68,68,0.12)' : p.days_stale >= 120 ? 'rgba(239,68,68,0.12)' : p.days_stale >= 90 ? 'rgba(255,184,0,0.12)' : 'rgba(255,184,0,0.06)';

      el.innerHTML =
        '<div style="margin-bottom:10px; font-size:11px; color:var(--text-dim);">' +
          stale.length + ' propiedad' + (stale.length === 1 ? '' : 'es') +
          (neverVisited ? ' · <span style="color:var(--warning);">' + neverVisited + ' nunca visitada' + (neverVisited === 1 ? '' : 's') + '</span>' : '') +
          (withPriceDrop ? ' · <span style="color:#8b5cf6;">' + withPriceDrop + ' bajó precio</span>' : '') +
        '</div>' +
        stale.map(p => {
          const price = p.price_currency === 'ARS' ? formatPrice(p.price_usd, 'ARS') : formatPrice(p.price_usd, 'USD');
          const priceDropBadge = p.has_price_drop
            ? '<span style="font-size:9px; font-weight:700; color:#a78bfa; background:rgba(139,92,246,0.1); padding:2px 6px; border-radius:4px; white-space:nowrap; flex-shrink:0; margin-left:4px;" title="Precio original: ' + formatPrice(p.orig_price) + ' — bajó ' + p.drop_pct + '%">' + (p.drop_pct > 0 ? '↓' : '↑') + Math.abs(p.drop_pct) + '%</span>'
            : '';
          return `
          <div style="display:flex; align-items:center; gap:8px; padding:8px 0; border-bottom:1px solid var(--border-subtle);">
            <span style="font-family:ui-monospace,monospace; font-size:10px; font-weight:700; color:var(--accent); background:rgba(31,200,195,0.1); padding:2px 6px; border-radius:4px; white-space:nowrap; flex-shrink:0;">${esc(p.property_code || '—')}</span>
            <div style="flex:1; min-width:0;">
              <div style="color:#fff; font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(p.title || 'Sin título')}</div>
              <div style="color:var(--text-dim); font-size:10.5px; display:flex; align-items:center; gap:4px;">${price}${priceDropBadge}</div>
            </div>
            <span style="font-size:10px; font-weight:700; padding:3px 8px; border-radius:6px; white-space:nowrap; flex-shrink:0; color:${sevColor(p)}; background:${sevBg(p)};" title="${p.had_visit ? 'Sin visitas en ' + p.days_stale + ' días' : 'NUNCA tuvo una visita'}${p.has_price_drop ? ' — bajó ' + p.drop_pct + '% desde ' + formatPrice(p.orig_price) : ''}">${p.had_visit ? p.days_stale + 'd' : '0 visitas'} · ${p.days_stale}d</span>
          </div>`;
        }).join('');
    } catch (err) {
      logError('renderDashStaleProps:', err);
      el.innerHTML = '<p style="color:var(--text-dim); font-size:12px; padding:16px 0;">Error al cargar.</p>';
    }
  }

  async function renderDashLostReasons() {
    const el = $('#dashLostReasons');
    if (!el) return;
    const client = await getAuthedClient();
    if (!client) return;
    try {
      /* 28/11: antes había un .not('lost_reason','is',null) que ocultaba justo
         el hueco. Ahora los "sin motivo" son una categoría visible y editable. */
      const res = await client.from('leads').select('id, full_name, lost_reason').eq('stage', 'cerrado_perdido').is('deleted_at', null);
      if (res.error) throw res.error;
      const rows = res.data || [];
      if (!rows.length) {
        el.innerHTML = '<p style="color:var(--text-dim); font-size:12px; padding:16px 0;">Aún no hay razones registradas. Cuando marques un lead como perdido, elegí el motivo.</p>';
        return;
      }

      const counts = {};
      rows.forEach(r => { const k = r.lost_reason || 'sin_motivo'; counts[k] = (counts[k] || 0) + 1; });
      const sin = counts.sin_motivo || 0;
      const total = rows.length;
      const LBL = { presupuesto: 'Presupuesto', ubicacion: 'Ubicación', encontro_otra: 'Encontró otra', no_responde: 'No responde', financiamiento: 'Financiamiento', timing: 'Timing', perdio_interes: 'Perdió interés', sin_propiedad: 'Sin propiedad adecuada', duplicado: 'Duplicado', otro: 'Otro', sin_motivo: 'Sin motivo' };
      const entries = Object.entries(counts).sort((a, b) => {
        if (a[0] === 'sin_motivo') return -1;
        if (b[0] === 'sin_motivo') return 1;
        return b[1] - a[1];
      });
      const maxCount = Math.max.apply(null, Object.values(counts));
      const sinLeads = rows.filter(r => !r.lost_reason).slice(0, 6);

      el.innerHTML =
        '<div style="margin-bottom:10px; font-size:11px; color:var(--text-dim);">' + total + ' lead' + (total === 1 ? '' : 's') + ' perdido' + (total === 1 ? '' : 's') +
          (sin ? ' · <strong style="color:#FFB800;">' + sin + ' sin motivo</strong>' : '') + '</div>' +
        entries.map(([reason, count]) => {
          const pct = Math.round((count / maxCount) * 100);
          const lbl = LBL[reason] || reason;
          const color = reason === 'sin_motivo' ? 'rgba(255,184,0,0.75)' : 'rgba(239,68,68,0.8)';
          return `
          <div style="display:flex; align-items:center; gap:8px; padding:6px 0;">
            <span style="width:90px; font-size:11px; color:var(--text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; flex-shrink:0;">${esc(lbl)}</span>
            <div style="flex:1; height:6px; background:rgba(255,255,255,0.04); border-radius:3px; overflow:hidden;">
              <div style="height:100%; background:${color}; border-radius:3px; width:${pct}%;"></div>
            </div>
            <span style="font-size:11px; color:var(--text-dim); width:24px; text-align:right; flex-shrink:0;">${count}</span>
          </div>`;
        }).join('') +
        (sin ? '<div style="margin-top:10px; padding-top:10px; border-top:1px solid var(--border-subtle);">' +
          '<div style="font-size:10.5px; color:var(--text-dim); margin-bottom:6px;">Completar motivo (usa el mismo modal del CRM):</div>' +
          sinLeads.map(r => '<button type="button" class="status-pill" data-lost-fijar="' + esc(r.id) + '" style="cursor:pointer;margin:0 4px 4px 0;font-size:10.5px;"><i class="fas fa-circle-plus"></i> ' + esc(r.full_name || 'Lead sin nombre') + '</button>').join('') +
          (sin > sinLeads.length ? '<span style="font-size:10.5px; color:var(--text-dim);"> y ' + (sin - sinLeads.length) + ' más en el CRM</span>' : '') +
          '<div style="margin-top:8px;"><button type="button" class="status-pill" data-lost-backfill style="cursor:pointer;font-size:10.5px;"><i class="fas fa-list-check"></i> Completar ' + sin + ' históricos (guiado)</button></div>' +
        '</div>' : '');

      if (!el.dataset.lostBound) {
        el.dataset.lostBound = '1';
        el.addEventListener('click', async (e) => {
          /* Backfill guiado: abre el overlay del CRM con sugerencias del
             timeline; la RPC es de lectura y NADA se escribe sin confirmar. */
          const backfill = e.target.closest('[data-lost-backfill]');
          if (backfill) {
            if (!window.BH_CRM || typeof window.BH_CRM.openLostReasonBackfill !== 'function') return;
            backfill.disabled = true;
            try {
              await window.BH_CRM.openLostReasonBackfill();
              await renderDashLostReasons();
            } catch (err2) {
              showToast('No se pudo abrir el backfill: ' + err2.message, 'error');
            } finally { backfill.disabled = false; }
            return;
          }
          const btn = e.target.closest('[data-lost-fijar]');
          if (!btn || !window.BH_CRM || !window.BH_CRM.showLostReasonModal) return;
          const lost = await window.BH_CRM.showLostReasonModal();
          if (!lost) return;
          btn.disabled = true;
          try {
            await window.BH_CRM.setLostReason(btn.getAttribute('data-lost-fijar'), lost);
            showToast('Motivo guardado: ' + lost.label, 'success');
            await renderDashLostReasons();
          } catch (err2) {
            showToast('No se pudo guardar el motivo: ' + err2.message, 'error');
            btn.disabled = false;
          }
        });
      }
    } catch (err) {
      logError('renderDashLostReasons:', err);
      el.innerHTML = '<p style="color:var(--text-dim); font-size:12px; padding:16px 0;">Error al cargar.</p>';
    }
  }

  async function renderDashRecommendations() {
    const el = $('#dashRecommendations');
    if (!el) return;
    const client = await getAuthedClient();
    if (!client) return;
    try {
      const cutoff48h = new Date(Date.now() - 2 * 86400000).toISOString();
      const [staleLeadsRes, exclusivasRes] = await Promise.all([
        client.from('leads').select('id, full_name, stage, last_contacted_at, lead_score')
          .is('deleted_at', null)
          .not('stage', 'in', '("cerrado_ganado","cerrado_perdido")')
          .or(`last_contacted_at.is.null,last_contacted_at.lt.${cutoff48h}`)
          .order('lead_score', { ascending: false })
          .limit(3),
        client.from('owners').select('id, full_name, exclusive, exclusive_end')
          .eq('exclusive', true)
          .is('deleted_at', null)
          .not('exclusive_end', 'is', null)
          .gte('exclusive_end', new Date().toISOString().slice(0, 10))
          .lte('exclusive_end', new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10))
          .order('exclusive_end', { ascending: true })
      ]);

      let html = '';

      /* ── EXCLUSIVIDADES POR VENCER ── */
      const exclusivas = (exclusivasRes.data || []);
      if (exclusivas.length) {
        html += '<div class="dash-rec-section"><div class="dash-rec-title"><i class="fas fa-calendar-exclamation" style="color:#FFB800;"></i> Exclusividades por vencer</div>';
        exclusivas.forEach(o => {
          const days = Math.ceil((new Date(o.exclusive_end) - Date.now()) / 86400000);
          const color = days <= 7 ? 'var(--danger)' : days <= 15 ? 'var(--warning)' : '#FFB800';
          const bg = days <= 7 ? 'rgba(239,68,68,0.12)' : days <= 15 ? 'rgba(255,184,0,0.12)' : 'rgba(255,184,0,0.06)';
          html += `
          <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border-subtle);">
            <div style="flex:1;min-width:0;">
              <div style="color:#fff;font-size:12px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(o.full_name)}</div>
              <div style="color:var(--text-dim);font-size:10px;">vence ${new Date(o.exclusive_end).toLocaleDateString('es-AR', { day: '2-digit', month: 'short' })}</div>
            </div>
            <span style="font-size:14px;font-weight:800;color:${color};background:${bg};padding:4px 12px;border-radius:999px;white-space:nowrap;flex-shrink:0;">${days}d</span>
          </div>`;
        });
        html += '</div>';
      }

      /* ── LEADS SIN CONTACTO ── */
      const staleLeads = (staleLeadsRes.data || []);
      if (staleLeads.length) {
        html += '<div class="dash-rec-section"><div class="dash-rec-title"><i class="fas fa-phone" style="color:var(--warning);"></i> Leads sin contacto +48h</div>';
        staleLeads.forEach(l => {
          html += `
          <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border-subtle);cursor:pointer;" data-action="goToLeads">
            <div style="flex:1;min-width:0;">
              <div style="color:#fff;font-size:12px;font-weight:500;">${esc(l.full_name)}</div>
            </div>
            <span style="font-size:10px;font-weight:700;color:${l.lead_score >= 50 ? 'var(--warning)' : 'var(--text-dim)'};padding:2px 8px;border-radius:6px;background:rgba(255,255,255,0.04);">${l.lead_score || 0}</span>
          </div>`;
        });
        html += '</div>';
      }

      if (!html) {
        el.innerHTML = '<p style="color:var(--success); font-size:12px; padding:16px 0;"><i class="fas fa-check-circle" style="margin-right:6px;"></i>Todo en orden por ahora.</p>';
        return;
      }

      el.innerHTML = html;
    } catch (err) {
      logError('renderDashRecommendations:', err);
      el.innerHTML = '<p style="color:var(--text-dim); font-size:12px; padding:16px 0;">Error al cargar.</p>';
    }
  }

  /* ============================================================
     DASHBOARD — Análisis de Conversión (funnel visual)
     Embudo completo: total → activos → calificados → con visita →
     negociando → ganados/perdidos, con conversión por fuente y agente.
     ============================================================ */
  async function renderDashConversion() {
    const el = $('#dashConversion');
    if (!el) return;
    const client = await getAuthedClient();
    if (!client) return;
    try {
      const [leadsRes, agentsRes] = await Promise.all([
        client.from('leads').select('id, stage, stage_previo, source, assigned_to, lead_score, lost_reason').is('deleted_at', null),
        client.from('agents').select('id, full_name').eq('status', 'activo').is('deleted_at', null)
      ]);
      if (leadsRes.error) throw leadsRes.error;
      const leads = leadsRes.data || [];
      const agents = agentsRes.data || [];
      if (!leads.length) {
        el.innerHTML = '<p style="color:var(--text-dim); font-size:12px; padding:16px 0;">Sin leads para analizar.</p>';
        return;
      }

      /* ── FUNNEL ── */
      const STAGE_ORDER = ['nuevo','contactado','calificado','visita_agendada','visita_realizada','negociacion','cerrado_ganado'];
      const LBL = { nuevo:'Nuevos', contactado:'Contactados', calificado:'Calificados', visita_agendada:'Visita agendada', visita_realizada:'Visita realizada', negociacion:'Negociación', cerrado_ganado:'Ganados' };
      const total = leads.length;
      const lostCount = leads.filter(l => l.stage === 'cerrado_perdido').length;

      /* P1-6 (2026-11-27): un lead en espera NO perdió su lugar en el embudo —
         se cuenta en la etapa desde la que se colgó (`stage_previo`). Sin esto
         el lead desaparecía de todas las barras y los % no cerraban. */
      const stageEfectiva = (l) => (l && l.stage === 'en_espera' && l.stage_previo) ? l.stage_previo : (l ? l.stage : null);

      /* Cada barra del funnel cuenta leads que LLEGARON a esa etapa o más allá */
      const funnelData = STAGE_ORDER.map((stage, i) => {
        const reached = leads.filter(l => {
          const idx = STAGE_ORDER.indexOf(normalizeStageSafe(stageEfectiva(l)));
          return idx >= i;
        }).length;
        return { stage, label: LBL[stage] || stage, count: reached, pct: total ? Math.round((reached / total) * 100) : 0 };
      });

      function normalizeStageSafe(s) {
        const map = { visita: 'visita_agendada', oferta: 'negociacion', cerrado: 'cerrado_ganado', perdido: 'cerrado_perdido' };
        return map[s] || s;
      }

      const maxCount = funnelData[0].count;
      const funnelHtml = funnelData.map((d, i) => {
        const width = maxCount > 0 ? Math.max(4, (d.count / maxCount) * 100) : 4;
        const isZero = d.count === 0;
        const color = isZero ? 'rgba(255,255,255,0.08)' : i >= 6 ? 'var(--success)' : 'var(--accent)';
        const bg = isZero ? 'rgba(255,255,255,0.03)' : i >= 6 ? 'rgba(16,185,129,0.12)' : 'rgba(31,200,195,0.12)';
        return `
        <div style="display:flex; align-items:center; gap:10px; margin-bottom:6px;">
          <span style="width:100px; font-size:11px; color:var(--text-secondary); text-align:right; white-space:nowrap; flex-shrink:0;">${d.label}</span>
          <div style="flex:1; position:relative; height:22px; background:rgba(255,255,255,0.02); border-radius:4px; overflow:hidden;">
            <div style="position:absolute; left:0; top:0; bottom:0; width:${width}%; background:${bg}; border-left:2px solid ${color}; border-radius:4px; transition:width .3s ease;"></div>
            <span style="position:absolute; right:8px; top:50%; transform:translateY(-50%); font-size:11px; font-weight:600; color:${isZero ? 'var(--text-dim)' : color};">${d.count}</span>
            <span style="position:absolute; left:8px; top:50%; transform:translateY(-50%); font-size:10px; color:${isZero ? 'var(--text-dim)' : 'rgba(255,255,255,0.5)'};">${d.pct}%</span>
          </div>
        </div>`;
      }).join('');

      /* Barra de perdidos */
      const lostPct = total ? Math.round((lostCount / total) * 100) : 0;
      const lostHtml = `
        <div style="display:flex; align-items:center; gap:10px; margin-bottom:6px; margin-top:4px; padding-top:8px; border-top:1px dashed rgba(255,255,255,0.08);">
          <span style="width:100px; font-size:11px; color:var(--danger); text-align:right; white-space:nowrap; flex-shrink:0;">Perdidos</span>
          <div style="flex:1; position:relative; height:22px; background:rgba(255,255,255,0.02); border-radius:4px; overflow:hidden;">
            <div style="position:absolute; left:0; top:0; bottom:0; width:${Math.max(4, lostPct)}%; background:rgba(239,68,68,0.08); border-left:2px solid var(--danger); border-radius:4px;"></div>
            <span style="position:absolute; right:8px; top:50%; transform:translateY(-50%); font-size:11px; font-weight:600; color:var(--danger);">${lostCount}</span>
            <span style="position:absolute; left:8px; top:50%; transform:translateY(-50%); font-size:10px; color:rgba(239,68,68,0.5);">${lostPct}%</span>
          </div>
        </div>`;

      /* ── MÉTRICAS CLAVE ── */
      const withVisit = leads.filter(l => ['visita_agendada','visita_realizada','negociacion','cerrado_ganado'].includes(normalizeStageSafe(stageEfectiva(l)))).length;
      const won = leads.filter(l => l.stage === 'cerrado_ganado').length;
      const visitRate = total ? ((withVisit / total) * 100).toFixed(1) : '0';
      const winRate = total ? ((won / total) * 100).toFixed(1) : '0';
      const lossRate = total ? ((lostCount / total) * 100).toFixed(1) : '0';

      const metricsHtml = `
        <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-top:14px;">
          <div style="text-align:center; padding:10px; border-radius:8px; background:rgba(31,200,195,0.06); border:1px solid rgba(31,200,195,0.15);">
            <div style="font-size:20px; font-weight:800; color:var(--accent);">${visitRate}%</div>
            <div style="font-size:10px; color:var(--text-dim); text-transform:uppercase; letter-spacing:.4px;">Lead → Visita</div>
          </div>
          <div style="text-align:center; padding:10px; border-radius:8px; background:rgba(16,185,129,0.06); border:1px solid rgba(16,185,129,0.15);">
            <div style="font-size:20px; font-weight:800; color:var(--success);">${winRate}%</div>
            <div style="font-size:10px; color:var(--text-dim); text-transform:uppercase; letter-spacing:.4px;">Lead → Ganado</div>
          </div>
          <div style="text-align:center; padding:10px; border-radius:8px; background:rgba(239,68,68,0.06); border:1px solid rgba(239,68,68,0.15);">
            <div style="font-size:20px; font-weight:800; color:var(--danger);">${lossRate}%</div>
            <div style="font-size:10px; color:var(--text-dim); text-transform:uppercase; letter-spacing:.4px;">Tasa de pérdida</div>
          </div>
        </div>`;

      /* ── CONVERSIÓN POR FUENTE ── */
      const SOURCE_LBL = { manual:'Manual', landing_page:'Landing web', landing:'Landing (legado)', newsletter:'Newsletter', ml:'Mercado Libre', rela_zonaprop:'ZonaProp (RELA)', lavoz:'Clasificados La Voz', youtube:'YouTube', facebook:'Facebook', instagram:'Instagram', tiktok:'TikTok', gvamax:'Gvamax (import)', chat:'Chat', referido:'Referido', tasacion:'Tasación', walkin:'Visita en persona', contacto:'Contacto', propiedad:'Propiedad', whatsapp:'WhatsApp', web:'Web' };
      const bySource = {};
      leads.forEach(l => {
        const src = l.source || 'otros';
        if (!bySource[src]) bySource[src] = { total: 0, visita: 0, ganado: 0, perdido: 0 };
        bySource[src].total++;
        if (['visita_agendada','visita_realizada','negociacion','cerrado_ganado'].includes(normalizeStageSafe(stageEfectiva(l)))) bySource[src].visita++;
        if (l.stage === 'cerrado_ganado') bySource[src].ganado++;
        if (l.stage === 'cerrado_perdido') bySource[src].perdido++;
      });
      const sourceRows = Object.entries(bySource)
        .sort((a, b) => b[1].total - a[1].total)
        .slice(0, 6)
        .map(([src, d]) => {
          const convRate = d.total ? ((d.ganado / d.total) * 100).toFixed(0) : '0';
          const lossRateSrc = d.total ? ((d.perdido / d.total) * 100).toFixed(0) : '0';
          return `
          <tr style="border-bottom:1px solid rgba(255,255,255,0.04);">
            <td style="padding:6px 8px; font-size:11.5px; color:#fff;">${esc(SOURCE_LBL[src] || src)}</td>
            <td style="padding:6px 8px; font-size:11.5px; color:var(--text-secondary); text-align:center;">${d.total}</td>
            <td style="padding:6px 8px; font-size:11.5px; color:${d.visita > 0 ? 'var(--accent)' : 'var(--text-dim)'}; text-align:center;">${d.visita}</td>
            <td style="padding:6px 8px; font-size:11.5px; color:${d.ganado > 0 ? 'var(--success)' : 'var(--text-dim)'}; text-align:center;">${d.ganado}</td>
            <td style="padding:6px 8px; font-size:11.5px; color:${Number(lossRateSrc) > 50 ? 'var(--danger)' : 'var(--text-dim)'}; text-align:center;">${lossRateSrc}%</td>
          </tr>`;
        }).join('');

      const sourceHtml = `
        <div style="flex:1; min-width:220px;">
          <div style="font-size:12px; font-weight:600; color:var(--text-secondary); margin-bottom:8px;">Conversión por Fuente</div>
          <table style="width:100%; border-collapse:collapse;">
            <thead>
              <tr style="border-bottom:1px solid rgba(255,255,255,0.08);">
                <th style="padding:4px 8px; font-size:10px; color:var(--text-dim); text-align:left; text-transform:uppercase;">Fuente</th>
                <th style="padding:4px 8px; font-size:10px; color:var(--text-dim); text-align:center; text-transform:uppercase;">Leads</th>
                <th style="padding:4px 8px; font-size:10px; color:var(--text-dim); text-align:center; text-transform:uppercase;">Visitas</th>
                <th style="padding:4px 8px; font-size:10px; color:var(--text-dim); text-align:center; text-transform:uppercase;">Ganados</th>
                <th style="padding:4px 8px; font-size:10px; color:var(--text-dim); text-align:center; text-transform:uppercase;">% Perdidos</th>
              </tr>
            </thead>
            <tbody>${sourceRows}</tbody>
          </table>
        </div>`;

      /* ── RENDIMIENTO POR AGENTE ── */
      const agentMap = {};
      agents.forEach(a => agentMap[a.id] = a.full_name);
      const byAgent = {};
      leads.forEach(l => {
        const aid = l.assigned_to || 'sin_asignar';
        if (!byAgent[aid]) byAgent[aid] = { total: 0, activos: 0, conVisita: 0, scoreSum: 0 };
        byAgent[aid].total++;
        if (!['cerrado_ganado','cerrado_perdido'].includes(l.stage)) byAgent[aid].activos++;
        if (['visita_agendada','visita_realizada','negociacion','cerrado_ganado'].includes(normalizeStageSafe(stageEfectiva(l)))) byAgent[aid].conVisita++;
        byAgent[aid].scoreSum += (l.lead_score || 0);
      });
      const agentRows = Object.entries(byAgent)
        .sort((a, b) => b[1].total - a[1].total)
        .slice(0, 6)
        .map(([aid, d]) => {
          const name = aid === 'sin_asignar' ? 'Sin asignar' : (agentMap[aid] || 'Desconocido');
          const avgScore = d.total ? Math.round(d.scoreSum / d.total) : 0;
          return `
          <div style="display:flex; align-items:center; gap:8px; padding:6px 0; border-bottom:1px solid rgba(255,255,255,0.04);">
            <span style="flex:1; font-size:11.5px; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(name)}</span>
            <span style="font-size:10px; color:var(--text-dim); width:50px; text-align:right;">${d.total} leads</span>
            <span style="font-size:10px; color:${d.activos > 0 ? 'var(--accent)' : 'var(--text-dim)'}; width:55px; text-align:right;">${d.activos} activos</span>
            <span style="font-size:10px; color:${d.conVisita > 0 ? 'var(--success)' : 'var(--text-dim)'}; width:50px; text-align:right;">${d.conVisita} visitas</span>
            <span style="font-size:10px; color:${avgScore >= 50 ? 'var(--warning)' : 'var(--text-dim)'}; width:35px; text-align:right;">${avgScore}</span>
          </div>`;
        }).join('');

      const agentHtml = `
        <div style="flex:1; min-width:220px;">
          <div style="font-size:12px; font-weight:600; color:var(--text-secondary); margin-bottom:8px;">Rendimiento por Agente</div>
          ${agentRows}
        </div>`;

      /* ── RENDER ── */
      el.innerHTML =
        '<div style="display:flex; gap:24px; flex-wrap:wrap;">' +
          '<div style="flex:1; min-width:280px;">' +
            '<div style="font-size:12px; font-weight:600; color:var(--text-secondary); margin-bottom:10px;">Embudo de Conversión</div>' +
            funnelHtml + lostHtml + metricsHtml +
          '</div>' +
          '<div style="display:flex; flex-direction:column; gap:20px; flex:1; min-width:280px;">' +
            sourceHtml + agentHtml +
          '</div>' +
        '</div>';

      const stamp = $('#convUpdated');
      if (stamp) stamp.textContent = 'Actualizado ' + new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
    } catch (err) {
      logError('renderDashConversion:', err);
      el.innerHTML = '<p style="color:var(--text-dim); font-size:12px; padding:16px 0;">Error al cargar el análisis de conversión.</p>';
    }
  }

  /* Extraido a assets/js/admin-propiedades.js (modularizacion) */
  /* ------------------------------------------------
     7. CRM — LEADS PIPELINE
     ------------------------------------------------ */
  /* CRM anterior (Kanban) removido: el módulo nuevo vive en assets/js/admin-crm.js y gestiona la sección #tab-leads. loadCRM queda como shim para compatibilidad con el sistema de navegación del panel. */
  async function loadCRM() {
    if (window.BH_CRM && typeof window.BH_CRM.init === 'function') { window.BH_CRM.init(); }
    else if (typeof window.initCrm === 'function') { window.initCrm(); }
    else { console.warn('[crm] módulo CRM no cargado'); }
  }

  /* ---- NEW LEAD (modal + form) ---- */
  let _submittingLead = false;

  function setBtnLoading(btn, loadingText) {
    if (!btn) return;
    btn.dataset._origTxt = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = loadingText;
  }
  function restoreBtn(btn) {
    if (!btn) return;
    btn.disabled = false;
    if (btn.dataset._origTxt) btn.innerHTML = btn.dataset._origTxt;
  }

  on($('#btnNewLead'), 'click', () => {
    editingLeadId = null;
    $('#leadForm')?.reset();
    // Recargar brokers y propiedades disponibles
    loadAgentSelect($('#leadBrokerSelect'));
    loadPropertySelect($('#leadPropertySelect'));
    openModal('leadModal');
  });

  /* Vincula la propiedad elegida al alta/edición del lead. El campo directo
     `leads.property_id` es la "propiedad principal"; `lead_properties` es la
     relación completa que consume el panel del CRM (KPIs, match, timeline).
     Best-effort: si RLS/red rechaza la tabla puente, el lead ya quedó guardado
     con la propiedad principal y el panel la sigue mostrando. */
  async function linkLeadProperty(leadId, propertyId) {
    if (!leadId || !propertyId) return;
    try {
      await mutate('lead_properties', async () => {
        const { error } = await window.supabaseClient
          .from('lead_properties')
          .upsert([{ lead_id: leadId, property_id: propertyId }], { onConflict: 'lead_id,property_id', ignoreDuplicates: true });
        if (error) throw error;
      });
    } catch (e) {
      console.warn('[lead-property-link]', e.message);
    }
  }

  /* P3 (2026-11-29) — anti-duplicado del alta manual.
     Antes sólo se comparaban los últimos 8 dígitos con un `ilike` sobre el
     teléfono: fallaba con formateos distintos (00/54/9/15) y era ciego al
     email. Acá se normaliza con LA MISMA función del CRM (BH_CRM) y se
     comparan phone/whatsapp/email en memoria; la fusión NUNCA es automática:
     el agente elige abrir el lead existente o recuperar uno borrado. */
  function leadNormEmail(v) {
    return String(v || '').trim().toLowerCase();
  }
  function leadNormPhone(v) {
    var normalizar = window.BH_CRM && window.BH_CRM.normalizeArPhone;
    if (typeof normalizar === 'function') return normalizar(v);
    /* Fallback sólo si el CRM no cargó: mantiene la vieja clave de 8 dígitos
       en vez de desactivar el chequeo. */
    var d = String(v || '').replace(/\D/g, '');
    return d.length >= 8 ? d.slice(-8) : null;
  }
  function leadDedupReason(lead, emailNorm, numeros) {
    var motivos = [];
    if (emailNorm && leadNormEmail(lead.email) === emailNorm) motivos.push('email');
    if (numeros.length && numeros.some(function (n) {
      return leadNormPhone(lead.phone) === n || leadNormPhone(lead.whatsapp) === n;
    })) motivos.push('teléfono');
    return motivos.join(' y ');
  }
  /* L1 auditoría 19/12/2026: paginación real — el dedup del alta de leads debe
     ver TODOS los leads (o borrados) o duplicados reales se colan en silencio.
     El .limit(1000) viejo estaba además capped por PostgREST a 1000 de todos
     modos. Tope 10 páginas (10.000 leads). */
  async function leadsParaDedup(borrados) {
    var query = window.supabaseClient
      .from('leads')
      .select('id, full_name, phone, whatsapp, email, stage, deleted_at')
      .order('created_at', { ascending: false });
    query = borrados ? query.not('deleted_at', 'is', 'null') : query.is('deleted_at', null);
    var all = [];
    for (var p = 0; p < 10; p++) {
      var r = await query.range(p * 1000, p * 1000 + 999);
      if (r && r.error) throw r.error;
      all = all.concat((r && r.data) || []);
      if (!r || !r.data || r.data.length < 1000) break;
    }
    return all;
  }

  on($('#leadForm'), 'submit', async (e) => {
    e.preventDefault();
    if (_submittingLead) return;
    _submittingLead = true;
    const btn = $('#leadSaveBtn');
    setBtnLoading(btn, '<i class="fas fa-spinner fa-spin"></i> Guardando...');

    try {
      const formData = new FormData(e.target);

      // Zod validation
      const validated = validateForm(LeadSchema, formData);

      const data = {
        full_name: validated.full_name,
        phone: validated.phone,
        email: validated.email,
        whatsapp: validated.whatsapp,
        budget_usd: validated.budget_usd,
        stage: validated.stage,
        preferred_type: validated.preferred_type,
        preferred_zone: validated.preferred_zone,
        notes: validated.notes,
        source: validated.source,
        // El select viene vacío cuando no se elige propiedad: enviar null
        // explícito para que la edición pueda limpiar la propiedad principal.
        property_id: validated.property_id ?? null,
        assigned_to: validated.assigned_to,
        preferred_rooms: validated.preferred_rooms,
        tipo_cliente: validated.tipo_cliente,
        /* Un solo campo visible: si eligió tipo se deriva la operación; si no,
           se preserva la operation_type legacy (campo oculto del formulario).
           'colega' no deriva operación → se preserva la que ya tenía. */
        operation_type: validated.tipo_cliente
          ? operationFromTipoCliente(validated.tipo_cliente) || (validated.operation_type ?? null)
          : (validated.operation_type ?? null),
      };
      const nextFollowRaw = String(formData.get('next_followup_at') || '').trim();
      if (nextFollowRaw) {
        const d = new Date(nextFollowRaw);
        if (isNaN(d.getTime())) { showToast('La fecha de próximo contacto es inválida', 'error'); _submittingLead = false; restoreBtn(btn); return; }
        data.next_followup_at = d.toISOString();
      }


      // ── ANTI-DUPLICADO: sólo si NO estamos editando
      if (!editingLeadId) {
        var emailNorm = leadNormEmail(validated.email);
        var numerosNorm = [leadNormPhone(validated.phone), leadNormPhone(validated.whatsapp)]
          .filter(function (n) { return !!n; })
          .filter(function (n, i, arr) { return arr.indexOf(n) === i; });

        if (emailNorm || numerosNorm.length) {
          var activos = [];
          var borrados = [];
          try {
            activos = await leadsParaDedup(false);
            borrados = await leadsParaDedup(true);
          } catch (qerr) {
            /* Si falla el check (red/RLS) NO bloqueamos el alta: es una red
               de seguridad, no el camino principal. */
            console.warn('[dup-check]', qerr.message);
          }

          var existente = activos.find(function (l) { return !!leadDedupReason(l, emailNorm, numerosNorm); });
          if (existente) {
            var motivo = leadDedupReason(existente, emailNorm, numerosNorm);
            var lbl = existente.full_name || existente.phone || existente.whatsapp || existente.id;
            var ir = await showConfirmDialog({
              title: 'Prospecto ya existente',
              message: lbl + ' (estado: ' + (existente.stage || 'nuevo') + ') coincide por ' + motivo + '.\n\n¿Ir al pipeline existente en vez de crear otro lead?',
              confirmText: 'Ir al existente',
              cancelText: 'Crear igual',
            });
            if (ir) {
              closeModal('leadModal');
              if (window.BH_CRM && window.BH_CRM.open) { window.BH_CRM.open(existente.id); }
              else { window.location.hash = '#tab-leads'; }
              /* Elegir "Ir al existente" NO crea otro lead. */
              _submittingLead = false;
              restoreBtn(btn);
              return;
            }
            /* "Crear igual" sigue con el INSERT: el criterio lo decide el
               agente, nunca fusionamos automáticamente. */
          }

          var previo = borrados.find(function (l) { return !!leadDedupReason(l, emailNorm, numerosNorm); });
          if (previo) {
            var motivoPrevio = leadDedupReason(previo, emailNorm, numerosNorm);
            var recuperar = await showConfirmDialog({
              title: 'Contacto en la papelera',
              message: 'Este contacto coincide por ' + motivoPrevio + ' pero estaba eliminado (' + (previo.full_name || previo.phone || '') + ').\n\nAceptar = recuperarlo y actualizarlo · Cancelar = crear un lead nuevo.',
              confirmText: 'Recuperar',
              cancelText: 'Crear nuevo',
            });
            if (recuperar) {
              await mutate('leads', async () => {
                const { error } = await window.supabaseClient.from('leads').update({ deleted_at: null, ...data }).eq('id', previo.id);
                if (error) throw error;
              });
              await linkLeadProperty(previo.id, data.property_id);
              showToast('Lead recuperado y actualizado', 'success');
              closeModal('leadModal');
              loadCRM();
              updateSidebarBadges();
              _submittingLead = false;
              restoreBtn(btn);
              return;
            }
          }
        }
      }
      const wasNew = !editingLeadId;
      let savedLeadId = editingLeadId;
      if (editingLeadId) {
        await mutate('leads', async () => {
          const { error } = await window.supabaseClient.from('leads').update(data).eq('id', editingLeadId);
          if (error) throw error;
        });
        showToast('Lead actualizado', 'success');
      } else {
        const inserted = await mutate('leads', async () => {
          const { data: row, error } = await window.supabaseClient.from('leads').insert([data]).select('id').single();
          if (error) throw error;
          return row;
        });
        savedLeadId = inserted?.id || null;
        showToast('Lead registrado', 'success');
      }
      await linkLeadProperty(savedLeadId, data.property_id);

      /* Idea 1, paso 3 (22/12/2026): sugerencia lead↔propietario tras el ALTA
         manual (nunca en edición). Nunca automática: el detector propone y el
         agente confirma con el diálogo. Best-effort: un fallo del detector no
         afecta el alta (el lead ya quedó guardado y el toast ya salió). */
      if (wasNew && savedLeadId && window.BH_CRM && window.BH_CRM.suggestOwnerLinkForLead) {
        try {
          await window.BH_CRM.suggestOwnerLinkForLead({
            id: savedLeadId, full_name: data.full_name, phone: data.phone, whatsapp: data.whatsapp
          });
        } catch (e) { console.warn('[persona-link]', e && e.message); }
      }

      closeModal('leadModal');
      loadCRM(); // delega en el nuevo módulo si está cargado
      updateSidebarBadges();
    } catch (err) {
      showToast('Error: ' + err.message, 'error');
    } finally {
      _submittingLead = false;
      restoreBtn(btn);
    }
  });

  window.adminApp.editLead = async function (id) {
    try {
      const [{ data: lead, error: leadErr }, { data: visits, error: visitsErr }] = await Promise.all([
        window.supabaseClient.from('leads').select('id, full_name, email, phone, whatsapp, stage, source, tipo_cliente, operation_type, lead_score, lead_score_breakdown, assigned_to, property_id, next_followup_at, last_contacted_at, created_at, notes, ml_lead_id, preferred_zone, lost_reason').eq('id', id).single(),
        window.supabaseClient.from('visits').select('id, visit_date, status, client_name, property_id').eq('lead_id', id).order('visit_date', { ascending: true }),
      ]);
      if (leadErr) throw leadErr;
      if (visitsErr) throw visitsErr;

      editingLeadId = id;
      const form = $('#leadForm');
      if (!form) return;

      await loadAgentSelect($('#leadBrokerSelect'), lead.assigned_to);
      await loadPropertySelect($('#leadPropertySelect'), lead.property_id || '');
      /* setF defensivo: el form actual puede no tener todos los campos heredados */
      const setF = (name, val) => { const el = form.elements[name]; if (el) el.value = val; };
      setF('full_name', lead.full_name || '');
      setF('phone', lead.phone || '');
      setF('email', lead.email || '');
      setF('whatsapp', lead.whatsapp || '');
      setF('budget_usd', lead.budget_usd || '');
      setF('stage', lead.stage || 'nuevo');
      setF('preferred_type', lead.preferred_type || '');
      setF('preferred_zone', lead.preferred_zone || '');
      setF('preferred_rooms', lead.preferred_rooms ?? '');
      setF('notes', lead.notes || '');
      setF('source', lead.source || 'manual');
      setF('assigned_to', lead.assigned_to || '');
      setF('property_id', lead.property_id || '');
      setF('tipo_cliente', lead.tipo_cliente || '');
      setF('operation_type', lead.operation_type || '');
      const nextFollowInput = form.elements.next_followup_at;
      if (nextFollowInput) {
        if (lead.next_followup_at) {
          const d = new Date(lead.next_followup_at);
          const pad = n => String(n).padStart(2, '0');
          nextFollowInput.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
        } else {
          nextFollowInput.value = '';
        }
      }
      openModal('leadModal');
    } catch (err) {
      showToast('Error: ' + err.message, 'error');
    }
  };

  window.adminApp.deleteLead = async function (id) {
    /* M2 auditoría 19/12/2026: confirm() nativo → diálogo del panel. Este
       camino legacy es alcanzable desde la Agenda (delegación data-action
       genérica) — ahora con la identidad visual del panel también. */
    const okDel = await showConfirmDialog({ title: 'Eliminar prospecto', message: '¿Eliminar este prospecto?', icon: 'fas fa-user-slash', danger: true, confirmText: 'Eliminar' });
    if (!okDel) return;
    try {
      await mutate('leads', async () => {
        const { error } = await window.supabaseClient.from('leads').update({ deleted_at: new Date().toISOString() }).eq('id', id);
        if (error) throw error;
      });
      showToast('Lead eliminado', 'success');
      loadCRM();
      updateSidebarBadges();
    } catch (err) {
      showToast('Error: ' + err.message, 'error');
    }
  };


/* Edit lead */
  

  /* Delete lead */
  

  /* Extraido a assets/js/admin-agenda.js (modularizacion) */
  async function loadAgentSelect(selectEl, selectedValue = null) {
    if (!selectEl || !window.supabaseClient) return;
    const placeholder = selectEl.options[0]?.text || 'Sin broker asignado';
    try {
      const { data, error } = await window.supabaseClient
        .from('agents')
        .select('id, full_name')
        .eq('status', 'activo')
        .is('deleted_at', null)
        .order('full_name');
      if (error) throw error;
      const valueToSet = selectedValue !== null ? selectedValue : selectEl.value;
      selectEl.innerHTML = `<option value="">${esc(placeholder)}</option>`;
      (data || []).forEach(a => {
        const opt = document.createElement('option');
        opt.value = a.id;
        opt.textContent = a.full_name;
        selectEl.appendChild(opt);
      });
      if (valueToSet) selectEl.value = valueToSet;
    } catch (_) { /* silent */ }
  }

  async function loadPropertySelect(selectEl, selectedValue = null) {
    if (!selectEl || !window.supabaseClient) return;
    const placeholder = selectEl.options[0]?.text || '— Seleccionar propiedad —';
    try {
      const { data, error } = await window.supabaseClient
        .from('properties')
        .select('id, title, property_code')
        .is('deleted_at', null)
        .order('title');
      if (error) throw error;
      selectEl.innerHTML = `<option value="">${esc(placeholder)}</option>`;
      (data || []).forEach(p => {
        const code = p.property_code ? ` [${esc(p.property_code)}]` : '';
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.title + code;
        selectEl.appendChild(opt);
      });
      if (selectedValue) selectEl.value = selectedValue;
    } catch (_) { /* silent */ }
}

  async function refreshOwnerSelect(selectEl, selectedId = null) {
    if (!selectEl || !window.supabaseClient) return;
    try {
      let res = await window.supabaseClient
        .from('owners')
        .select('id, full_name, status')
        .is('deleted_at', null)
        .order('full_name');
      /* Fallback: si la columna status no existiera (migración no aplicada),
         se reintenta sin ella para no dejar el select vacío. */
      if (res.error) {
        res = await window.supabaseClient
          .from('owners')
          .select('id, full_name')
          .is('deleted_at', null)
          .order('full_name');
      }
      if (res.error) return;
      const data = res.data || [];
      selectEl.innerHTML = '<option value="">Sin propietario asignado</option>' +
        (data || []).map(o => `<option value="${esc(o.id)}">${esc(o.full_name)}${o.status === 'inactivo' ? ' (inactivo)' : ''}</option>`).join('');
      if (selectedId) selectEl.value = selectedId;
      const coSel = document.getElementById('propCoOwnerSelect');
      if (coSel && coSel !== selectEl) {
        const coVal = coSel.value;
        coSel.innerHTML = '<option value="">Agregar copropietario...</option>' +
          (data || []).map(o => `<option value="${esc(o.id)}">${esc(o.full_name)}${o.status === 'inactivo' ? ' (inactivo)' : ''}</option>`).join('');
        if (coVal) coSel.value = coVal;
      }
    } catch (_) { /* silent */ }
  }


  /* Save visit */
  /* Extraido a assets/js/admin-cms.js (modularizacion) */
  /* Extraido a assets/js/admin-agentes.js (modularizacion) */
  /* Extraido a assets/js/admin-propietarios.js (modularizacion) */
  /* Extraido a assets/js/admin-usuarios.js (modularizacion) */
  /* Extraido a assets/js/admin-portales.js (modularizacion) */
  /* Extraido a assets/js/admin-tasaciones.js (modularizacion) */
  /* ------------------------------------------------
     14. MODALS
     ------------------------------------------------ */
  function openModal(id) {
    const modal = $(`#${id}`);
    if (modal) {
      modal.classList.add('is-open');
      document.body.style.overflow = 'hidden';
    }
  }

  function closeModal(id) {
    const modal = $(`#${id}`);
    if (modal) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
    }
  }

  /* Diálogo de confirmación contextual (reemplaza confirm() nativo) */
  function showConfirmDialog({ title, message, icon = 'fas fa-circle-question', confirmText = 'Confirmar', cancelText = 'Cancelar', danger = false }) {

    return new Promise(resolve => {

      const modal = $('#confirmModal');

      const iconEl = $('#confirmIcon');

      const titleEl = $('#confirmTitle');

      const msgEl = $('#confirmMsg');

      const okBtn = $('#confirmOk');

      const cancelBtn = $('#confirmCancel');

      if (!modal || !okBtn || !cancelBtn) { resolve(window.confirm(message)); return; }

      $('#confirmBoxInner').classList.toggle('is-danger', danger);

      iconEl.className = icon;

      titleEl.textContent = title;

      msgEl.textContent = message;

      okBtn.className = danger ? 'btn-danger-solid' : 'btn-luxury-action';

      okBtn.innerHTML = esc(confirmText);

      cancelBtn.textContent = cancelText;

      openModal('confirmModal');

      const done = (val) => {

        closeModal('confirmModal');

        okBtn.removeEventListener('click', onOk);

        cancelBtn.removeEventListener('click', onCancel);

        document.removeEventListener('keydown', onKey, true);

        modal.removeEventListener('click', onX, true);

        resolve(val);

      };

      const onOk = () => done(true);

      const onCancel = () => done(false);

      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };

      /* El botón X injectado (admin X de cierre) cierra el modal sin resolver el
         promise del await — atrapar el click acá para no colgar al llamador. */
      const onX = (e) => { if (e.target.closest('.modal-x-close')) { e.stopPropagation(); done(false); } };

      okBtn.addEventListener('click', onOk);

      cancelBtn.addEventListener('click', onCancel);

      document.addEventListener('keydown', onKey, true);

      modal.addEventListener('click', onX, true);

      setTimeout(() => okBtn.focus(), 60);

    });

  }

  window.showConfirmDialog = showConfirmDialog;

  function showInputPrompt({ title, message = '', icon = 'fas fa-pen', placeholder = '', confirmText = 'Aceptar', cancelText = 'Cancelar' }) {

    return new Promise(resolve => {

      const modal = $('#inputPromptModal');

      const textEl = $('#inputPromptText');

      const okBtn = $('#inputPromptOk');

      const cancelBtn = $('#inputPromptCancel');

      if (!modal || !textEl || !okBtn || !cancelBtn) { resolve(window.prompt(message || title, '')); return; }

      $('#inputPromptIcon').className = icon;

      $('#inputPromptTitle').textContent = title;

      const msgEl = $('#inputPromptMsg');

      msgEl.textContent = message;

      msgEl.style.display = message ? '' : 'none';

      textEl.value = '';

      textEl.placeholder = placeholder;

      okBtn.textContent = confirmText;

      cancelBtn.textContent = cancelText;

      openModal('inputPromptModal');

      const done = (val) => {

        closeModal('inputPromptModal');

        okBtn.removeEventListener('click', onOk);

        cancelBtn.removeEventListener('click', onCancel);

        document.removeEventListener('keydown', onKey, true);

        resolve(val);

      };

      const onOk = () => done(textEl.value.trim());

      const onCancel = () => done(null);

      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };

      okBtn.addEventListener('click', onOk);

      cancelBtn.addEventListener('click', onCancel);

      document.addEventListener('keydown', onKey, true);

      setTimeout(() => textEl.focus(), 60);

    });

  }

  window.showInputPrompt = showInputPrompt;

  /* Los modales NO se cierran con clic en el backdrop: un clic accidental no
     debe descartar el formulario en curso. Se cierran con la X o Escape. */

  /* Close on Escape */
  on(document, 'keydown', (e) => {
    if (e.key === 'Escape') {
      $$('.admin-modal.is-open').forEach(m => {
        m.classList.remove('is-open');
        document.body.style.overflow = '';
      });
    }
  });

  /* Close buttons */
  $$('.modal-close-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const modal = btn.closest('.admin-modal');
      if (modal) {
        modal.classList.remove('is-open');
        document.body.style.overflow = '';
      }
    });
  });

  /* X de cierre en la esquina de cada modal: inyección automática sobre
     .admin-modal .modal-box — cubre los 20 modales del panel y cualquier
     modal futuro sin tocar el HTML uno por uno. Mismo cierre que el resto:
     quita is-open del modal contenedor y libera el scroll del body. */
  $$('.admin-modal .modal-box').forEach(box => {
    if (box.querySelector('.modal-x-close')) return;
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'modal-x-close';
    x.setAttribute('aria-label', 'Cerrar');
    x.innerHTML = '<i class="fas fa-xmark"></i>';
    x.addEventListener('click', () => {
      const modal = x.closest('.admin-modal');
      if (modal) {
        modal.classList.remove('is-open');
        document.body.style.overflow = '';
      }
    });
    box.appendChild(x);
  });

  /* ------------------------------------------------
     14B. CSV EXPORT
     ------------------------------------------------ */
  function escapeCSV(val) {
    if (val == null) return '';
    const s = String(val);
    if (s.indexOf(',') !== -1 || s.indexOf('"') !== -1 || s.indexOf('\\n') !== -1) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function downloadCSV(filename, rows, headers) {
    let csv = headers.map(escapeCSV).join(',') + '\n';
    rows.forEach(function(row) {
      csv += row.map(escapeCSV).join(',') + '\n';
    });
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  window.exportLeadsCSV = async function() {
    if (!window.supabaseClient) return;
    let q = window.supabaseClient
      .from('leads')
      .select('id, full_name, email, phone, whatsapp, stage, source, tipo_cliente, operation_type, budget_usd, preferred_zone, notes, created_at')
      .is('deleted_at', null)
      .order('created_at', { ascending: false });
    /* L1 auditoría 19/12/2026: paginación real — PostgREST capa a 1000 filas
       por respuesta, así que el .limit(5000) viejo truncaba el export en
       silencio. Tope 10 páginas (10.000 leads). */
    const sv = document.getElementById('crmSearch');
    if (sv && sv.value.trim()) {
      /* FIX 2026-10-21: solo % — mismo criterio que applyBaseFilters (el _ como
         wildcard de ilike hace encontrables los emails con guión bajo). */
      const s = sv.value.trim().replace(/[%]/g, ' ');
      q = q.or(['full_name', 'email', 'phone', 'whatsapp', 'notes', 'preferred_zone'].map(f => f + '.ilike.%' + s + '%').join(','));
    }
    const stSel = document.getElementById('crmStatusFilter');
    if (stSel && stSel.value) q = q.eq('stage', stSel.value); else q = q.neq('stage', 'cerrado_perdido');
    const orSel = document.getElementById('crmOriginFilter');
    if (orSel && orSel.value) q = q.eq('source', orSel.value);
    const tpSel = document.getElementById('crmTipoOperacionFilter');
    if (tpSel && tpSel.value) q = q.or(operationFilter(tpSel.value));
    const tcSel = document.getElementById('crmTipoClienteFilter');
    if (tcSel && tcSel.value) q = q.eq('tipo_cliente', tcSel.value);
    const agSel = document.getElementById('crmAgentFilter');
    if (agSel && agSel.value === '__none__') q = q.is('assigned_to', null);
    else if (agSel && agSel.value) q = q.eq('assigned_to', agSel.value);
    const data = [];
    let error = null;
    for (let p = 0; p < 10; p++) {
      const r = await q.range(p * 1000, p * 1000 + 999);
      if (r.error) { error = r.error; break; }
      data.push(...(r.data || []));
      if (!r.data || r.data.length < 1000) break;
    }
    if (error) { showToast('Error exportando: ' + error.message, 'error'); return; }
    const headers = ['Nombre', 'Email', 'Teléfono', 'WhatsApp', 'Estado', 'Origen', 'Tipo cliente', 'Operación', 'Presupuesto USD', 'Zona preferida', 'Notas', 'Fecha alta'];
    const rows = (data || []).map(function(l) {
      return [l.full_name, l.email, l.phone, l.whatsapp, l.stage, l.source, l.tipo_cliente, l.operation_type || operationFromTipoCliente(l.tipo_cliente) || '', l.budget_usd, l.preferred_zone, l.notes, l.created_at];
    });
    const date = new Date().toISOString().slice(0, 10);
    downloadCSV('leads-' + date + '.csv', rows, headers);
    showToast('Leads exportados (' + rows.length + ')');
  };

  window.exportPropertiesCSV = async function() {
    if (!window.supabaseClient) return;
    /* La papelera NO se exporta: son fichas dadas de baja, no parte del inventario.
       L1 auditoría 19/12/2026: paginación real — sin .limit el export ya estaba
       capped a 1000 por PostgREST en silencio. */
    const pq = window.supabaseClient.from('properties').select('*').is('deleted_at', null).order('created_at', { ascending: false });
    const data = [];
    let error = null;
    for (let p = 0; p < 10; p++) {
      const r = await pq.range(p * 1000, p * 1000 + 999);
      if (r.error) { error = r.error; break; }
      data.push(...(r.data || []));
      if (!r.data || r.data.length < 1000) break;
    }
    if (error) { showToast('Error exportando: ' + error.message, 'error'); return; }
    const headers = ['ID', 'Título', 'Tipo', 'Zona', 'Dirección', 'Precio', 'Moneda', 'Dormitorios', 'Baños', 'm²', 'Estado', 'Publicada', 'Fecha'];
    const rows = (data || []).map(function(p) {
      /* La columna real es is_published (la anterior no existia y salia siempre vacia). */
      return [p.id, p.title, p.property_type, p.zone, p.address, p.price_usd, p.price_currency || 'USD', p.bedrooms, p.bathrooms, p.area_m2, p.status, p.is_published ? 'Sí' : 'No', p.created_at];
    });
    const date = new Date().toISOString().slice(0, 10);
    downloadCSV('propiedades-' + date + '.csv', rows, headers);
    showToast('Propiedades exportadas (' + rows.length + ')');
  };

  window.exportTasacionesCSV = async function() {
    if (!window.supabaseClient) return;
    /* L1 auditoría 19/12/2026: paginación real (mismo capped silencioso de
       PostgREST a 1000 que exportPropertiesCSV). */
    const tq = window.supabaseClient
      .from('tasaciones')
      .select('id, title, status, type, created_at, updated_at, valuation_usd, property_id, owner_id, data')
      .order('created_at', { ascending: false });
    const data = [];
    let error = null;
    for (let p = 0; p < 10; p++) {
      const r = await tq.range(p * 1000, p * 1000 + 999);
      if (r.error) { error = r.error; break; }
      data.push(...(r.data || []));
      if (!r.data || r.data.length < 1000) break;
    }
    if (error) { showToast('Error exportando: ' + error.message, 'error'); return; }
    const propIds = [...new Set((data || []).map(t => t.property_id).filter(Boolean))];
    const ownerIds = [...new Set((data || []).map(t => t.owner_id).filter(Boolean))];
    const [propsRes, ownersRes, prefsRes] = await Promise.all([
      propIds.length ? window.supabaseClient.from('properties').select('id, property_code, title').in('id', propIds) : { data: [] },
      ownerIds.length ? window.supabaseClient.from('owners').select('id, full_name').in('id', ownerIds) : { data: [] },
      window.supabaseClient.from('app_settings').select('value').eq('key', 'preferences').maybeSingle()
    ]);
    const usdRate = Number(prefsRes.data?.value?.usd_rate) || 0;
    const propMap = new Map((propsRes.data || []).map(p => [p.id, p]));
    const ownerMap = new Map((ownersRes.data || []).map(o => [o.id, o]));
    const getValuation = (t) => {
      let v = t.valuation_usd;
      if (!v && t.data && typeof t.data === 'object') {
        v = t.data.valuation_usd || t.data.final_valuation || null;
        if (!v && window.BH_TasacionCalc) {
          const r = window.BH_TasacionCalc.compute(t.data);
          v = r && r.valorFinal;
        }
      }
      return v || '';
    };
    const headers = ['ID', 'Título', 'Tipo', 'Estado', 'Propiedad', 'Propietario', 'Valor Estimado (USD)', 'Valor Estimado (ARS)', 'Fecha creación', 'Última edición'];
    const rows = data.map(function(t) {
      const prop = t.property_id ? propMap.get(t.property_id) : null;
      const propName = prop ? (prop.property_code || '') + ' - ' + (prop.title || '') : '';
      const owner = t.owner_id ? ownerMap.get(t.owner_id) : null;
      const val = getValuation(t);
      const valArs = val && usdRate > 0 ? Math.round(val * usdRate) : '';
      return [t.id, t.title, t.type || '', t.status, propName, owner?.full_name || '', val, valArs, t.created_at, t.updated_at];
    });
    const date = new Date().toISOString().slice(0, 10);
    downloadCSV('tasaciones-' + date + '.csv', rows, headers);
    showToast('Tasaciones exportadas (' + rows.length + ')');
  };

  // --- SUPERVISIÓN CSV EXPORTS ---
  window.exportSupAlertsCSV = async function() {
    if (!window.supabaseClient) return;
    try {
      const { data, error } = await window.supabaseClient.from('supervision_alerts').select('*').order('created_at', { ascending: false });
      if (error) throw error;
      const headers = ['ID', 'Severidad', 'Tipo', 'Usuario', 'Usuario ID', 'Módulo', 'Descripción', 'Evidencia', 'Estado', 'Asignado a', 'Creado', 'Actualizado', 'Notas'];
      const rows = (data || []).map(a => [
        a.id,
        a.severity,
        a.alert_type || a.rule_name,
        a.user_name || '',
        a.user_id || '',
        a.module || '',
        a.description || '',
        a.evidence ? JSON.stringify(a.evidence) : '',
        a.status,
        a.assigned_to || '',
        a.created_at,
        a.updated_at,
        a.notes || ''
      ]);
      const date = new Date().toISOString().slice(0, 10);
      downloadCSV('supervision-alertas-' + date + '.csv', rows, headers);
      showToast('Alertas exportadas (' + rows.length + ')', 'success');
    } catch (err) { showToast('Error: ' + err.message, 'error'); }
  };

  window.exportSupUsersCSV = async function() {
    if (!window.supabaseClient) return;
    try {
      const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const [auditRes, profilesRes] = await Promise.all([
        window.supabaseClient.from('audit_log').select('user_id, action, status, created_at, metadata').gte('created_at', weekAgo),
        window.supabaseClient.from('profiles').select('id, full_name, email, role')
      ]);
      if (auditRes.error) throw auditRes.error;
      if (profilesRes.error) throw profilesRes.error;
      const audit = auditRes.data || [];
      const profiles = profilesRes.data || [];
      const profileMap = new Map(profiles.map(p => [p.id, p]));

      const userStats = {};
      audit.forEach(a => {
        const uid = a.user_id || 'unknown';
        if (!userStats[uid]) userStats[uid] = { actions: 0, errors: 0, sensitive: 0, exports: 0, bulk: 0, lastActivity: null };
        userStats[uid].actions++;
        if (a.status === 'error' || a.status === 'critical') userStats[uid].errors++;
        if (a.metadata?.sensitive === true) userStats[uid].sensitive++;
        if (a.action === 'export' || a.action?.includes('export')) userStats[uid].exports++;
        if (a.action?.includes('bulk') || a.metadata?.bulk === true) userStats[uid].bulk++;
        const ts = a.created_at ? new Date(a.created_at).getTime() : 0;
        if (ts > (userStats[uid].lastActivity || 0)) userStats[uid].lastActivity = ts;
      });

      const { data: alerts } = await window.supabaseClient.from('supervision_alerts').select('user_id').eq('status', 'open');
      const alertCounts = {};
      (alerts || []).forEach(a => { alertCounts[a.user_id] = (alertCounts[a.user_id] || 0) + 1; });

      const headers = ['Usuario ID', 'Nombre', 'Email', 'Rol', 'Acciones (7d)', 'Errores', 'Sensibles', 'Exportaciones', 'Masivas', 'Última actividad', 'Alertas abiertas'];
      const rows = Object.entries(userStats).map(([uid, stats]) => {
        const profile = profileMap.get(uid);
        return [
          uid,
          profile?.full_name || profile?.email || uid,
          profile?.email || '',
          profile?.role || '',
          stats.actions,
          stats.errors,
          stats.sensitive,
          stats.exports,
          stats.bulk,
          stats.lastActivity ? new Date(stats.lastActivity).toISOString() : '',
          alertCounts[uid] || 0
        ];
      });
      const date = new Date().toISOString().slice(0, 10);
      downloadCSV('supervision-usuarios-' + date + '.csv', rows, headers);
      showToast('Usuarios supervisión exportados (' + rows.length + ')', 'success');
    } catch (err) { showToast('Error: ' + err.message, 'error'); }
  };

  window.exportSupModulesCSV = async function() {
    if (!window.supabaseClient) return;
    try {
      const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await window.supabaseClient.from('audit_log').select('module, action, status, user_id').gte('created_at', weekAgo);
      if (error) throw error;
      const audit = data || [];

      const modStats = {};
      audit.forEach(a => {
        const mod = a.module || 'general';
        if (!modStats[mod]) modStats[mod] = { total: 0, errors: 0, actions: new Set(), users: new Set() };
        modStats[mod].total++;
        modStats[mod].actions.add(a.action);
        modStats[mod].users.add(a.user_id);
        if (a.status === 'error' || a.status === 'critical') modStats[mod].errors++;
      });

      const headers = ['Módulo', 'Total acciones', 'Usuarios únicos', 'Acciones únicas', 'Errores', 'Tasa error %'];
      const rows = Object.entries(modStats).map(([mod, stats]) => {
        const errorRate = stats.total > 0 ? ((stats.errors / stats.total) * 100).toFixed(1) : 0;
        return [mod, stats.total, stats.users.size, stats.actions.size, stats.errors, errorRate + '%'];
      });
      const date = new Date().toISOString().slice(0, 10);
      downloadCSV('supervision-modulos-' + date + '.csv', rows, headers);
      showToast('Módulos supervisión exportados (' + rows.length + ')', 'success');
  } catch (err) { showToast('Error: ' + err.message, 'error'); }
};

window.exportAnomaliesCSV = async function() {
  if (!window.supabaseClient) return;
  try {
    const timeWindow = $('#anomTimeWindow')?.value || '1 hour';
    const { data, error } = await window.supabaseClient.from('supervision_anomalies').select('*').eq('time_window', timeWindow).order('created_at', { ascending: false });
    if (error) throw error;
    const headers = ['ID', 'Módulo', 'Usuario', 'Acción', 'Métrica', 'Ventana', 'Observado', 'Esperado', 'Desv. Est.', 'Z-Score', 'Percentil', 'Severidad', 'Estado', 'Creada', 'Reconocida', 'Resuelta', 'Evidencia'];
    const rows = (data || []).map(a => [a.id, a.module || '', a.user_id || '', a.action || '', a.metric || '', a.time_window || '', a.observed_value, a.expected_mean, a.expected_stddev, a.z_score, a.percentile_rank, a.severity, a.status, a.created_at, a.acknowledged_at, a.resolved_at, JSON.stringify(a.evidence || {})]);
    const date = new Date().toISOString().slice(0, 10);
    downloadCSV('supervision-anomalias-' + date + '.csv', rows, headers);
    showToast('Anomalías exportadas (' + rows.length + ')', 'success');
  } catch (err) { showToast('Error: ' + err.message, 'error'); }
};

/* ------------------------------------------------
   15. TOAST NOTIFICATIONS
   ------------------------------------------------ */
  function showToast(message, type = 'success') {
    const toast = $('#toastMsg');
    const text = $('#toastText');
    if (!toast || !text) return;

    const icons = {
      success: 'fas fa-circle-check',
      error: 'fas fa-circle-exclamation',
      info: 'fas fa-circle-info',
      warning: 'fas fa-triangle-exclamation',
    };
    const colors = {
      success: 'var(--accent)',
      error: 'var(--danger)',
      info: '#3B82F6',
      warning: 'var(--warning)',
    };

    const iconEl = toast.querySelector('i');
    if (iconEl) {
      iconEl.className = icons[type] || icons.success;
      iconEl.style.color = colors[type] || colors.success;
    }
    text.textContent = message;
    toast.classList.add('is-visible');

    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove('is-visible');
    }, 4000);
  }

  /* ------------------------------------------------
     16. QUICK ACTIONS & GLOBAL SEARCH
     ------------------------------------------------ */
  $$('.quick-action-chip[data-action]').forEach(chip => {
    on(chip, 'click', () => {
      const action = chip.dataset.action;
      switch (action) {
        case 'openPropertyModal':
          editingPropertyId = null;
          resetPropertyForm();
          openModal('propertyModal');
          break;
        case 'openLeadModal':
          editingLeadId = null;
          $('#leadForm')?.reset();
          loadAgentSelect($('#leadBrokerSelect'));
          loadPropertySelect($('#leadPropertySelect'));
          openModal('leadModal');
          break;
        case 'openVisitModal':
          editingVisitId = null;
          $('#visitForm')?.reset();
          loadAgentSelect($('#visitBrokerSelect'));
          loadPropertySelect($('#visitPropertySelect'));
          openModal('visitModal');
          break;
        case 'openOwnerModal':
          if (window.adminApp && window.adminApp.openNewOwner) { window.adminApp.openNewOwner(); break; }
          editingOwnerId = null;
          $('#ownerForm')?.reset();
          openModal('ownerModal');
          break;
        case 'goToCMS':
          navigateTo('tab-sitio-web');
          break;
        case 'goToAgenda':
          navigateTo('tab-agenda');
          break;
        case 'goToLeads':
          navigateTo('tab-leads');
          break;
        case 'goToAgents':
          navigateTo('tab-agentes');
          break;
        case 'goToDashboard':
          navigateTo('tab-dashboard');
          break;
        case 'goToAlquileres':
          navigateTo('tab-alquileres');
          break;
      }
    });
  });

  /* Dashboard quick-view buttons */
  $$('[data-action="goToAgenda"], [data-action="goToLeads"], [data-action="goToAgents"], [data-action="goToAlquileres"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.action;
      if (action === 'goToAgenda') navigateTo('tab-agenda');
      else if (action === 'goToLeads') navigateTo('tab-leads');
      else if (action === 'goToAgents') navigateTo('tab-agentes');
      else if (action === 'goToAlquileres') navigateTo('tab-alquileres');
    });
  });

  /* ------------------------------------------------
     16.5. CHAT REDES SOCIALES (Zernio Inbox)
     ------------------------------------------------ */
  document.body.dataset.bhChatVarsStart = 'true';
  let _chatRealtimeChannel = null;
  let _chatOldestAt = null; /* occurred_at del mensaje más viejo cargado (paginación "Cargar anteriores") */
  let _coreRealtimeChannel = null;
  let _chatCurrentConv = null;

  let _chatConversationsCache = [];
  let _chatPlatformFilter = 'all';
  let _chatSearchTerm = '';
  let _chatUnreadTotal = 0;
  let _pendingSendTempId = null;
  let _chatListenersBound = false;
  let _chatShowClosed = false; /* toggle "Ver cerradas" (bandeja de archivadas) */
  let _lastIncomingToastAt = 0;

  window.__chatTeardown = function () {
    if (_chatRealtimeChannel) { try { _chatRealtimeChannel.unsubscribe(); } catch {} _chatRealtimeChannel = null; }
    _chatCurrentConv = null;
    _pendingSendTempId = null;
    _chatConversationsCache = [];
  };
  document.body.dataset.bhBeforeLoadChatRedes = 'true';

async function loadChatRedes() {
    if (!currentUser || !window.supabaseClient) return;
    if (currentProfile?.role !== 'super_admin') {
      showToast('Acceso denegado: solo super_admin', 'error');
      navigateTo('tab-dashboard');
      return;
    }

    /* Notificación sonora al llegar un mensaje entrante (03/12/2026): un blip
       corto por WebAudio (sin archivos externos, sin depender de la red). Se
       reproduce solo cuando hay actividad nueva de otro contacto. */
    let _chatAudioCtx = null;
    function playChatNotification() {
      try {
        if (!_chatAudioCtx) _chatAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const ctx = _chatAudioCtx;
        if (ctx.state === 'suspended') ctx.resume();
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(880, ctx.currentTime);
        o.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.12);
        g.gain.setValueAtTime(0.0001, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
        o.connect(g); g.connect(ctx.destination);
        o.start(); o.stop(ctx.currentTime + 0.2);
      } catch (_) { /* audio no disponible: no bloquea nada */ }
    }

    /* Notificaciones desktop nativas (03/12/2026): si la pestaña del admin está
       en segundo plano y llega un mensaje entrante, se muestra una notificación
       del navegador (además del toast y el blip). Permiso pedido una sola vez
       al entrar al chat. Si el usuario no la concede, queda solo el toast. */
    let _chatNotifAsked = false;
    function ensureChatNotificationPermission() {
      try {
        if (_chatNotifAsked || !('Notification' in window)) return;
        _chatNotifAsked = true;
        if (Notification.permission === 'default') Notification.requestPermission();
      } catch (_) { /* no-op */ }
    }
    function notifyChatDesktop(contactName, preview) {
      try {
        if (!('Notification' in window) || Notification.permission !== 'granted') return;
        if (!document.hidden) return; // solo si la pestaña está en segundo plano
        const n = new Notification(contactName || 'Nuevo mensaje', {
          body: (preview || '').slice(0, 120),
          tag: 'bh-chat-' + Date.now(),
          icon: '/assets/images/favicon.ico',
        });
        n.onclick = () => { window.focus(); n.close(); };
      } catch (_) { /* no-op */ }
    }

    /* Paginación del chat: los ÚLTIMOS 50 mensajes + "Cargar anteriores".
       Declarado al INICIO del módulo (antes de cualquier await) para que no
       quede en TDZ si algo falla durante el boot. */
    const CHAT_PAGE_SIZE = 50;

    // Referencias DOM
    const searchEl = $('#chatSearch');
    const listEl = $('#chatConversationsList');
    const messagesEl = $('#chatMessages');
    const headerEl = $('#chatHeader');
    const composerEl = $('.chat-composer');
    const contactNameEl = $('.chat-contact-name');
    const platformBadgeEl = $('.chat-platform-badge');
    const accountBadgeEl = $('.chat-account-badge');
    const syncBtn = $('#btnSyncChat');
    const syncStatusEl = $('#chatSyncStatus');
    const markReadBtn = $('#btnMarkRead');
    const composerTextarea = $('#chatComposer');
    const sendBtn = $('#btnSendMessage');
    const filterChips = $$('.filter-chip');
    const composerHint = $('#composerPlatformHint');

    // Reset estado
    _chatCurrentConv = null;
    _pendingSendTempId = null;
    headerEl.style.display = 'none';
    composerEl.style.display = 'none';
    messagesEl.innerHTML = '<div class="chat-empty" style="text-align:center; padding:60px 20px; color:var(--text-dim); flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:12px;"><i class="fas fa-comments" style="font-size:48px; opacity:0.3;"></i><p>Selecciona una conversación para comenzar</p></div>';

    // Permiso de notificaciones desktop (una sola vez al entrar al chat).
    ensureChatNotificationPermission();

    // Cargar cuentas para filtro
    const { data: accounts } = await window.supabaseClient
      .from('zernio_accounts')
      .select('zernio_account_id, platform, username, status')
      .eq('status', 'connected');

    // Eventos: búsqueda (solo se enganchan una vez; loadChatRedes se re-ejecuta cada vez que se entra a la pestaña)
    if (!_chatListenersBound) {
      on(searchEl, 'input', debounce(() => {
        _chatSearchTerm = searchEl.value.toLowerCase().trim();
        renderConversations();
      }, 150));

      // Eventos: filtros plataforma
      filterChips.forEach(chip => {
on(chip, 'click', () => {
          filterChips.forEach(c => c.classList.remove('active'));
          chip.classList.add('active');
          _chatPlatformFilter = chip.dataset.platform;
          renderConversations();
        });
      });

      // Evento: sincronizar
      syncBtn?.addEventListener('click', async () => {
        syncBtn.disabled = true;
        syncBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sincronizando...';
        syncStatusEl.textContent = 'Sincronizando...';

        try {
          // 1. Listar cuentas desde Zernio
          const accountsRes = await fetch(`${window.BH_CONFIG.SUPABASE_URL}/functions/v1/zernio-proxy`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${(await window.supabaseClient.auth.getSession()).data.session?.access_token}` },
            body: JSON.stringify({ action: 'list_accounts' })
          });
          const accountsData = await accountsRes.json();
          if (!accountsRes.ok) throw new Error(accountsData.error || 'Error listando cuentas');

          // 2. Backfill conversaciones
          const convRes = await fetch(`${window.BH_CONFIG.SUPABASE_URL}/functions/v1/zernio-proxy`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${(await window.supabaseClient.auth.getSession()).data.session?.access_token}` },
            body: JSON.stringify({ action: 'backfill_conversations' })
          });
          const convData = await convRes.json();
          if (!convRes.ok) throw new Error(convData.error || 'Error backfill conversaciones');

          // 3. Backfill mensajes (opcional, más lento)
          // TODO: podríamos backfill mensajes de conversaciones recientes

          syncStatusEl.textContent = `OK: ${accountsData.count} cuentas, ${convData.total} conversaciones`;
          showToast('Sincronización completada', 'success');
          loadConversations();
        } catch (err) {
          syncStatusEl.textContent = 'Error: ' + err.message;
          showToast('Error en sincronización: ' + err.message, 'error');
        } finally {
          syncBtn.disabled = false;
          syncBtn.innerHTML = '<i class="fas fa-arrows-rotate"></i> Sincronizar Ahora';
        }
      });

      // Eventos composer
      composerTextarea?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          sendMessage();
        }
      });

      /* Búsqueda dentro de la conversación abierta (03/12/2026): filtra las
         burbujas visibles por texto (cliente, sin tocar la DB). Si el texto
         buscado está en mensajes más viejos, "Cargar anteriores" los trae. */
      const msgSearchEl = $('#chatMsgSearch');
      if (msgSearchEl && !msgSearchEl.dataset.bound) {
        msgSearchEl.dataset.bound = '1';
        msgSearchEl.addEventListener('input', debounce(() => {
          const q = msgSearchEl.value.toLowerCase().trim();
          (messagesEl.querySelectorAll('.chat-bubble') || []).forEach(b => {
            if (!q) { b.style.display = ''; return; }
            const match = (b.textContent || '').toLowerCase().includes(q);
            b.style.display = match ? '' : 'none';
          });
        }, 150));
      }

      if (composerTextarea && !composerTextarea.dataset.autosizeBound) {
        composerTextarea.dataset.autosizeBound = '1';
        composerTextarea.addEventListener('input', () => {
          composerTextarea.style.height = 'auto';
          composerTextarea.style.height = Math.min(composerTextarea.scrollHeight, 120) + 'px';
          try {
            if (_chatCurrentConv?.id) sessionStorage.setItem('chatDraft:' + _chatCurrentConv.id, composerTextarea.value);
          } catch (_) {}
          sendTypingIndicator();
        });
      }

      sendBtn?.addEventListener('click', sendMessage);
      markReadBtn?.addEventListener('click', markReadCurrent);

      // Toggle "Ver cerradas" (bandeja de archivadas).
      const showClosedChk = $('#chatShowClosed');
      if (showClosedChk && !showClosedChk.dataset.bound) {
        showClosedChk.dataset.bound = '1';
        showClosedChk.addEventListener('change', () => {
          _chatShowClosed = !!showClosedChk.checked;
          _chatCurrentConv = null;
          headerEl.style.display = 'none';
          composerEl.style.display = 'none';
          loadConversations();
        });
      }

      _chatListenersBound = true;
    }

    // Cargar conversaciones inicial
    await loadConversations();

    // Realtime: blindado — si falla la suscripción NO puede abortar el módulo
    // (antes: un throw acá dejaba CHAT_PAGE_SIZE sin inicializar y el chat
    // moría con "Cannot access 'CHAT_PAGE_SIZE' before initialization").
    try { setupRealtime(); } catch (e) { logError('chat setupRealtime error:', e); }
    try { setupCoreRealtime(); } catch (e) { logError('chat setupCoreRealtime error:', e); }

    // Funciones auxiliares
    async function loadConversations() {
      invalidateSearchCache();
      if (!listEl) return;
      listEl.innerHTML = '<div class="chat-empty" style="text-align:center; padding:40px 20px; color:var(--text-dim);">Cargando conversaciones...</div>';
      try {
        const { data, error } = await window.supabaseClient
          .from('zernio_conversations')
          .select('id, account_id, contact_name, contact_handle, contact_avatar, platform, last_message_at, last_message_preview, unread_count, status')
          .eq('status', _chatShowClosed ? 'closed' : 'open')
          .order('last_message_at', { ascending: false, nullsFirst: false })
          .limit(100);
        if (error) throw error;
        renderConversations(data || []);
      } catch (err) {
        logError('loadConversations error:', err);
        /* Con botón de reintento (antes quedaba un texto muerto y había que
           recargar la página entera). */
        listEl.innerHTML = '<div class="chat-empty" style="text-align:center; padding:40px 20px; color:var(--danger);">Error al cargar conversaciones</div>' +
          '<div style="text-align:center;"><button type="button" id="btnChatRetryLoad" style="padding:6px 14px; font-size:12px; border:1px solid var(--border-input); border-radius:999px; background:transparent; color:var(--accent); cursor:pointer;"><i class="fas fa-rotate-right"></i> Reintentar</button></div>';
        const retryBtn = document.getElementById('btnChatRetryLoad');
        if (retryBtn) retryBtn.onclick = () => loadConversations();
      }
    }

    function renderConversations(convs = null) {
      if (!listEl) return;
      if (convs) { _chatConversationsCache = convs; }

      let conversations = _chatConversationsCache || [];
      if (!conversations.length) {
        listEl.innerHTML = '<div class="chat-empty" style="text-align:center; padding:40px 20px; color:var(--text-dim);">No hay conversaciones</div>';
        return;
      }

      // Filtrar
      if (_chatSearchTerm) {
        const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
        const q = norm(_chatSearchTerm);
        const normCache = new Map();
        const normOf = (s) => { if (!normCache.has(s)) normCache.set(s, norm(s)); return normCache.get(s); };
        conversations = conversations.filter(c =>
          normOf(c.contact_name).includes(q) || normOf(c.contact_handle).includes(q)
        );
      }
      const accByPlatform = new Map((accounts || []).map(a => [a.zernio_account_id, a]));
      if (_chatPlatformFilter !== 'all') {
        conversations = conversations.filter(c => {
          if (c.platform === _chatPlatformFilter) return true;
          const acc = accByPlatform.get(c.account_id);
          return acc?.platform === _chatPlatformFilter;
        });
      }

      /* Orden por actividad reciente también al re-renderizar (enviar un
         mensaje o un update realtime debe subir la conversación arriba). */
      conversations = conversations.slice().sort((a, b) => {
        const ta = a.last_message_at ? new Date(a.last_message_at).getTime() : 0;
        const tb = b.last_message_at ? new Date(b.last_message_at).getTime() : 0;
        return tb - ta;
      });

      if (!conversations.length) {
        listEl.innerHTML = '<div class="chat-empty" style="text-align:center; padding:40px 20px; color:var(--text-dim);">' + ((_chatSearchTerm || _chatPlatformFilter !== 'all') ? 'Sin resultados para el filtro activo' : 'No hay conversaciones') + '</div>';
        _chatUnreadTotal = (_chatConversationsCache || []).reduce((sum, c) => sum + (c.unread_count || 0), 0);
        updateSidebarChatBadge();
        return;
      }
      _chatUnreadTotal = (_chatConversationsCache || []).reduce((sum, c) => sum + (c.unread_count || 0), 0);
      updateSidebarChatBadge();

      // Build with DOM to avoid innerHTML sink — all dynamic values already escaped via esc()
      // Map accounts for O(1) lookup instead of array.find() in loop
      const accountById = new Map((accounts || []).map(a => [a.zernio_account_id, a]));
      listEl.innerHTML = '';
      const frag = document.createDocumentFragment();
      for (const c of conversations) {
        const acc = accountById.get(c.account_id);
        const platformIcon = getPlatformIcon(acc?.platform);
        const platformLabel = acc?.platform || '—';
        const timeAgo = c.last_message_at ? formatRelativeTime(c.last_message_at) : '—';
        const unread = c.unread_count || 0;
        const isActive = _chatCurrentConv?.id === c.id;

        const item = document.createElement('div');
        item.className = `chat-conv-item ${isActive ? 'active' : ''}`;
        item.dataset.convId = c.id;
        item.style.cssText = `
          display:flex; gap:10px; padding:12px; border-radius:10px; cursor:pointer;
          transition:background 0.15s; border:1px solid ${isActive ? 'var(--accent)' : 'transparent'};
          background:${isActive ? 'rgba(31,200,195,0.1)' : 'rgba(255,255,255,0.02)'};
        `;

        const iconWrap = document.createElement('div');
        iconWrap.style.cssText = 'width:40px; height:40px; border-radius:50%; background:rgba(31,200,195,0.15); display:flex; align-items:center; justify-content:center; flex-shrink:0; overflow:hidden;';
        /* Avatar del contacto (03/12/2026): si hay foto, se muestra; si no o si
           falla la carga, se cae al icono de la plataforma. */
        if (c.contact_avatar) {
          const av = document.createElement('img');
          av.src = c.contact_avatar;
          av.alt = '';
          av.style.cssText = 'width:100%; height:100%; object-fit:cover; border-radius:50%;';
          av.addEventListener('error', () => { iconWrap.innerHTML = platformIcon; });
          iconWrap.appendChild(av);
        } else {
          iconWrap.innerHTML = platformIcon;
        }

        const contentWrap = document.createElement('div');
        contentWrap.style.cssText = 'flex:1; min-width:0;';

        const nameRow = document.createElement('div');
        nameRow.style.cssText = 'display:flex; justify-content:space-between; gap:8px;';
        const nameEl = document.createElement('span');
        nameEl.style.cssText = 'font-weight:600; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;';
        nameEl.textContent = c.contact_name || 'Sin nombre';
        const timeEl = document.createElement('span');
        timeEl.style.cssText = 'font-size:11px; color:var(--text-dim); white-space:nowrap;';
        timeEl.textContent = timeAgo;
        nameRow.append(nameEl, timeEl);

        const previewRow = document.createElement('div');
        previewRow.style.cssText = 'display:flex; justify-content:space-between; gap:8px; margin-top:4px;';
        const previewEl = document.createElement('span');
        previewEl.style.cssText = 'font-size:12px; color:var(--text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;';
        previewEl.textContent = c.last_message_preview || '';
        const platformEl = document.createElement('span');
        platformEl.style.cssText = 'font-size:10px; color:var(--text-dim); white-space:nowrap;';
        platformEl.textContent = platformLabel;
        previewRow.append(previewEl, platformEl);

        contentWrap.append(nameRow, previewRow);
        item.append(iconWrap, contentWrap);

        if (unread > 0) {
          const badge = document.createElement('span');
          badge.className = 'chat-unread-badge';
          badge.style.cssText = 'background:var(--accent); color:#fff; font-size:11px; font-weight:700; padding:2px 6px; border-radius:10px; min-width:18px; text-align:center;';
          badge.textContent = String(unread);
          item.append(badge);
        }

        frag.appendChild(item);
      }
      listEl.appendChild(frag);

      // Click handlers
      $$('#chatConversationsList .chat-conv-item').forEach(item => {
        on(item, 'click', () => openConversation(item.dataset.convId));
      });
    }

    async function openConversation(convId) {
      const { data, error } = await window.supabaseClient
        .from('zernio_conversations')
        .select('*, account:zernio_accounts(platform, username)')
        .eq('id', convId)
        .single();
      if (error || !data) { showToast('No se pudo abrir la conversación', 'error'); return; }

      _chatCurrentConv = data;
      _chatOldestAt = null; /* reset de la paginación al cambiar de conversación */

      // Match chat ↔ CRM por teléfono/handle
      let matchedLead = null;
      try {
        const digits = String(data.contact_handle || '').replace(/\D/g, '');
        if (digits.length >= 6) {
          const last8 = digits.slice(-8);
          const leadRes = await window.supabaseClient
            .from('leads')
            .select('id, full_name, stage')
            .or('phone.ilike.%' + last8 + '%,whatsapp.ilike.%' + last8 + '%')
            .is('deleted_at', null)
            .limit(1)
            .maybeSingle();
          matchedLead = leadRes?.data || null;
        }
      } catch (err) {
        /* B1 auditoría 19/12/2026: antes catch mudo — el match lead↔conversación
           fallaba sin rastro (el banner simplemente no aparecía). */
        logWarn('[chat] match lead↔conversación:', err);
      }

      // UI
      headerEl.style.display = 'flex';
      composerEl.style.display = 'block';
      document.querySelector('.chat-empty')?.remove();
      renderChatLeadBanner(matchedLead, data);

      const acc = data.account;
      contactNameEl.textContent = data.contact_name || 'Sin nombre';
      /* Avatar en el header de la conversación (junto al nombre). */
      let headerAvatar = document.getElementById('chatHeaderAvatar');
      if (data.contact_avatar) {
        if (!headerAvatar) {
          headerAvatar = document.createElement('img');
          headerAvatar.id = 'chatHeaderAvatar';
          headerAvatar.alt = '';
          headerAvatar.style.cssText = 'width:36px;height:36px;border-radius:50%;object-fit:cover;margin-right:10px;flex-shrink:0;';
          contactNameEl.parentNode.insertBefore(headerAvatar, contactNameEl);
          contactNameEl.parentNode.style.display = 'flex';
          contactNameEl.parentNode.style.alignItems = 'center';
        }
        headerAvatar.src = data.contact_avatar;
        headerAvatar.style.display = 'block';
      } else if (headerAvatar) {
        headerAvatar.style.display = 'none';
      }
      platformBadgeEl.innerHTML = getPlatformIcon(data.account?.platform) + ' ' + (data.account?.platform || '—');
      accountBadgeEl.textContent = data.account?.username ? '@' + data.account.username : '—';

      let lastInAt = null; try { const { data: lastIn } = await window.supabaseClient.from('zernio_messages').select('occurred_at').eq('conversation_id', convId).eq('direction', 'in').order('occurred_at', { ascending: false }).limit(1).maybeSingle(); lastInAt = lastIn?.occurred_at || null; } catch (e) { logError('Chat last-in-query failed:', e); }

      const windowClosed = lastInAt ? (Date.now() - new Date(lastInAt).getTime() > 24 * 60 * 60 * 1000) : true;
      const platform = data.account?.platform || 'desconocido';
      const isWindowed = platform === 'whatsapp' || platform === 'instagram';
      const blocked = windowClosed && isWindowed;

      if (blocked) {
        /* 03/12/2026 (pedido del dueño): el composer NO se bloquea más por la
           ventana de 24h. Se muestra el aviso y se deja escribir/enviar: si
           Meta rechaza, el error real llega en la respuesta del proxy (antes
           el dueño no podía NI escribir al entrar a un chat viejo). */
        composerHint.innerHTML = '<i class="fas fa-clock"></i> ' + platform + ' · fuera de ventana 24h — Meta puede rechazar el envío (se intenta igual)';
        composerHint.style.color = 'var(--warning)';
      } else if (data.account?.username) {
        composerHint.innerHTML = '<i class="fas fa-check-circle" style="color:var(--accent);"></i> ' + platform + ' · ventana abierta';
        composerHint.style.color = 'var(--text-dim)';
      } else {
        composerHint.textContent = platform;
        composerHint.style.color = 'var(--text-dim)';
      }

      composerTextarea.disabled = false;
      sendBtn.disabled = false;
      composerTextarea.placeholder = 'Escribe tu respuesta...';

      const attachBtnEl = $('#btnAttachFile');
      const attachInput = $('#chatAttachmentInput');
      const attachPreview = $('#chatAttachPreview');
      if (attachBtnEl && attachInput) {
        attachBtnEl.disabled = false;
        attachBtnEl.onclick = () => attachInput.click();
        attachInput.onchange = () => {
          const file = attachInput.files?.[0];
          if (!file) return;
          if (file.size > 10 * 1024 * 1024) { showToast('Archivo máximo 10MB', 'error'); attachInput.value = ''; return; }
          if (attachPreview?.dataset.url) URL.revokeObjectURL(attachPreview.dataset.url);
          const url = URL.createObjectURL(file);
          if (attachPreview) {
            const ext = (file.name.split('.').pop() || '').toLowerCase();
            const type = file.type.startsWith('image') ? 'image' : file.type.startsWith('video') ? 'video' : file.type.startsWith('audio') ? 'audio' : 'file';
            attachPreview.innerHTML = `<span style="display:flex;align-items:center;gap:6px;"><i class="fas fa-paperclip" style="color:var(--accent);"></i> <span style="flex:1;overflow:hidden;text-overflow:ellipsis;">${esc(file.name)} (${(file.size/1024).toFixed(0)} KB)</span><button type="button" data-action="clearAttachment" style="background:none;border:none;color:var(--danger);cursor:pointer;"><i class="fas fa-times"></i></button></span>`;
            attachPreview.dataset.type = type;
            attachPreview.dataset.url = url;
            attachPreview.dataset.name = file.name;
            attachPreview.style.display = 'flex';
          }
        };
      }

      if (data.unread_count > 0) {
        await markRead(convId);
        data.unread_count = 0;
        const cached = (_chatConversationsCache || []).find(c => c.id === convId);
        if (cached) cached.unread_count = 0;
        _chatUnreadTotal = (_chatConversationsCache || []).reduce((sum, c) => sum + (c.unread_count || 0), 0);
        updateSidebarChatBadge();
      }

      try {
        const draft = sessionStorage.getItem('chatDraft:' + convId) || '';
        if (composerTextarea) { composerTextarea.value = draft; composerTextarea.style.height = 'auto'; }
      } catch (_) {}

      // Cargar mensajes
      await loadMessages(convId);

      // Actualizar lista visual
      $$('#chatConversationsList .chat-conv-item').forEach(el => {
        el.classList.toggle('active', el.dataset.convId === convId);
        const badge = el.querySelector('.chat-unread-badge');
        if (badge) badge.remove();
      });

      // Chat sidebar actions
      const createLeadBtn = $('#btnChatCreateLead');
      const scheduleVisitBtn = $('#btnChatScheduleVisit');
      const assignBrokerBtn = $('#btnChatAssignBroker');

      /* Cerrar / reabrir conversación (03/12/2026): el botón alterna según el
         estado. Cerrar la archiva; reabrir la devuelve a la bandeja de abiertas. */
      const closeConvBtn = $('#btnChatClose');
      if (closeConvBtn) {
        const isClosed = data.status === 'closed';
        closeConvBtn.innerHTML = isClosed ? '<i class="fas fa-box-open"></i>' : '<i class="fas fa-box-archive"></i>';
        closeConvBtn.title = isClosed ? 'Reabrir conversación' : 'Cerrar conversación';
        closeConvBtn.style.color = isClosed ? 'var(--accent)' : 'var(--warning)';
        closeConvBtn.onclick = async () => {
          if (!_chatCurrentConv) return;
          const cerrar = _chatCurrentConv.status !== 'closed';
          const ok = window.__BH?.showConfirmDialog
            ? await window.__BH.showConfirmDialog({
                title: cerrar ? 'Cerrar conversación' : 'Reabrir conversación',
                message: cerrar
                  ? 'Se cierra la conversación y sale de la bandeja de abiertas. Si el contacto escribe de nuevo, vuelve a abrirse.'
                  : 'La conversación vuelve a la bandeja de abiertas.',
                confirmText: cerrar ? 'Cerrar' : 'Reabrir',
                danger: cerrar,
              })
            : true;
          if (!ok) return;
          try {
            const nuevoEstado = cerrar ? 'closed' : 'open';
            const { error } = await window.supabaseClient
              .from('zernio_conversations').update({ status: nuevoEstado }).eq('id', _chatCurrentConv.id);
            if (error) throw error;
            _chatConversationsCache = (_chatConversationsCache || []).filter(c => c.id !== _chatCurrentConv.id);
            _chatCurrentConv = null;
            headerEl.style.display = 'none';
            composerEl.style.display = 'none';
            revokeChatBlobUrls();
            messagesEl.innerHTML = '<div class="chat-empty" style="text-align:center; padding:60px 20px; color:var(--text-dim); flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:12px;"><i class="fas fa-comments" style="font-size:48px; opacity:0.3;"></i><p>Selecciona una conversación para comenzar</p></div>';
            renderConversations();
            showToast(cerrar ? 'Conversación cerrada' : 'Conversación reabierta', 'success');
          } catch (err) {
            showToast('No se pudo cambiar el estado: ' + err.message, 'error');
          }
        };
      }

      if (createLeadBtn) {
        createLeadBtn.onclick = async () => {
          if (!_chatCurrentConv) return;
          try {
            const digits = String(_chatCurrentConv.contact_handle || '').replace(/\D/g, '');
            if (digits.length >= 6) {
              const existing = await window.supabaseClient
                .from('leads')
                .select('id, full_name')
                .or('phone.ilike.%' + digits.slice(-8) + '%,whatsapp.ilike.%' + digits.slice(-8) + '%')
                .is('deleted_at', null)
                .limit(1)
                .maybeSingle();
              if (existing?.data) {
                showToast('Ya existe el lead: ' + (existing.data.full_name || ''), 'warning');
                document.querySelector('[data-tab="tab-leads"]')?.click();
                setTimeout(() => { if (window.BH_CRM?.open) window.BH_CRM.open(existing.data.id); }, 500);
                return;
              }
            }
            const normPhone = (window.BH_CRM && window.BH_CRM.telNumber && window.BH_CRM.telNumber(_chatCurrentConv.contact_handle)) || (_chatCurrentConv.contact_handle || '');
            const normWa = (window.BH_CRM && window.BH_CRM.waNumber && window.BH_CRM.waNumber(_chatCurrentConv.contact_handle)) || null;
            const { data: lead, error } = await window.supabaseClient
              .from('leads')
              .insert([{
                full_name: _chatCurrentConv.contact_name || 'Sin nombre',
                phone: normPhone,
                whatsapp: normWa,
                source: 'chat',
                stage: 'nuevo',
                assigned_to: _chatCurrentConv.broker_id || null,
                property_id: _chatCurrentConv.property_id || null,
                notes: `Creado desde chat Zernio (conv: ${_chatCurrentConv.id})`
              }])
              .select()
              .single();
            if (error) throw error;
            showToast('Lead creado: ' + (lead.full_name || lead.id), 'success');
            renderChatLeadBanner({ id: lead.id, full_name: lead.full_name, stage: 'nuevo' }, _chatCurrentConv);
            loadCRM();
            updateSidebarBadges();
          } catch (err) {
            showToast('Error creando lead: ' + err.message, 'error');
          }
        };
      }

      if (scheduleVisitBtn) {
        scheduleVisitBtn.onclick = () => {
          if (!_chatCurrentConv) return;
          window.adminApp.openVisitModal({
            lead_id: null,
            client_name: _chatCurrentConv.contact_name || '',
            client_phone: _chatCurrentConv.contact_handle || '',
            property_id: _chatCurrentConv.property_id || '',
            broker_id: _chatCurrentConv.broker_id || null
          });
        };
      }

      if (assignBrokerBtn) {
        assignBrokerBtn.onclick = async () => {
          if (!_chatCurrentConv) return;
          const { data: agents } = await window.supabaseClient
            .from('agents')
            .select('id, full_name')
            .eq('status', 'activo')
            .is('deleted_at', null)
            .order('full_name');
          if (!agents?.length) { showToast('No hay brokers activos', 'warning'); return; }

          const brokerSelect = $('#brokerAssignSelect');
          const modal = $('#brokerAssignModal');
          if (brokerSelect) {
            /* M3 auditoría 19/12/2026: full_name del broker SIN esc() era un
               sink XSS (datos gestionados por staff; la CSP de admin.html
               tiene 'unsafe-inline' → sin backstop). Regla dura del repo:
               esc() SIEMPRE antes de innerHTML. */
            brokerSelect.innerHTML = '<option value="">— Seleccionar broker —</option>' +
              agents.map(a => `<option value="${esc(a.id)}">${esc(a.full_name)}</option>`).join('');
          }

          openModal('brokerAssignModal');

          const form = $('#brokerAssignForm');
          const handleSubmit = async (e) => {
            e.preventDefault();
            const brokerId = brokerSelect.value;
            if (!brokerId) { showToast('Selecciona un broker', 'warning'); return; }

            const selected = agents.find(a => a.id === brokerId);
            if (!selected) { showToast('Selección inválida', 'warning'); return; }

            try {
              const { error } = await window.supabaseClient
                .from('zernio_conversations')
                .update({ broker_id: selected.id, updated_at: new Date().toISOString() })
                .eq('id', _chatCurrentConv.id);
              if (error) throw error;
              _chatCurrentConv.broker_id = selected.id;
              showToast('Broker asignado: ' + selected.full_name, 'success');
              closeModal('brokerAssignModal');
              form.removeEventListener('submit', handleSubmit);
            } catch (err) {
              showToast('Error asignando broker: ' + err.message, 'error');
            }
          };
          form.addEventListener('submit', handleSubmit);

          const cancelBtn = modal.querySelector('.modal-close-btn');
          const closeHandler = () => {
            closeModal('brokerAssignModal');
            form.removeEventListener('submit', handleSubmit);
          };
          modal.querySelectorAll('.modal-close-btn').forEach(btn => btn.onclick = closeHandler);
        };
      }
    }

    window.adminApp.openChatConversation = openConversation;

    const STAGE_LABELS_LEAD = { nuevo: 'Nuevo', contactado: 'Contactado', calificado: 'Calificado', visita_agendada: 'Visita agendada', visita_realizada: 'Visita realizada', negociacion: 'Negociación', cerrado_ganado: 'Ganado', cerrado_perdido: 'Perdido', en_espera: 'En espera' };
    function renderChatLeadBanner(lead, conv) {
      let banner = document.getElementById('chatLeadBanner');
      if (banner) banner.remove();
      banner = document.createElement('div');
      banner.id = 'chatLeadBanner';
      banner.style.cssText = 'margin:0 16px 8px; padding:10px 14px; border-radius:10px; font-size:12.5px; display:flex; align-items:center; gap:10px; flex-wrap:wrap;';
      if (lead) {
        banner.style.background = 'rgba(31,200,195,0.08)';
        banner.style.border = '1px solid rgba(31,200,195,0.35)';
        banner.innerHTML =
          '<i class="fas fa-user-check" style="color:var(--accent);"></i> ' +
          '<span><strong>' + esc(lead.full_name || 'Lead') + '</strong> ya está en el CRM (' +
          esc(STAGE_LABELS_LEAD[lead.stage] || lead.stage) + ')</span>' +
          '<button type="button" class="btn-action" id="chatOpenLeadCrm" style="margin-left:auto;"><i class="fas fa-arrow-right"></i> Ver en CRM</button>';
        banner.querySelector('#chatOpenLeadCrm').addEventListener('click', () => {
          document.querySelector('[data-tab="tab-leads"]')?.click();
          setTimeout(() => {
            if (window.BH_CRM && window.BH_CRM.open) window.BH_CRM.open(lead.id);
          }, 500);
        });
      } else {
        banner.style.background = 'rgba(250,204,21,0.06)';
        banner.style.border = '1px solid rgba(250,204,21,0.3)';
        banner.innerHTML =
          '<i class="fas fa-user-plus" style="color:#FACC15;"></i> ' +
          '<span style="color:var(--text-secondary);">Este contacto no existe en el CRM</span>';
      }
      const host = document.getElementById('chatMessages') || headerEl?.parentElement;
      if (host && host.parentElement) host.parentElement.insertBefore(banner, host);
    }

    /* Fecha+hora en mensajes de OTROS días (03/12/2026): solo HH:MM para los de
       hoy; "dd/mm hh:mm" para los de días anteriores (contexto temporal real). */
    function fmtMsgTime(iso) {
      if (!iso) return '';
      const d = new Date(iso);
      const now = new Date();
      const sameDay = d.getDate() === now.getDate() && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      const time = d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
      if (sameDay) return time;
      return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) + ' ' + time;
    }

    function bubbleHtml(m) {
      const isOut = m.direction === 'out';
      const ticks = getTicks(m.status);
      return `
        <div class="chat-bubble ${isOut ? 'out' : 'in'}" data-msg-id="${esc(m.id)}" style="
          display:flex; flex-direction:column; max-width:75%; ${isOut ? 'align-self:flex-end; margin-left:auto;' : 'align-self:flex-start; margin-right:auto;'}
        ">
          <div style="background:${m.direction === 'out' ? 'var(--accent)' : 'rgba(255,255,255,0.05)'}; color:#fff; padding:10px 14px; border-radius:${m.direction === 'out' ? '18px 18px 4px 18px' : '18px 18px 18px 4px'}; max-width:100%; word-wrap:break-word;">
            ${renderBody(m)}
          </div>
          <div style="display:flex; align-items:center; gap:6px; margin-top:4px; font-size:10px; color:var(--text-dim); ${isOut ? 'justify-content:flex-end;' : ''}">
            <span>${fmtMsgTime(m.occurred_at)}</span>
            ${isOut ? `<span class="tick-icon ${esc(m.status || '')}">${ticks}</span>` : ''}
          </div>
        </div>
      `;
    }

    async function loadMessages(convId) {
      if (!messagesEl) return;
      revokeChatBlobUrls(); /* los blobs de la conversación anterior ya no tienen img viva */
      messagesEl.innerHTML = '<div class="chat-empty" style="text-align:center; padding:40px 20px; color:var(--text-dim);">Cargando mensajes...</div>';
      try {
        const { data, error } = await window.supabaseClient
          .from('zernio_messages')
          .select('id, direction, body, status, attachment, occurred_at')
          .eq('conversation_id', convId)
          .order('occurred_at', { ascending: false })
          .limit(CHAT_PAGE_SIZE);
        if (error) throw error;

        if (!data || data.length === 0) {
          messagesEl.innerHTML = '<div class="chat-empty" style="text-align:center; padding:60px 20px; color:var(--text-dim);"><i class="fas fa-comments" style="font-size:48px; opacity:0.3;"></i><p>Sin mensajes aún</p></div>';
          return;
        }

        // La query viene descendente (más recientes primero): se invierte para
        // pintar cronológico. `data.length === PAGE_SIZE` sugiere que hay más.
        const ordered = data.slice().reverse();
        _chatOldestAt = ordered[0]?.occurred_at || null;
        const hasMore = data.length === CHAT_PAGE_SIZE;

        messagesEl.innerHTML = (hasMore
          ? '<button type="button" id="btnChatLoadOlder" style="display:block; margin:0 auto 10px; padding:6px 14px; font-size:12px; border:1px solid var(--border-input); border-radius:999px; background:transparent; color:var(--accent); cursor:pointer;"><i class="fas fa-clock-rotate-left"></i> Cargar anteriores</button>'
          : '') + ordered.map(bubbleHtml).join('');

        if (hasMore) {
          const btn = $('#btnChatLoadOlder');
          if (btn) btn.onclick = () => loadOlderMessages(convId);
        }
        /* Infinite scroll (03/12/2026): al llegar ARRIBA de todo se cargan los
           mensajes anteriores automáticamente. Solo en un scroll-up REAL
           (scrollTop previo > 0 → ahora 0), NO al abrir la conversación (que
           arranca en scrollTop 0 y cargaría los viejos de más). */
        if (!messagesEl.dataset.infiniteBound) {
          messagesEl.dataset.infiniteBound = '1';
          let lastScrollTop = 0;
          messagesEl.addEventListener('scroll', debounce(() => {
            const st = messagesEl.scrollTop;
            const subio = lastScrollTop > 0 && st <= 0;
            lastScrollTop = st;
            if (subio && document.getElementById('btnChatLoadOlder')) {
              loadOlderMessages(_chatCurrentConv?.id);
            }
          }, 250));
        }
        wireAttachmentFallbacks(messagesEl);
        wireFichaPreviews(messagesEl);
        messagesEl.scrollTop = messagesEl.scrollHeight;
      } catch (err) {
        logError('loadMessages error:', err);
        messagesEl.innerHTML = '<div class="chat-empty" style="text-align:center; padding:40px 20px; color:var(--danger);">Error cargando mensajes</div>';
      }
    }

    /* Cargar mensajes ANTERIORES (paginación hacia atrás): trae la tanda
       previa a _chatOldestAt y la prepende, conservando la posición del
       scroll para no saltar al fondo. */
    async function loadOlderMessages(convId) {
      const btn = $('#btnChatLoadOlder');
      if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Cargando...'; }
      try {
        let q = window.supabaseClient
          .from('zernio_messages')
          .select('id, direction, body, status, attachment, occurred_at')
          .eq('conversation_id', convId)
          .order('occurred_at', { ascending: false })
          .limit(CHAT_PAGE_SIZE);
        if (_chatOldestAt) q = q.lt('occurred_at', _chatOldestAt);
        const { data, error } = await q;
        if (error) throw error;
        if (!data || data.length === 0) {
          if (btn) btn.outerHTML = '<div style="text-align:center; font-size:11px; color:var(--text-dim); margin-bottom:10px;">No hay más mensajes</div>';
          return;
        }
        const ordered = data.slice().reverse();
        _chatOldestAt = ordered[0]?.occurred_at || _chatOldestAt;
        const prevScrollHeight = messagesEl.scrollHeight;
        const prevScrollTop = messagesEl.scrollTop;
        const olderHtml = ordered.map(bubbleHtml).join('');
        if (btn) btn.insertAdjacentHTML('afterend', olderHtml);
        wireAttachmentFallbacks(messagesEl);
        // Mantener la posición: el contenido nuevo queda ARRIBA, no salta.
        messagesEl.scrollTop = prevScrollTop + (messagesEl.scrollHeight - prevScrollHeight);
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = '<i class="fas fa-clock-rotate-left"></i> Cargar anteriores';
          if (data.length < CHAT_PAGE_SIZE) btn.outerHTML = '<div style="text-align:center; font-size:11px; color:var(--text-dim); margin-bottom:10px;">No hay más mensajes</div>';
        }
      } catch (err) {
        logError('loadOlderMessages error:', err);
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-clock-rotate-left"></i> Cargar anteriores'; }
        showToast('Error cargando anteriores', 'error');
      }
    }

    /* Comprimir una imagen para el chat: canvas a 1440px máx y JPEG 0.85.
       Si el archivo es un GIF se devuelve sin comprimir (conserva animación). */
    async function compressChatImage(file) {
      if (/gif/i.test(file.type)) {
        const r = new FileReader();
        return new Promise((res, rej) => { r.onload = () => res(r.result); r.onerror = () => rej(new Error('Error leyendo archivo')); r.readAsDataURL(file); });
      }
      const dataUrl = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(r.result); r.onerror = () => rej(new Error('Error leyendo archivo'));
        r.readAsDataURL(file);
      });
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          try {
            const max = 1440;
            const scale = Math.min(1, max / Math.max(img.width, img.height));
            const w = Math.round(img.width * scale);
            const h = Math.round(img.height * scale);
            const canvas = document.createElement('canvas');
            canvas.width = w; canvas.height = h;
            canvas.getContext('2d').drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL('image/jpeg', 0.85));
          } catch (_) { resolve(dataUrl); }
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
      });
    }

    /* Typing indicator (03/12/2026): al escribir en el composer, avisa a Zernio
       para que el contacto vea "escribiendo…" en su app. Throttle 4 s por
       conversación y silencioso si falla (es un indicador, no un mensaje). */
    let _typingLastAt = 0;
    let _typingLastConv = null;
    async function sendTypingIndicator() {
      if (!_chatCurrentConv?.id || !composerTextarea?.value.trim()) return;
      const now = Date.now();
      if (_typingLastConv === _chatCurrentConv.id && now - _typingLastAt < 4000) return;
      _typingLastConv = _chatCurrentConv.id;
      _typingLastAt = now;
      try {
        const session = await window.supabaseClient.auth.getSession();
        await fetch(`${window.BH_CONFIG.SUPABASE_URL}/functions/v1/zernio-proxy`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.data.session?.access_token}` },
          body: JSON.stringify({ action: 'typing', conversationId: _chatCurrentConv.id }),
        });
      } catch (_) { /* no-op: el indicador no es crítico */ }
    }

    let _sending = false;
    async function sendMessage() {
      if (_sending) return;
      if (!_chatCurrentConv || !composerTextarea) return;
      const text = composerTextarea.value.trim();

      const attachPreview = $('#chatAttachPreview');
      const attachInput = $('#chatAttachmentInput');
      const file = attachInput?.files?.[0];

      if (!text && !file) return;
      _sending = true;

      let attachmentPayload = null;
      if (file) {
        let dataUrl;
        if (file.type.startsWith('image/') && file.size > 300 * 1024) {
          /* Comprimir la imagen antes de subirla (03/12/2026): la Inbox API
             acepta data URLs, pero una foto de 8 MB en base64 pesa ~11 MB y
             tarda/falla. Se reescala a 1440px y JPEG 0.85 (mismo criterio que
             tasaciones). Los GIFs NO se recomprimen (perderían la animación). */
          dataUrl = await compressChatImage(file);
        } else {
          const reader = new FileReader();
          dataUrl = await new Promise((res, rej) => {
            reader.onload = () => res(reader.result);
            reader.onerror = () => rej(new Error('Error leyendo archivo'));
            reader.readAsDataURL(file);
          });
        }
        attachmentPayload = {
          url: dataUrl,
          type: file.type.startsWith('image') ? 'image' : file.type.startsWith('video') ? 'video' : file.type.startsWith('audio') ? 'audio' : 'file',
        };
        if (attachPreview) { attachPreview.style.display = 'none'; if (attachPreview.dataset.url) { URL.revokeObjectURL(attachPreview.dataset.url); delete attachPreview.dataset.url; } }
        attachInput.value = '';
      }
      try { if (_chatCurrentConv?.id) sessionStorage.removeItem('chatDraft:' + _chatCurrentConv.id); } catch (_) {}

      composerTextarea.value = '';
      composerTextarea.style.height = 'auto';

      const tempId = 'temp_' + Date.now();
      _pendingSendTempId = tempId;
      appendMessage({ body: text || (attachmentPayload ? '[Adjunto]' : ''), direction: 'out', occurred_at: new Date().toISOString(), status: 'sending', id: tempId, attachment: attachmentPayload });
      messagesEl.scrollTop = messagesEl.scrollHeight;

      try {
        const session = await window.supabaseClient.auth.getSession();
        const res = await fetch(`${window.BH_CONFIG.SUPABASE_URL}/functions/v1/zernio-proxy`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.data.session?.access_token}`
          },
          body: JSON.stringify({
            action: attachmentPayload ? 'send_message_attachment' : 'send_message',
            conversationId: _chatCurrentConv.id,
            text,
            attachmentUrl: attachmentPayload?.url,
            attachmentType: attachmentPayload?.type,
          })
        });
        const data = await res.json();
        if (!res.ok || data.ok === false) { let parsedErr = null; try { parsedErr = typeof data.error === 'string' ? JSON.parse(data.error) : data.error; } catch {} if (data.window_closed && !parsedErr) { const platform = data.platform || 'whatsapp'; const msg = platform === 'instagram' ? 'Instagram rechaza mensajes fuera de la ventana de 24h. Esperá a que el contacto te escriba.' : 'Ventana de 24h cerrada'; showToast(msg, 'warning'); throw new Error(msg); } const userMsg = parsedErr?.user_message || parsedErr?.message || data.error || 'Error enviando'; throw new Error(userMsg); }

        if (data.window_closed) {
          const platform = data.platform || 'whatsapp'; const msg = platform === 'instagram' ? 'Instagram: ventana de 24h cerrada (esperá a que el contacto te escriba)' : 'Ventana de 24h de WhatsApp cerrada: puede requerir plantilla aprobada'; showToast(msg, 'warning');
        }

        /* ÉXITO: marcar la burbuja optimista como ENVIADA de inmediato (si el
           realtime tarda, no queda un spinner "enviando" para siempre) y
           actualizar el preview de la conversación en la lista. El mensaje
           real con su id definitivo llega por Realtime y la reemplaza. */
        const sentTempEl = messagesEl.querySelector(`[data-temp-id="${tempId}"]`);
        if (sentTempEl) {
          const ticksEl = sentTempEl.querySelector('.tick-icon');
          if (ticksEl) { ticksEl.className = 'tick-icon sent'; ticksEl.innerHTML = getTicks('sent'); }
        }
        const cachedConv = (_chatConversationsCache || []).find(c => c.id === _chatCurrentConv.id);
        if (cachedConv) {
          cachedConv.last_message_at = new Date().toISOString();
          cachedConv.last_message_preview = (text || '[Adjunto]').slice(0, 119);
          cachedConv.unread_count = 0;
          // Reordenar la lista: la conversación con actividad propia sube arriba.
          renderConversations();
        }
      } catch (err) {
        _pendingSendTempId = null;
        showToast('Error enviando: ' + err.message, 'error');
        // Marcar error en la burbuja temporal correcta (por su tempId real) - usar DOM, no innerHTML
        const tempEl = messagesEl.querySelector(`[data-temp-id="${tempId}"]`);
        if (tempEl) {
          let ticksEl = tempEl.querySelector('.tick-icon');
          if (!ticksEl) {
            ticksEl = document.createElement('span');
            ticksEl.className = 'tick-icon failed';
            const footerRow = tempEl.querySelector('div:last-child');
            footerRow?.appendChild(ticksEl);
          }
          tempEl.dataset.pendingText = text;
          tempEl.title = err.message + ' (click para reintentar)';
          tempEl.style.cursor = 'pointer';
          ticksEl.className = 'tick-icon failed';
          ticksEl.textContent = '✕';
          ticksEl.style.color = 'var(--danger)';
          ticksEl.style.cursor = 'pointer';
          const retryHandler = (e) => {
            e.stopPropagation();
            tempEl.removeEventListener('click', retryHandler);
            tempEl.style.cursor = '';
            tempEl.style.background = '';
            tempEl.title = '';
            ticksEl.style.cursor = '';
            const retryText = tempEl.dataset.pendingText || '';
            tempEl.remove();
            const composer = document.getElementById('chatComposer');
            composer.value = retryText;
            composer.dispatchEvent(new Event('input', { bubbles: true }));
            sendMessage();
          };
          tempEl.addEventListener('click', retryHandler);
        }
      } finally {
        _sending = false;
      }
    }

    function renderAttachment(att) {
      if (!att) return '';
      const url = att.url || att.link || '';
      if (!url) return '';
      const type = String(att.type || '').toLowerCase();
      /* IG usa 'share' para historias/imágenes compartidas, y los stickers/GIFs
         llegan como 'animated_image', 'sticker', 'gif' o con extensión .gif.
         Antes solo 'image' o la extensión → salía un link "Adjunto" en vez de
         la imagen (caso Marcia Gabriela Calles, 03/12/2026). */
      const isImage = ['image', 'share', 'story_mention', 'animated_image', 'animatedimage', 'sticker', 'gif', 'photo'].includes(type)
        || att.originalType === 'story_mention' || att.isStoryMention === true
        || /\.(jpe?g|png|gif|webp|avif|bmp|svg)(\?|$)/i.test(url);
      if (isImage) {
        /* Sin <a target=_blank>: la imagen se abre en un LIGHTBOX dentro de la
           app (pedido del dueño: ver todo sin abrir otra ventana). data-att-url
           y data-att-refresh alimentan el refresco del asset cuando el CDN de
           IG venció (404) y el click-to-zoom del lightbox. */
        const refresh = att.refreshUrl || att.refresh_url || '';
        return `<img src="${esc(url)}" data-att-url="${esc(url)}" data-att-refresh="${esc(refresh)}" alt="" style="max-width:240px; max-height:240px; border-radius:12px; display:block; margin-top:6px; cursor:zoom-in;" loading="lazy" />`;
      }
      if (type === 'video' || type === 'animated_image' || type === 'gif' || /\.(mp4|webm|mov|m4v|gif)(\?|$)/i.test(url)) {
        /* Los GIFs de IG llegan como mp4 (animated_image): autoplay en loop,
           muteados y playsinline para que se vean como GIF, no como video. */
        const isGif = type === 'animated_image' || type === 'gif' || /\.gif(\?|$)/i.test(url);
        const attrs = isGif ? 'autoplay loop muted playsinline' : 'controls';
        return `<video src="${esc(url)}" ${attrs} style="max-width:240px; border-radius:12px; display:block; margin-top:6px;"></video>`;
      }
      if (type === 'audio' || /\.(mp3|ogg|wav|m4a|aac)(\?|$)/i.test(url)) {
        return `<audio src="${esc(url)}" controls style="max-width:240px; display:block; margin-top:6px;"></audio>`;
      }
      /* Documentos: PDF se previsualiza INLINE con un visor propio (no abrir
         otra ventana). Otros archivos van como chip de descarga. */
      const isPdf = ['file', 'document', 'pdf'].includes(type) || /\.pdf(\?|$)/i.test(url) || /application\/pdf/i.test(att.mimeType || att.mime_type || '');
      if (isPdf) {
        return `<details style="margin-top:6px; max-width:420px;"><summary style="cursor:pointer; font-size:12px; color:var(--accent);"><i class="fas fa-file-pdf"></i> Ver documento (PDF)</summary>` +
          `<iframe src="${esc(url)}" title="Documento PDF" style="width:100%; height:480px; border:1px solid var(--border-input); border-radius:10px; margin-top:6px; background:#fff;"></iframe></details>`;
      }
      const name = att.name || 'Adjunto';
      return `<a href="${esc(url)}" target="_blank" rel="noopener" style="display:flex; align-items:center; gap:6px; margin-top:6px; color:var(--accent); font-size:12px;"><i class="fas fa-paperclip"></i> ${esc(name)}</a>`;
    }

    /* Media del chat: (1) click en una imagen abre un LIGHTBOX dentro de la
       app (no otra ventana); (2) si la imagen no carga (CDN de IG vencido),
       se pide el asset fresco al proxy y se muestra como blob; si la
       plataforma ya no lo tiene, placeholder "Adjunto no disponible".
       Todo por listeners (la CSP no permite onerror/onclick inline). */
    /* Blob URLs de adjuntos del chat: se revocan al re-renderizar los mensajes
       o al cambiar de conversación (sin esto, cada refresco de un CDN de IG
       vencido dejaba su blob vivo hasta cerrar la página). */
    var _chatBlobUrls = [];
    function revokeChatBlobUrls() {
      _chatBlobUrls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (_) {} });
      _chatBlobUrls = [];
    }

    async function fetchAttachmentBlob(refreshUrl) {
      const session = await window.supabaseClient.auth.getSession();
      const res = await fetch(`${window.BH_CONFIG.SUPABASE_URL}/functions/v1/zernio-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.data.session?.access_token}` },
        body: JSON.stringify({ action: 'attachment', refreshUrl }),
      });
      /* Sin status check, un 502 con HTML de error tiraba res.json() y el
         catch del caller caía al placeholder igual, pero por la ruta fea:
         un !res.ok explícito hace que el fallback sea el camino nombrado. */
      if (!res.ok) return null;
      const data = await res.json();
      if (data.unavailable || !data.base64) return null;
      const bin = atob(data.base64);
      const buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      return new Blob([buf], { type: data.content_type || 'image/jpeg' });
    }

    function openChatLightbox(src) {
      let box = document.getElementById('chatLightbox');
      if (!box) {
        box = document.createElement('div');
        box.id = 'chatLightbox';
        box.style.cssText = 'position:fixed;inset:0;z-index:10080;background:rgba(2,3,5,0.85);display:flex;align-items:center;justify-content:center;backdrop-filter:blur(4px);cursor:zoom-out;';
        box.innerHTML = '<img id="chatLightboxImg" style="max-width:92vw;max-height:92vh;border-radius:12px;box-shadow:0 24px 60px rgba(0,0,0,0.6);" alt="" />' +
          '<button type="button" id="chatLightboxClose" aria-label="Cerrar" style="position:absolute;top:18px;right:22px;background:none;border:none;color:#fff;font-size:28px;cursor:pointer;"><i class="fas fa-xmark"></i></button>';
        box.addEventListener('click', () => { box.style.display = 'none'; });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') box.style.display = 'none'; });
        document.body.appendChild(box);
      }
      document.getElementById('chatLightboxImg').src = src;
      box.style.display = 'flex';
    }

    function wireAttachmentFallbacks(container) {
      if (!container) return;
      container.querySelectorAll('img[data-att-url]').forEach(img => {
        if (img.dataset.fallbackBound) return;
        img.dataset.fallbackBound = '1';
        // Click-to-zoom (lightbox en la app).
        img.addEventListener('click', function () {
          if (this.dataset.failed === '1') return;
          openChatLightbox(this.currentSrc || this.src);
        });
        // Refresco del asset cuando el CDN de IG venció.
        img.addEventListener('error', async function () {
          if (this.dataset.failed === '1') return;
          this.dataset.failed = '1';
          const refresh = this.dataset.attRefresh;
          if (refresh) {
            try {
              const blob = await fetchAttachmentBlob(refresh);
              if (blob) {
                const blobUrl = URL.createObjectURL(blob);
                this.src = blobUrl;
                _chatBlobUrls.push(blobUrl);
                this.dataset.failed = '';
                return;
              }
            } catch (_) { /* cae al placeholder */ }
          }
          // Placeholder de no disponible (la plataforma ya no lo tiene).
          const ph = document.createElement('div');
          ph.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:6px;padding:12px;border:1px dashed var(--border-input);border-radius:10px;color:var(--text-dim);font-size:12px;';
          ph.innerHTML = '<i class="fas fa-image" style="opacity:0.5;"></i> Adjunto no disponible';
          this.replaceWith(ph);
        });
      });
    }

    /* URLs clickeables en los mensajes (03/12/2026): el texto ya viene
       escapado por esc(); se envuelven los links en <a target=_blank>. */
    function linkifyChatText(escapedText) {
      if (!escapedText) return '';
      return escapedText.replace(/(https?:\/\/[^\s<>"']+)/g, function (url) {
        return '<a href="' + url + '" target="_blank" rel="noopener" style="color:var(--accent); text-decoration:underline; word-break:break-all;">' + url + '</a>';
      });
    }

    /* Preview de fichas propias en el chat: si el mensaje linkea una ficha de
       bienenhaus.com.ar/fichas/CODE.html, se muestra una tarjeta con la foto y
       el título de la propiedad (sale de la DB por código, no de un fetch
       externo). Se completa lazy al renderizar los mensajes. */
    function fichaCodesInText(text) {
      if (!text) return [];
      const codes = new Set();
      const re = /bienenhaus\.com\.ar\/fichas\/([A-Z]{2}-P\d{4})\.html/gi;
      let m;
      while ((m = re.exec(text))) codes.add(m[1].toUpperCase());
      return [...codes];
    }

    async function wireFichaPreviews(container) {
      if (!container) return;
      const codes = new Set();
      container.querySelectorAll('.chat-bubble').forEach(b => {
        fichaCodesInText(b.textContent).forEach(c => codes.add(c));
      });
      for (const code of codes) {
        try {
          const { data: prop } = await window.supabaseClient
            .from('properties')
            .select('id, title, property_code, image_urls, price_usd, price_currency')
            .eq('property_code', code)
            .is('deleted_at', null)
            .maybeSingle();
          if (!prop) continue;
          const img = (prop.image_urls || [])[0] || null;
          const precio = prop.price_usd ? 'U$S ' + Number(prop.price_usd).toLocaleString('es-AR') : '';
          const card = document.createElement('a');
          card.href = '/fichas/' + code + '.html';
          card.target = '_blank'; card.rel = 'noopener';
          card.style.cssText = 'display:flex; gap:10px; align-items:center; margin-top:6px; padding:8px; border:1px solid var(--border-input); border-radius:10px; background:rgba(255,255,255,0.03); text-decoration:none; max-width:320px;';
          card.innerHTML = (img ? `<img src="${esc(img)}" alt="" style="width:56px; height:56px; object-fit:cover; border-radius:8px; flex-shrink:0;" />` : '') +
            `<div style="min-width:0;"><div style="font-size:12px; font-weight:600; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(prop.title || code)}</div>` +
            `<div style="font-size:11px; color:var(--text-dim);">${esc(code)}${precio ? ' · ' + esc(precio) : ''}</div></div>`;
          // Insertar la card en la burbuja que contiene ese código de ficha.
          container.querySelectorAll('.chat-bubble').forEach(b => {
            if (fichaCodesInText(b.textContent).includes(code) && !b.querySelector(`a[href="/fichas/${code}.html"]`)) {
              b.appendChild(card.cloneNode(true));
            }
          });
        } catch (_) { /* preview opcional */ }
      }
    }

    function renderBody(m) {
      if (m.status === 'deleted') {
        return '<span style="opacity:0.6; font-style:italic;"><i class="fas fa-ban"></i> Mensaje eliminado</span>';
      }
      const att = m.attachment || (Array.isArray(m.attachments) && m.attachments.length ? m.attachments[0] : null);
      /* Plantillas de IG (botones / generic template): el texto del mensaje
         vive en attachment.payload.generic.elements[].title y m.body llega
         VACÍO → la burbuja salía en blanco (el "no cargan los mensajes" del
         chat de Santiago Rubio, 03/12/2026). Se extrae el título/subtítulo. */
      let text = m.body || '';
      if (!text && att) {
        const els = att?.payload?.generic?.elements;
        if (Array.isArray(els)) {
          text = els.map(e => [e.title, e.subtitle].filter(Boolean).join('\n'))
            .filter(Boolean).join('\n\n');
        }
        // Historia compartida / share sin texto legible: al menos indicarlo.
        if (!text && (att.originalType === 'story_mention' || att.isStoryMention) && !att.url) {
          text = '[Historia compartida]';
        }
      }
      const bodyHtml = linkifyChatText(esc(text));
      const attHtml = att ? renderAttachment(att) : '';
      return bodyHtml + (attHtml ? (bodyHtml ? '<br/>' : '') + attHtml : '');
    }

    async function markReadCurrent() {
      if (!_chatCurrentConv) return;
      const list = _chatConversationsCache || [];
      const conv = list.find(c => c.id === _chatCurrentConv.id);
      const unread = conv?.unread_count || 0;
      if (unread === 0) { showToast('Sin mensajes sin leer', 'info'); return; }
      await markRead(_chatCurrentConv.id);
    }

    async function markRead(convId) {
      try {
        const { data: { session } } = await window.supabaseClient.auth.getSession();
        const res = await fetch(`${window.BH_CONFIG.SUPABASE_URL}/functions/v1/zernio-proxy`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` },
          body: JSON.stringify({ action: 'mark_read', conversationId: convId })
        });
        if (!res.ok) { logWarn('mark_read HTTP ' + res.status); }
        await window.supabaseClient.from('zernio_conversations').update({ unread_count: 0 }).eq('id', convId);
        loadConversations();
      } catch (err) {
        logError('markRead error:', err);
      }
    }

    function appendMessage(m) {
      if (!messagesEl) return;
      const empty = messagesEl.querySelector('.chat-empty');
      if (empty) empty.remove();
      const isOut = m.direction === 'out';
      const time = m.occurred_at ? new Date(m.occurred_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : '';
      const ticks = getTicks(m.status || 'sent');
      const div = document.createElement('div');
      div.className = 'chat-bubble ' + (m.direction === 'out' ? 'out' : 'in');
      div.dataset.tempId = m.id;
      div.style.cssText = `display:flex; flex-direction:column; max-width:75%; ${m.direction === 'out' ? 'align-self:flex-end; margin-left:auto;' : 'align-self:flex-start; margin-right:auto;'}`;
      div.innerHTML = `
        <div style="background:${m.direction === 'out' ? 'var(--accent)' : 'rgba(255,255,255,0.05)'}; color:${m.status === 'deleted' ? 'var(--text-dim)' : '#fff'}; padding:10px 14px; border-radius:${m.direction === 'out' ? '18px 18px 4px 18px' : '18px 18px 18px 4px'}; max-width:100%; word-wrap:break-word;">
          ${renderBody(m)}
        </div>
        <div style="display:flex; align-items:center; gap:6px; margin-top:4px; font-size:10px; color:var(--text-dim); ${m.direction === 'out' ? 'justify-content:flex-end;' : ''}">
          <span>${fmtMsgTime(m.occurred_at)}</span>
          ${m.direction === 'out' ? `<span class="tick-icon ${m.status || ''}">${ticks}</span>` : ''}
        </div>
      `;
      messagesEl.appendChild(div);
      wireAttachmentFallbacks(div);
      const isNearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 150;
      if (isNearBottom) { messagesEl.scrollTop = messagesEl.scrollHeight; }
    }

    function getTicks(status) {

      if (status === 'read') return '<i class="fas fa-check-double" style="color:var(--accent);" title="Leído"></i>';

      if (status === 'delivered') return '<i class="fas fa-check-double" style="color:var(--text-dim);" title="Entregado"></i>';

      if (status === 'sent') return '<i class="fas fa-check" style="color:var(--text-dim);" title="Enviado"></i>';

      if (status === 'sending') return '<i class="fas fa-circle-notch fa-spin" style="color:var(--text-dim);" title="Enviando..."></i>';

      if (status === 'failed') return '<i class="fas fa-exclamation-triangle" style="color:var(--danger);" title="Falló"></i>';

      return '<i class="fas fa-check" style="color:var(--text-dim);"></i>';

    }

    function getPlatformIcon(platform) {
      const icons = {
        instagram: '<i class="fab fa-instagram" style="color:#E1306C; font-size:18px;"></i>',
        facebook: '<i class="fab fa-facebook" style="color:#1877F2; font-size:18px;"></i>',
        whatsapp: '<i class="fab fa-whatsapp" style="color:#25D366; font-size:18px;"></i>',
        telegram: '<i class="fab fa-telegram" style="color:#0088CC; font-size:18px;"></i>',
      };
      return icons[platform] || '<i class="fas fa-comments" style="color:var(--accent); font-size:18px;"></i>';
    }

    function getPlatformLabel(platform) {
      const labels = { instagram: 'Instagram', facebook: 'Facebook Messenger', whatsapp: 'WhatsApp', telegram: 'Telegram' };
      return labels[platform] || platform || '—';
    }

    function formatRelativeTime(iso) {
      const d = new Date(iso);
      const diff = Date.now() - d.getTime();
      const mins = Math.floor(diff / 60000);
      const hours = Math.floor(diff / 3600000);
      const days = Math.floor(diff / 86400000);
      if (mins < 1) return 'ahora';
      if (mins < 60) return `${mins}m`;
      if (hours < 24) return `${hours}h`;
      if (days < 7) return `${days}d`;
      return d.toLocaleDateString('es-AR', { day: '2-digit', month: 'short' });
    }



    function debounce(fn, ms) { let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); }; }

    function setupRealtime() {
      if (_chatRealtimeChannel) {
        _chatRealtimeChannel.unsubscribe();
        _chatRealtimeChannel = null;
      }
      _chatRealtimeChannel = window.supabaseClient.channel('zernio-chat')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'zernio_messages' }, payload => {
          const m = payload.new;
          const isIncoming = m.direction === 'in';
          const now = Date.now();
          const toastOk = now - _lastIncomingToastAt > 3000; // throttle
          if (toastOk) _lastIncomingToastAt = now;
          if (isIncoming && toastOk) playChatNotification();
          if (isIncoming) notifyChatDesktop(_chatCurrentConv?.contact_name || m.contact_name || 'Nuevo mensaje', m.body || m.last_message_preview || '');
          if (!_chatCurrentConv || m.conversation_id !== _chatCurrentConv.id) {
            loadConversations(); // actualizar badge
            if (isIncoming && toastOk) showToast('Nuevo mensaje entrante', 'info');
            return;
          }
          if (isIncoming && toastOk) showToast('Nuevo mensaje de ' + (_chatCurrentConv.contact_name || 'contacto'), 'info');
          // Si es el eco del mensaje que acabamos de enviar de forma optimista,
          // sacamos la burbuja temporal y dejamos que se agregue la real (con ticks reales).
          if (m.direction === 'out' && _pendingSendTempId) {
            const tempEl = messagesEl.querySelector(`[data-temp-id="${_pendingSendTempId}"]`);
            if (tempEl) tempEl.remove();
            _pendingSendTempId = null;
          }
          // Evitar duplicados si el mensaje ya está renderizado (temp o definitivo)
          if (messagesEl.querySelector(`[data-temp-id="${m.id}"]`) || messagesEl.querySelector(`[data-msg-id="${m.id}"]`)) return;
          appendMessage(m);
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'zernio_messages' }, payload => {
          const m = payload.new;
          if (!_chatCurrentConv || m.conversation_id !== _chatCurrentConv.id) return;
          const el = messagesEl.querySelector(`[data-temp-id="${m.id}"]`) || messagesEl.querySelector(`[data-msg-id="${m.id}"]`);
          if (!el) return;

          if (m.status === 'deleted') {
            const bubble = el.querySelector('div');
            if (bubble) bubble.innerHTML = '<span style="opacity:0.6; font-style:italic;"><i class="fas fa-ban"></i> Mensaje eliminado</span>';
            return;
          }

          const ticksEl = el.querySelector('.tick-icon');
          if (ticksEl) { ticksEl.innerHTML = getTicks(m.status); ticksEl.className = 'tick-icon ' + (m.status || ''); }

          if (m.body) {
            const bubbleEl = el.querySelector('div');
            if (bubbleEl) bubbleEl.innerHTML = renderBody(m);
          }
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'zernio_conversations' }, debounce(() => {
          loadConversations();
        }, 400))
        .subscribe();
    }

    function updateSidebarChatBadge() {
      const badge = $('#sideBadgeChatRedes');
      if (!badge) return;
      const n = _chatUnreadTotal || 0;
      /* Rediseño del item de Chat Redes: sin unread el badge desaparece
         (antes un "0" fijo); con mensajes, pill verde con el conteo. */
      if (n > 0) {
        badge.style.display = '';
        badge.textContent = n > 99 ? '99+' : String(n);
        badge.classList.add('nav-badge--unread');
        badge.dataset.bhTip = n + (n === 1 ? ' mensaje sin leer' : ' mensajes sin leer');
      } else {
        badge.style.display = 'none';
        badge.classList.remove('nav-badge--unread');
        badge.dataset.bhTip = 'Chat al día';
      }
    }
  }
  document.body.dataset.bhAfterChat = 'true';

  /* Global search */
  let _searchCache = null;
  let _searchCacheExpiresAt = 0;
  const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000; // 5 min — evita datos desactualizados de leads/agents/owners
  const SEARCH_RESULT_LIMIT = 15;
  let _gsActions = [];
  let _gsActiveIndex = -1;
  let _gsRunId = 0;

  /* Búsqueda tolerante a tildes/diacríticos (castellano) */
  const GS_ACCENT = { a: '[a\u00e0\u00e1\u00e4\u00e2]', e: '[e\u00e8\u00e9\u00eb\u00ea]', i: '[i\u00ec\u00ed\u00ef\u00ee]', o: '[o\u00f2\u00f3\u00f6\u00f4]', u: '[u\u00f9\u00fa\u00fc\u00fb]', n: '[n\u00f1]', c: '[c\u00e7]' };
  function gsNorm(str) {
    return String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  async function getSearchCache() {
    if (_searchCache && Date.now() < _searchCacheExpiresAt) return _searchCache;
    const empty = { properties: [], leads: [], agents: [], owners: [], visits: [], tasaciones: [], profiles: [], conversations: [], personas: [] };
    if (!window.supabaseClient) return empty;

    /* Promise.allSettled: si un módulo falla o falta permiso RLS, los demás siguen funcionando
       L1 auditoría 19/12/2026: las entidades que CRECEN (properties/leads/visits/
       tasaciones) suben de 200 a 1000 = el cap natural de PostgREST (1000 filas
       por respuesta): el .limit() es un techo, no un fetch — hoy no cuesta IO
       extra (48 properties, 160 leads) y evita que la búsqueda global se quede
       ciega al pasar de 200. agents/owners/profiles quedan en 100 (escala staff). */
    const requests = [
      ['properties', window.supabaseClient.from('properties').select('id, title, zone, address, price_usd, status, property_code').is('deleted_at', null).order('created_at', { ascending: false }).limit(1000)],
      ['leads', window.supabaseClient.from('leads').select('id, full_name, email, phone, stage').is('deleted_at', null).order('created_at', { ascending: false }).limit(1000)],
      ['agents', window.supabaseClient.from('agents').select('id, full_name, email, matricula').is('deleted_at', null).order('created_at', { ascending: false }).limit(100)],
      ['owners', window.supabaseClient.from('owners').select('id, full_name, email, phone').is('deleted_at', null).order('created_at', { ascending: false }).limit(100)],
      ['visits', window.supabaseClient.from('visits').select('id, client_name, client_phone, visit_date, status').order('visit_date', { ascending: false }).limit(1000)],
      ['tasaciones', window.supabaseClient.from('tasaciones').select('id, title, status, created_at').order('created_at', { ascending: false }).limit(1000)],
      ['profiles', window.supabaseClient.from('profiles').select('id, full_name, email, role').order('created_at', { ascending: true }).limit(100)],
      ['conversations', window.supabaseClient.from('zernio_conversations').select('id, contact_name, contact_handle, last_message_preview, status').eq('status', 'open').order('last_message_at', { ascending: false, nullsFirst: false }).limit(100)],
      /* Idea 2 (28/12/2026): la búsqueda global muestra UNA fila por persona
         (la deduplicación de leads/owners usa lead_id/owner_id de la vista).
         Para brokers la RLS de personas deja este grupo VACÍA: los grupos de
         siempre siguen igual (cero cambios de acceso). */
      ['personas', window.supabaseClient.from('personas_resumen').select('id, full_name, dni_cuit, n_leads, n_owners, lead_id, owner_id').order('created_at', { ascending: false }).limit(200)],
    ];

    const settled = await Promise.allSettled(requests.map(([, req]) => req));
    _searchCache = { ...empty };
    settled.forEach((res, i) => {
      const name = requests[i][0];
      if (res.status === 'fulfilled') {
        _searchCache[name] = res.value.data || [];
      } else {
        console.warn('[búsqueda global] falló carga de "' + name + '":', res.reason?.message || res.reason);
      }
    });
    _searchCacheExpiresAt = Date.now() + SEARCH_CACHE_TTL_MS;
    return _searchCache;
  }

  function invalidateSearchCache() { _searchCache = null; _searchCacheExpiresAt = 0; }
function invalidateFichaCache() { _fichaPropsCache = []; _fichaAgentsCache = []; if (window.loadFichaHtml) window.loadFichaHtml(); }

async function mutate(table, fn) {
  try {
    const result = await fn();
    invalidateSearchCache();
    if (table === 'properties') invalidateFichaCache();
    if (window.Bus) window.Bus.emit(table + ':changed', result);
    return result;
  } catch (err) {
    throw err;
  }
}

  /* Resalta la coincidencia con <mark> sobre texto YA escapado (CSP/XSS safe).
     Tolerante a tildes: cada vocal matchea sus variantes con diacríticos. */
  function gsHighlight(text, q) {
    const safe = esc(String(text ?? ''));
    const qn = gsNorm(q).trim();
    if (!qn) return safe;
    const pat = qn.split('').map((ch) => GS_ACCENT[ch] || ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('');
    try {
      return safe.replace(new RegExp('(' + pat + ')', 'gi'), '<mark>$1</mark>');
    } catch (_err) {
      return safe;
    }
  }

  /* ------------------------------------------------
     17. SIDEBAR BADGES
     ------------------------------------------------ */
  /* #5: count-up — el número sube animado cuando cambia (0→29 al bootear ya
     no es un salto seco). Guarda el último valor en data-num para animar
     desde ahí; si el valor no cambió, escribe directo sin animar. */
  function setBadgeAnimated(el, value, suffix) {
    if (!el) return;
    const to = Math.max(0, parseInt(value, 10) || 0);
    const sfx = suffix || '';
    const from = parseInt(el.dataset.num || '0', 10) || 0;
    el.dataset.num = to;
    if (from === to || typeof requestAnimationFrame !== 'function' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.textContent = to + sfx;
      return;
    }
    const t0 = performance.now();
    const DUR = 420;
    function tick(t) {
      const p = Math.min(1, (t - t0) / DUR);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(from + (to - from) * eased) + sfx;
      if (p < 1) requestAnimationFrame(tick);
      else el.textContent = to + sfx;
    }
    requestAnimationFrame(tick);
  }

  async function updateSidebarBadges() {
    if (!currentUser || !window.supabaseClient) return;
    try {
      const { data, error } = await window.supabaseClient.rpc('get_sidebar_badge_counts');
      if (error) throw error;
      const counts = data || { properties: 0, leads: 0, visits: 0, owners: 0, tasaciones: 0 };

      const propsEl = $('#sideBadgeProps');
      const leadsEl = $('#sideBadgeLeads');
      const visitsEl = $('#sideBadgeVisits');
      const tasEl = $('#sideBadgeTasaciones');
      /* #32: llegó la primera respuesta real → fuera el skeleton. */
      SKELETON_BADGES.forEach(id => { const sk = document.getElementById(id); if (sk) sk.classList.remove('is-skeleton'); });
      window.__bhBadgesPainted = true;

      if (propsEl) {
        /* #4: estancadas al lado del total (señal ámbar). */
        const stale = counts.properties_stale || 0;
        setBadgeAnimated(propsEl, counts.properties || 0, stale > 0 ? ' · ' + stale + ' estanc.' : '');
        propsEl.classList.toggle('nav-badge--warn', stale > 0);
      }
      if (leadsEl) {
        /* #8: "+N hoy" en verde cuando entraron leads en las últimas 24h.
           Señal de tareas: vencidas en rojo, próximas 24h en ámbar — el CRM
           es donde vive el agente, la señal va también al badge del sidebar. */
        const fresh = counts.leads_new_24h || 0;
        const venc = counts.lead_tasks_overdue || 0;
        const soon = counts.lead_tasks_soon || 0;
        leadsEl.innerHTML = esc(String(counts.leads || 0)) + ' Activos' +
          (fresh > 0 ? ' <span class="nav-badge-plus">+' + fresh + ' hoy</span>' : '') +
          (venc > 0 ? ' <span class="nav-badge-venc">' + venc + ' venc.</span>' : '') +
          (venc === 0 && soon > 0 ? ' <span class="nav-badge-soon">' + soon + ' próx.</span>' : '');
        leadsEl.dataset.bhTip = (counts.leads || 0) + ' activos' +
          (venc > 0 ? ' · ' + venc + ' tareas vencidas' : '') +
          (soon > 0 ? ' · ' + soon + ' vencen en 24 h' : '');
      }
      if (visitsEl) {
        /* #2: tareas vencidas totales (leads + propietarios) — la Agenda es el
           calendario global de visitas Y tareas; hoy esas 27 no se veían nunca. */
        const overdue = counts.tasks_overdue_total || 0;
        setBadgeAnimated(visitsEl, counts.visits || 0, ' Citas' + (overdue > 0 ? ' · ' + overdue + ' venc.' : ''));
        visitsEl.style.color = overdue > 0 ? 'var(--danger)' : '';
      }
      if (tasEl) setBadgeAnimated(tasEl, counts.tasaciones || 0, '');
      /* Bloque 1.F: badge real de Alquileres — contratos que requieren
         atención (vencen en ≤2 meses o vencidos hace ≤3 meses, leídos del
         estado del módulo por la RPC v3). Sin casos → el badge DESAPARECE:
         un "0" fijo era ruido (mismo criterio que el chat). */
      const alqEl = document.getElementById('sideBadgeAlquileres');
      if (alqEl) {
        const alqN = counts.alq_contracts_expiring || 0;
        if (alqN > 0) {
          alqEl.style.display = '';
          alqEl.textContent = String(alqN);
          alqEl.classList.add('nav-badge--warn');
          alqEl.dataset.bhTip = alqN + ' contratos por vencer o vencidos — administración de alquileres';
        } else {
          alqEl.style.display = 'none';
          alqEl.classList.remove('nav-badge--warn');
        }
      }
      /* #3: desglose en hover del badge (consume el cache de la RPC v2). */
      if (leadsEl && counts.leads != null) {
        leadsEl.dataset.bhTip = (counts.leads || 0) + ' activos' +
          (counts.leads_new_24h ? ' · +' + counts.leads_new_24h + ' hoy' : '') +
          (counts.lead_tasks_overdue ? ' · ' + counts.lead_tasks_overdue + ' tareas vencidas' : '') +
          (counts.lead_tasks_soon ? ' · ' + counts.lead_tasks_soon + ' vencen en 24 h' : '');
      }
      if (visitsEl && counts.visits != null) {
        visitsEl.dataset.bhTip = (counts.visits || 0) + ' citas' +
          (counts.tasks_overdue_total ? ' · ' + counts.tasks_overdue_total + ' tareas vencidas' : '');
      }
      if (propsEl && counts.properties != null) {
        propsEl.dataset.bhTip = (counts.properties || 0) + ' publicadas' +
          (counts.properties_stale ? ' · ' + counts.properties_stale + ' estancadas' : '');
      }
      /* #24: badge de recomendaciones en Dashboard (acciones que requieren
         atención: estancadas + tareas vencidas) — la puerta de entrada al
         panel de recomendaciones. */
      const dashBadge = document.getElementById('sideBadgeDash');
      if (dashBadge) {
        const recs = (counts.properties_stale || 0) + (counts.tasks_overdue_total || 0);
        if (recs > 0) {
          dashBadge.textContent = recs > 99 ? '99+' : String(recs);
          dashBadge.style.display = '';
          dashBadge.classList.add('nav-badge--warn');
          dashBadge.dataset.bhTip = recs + ' acciones requieren atención — recomendaciones del dashboard';
        } else {
          dashBadge.style.display = 'none';
        }
      }
      const chatEl = $('#sideBadgeChatRedes');
      if (chatEl) {
        /* #1: chat sin leer. Sin unread el badge DESAPARECE — un "0" fijo
           es ruido; cuando hay mensajes, pill verde con el conteo. */
        const unread = counts.chat_unread_total || 0;
        if (unread > 0) {
          chatEl.style.display = '';
          chatEl.textContent = unread > 99 ? '99+' : String(unread);
          chatEl.classList.add('nav-badge--unread');
        } else {
          chatEl.style.display = 'none';
          chatEl.classList.remove('nav-badge--unread');
        }
      }
      /* Cache de conteos para tooltips/desgloses (#3/#16) sin repetir la RPC.
         Dentro del try: `counts` es block-scoped — afuera del catch no existe. */
      if (window.__BH) window.__BH.lastBadgeCounts = counts;
      refreshNavStatTips(); /* #16: quick-stats de los ítems — DESPUÉS del cache. */
      /* F4: si la sección "Hoy" está abierta, refrescarla (con su TTL de 3min). */
      const stBodyEl = document.getElementById('stBody');
      if (stBodyEl && stBodyEl.style.display !== 'none') loadTodayWidget(false);
    } catch (err) {
      logError('Badge update error:', err);
    }
    loadNotifications();
  }

  /* #48 Bus de badges: un único refresh con debounce por ráfaga de eventos
     realtime. Antes cada cambio de tabla disparaba updateSidebarBadges()
     directo — una ráfaga de 5 inserts (ML crea leads en serie) eran 5 RPCs
     seguidas piteando la misma respuesta. */
  const BADGE_REFRESH_MS = 800;
  let _badgeTimer = null;
  function scheduleBadgeRefresh() {
    if (_badgeTimer) return;
    _badgeTimer = setTimeout(() => {
      _badgeTimer = null;
      updateSidebarBadges();
    }, BADGE_REFRESH_MS);
  }

  /* ------------------------------------------------
     17.5 NOTIFICATIONS (Campanita)
     ------------------------------------------------ */
  let _notifItems = [];
  const NOTIF_SEEN_KEY = 'bh_notif_last_seen';
  const NOTIF_READ_IDS_KEY = 'bh_notif_read_ids';

  function getNotifReadIds() {
    try { return new Set(JSON.parse(localStorage.getItem(NOTIF_READ_IDS_KEY)) || []); } catch (_) { return new Set(); }
  }
  function saveNotifReadIds(set) {
    try { localStorage.setItem(NOTIF_READ_IDS_KEY, JSON.stringify(Array.from(set).slice(-300))); } catch (_) {}
  }
  function markNotifRead(id) { const ids = getNotifReadIds(); ids.add(id); saveNotifReadIds(ids); }
  function isNotifRead(item, lastSeen) { const readIds = getNotifReadIds(); return readIds.has(item.id) || (item.ts <= lastSeen && item.ts <= Date.now()); }

  function getNotifLastSeen() {
    const v = localStorage.getItem(NOTIF_SEEN_KEY);
    return v ? parseInt(v, 10) || 0 : 0;
  }

  function setNotifLastSeen(ts) {
    try { localStorage.setItem(NOTIF_SEEN_KEY, String(ts)); } catch (_) {}
  }

  function timeAgo(dateStr) {
    if (!dateStr) return '—';
    const diffMin = Math.round((Date.now() - new Date(dateStr).getTime()) / 60000);
    if (diffMin < 1) return 'ahora mismo';
    if (diffMin < 60) return `hace ${diffMin} min`;
    const diffH = Math.round(diffMin / 60);
    if (diffH < 24) return `hace ${diffH} h`;
    const diffD = Math.round(diffH / 24);
    if (diffD < 7) return `hace ${diffD} d`;
    return formatDateWithTZ(dateStr, { day: '2-digit', month: 'short' });
  }

  function timeUntil(dateStr) {
    if (!dateStr) return '—';
    const diffMin = Math.round((new Date(dateStr).getTime() - Date.now()) / 60000);
    if (diffMin <= 0) return 'en curso';
    if (diffMin < 60) return `en ${diffMin} min`;
    const diffH = Math.round(diffMin / 60);
    if (diffH < 24) return `en ${diffH} h`;
    const diffD = Math.round(diffH / 24);
    return `en ${diffD} d`;
  }

  async function loadNotifications() {
    if (!currentUser || !window.supabaseClient) return;
    try {
      /* Timestamps redondeados al MINUTO (15/12/2026 — ingesta de logs).
         Con milisegundos, cada llamada armaba una URL distinta ⇒ el
         navegador no podía reutilizar el preflight CORS y cada refresh
         disparaba 2 OPTIONS extra (medido: ~8.000 requests/día duplicados).
         El redondeo es HACIA ABAJO: la ventana se agranda un poco, nunca se
         recorta (no se pierde ninguna visita por un segundo de borde). */
      const floorMinute = (ms) => new Date(Math.floor(ms / 60000) * 60000).toISOString();
      const since = floorMinute(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const nowIso = floorMinute(Date.now());
      const soonIso = floorMinute(Date.now() + 48 * 60 * 60 * 1000);

      const [leadsRes, visitsRes, tasRes, alertsRes] = await Promise.all([
        window.supabaseClient.from('leads').select('id, full_name, created_at').eq('stage', 'nuevo').gte('created_at', since).order('created_at', { ascending: false }).limit(5),
        window.supabaseClient.from('visits').select('id, client_name, visit_date').eq('status', 'pendiente').gte('visit_date', nowIso).lte('visit_date', soonIso).order('visit_date', { ascending: true }).limit(5),
        window.supabaseClient.from('tasaciones').select('id, title, created_at').neq('status', 'finalized').gte('created_at', since).order('created_at', { ascending: false }).limit(5),
        window.supabaseClient.from('supervision_alerts').select('id, severity, title, module, created_at, user_id, assigned_to').eq('status', 'open').in('severity', ['critical', 'high']).order('created_at', { ascending: false }).limit(5),
      ]);

      const items = [];

      (leadsRes.data || []).forEach(l => {
        items.push({
          id: 'lead-' + l.id,
          icon: 'fas fa-user-plus',
          color: '#3B82F6',
          title: `Nuevo prospecto: ${l.full_name || 'Sin nombre'}`,
          sub: timeAgo(l.created_at),
          tab: 'tab-leads',
          ts: new Date(l.created_at).getTime(),
        });
      });

      (visitsRes.data || []).forEach(v => {
        items.push({
          id: 'visit-' + v.id,
          icon: 'fas fa-calendar-check',
          color: '#1FC8C3',
          title: `Visita con ${v.client_name || 'cliente'} ${timeUntil(v.visit_date)}`,
          sub: new Date(v.visit_date).toLocaleString('es-AR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }),
          tab: 'tab-agenda',
          ts: new Date(v.visit_date).getTime(),
        });
      });

      (tasRes.data || []).forEach(t => {
        items.push({
          id: 'tas-' + t.id,
          icon: 'fas fa-calculator',
          color: '#F97316',
          title: `Tasación pendiente: ${t.title || 'Sin título'}`,
          sub: timeAgo(t.created_at),
          tab: 'tab-tasaciones',
          ts: new Date(t.created_at).getTime(),
        });
      });

      // Supervisión: alertas critical/high abiertas
      const severityColors = { critical: '#EF4444', high: '#F97316' };
      const severityLabels = { critical: 'Crítica', high: 'Alta' };
      const severityIcons = { critical: 'fas fa-shield-alt', high: 'fas fa-exclamation-triangle' };
      (alertsRes.data || []).forEach(a => {
        items.push({
          id: 'sup-' + a.id,
          icon: severityIcons[a.severity] || 'fas fa-shield-alt',
          color: severityColors[a.severity] || '#EF4444',
          title: `${severityLabels[a.severity] || a.severity}: ${a.title}`,
          sub: `${a.module} • ${timeAgo(a.created_at)}`,
          tab: 'tab-supervision',
          ts: new Date(a.created_at).getTime(),
          // Guardar info para navegar a vista Alertas
          _supView: 'alerts',
        });
      });

      if (_chatUnreadTotal > 0) {
        items.push({
          id: 'chat-unread',
          icon: 'fas fa-comments',
          color: '#8B5CF6',
          title: `${_chatUnreadTotal} mensaje${_chatUnreadTotal === 1 ? '' : 's'} sin leer`,
          sub: 'Chat Redes Sociales',
          tab: 'tab-chat-redes',
          ts: Date.now(),
        });
      }

      items.sort((a, b) => b.ts - a.ts);
      _notifItems = items.slice(0, 10);
      renderNotifications();
    } catch (err) {
      logError('Notifications load error:', err);
    }
  }

  function renderNotifications() {
    const listEl = $('#notifList');
    const pingEl = $('#notifPingBadge');
    if (!listEl) return;

    const lastSeen = getNotifLastSeen();
    const unseenCount = _notifItems.filter(n => !isNotifRead(n, lastSeen)).length;
    if (pingEl) pingEl.style.display = unseenCount > 0 ? 'block' : 'none';

    if (!_notifItems.length) {
      listEl.innerHTML = '<div class="notif-empty"><i class="far fa-bell-slash"></i><span>Sin novedades por ahora</span></div>';
      return;
    }

    // react-doctor-disable-next-line js-set-map-lookups -- matches usa Set; el filter consulta normCache (Map) y no hace lookup en loop
    listEl.innerHTML = _notifItems.map(n => {
      const isUnread = !isNotifRead(n, lastSeen);
      const bg = n.color.startsWith('#') ? n.color + '20' : 'rgba(31,200,195,0.15)';
      return `
        <div class="notif-item${isUnread ? ' is-unread' : ''}" data-tab="${esc(n.tab)}" data-id="${esc(n.id)}">
          <div class="notif-item-icon" style="color:${n.color}; background:${bg};"><i class="${esc(n.icon)}"></i></div>
          <div class="notif-item-body">
            <div class="notif-item-title">${esc(n.title)}</div>
            <div class="notif-item-sub">${esc(n.sub)}</div>
          </div>
          ${isUnread ? '<span class="notif-dot"></span>' : ''}
        </div>`;
    }).join('');
  }

  function initNotifications() {
    const btn = $('#notifBtn');
    const wrapper = $('#notifWrapper');
    const panel = $('#notifPanel');
    const markAllBtn = $('#notifMarkAllRead');
    if (!btn || !panel || !wrapper) return;

    function closePanel() {
      panel.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
    }

    function togglePanel() {
      const willOpen = !panel.classList.contains('is-open');
      panel.classList.toggle('is-open', willOpen);
      btn.setAttribute('aria-expanded', String(willOpen));
      if (willOpen) loadNotifications();
    }

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePanel();
    });

    markAllBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      setNotifLastSeen(Date.now());
      const ids = getNotifReadIds();
      _notifItems.forEach((n) => ids.add(n.id));
      saveNotifReadIds(ids);
      renderNotifications();
    });

    panel.addEventListener('click', (e) => {
      const item = e.target.closest('.notif-item');
      if (!item) return;
      const n = _notifItems.find((x) => x.id === item.dataset.id);
      if (n) {
        /* Click = leída. Solo este ítem (ids), sin mover lastSeen (evita ocultar futuras) */
        markNotifRead(n.id);
        renderNotifications();
        if (n.tab) {
          navigateTo(n.tab);
          // Si es supervisión y tiene vista específica, cambiar sub-tab
          if (n.tab === 'tab-supervision' && n._supView) {
            setTimeout(() => switchSupView(n._supView), 100);
          }
        }
      }
      closePanel();
    });

    document.addEventListener('click', (e) => {
      if (!wrapper.contains(e.target)) closePanel();
    });

on(document, 'keydown', (e) => {
      if (e.key === 'Escape') closePanel();
    });
  }

  let _fichaPropsCache = [];
  let _fichaAgentsCache = [];
  let _fichaPhotos = [];
  let _fichaFooterTimer = null;

  /* Extraido a assets/js/admin-ficha.js (modularizacion) */
  /* Extraido a assets/js/admin-supervision-panel.js (modularizacion) */
  /* ------------------------------------------------
     NÚCLEO COMPARTIDO PARA MÓDULOS (modularización)
     Los módulos admin-<nombre>.js son IIFEs que se cargan
     después de este archivo y leen helpers de window.__BH
     (destructurados al inicio) y el estado compartido vía
     accessors globales (bare reads/assignments resueltos
     por defineProperty: lectura/escritura en vivo).
     ------------------------------------------------ */
  window.__BH = Object.assign(window.__BH || {}, {
    $, $$, on, offAll, esc, logError, logWarn,
    formatDateWithTZ, formatDateTimeWithTZ, getSupTimezone, setSupTimezone,
    showToast, openModal, closeModal, showConfirmDialog, showInputPrompt,
    downloadCSV, mutate, z, zodBaseType, validateForm,
    setBtnLoading, restoreBtn,
    loadAgentSelect, loadPropertySelect, refreshOwnerSelect,
    updateSidebarBadges, scheduleBadgeRefresh, invalidateSearchCache, navigateTo, setupCoreRealtime, refreshNewTags, applyRoleVisibility, setContext: setTopbarContext,
    schedulePropertiesRefresh,
    updateAgendaBadge, sendBrowserNotification, requestNotificationPermission,
    formatPrice, formatNumber, checkPasswordPwned, getAuthedClient,
    setKPI, updateUserInfo, OwnerSchema, PropertySchema, LeadSchema, VisitSchema, TasacionSchema, AgentSchema,
  });
  const __bhAccessor = (name, get, set) => Object.defineProperty(window, name, { get, set, configurable: true });
  __bhAccessor('currentUser', () => currentUser, v => { currentUser = v; });
  __bhAccessor('currentProfile', () => currentProfile, v => { currentProfile = v; });
  __bhAccessor('currentSection', () => currentSection, v => { currentSection = v; });
  __bhAccessor('editingPropertyId', () => editingPropertyId, v => { editingPropertyId = v; });
  __bhAccessor('editingOwnerId', () => editingOwnerId, v => { editingOwnerId = v; });
  __bhAccessor('editingAgentId', () => editingAgentId, v => { editingAgentId = v; });
  __bhAccessor('editingLeadId', () => editingLeadId, v => { editingLeadId = v; });
  __bhAccessor('editingVisitId', () => editingVisitId, v => { editingVisitId = v; });
  __bhAccessor('_ownerFormSourcePropertyModal', () => _ownerFormSourcePropertyModal, v => { _ownerFormSourcePropertyModal = v; });
  __bhAccessor('_submittingAgent', () => _submittingAgent, v => { _submittingAgent = v; });
  __bhAccessor('_submittingPortal', () => _submittingPortal, v => { _submittingPortal = v; });
  __bhAccessor('_submittingProperty', () => _submittingProperty, v => { _submittingProperty = v; });
  __bhAccessor('_propPage', () => _propPage, v => { _propPage = v; });
  __bhAccessor('_propPageSize', () => _propPageSize, v => { _propPageSize = v; });
  __bhAccessor('_propTotalCount', () => _propTotalCount, v => { _propTotalCount = v; });
  __bhAccessor('_propSearchQuery', () => _propSearchQuery, v => { _propSearchQuery = v; });
  __bhAccessor('_propStatusFilter', () => _propStatusFilter, v => { _propStatusFilter = v; });
  __bhAccessor('_propPubFilter', () => _propPubFilter, v => { _propPubFilter = v; });
  __bhAccessor('_propAgentFilter', () => _propAgentFilter, v => { _propAgentFilter = v; });
  __bhAccessor('_propTypeFilter', () => _propTypeFilter, v => { _propTypeFilter = v; });
  __bhAccessor('_propViewTrash', () => _propViewTrash, v => { _propViewTrash = v; });
  __bhAccessor('_propTrashCount', () => _propTrashCount, v => { _propTrashCount = v; });
  __bhAccessor('_propPaginationBound', () => _propPaginationBound, v => { _propPaginationBound = v; });
  __bhAccessor('_propSelected', () => _propSelected, v => { _propSelected = v; });
  __bhAccessor('_fichaPropsCache', () => _fichaPropsCache, v => { _fichaPropsCache = v; });
  __bhAccessor('_fichaAgentsCache', () => _fichaAgentsCache, v => { _fichaAgentsCache = v; });
  __bhAccessor('_fichaPhotos', () => _fichaPhotos, v => { _fichaPhotos = v; });
  __bhAccessor('_fichaFooterTimer', () => _fichaFooterTimer, v => { _fichaFooterTimer = v; });
  __bhAccessor('_tasacionesPage', () => _tasacionesPage, v => { _tasacionesPage = v; });
  __bhAccessor('_tasacionesPageSize', () => _tasacionesPageSize, v => { _tasacionesPageSize = v; });
  __bhAccessor('_tasacionesTotalCount', () => _tasacionesTotalCount, v => { _tasacionesTotalCount = v; });
  __bhAccessor('_pendingPropertyNotes', () => _pendingPropertyNotes, v => { _pendingPropertyNotes = v; });
  __bhAccessor('_createdOwnerId', () => _createdOwnerId, v => { _createdOwnerId = v; });
  __bhAccessor('ml_connected', () => ml_connected, v => { ml_connected = v; });
  __bhAccessor('ml_user', () => ml_user, v => { ml_user = v; });
  __bhAccessor('ml_listings', () => ml_listings, v => { ml_listings = v; });
  __bhAccessor('ml_configured', () => ml_configured, v => { ml_configured = v; });

  /* ------------------------------------------------
     18. UTILITY
     ------------------------------------------------ */
  function formatPrice(price, currency) {
    if (!price) return '-';
    return currency === 'ARS' ? _arsFormatter.format(price) : _usdFormatter.format(price);
  }

  function formatNumber(num) {
    return _numFormatter.format(num);
  }

  /* ------------------------------------------------
     19. INIT
     ------------------------------------------------ */
  function startApp() {

    // ML OAuth callback via hash — ml-oauth/start redirects back to admin.html#/mercadolibre?ml=connected=1
    // or #/mercadolibre?ml=error&message=<msg>. Parse from hash (not searchParams).
    (function handleMlCallbackQuery() {
      try {
        const url = new URL(window.location.href);
        // El callback redirige a /admin#/mercadolibre?ml=... — leer params dentro del hash, no en ?query
        const hashPart = url.hash.includes('?') ? url.hash.split('?')[1] : '';
        const hashParams = new URLSearchParams(hashPart);
        const mlRaw = hashParams.get('ml');
        if (!mlRaw) return;
        const mlStatus = mlRaw.startsWith('connected') ? 'connected' : mlRaw;
        if (mlStatus === 'connected') {
          showToast('¡Cuenta de Mercado Libre conectada exitosamente!', 'success');
          ml_connected = true;
          setTimeout(async () => { await window.__BH.mlCheckStatus?.(); window.__BH.loadPortals?.(); navigateTo('tab-portales'); }, 100);
        } else if (mlStatus === 'error') {
          const msg = hashParams.get('message') || 'Error desconocido';
          showToast('Error al conectar con Mercado Libre: ' + decodeURIComponent(msg), 'error');
        }
        // Limpiar params ML del hash para que un reload no repita el toast
        const cleanHash = url.hash.replace(/\?ml=[^&#]*(&message=[^&#]*)?(&user_id=[^&#]*)?/, '').replace(/(\?|&)+$/, '');
        window.history.replaceState({}, '', url.pathname + (cleanHash && cleanHash !== '#' ? cleanHash : ''));
      } catch (e) {
        console.warn('[ML] callback parse failed:', e.message);
      }
    })();

    // Deferred initialization - runs after DOM is ready
    const _origLoadProperties = window.__BH.loadProperties;
    window.__BH.loadProperties = function () { invalidateSearchCache(); return _origLoadProperties.apply(this, arguments); };

    let _gsDebounceTimer = null;
    $('#globalSearchInput')?.addEventListener('input', (e) => {
      clearTimeout(_gsDebounceTimer);
      _gsDebounceTimer = setTimeout(() => runGlobalSearch(e.target.value), 250);
    });

    async function runGlobalSearch(rawQuery) {
      const myRun = ++_gsRunId;
      const q = gsNorm(rawQuery).trim();
      const resultsContainer = $('#globalSearchResults');
      if (!resultsContainer) return;
      if (!q || q.length < 2) { resultsContainer.innerHTML = ''; resultsContainer.style.display = 'none'; _gsActiveIndex = -1; return; }

      const cache = await getSearchCache();
      if (myRun !== _gsRunId) return;
      const results = [];

      /* Atajos de módulo: escribir el nombre del módulo también lo encuentra */
      const MODULE_HITS = [
        { name: 'Fichas HTML', sub: 'Generador de fichas por propiedad', tab: 'tab-ficha-html', color: '#14B8A6', icon: 'fas fa-file-export', keys: ['ficha'] },
        { name: 'Propiedades', sub: 'Catálogo de inmuebles', tab: 'tab-propiedades', color: 'var(--accent)', icon: 'fas fa-building', keys: ['propiedad', 'inmueb', 'catalogo'] },
        { name: 'Leads & CRM', sub: 'Prospectos y propietarios', tab: 'tab-leads', color: '#3B82F6', icon: 'fas fa-users', keys: ['lead', 'crm', 'prospecto'] },
        { name: 'Agenda', sub: 'Visitas y recordatorios', tab: 'tab-agenda', color: '#F59E0B', icon: 'fas fa-calendar', keys: ['agenda', 'visita', 'calendario'] },
        { name: 'Tasaciones', sub: 'Valoraciones de inmuebles', tab: 'tab-tasaciones', color: '#EF4444', icon: 'fas fa-calculator', keys: ['tasacion', 'tasar'] },
        { name: 'Agentes & Brokers', sub: 'Equipo comercial', tab: 'tab-agentes', color: '#10B981', icon: 'fas fa-id-badge', keys: ['agente', 'broker', 'equipo'] },
        { name: 'Chat Redes Sociales', sub: 'Conversaciones entrantes', tab: 'tab-chat-redes', color: '#06B6D4', icon: 'fas fa-comments', keys: ['chat', 'mensaje', 'zernio', 'whatsapp', 'redes'] },
        { name: 'Sitio Web (CMS)', sub: 'Contenido del sitio público', tab: 'tab-sitio-web', color: '#8B5CF6', icon: 'fas fa-globe', keys: ['sitio', 'web', 'cms', 'contenido'] },
        { name: 'Portales', sub: 'Mercado Libre y RELA', tab: 'tab-portales', color: '#FACC15', icon: 'fas fa-store', keys: ['portal', 'mercado', 'rela'] },
        { name: 'Usuarios', sub: 'Roles y permisos', tab: 'tab-usuarios', color: '#8B5CF6', icon: 'fas fa-user-shield', keys: ['usuario', 'rol', 'permiso'] },
        { name: 'Configuración', sub: 'Integraciones y ajustes', tab: 'tab-configuracion', color: 'var(--text-dim)', icon: 'fas fa-cog', keys: ['config', 'ajuste', 'integracion'] },
      ];
      const gsCache = new Map();
      const gsCached = (k, fn) => { if (!gsCache.has(k)) gsCache.set(k, fn(k)); return gsCache.get(k); };
      const gsNormKeys = (keys) => gsCached(keys, ks => ks.map(k => gsNorm(k)));
      const gsNormStr = (s) => gsCached(s, gsNorm);
      MODULE_HITS.forEach((m) => {
        if (gsNormKeys(m.keys).some((k) => k.startsWith(q) || (q.length >= 3 && k.includes(q)))) {
          results.push({ icon: m.icon, text: 'Módulo: ' + m.name, sub: m.sub, tab: m.tab, color: m.color, action: () => navigateTo(m.tab) });
        }
      });

      const matches = (fields) => fields.some(f => f && gsNormStr(f).includes(q));

      for (const p of cache.properties) {
        if (!matches([p.title, p.zone, p.address, p.property_code])) continue;
        results.push({ icon: 'fas fa-home', text: p.title || 'Sin título', sub: [p.zone, p.address].filter(Boolean).join(', '), tab: 'tab-propiedades', color: 'var(--accent)', action: () => { navigateTo('tab-propiedades'); window.adminApp.editProperty(p.id); } });
      }
      /* Idea 2: una sola fila por persona. Si la persona ya está en los
         resultados, el hit de su lead/propietario se omite (la fila de persona
         abre la ficha unificada). cache.personas vacío (brokers) = sin dedup. */
      const personaLeadIds = new Set(cache.personas.map(function (p) { return p.lead_id; }).filter(Boolean));
      const personaOwnerIds = new Set(cache.personas.map(function (p) { return p.owner_id; }).filter(Boolean));
      for (const l of cache.leads) {
        if (!matches([l.full_name, l.email, l.phone])) continue;
        if (personaLeadIds.has(l.id)) continue;
        results.push({ icon: 'fas fa-user', text: l.full_name || 'Sin nombre', sub: l.email || l.phone || '', tab: 'tab-leads', color: '#3B82F6', action: () => { navigateTo('tab-leads'); window.adminApp.editLead(l.id); } });
      }
      for (const a of cache.agents) {
        if (!matches([a.full_name, a.email, a.matricula])) continue;
        results.push({ icon: 'fas fa-id-badge', text: a.full_name || 'Sin nombre', sub: a.matricula || a.email || '', tab: 'tab-agentes', color: '#10B981', action: () => { navigateTo('tab-agentes'); window.adminApp.editAgent(a.id); } });
      }
      for (const o of cache.owners) {
        if (!matches([o.full_name, o.email, o.phone])) continue;
        if (personaOwnerIds.has(o.id)) continue;
        results.push({ icon: 'fas fa-user-tie', text: o.full_name || 'Sin nombre', sub: o.email || o.phone || '', tab: 'tab-leads', color: '#F97316', action: () => { navigateTo('tab-leads'); if (window.BH_CRM && window.BH_CRM.openOwners) window.BH_CRM.openOwners(o.id); } });
      }
      for (const p of cache.personas) {
        if (!matches([p.full_name, p.dni_cuit])) continue;
        const sub = [p.dni_cuit ? 'DNI ' + p.dni_cuit : '', p.n_leads ? p.n_leads + ' lead' + (p.n_leads === 1 ? '' : 's') : '', p.n_owners ? p.n_owners + ' prop' + (p.n_owners === 1 ? '' : 'iedades') : ''].filter(Boolean).join(' · ');
        results.push({ icon: 'fas fa-id-card', text: p.full_name || 'Sin nombre', sub: sub || 'Persona unificada', tab: 'tab-leads', color: '#14B8A6', action: () => { navigateTo('tab-leads'); if (window.BH_CRM && window.BH_CRM.openPerson) window.BH_CRM.openPerson(p.id); } });
      }
      for (const v of cache.visits) {
        if (!matches([v.client_name, v.client_phone])) continue;
        results.push({ icon: 'fas fa-calendar-check', text: v.client_name || 'Sin cliente', sub: [v.visit_date ? new Date(v.visit_date).toLocaleDateString('es-AR') : '', v.status].filter(Boolean).join(' · '), tab: 'tab-agenda', color: '#F59E0B', action: () => { navigateTo('tab-agenda'); window.adminApp.editVisit(v.id); } });
      }
      for (const t of cache.tasaciones) {
        if (!matches([t.title])) continue;
        results.push({ icon: 'fas fa-chart-line', text: t.title || 'Sin título', sub: t.status === 'finalized' ? 'Finalizada' : 'Borrador', tab: 'tab-tasaciones', color: '#EF4444', action: () => { navigateTo('tab-tasaciones'); window.navigateToTasacion(t.id, t.title || ''); } });
      }
      for (const u of cache.profiles) {
        if (!matches([u.full_name, u.email, u.role])) continue;
        results.push({ icon: 'fas fa-user-shield', text: u.full_name || u.email || 'Sin nombre', sub: [u.email, USER_ROLE_LABELS[u.role] || u.role].filter(Boolean).join(' · '), tab: 'tab-usuarios', color: '#8B5CF6', action: () => navigateTo('tab-usuarios') });
      }
      for (const c of cache.conversations) {
        if (!matches([c.contact_name, c.contact_handle, c.last_message_preview])) continue;
        results.push({ icon: 'fas fa-comments', text: c.contact_name || c.contact_handle || 'Sin contacto', sub: c.last_message_preview || '', tab: 'tab-chat-redes', color: '#06B6D4', action: () => { navigateTo('tab-chat-redes'); setTimeout(() => window.adminApp.openChatConversation?.(c.id), 400); } });
      }

      if (!results.length) {
        resultsContainer.innerHTML = '<div class="gs-empty">Sin resultados para "' + esc(q) + '"</div>';
        resultsContainer.style.display = 'block';
        _gsActiveIndex = -1;
        return;
      }

      _gsActions = results.map((r) => (typeof r.action === 'function' ? r.action : null));

      resultsContainer.innerHTML = results.slice(0, SEARCH_RESULT_LIMIT).map((r, i) => `
        <div class="gs-result${i === 0 ? ' is-active' : ''}" data-index="${i}" data-tab="${esc(r.tab)}" style="display:flex; align-items:center; gap:10px; padding:10px 14px; cursor:pointer; border-bottom:1px solid var(--border-subtle); transition:background 0.15s;">
          <i class="${esc(r.icon)}" style="font-size:14px; color:${r.color}; min-width:18px; text-align:center;"></i>
          <div style="flex:1; min-width:0;">
            <div style="color:#fff; font-size:13px; font-weight:500; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${gsHighlight(r.text, q)}</div>
            <div style="color:var(--text-dim); font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${gsHighlight(r.sub, q)}</div>
          </div>
        </div>
      `).join('');
      resultsContainer.style.display = 'block';
      _gsActiveIndex = 0;
    }

    $('#globalSearchInput')?.addEventListener('keydown', (e) => {
      const container = $('#globalSearchResults');
      if (!container || container.style.display !== 'block') return;

      if (e.key === 'Escape') {
        container.style.display = 'none';
        _gsActiveIndex = -1;
        e.target.value = '';
        return;
      }

      const items = $$('.gs-result', container);
      if (!items.length) return;

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        _gsActiveIndex = e.key === 'ArrowDown'
          ? Math.min(_gsActiveIndex + 1, items.length - 1)
          : Math.max(_gsActiveIndex - 1, 0);
        items.forEach((el, i) => el.classList.toggle('is-active', i === _gsActiveIndex));
        items[_gsActiveIndex]?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        items[Math.max(_gsActiveIndex, 0)]?.click();
      }
    });

    document.addEventListener('click', (e) => {
      const results = $('#globalSearchResults');
      const input = $('#globalSearchInput');
      if (results && !results.contains(e.target) && e.target !== input) {
        results.style.display = 'none';
      }
    });

    /* Security: resultados de busqueda sin handlers inline (CSP-safe) */
    (() => {
      const gsResults = $('#globalSearchResults');
      if (!gsResults) return;
      gsResults.addEventListener('click', (e) => {
        const item = e.target.closest('.gs-result');
        if (!item) return;
        const idx = parseInt(item.dataset.index, 10);
        const action = Number.isInteger(idx) ? _gsActions[idx] : null;
        if (typeof action === 'function') action();
        else if (item.dataset.tab) navigateTo(item.dataset.tab);
        gsResults.style.display = 'none';
        _gsActiveIndex = -1;
        const input = $('#globalSearchInput');
        if (input) input.value = '';
      });
      gsResults.addEventListener('mouseover', (e) => {
        const item = e.target.closest('.gs-result');
        if (item) item.style.background = 'rgba(255,255,255,0.04)';
      });
      gsResults.addEventListener('mouseout', (e) => {
        const item = e.target.closest('.gs-result');
        if (item) item.style.background = '';
      });

    /* ------------------------------------------------
       FIX: Robust navigation event listeners + Ficha HTML loader
       ------------------------------------------------ */
    (function attachNavListeners() {
      /* Nav: por delegación (section 3 de arriba) — nada que bindear por ítem. */
      // Back/forward del navegador y links externos con #tab-*[/subview]
      window.addEventListener('hashchange', () => {
        const h = (location.hash || '').replace(/^#/, '');
        const parts = h.split('/');
        const el = document.getElementById(parts[0]);
        const sub = (parts[1] && /^[a-z-]+$/.test(parts[1])) ? parts[1] : '';
        if (/^tab-[a-z-]+$/.test(parts[0]) && el && el.classList.contains('tab-module')) {
          if (parts[0] !== currentSection) navigateTo(parts[0], sub ? { subview: sub } : undefined);
          else if (sub) dispatchSubView(parts[0], sub);
        }
      });
      if ($('#tab-ficha-html')) {
        window.loadFichaHtml = async function() {
          if (!window.supabaseClient) return;
          try {
            const [propsRes, agentsRes] = await Promise.all([
        window.supabaseClient.from('properties').select('id, title, property_code, zone, address, price_usd, rooms, area_m2, description, image_urls, agent_id').is('deleted_at', null).order('created_at', { ascending: false }),
window.supabaseClient.from('agents').select('id, full_name, phone, email').eq('status', 'activo').is('deleted_at', null)
            ]);
            if (propsRes.error) throw propsRes.error;
            if (agentsRes.error) throw agentsRes.error;
            window._fichaPropsCache = propsRes.data || [];
            window._fichaAgentsCache = agentsRes.data || [];
            window.startFichaFooterRotator();
          } catch (err) {
            logError('Ficha HTML load error:', err);
            window.showToast?.('No se pudieron cargar los datos de la ficha', 'error');
          }
        };
      }
    })();
    })();

    initNotifications();
    /* Con pestaña oculta no se gasta IO: las notificaciones se ven al volver
       (mismo patrón de guard que el intervalo de la Agenda). */
    if ($('#notifList')) setInterval(() => { if (currentUser && !document.hidden) loadNotifications(); }, 90000);

    initAuth();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startApp);
  } else {
    startApp(); // DOM already ready
  }
})
();

// ============================================================
// ============================================================
// DELEGACIÓN data-action (CSP-safe) — vive en su propio IIFE.
// (El dashboard ejecutivo que vivía acá fue removido a pedido del
//  dueño 2026-10-21: lo veía innecesario. No dejar código muerto.)
// ============================================================
(function() {
  // FASE 1.1: delega clicks de los botones migrados a data-action (CSP-safe)
  // vía window[action].
  window.closeCdnWarning = function () {
    const bannerEl = document.getElementById('cdnWarningBanner');
    if (bannerEl) bannerEl.style.display = 'none';
  };

  /* NOTA 2026-10-21: window.createOwnerTask (wrapper) fue ELIMINADO.
     La delegación genérica de data-action (L1853) ya llama
     window.adminApp.createOwnerTask() directamente. Este wrapper
     duplicaba la llamada (dos delegaciones a document, stopPropagation
     no frena listeners del MISMO nodo) y las tareas de propietarios
     se insertaban DOBLES — la race pasaba el dup-check dos veces. */

  /* Whitelist: SOLO items que viven en window (NO en window.adminApp).
     Los que viven en window.adminApp ya los rutea la delegación genérica. */
  const dataActionWhitelist = ['exportPropertiesCSV', 'exportLeadsCSV', 'exportTasacionesCSV', 'closeCdnWarning'];
  document.addEventListener('click', function (ev) {
    const target = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
    if (!target) return;
    const action = target.getAttribute('data-action');
    if (dataActionWhitelist.indexOf(action) === -1) return; // no pisa los quick-action chips (ya bindeados en la sección 16)
    const fn = window[action];
    if (typeof fn === 'function') {
      if (target.tagName === 'A') ev.preventDefault();
      fn.call(target);
    }
  });
})();



