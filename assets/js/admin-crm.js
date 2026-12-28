/* ============================================================
   BIENENHAUS - Admin CRM Module
   Vista de tabla + panel lateral para leads (reemplaza Kanban).
   - window.supabaseClient (RLS via supabaseClient auth session)
   - window.BHUtils.esc para escapar todo contenido no confiable
   - Toast minimo propio (usa #toastMsg/#toastText existentes)
   ============================================================ */
(function () {
'use strict';

/* ── ETAPAS DEL EMBUDO ───────────────────────────────────────────────────
   `en_espera` (P1-6, 2026-11-27) NO es una etapa del embudo: es un estado
   OPERATIVO (lead colgado). Por eso NO aparece en el <select> del panel
   lateral — se maneja con los botones "En espera" / "Reactivar" — pero SÍ
   aparece en el filtro de estados del listado (para poder encontrar y
   revisar los leads colgados).
   `LEAD_STATUSES_ALL` = embudo + en espera (para el filtro y el sorting). */
var LEAD_STATUSES = ['nuevo','contactado','calificado','visita_agendada','visita_realizada','negociacion','cerrado_ganado','cerrado_perdido'];
var LEAD_STATUSES_ALL = LEAD_STATUSES.concat(['en_espera']);
var STATUS_LABELS = {
  nuevo: 'Nuevo', contactado: 'Contactado', calificado: 'Calificado',
  visita_agendada: 'Visita agendada', visita_realizada: 'Visita realizada',
  negociacion: 'Negociación', cerrado_ganado: 'Ganado', cerrado_perdido: 'Perdido',
  en_espera: 'En espera',
  visita: 'Visita agendada', oferta: 'Negociación', cerrado: 'Ganado', perdido: 'Perdido'
};
var LEGACY_STAGE_MAP = { visita: 'visita_agendada', oferta: 'negociacion', cerrado: 'cerrado_ganado', perdido: 'cerrado_perdido' };
/* ── LISTA CANÓNICA DE ORÍGENES DE LEAD ────────────────────────────────
   `leads.source` es TEXT libre (sin enum ni CHECK) → agregar un origen NO
   requiere migración ni tocar RLS.

   Las 4 listas del admin TIENEN que tener los MISMOS valores:
     1) ORIGINS / ORIGIN_LABELS  (este archivo — panel lateral + filtro)
     2) <select name="source">    (admin.html — alta de lead)
     3) z.enum de LeadSchema      (admin-app.js — valida el alta)
     4) SOURCE_LBL                (admin-app.js — dashboard por fuente)
   Si el select ofrece un valor que el enum no acepta, el alta falla con
   "Origen inválido". Guard: tests/lead-origins.spec.js

   - 'landing' es el valor legacy del formulario viejo (hay filas: NO borrar).
   - 'rela_zonaprop' = ZonaProp (RELA / QuintoAndar) — el callback de RELA
     crea los leads con este source (docs/integrations/RELA.md).
   - 'lavoz' = Clasificados La Voz (publicación asistida; las consultas
     llegan por WhatsApp/email → se cargan a mano con este origen).
   - 'walkin' NO es un portal: es "Visita en persona" (alguien que se
     acercan a la oficina). Cada portal va con su propio origen para poder
     medir su performance. */
var ORIGINS = ['landing_page','newsletter','manual','landing','ml','rela_zonaprop','lavoz','youtube','facebook','instagram','tiktok','gvamax','chat','referido','tasacion','walkin','contacto','propiedad','whatsapp','web'];
var ORIGIN_LABELS = { manual:'Manual', landing_page:'Landing web', landing:'Landing (legado)', newsletter:'Newsletter', ml:'Mercado Libre', rela_zonaprop:'ZonaProp (RELA)', lavoz:'Clasificados La Voz', youtube:'YouTube', facebook:'Facebook', instagram:'Instagram', tiktok:'TikTok', gvamax:'Gvamax (import)', chat:'Chat', referido:'Referido', tasacion:'Tasación', walkin:'Visita en persona', contacto:'Contacto', propiedad:'Propiedad', whatsapp:'WhatsApp', web:'Web' };
var TIPO_CLIENTE_OPTS = ['propietario','comprador','inversor','inquilino','colega'];
/* Etiquetas legibles. 'colega' = colega/corredor que consulta para un cliente
   propio (pedido del empleador 2026-11-26): NO es un cliente final, por eso
   no deriva operación (ver TIPO_CLIENTE_OPERATION). */
var TIPO_CLIENTE_LABELS = { propietario:'Propietario', comprador:'Comprador', inversor:'Inversor', inquilino:'Inquilino', colega:'Colega / Corredor' };
var OPERATION_OPTS = ['compra','venta','alquiler'];
/* Un solo dato cargado: tipo_cliente manda, operation_type se deriva.
   Mismo mapa en admin-app.js y admin-propiedades.js (guard en tests). */
var TIPO_CLIENTE_OPERATION = { propietario:'venta', comprador:'compra', inversor:'compra', inquilino:'alquiler' };
var OPERATION_TIPO_CLIENTES = { compra:['comprador','inversor'], venta:['propietario'], alquiler:['inquilino'] };
function operationFromTipoCliente(tipo) { return TIPO_CLIENTE_OPERATION[tipo] || null; }
function leadOperation(lead) { return (lead && (lead.operation_type || operationFromTipoCliente(lead.tipo_cliente))) || ''; }
/* Filtro por operación con fallback: si operation_type es NULL (44 leads
   reales), se usa el tipo de cliente. Si está cargado, manda él.
   'colega' (corredor) NO tiene operación definida —la UI no la permite— así
   que aparece en los TRES filtros de operación en vez de desaparecer de
   todos: con "Tipo: Colega" + "Operación: Compra" la lista no puede quedar
   vacía. Es la misma semántica del motor de sugerencias, que para un colega
   no filtra por operación (computePropertyMatches). */
function operationFilter(op) {
  var grupos = (OPERATION_TIPO_CLIENTES[op] || []).map(function (t) {
    return 'and(operation_type.is.null,tipo_cliente.eq.' + t + ')';
  });
  grupos.push('and(operation_type.is.null,tipo_cliente.eq.colega)');
  return ['operation_type.eq.' + op].concat(grupos).join(',');
}

var PAGE_SIZE = 25;
var _page = 1, _totalPages = 1, _totalRows = 0;
var _sortKey = 'prox', _sortDir = 'asc'; /* default del dueño (2026-10-20): próximos a atender arriba — los NUEVOS sin próxima tarea van PRIMERO, luego por próxima tarea asc */
var DEFAULT_SORT_DIR = { created: 'desc', cliente: 'asc', propiedad: 'asc', estado: 'asc', prioridad: 'desc', actividad: 'desc', prox: 'asc' };
var SERVER_SORT_COLUMNS = { created: 'created_at', cliente: 'full_name', estado: 'stage', prioridad: 'lead_score', actividad: 'last_contacted_at', prox: 'next_followup_at' };
var _showTrash = false;
var _kpiFilter = ''; // '', 'nuevos7d', 'stale48', 'conversion', 'tasksOverdue', 'tasksSoon', 'tasksPending', 'properties'
var _ownerSortKey = 'prox', _ownerSortDir = 'asc';
var OWNER_DEFAULT_SORT_DIR = { propietario: 'asc', dni: 'asc', propiedades: 'desc', agente: 'asc', tareas: 'desc', exclusivo: 'asc', prox: 'asc' };
var _leads = [];
var _leadTasksById = {}; /* tareas por lead (para el color del avatar por estado) */
var _segData = null; /* datos del feed Seguimiento para re-filtrar por fecha */
var _agents = [];
var _selectedLeadId = null;
var _hasFollowupFilter = false;
/* Chip "ML sin responder (+48h)": leads de Mercado Libre sin contacto en 48 h.
   Es la fuga comercial medida (43 leads ML en 60 días → 0 contactados en <2 h).
   El filtro aplica el origen 'ml' él mismo (por eso el select de origen se
   ignora mientras el chip está activo). */
var _mlUntouchedFilter = false;
/* Chip "Sin primer contacto" (auditoría 2026-12-02, Ola 1): leads ABIERTOS que
   nunca fueron contactados (last_contacted_at NULL), de CUALQUIER origen. Es
   la bandeja de trabajo del SLA: el lead tiene tarea "Primer contacto" pero la
   conversación todavía no arrancó. A diferencia del chip ML, no fuerza origen:
   el filtro muestra el panfleto completo de la inmobiliaria. */
var _noContactFilter = false;
/* P1-7 (2026-11-27): selección de leads para las acciones en lote.
   Es un Set de ids (no un array) para no duplicar y para quitar en O(1). */
var _batchSel = new Set();

/** Apaga el chip "ML sin responder" (flag + checkbox). */
function _resetMlUntouchedFilter() {
  _mlUntouchedFilter = false;
  var chk = $id('crmMlUntouchedFilter');
  if (chk) chk.checked = false;
}
var _searchTimer = null;
var __initialized = false;
var _viewMode = 'leads';
var _kpiTaskIds = null; /* ids de leads con tareas vencidas/por vencer/pendientes (filtro KPI) */
var _kpiPropIds = null; /* ids de leads con al menos una propiedad vinculada (filtro KPI) */
var _owners = [];
var _ownerTasks = {};
var _agentMapById = {};
var _ownerProps = {};
var _nextActions = {};
var _ownerSearch = '';
var _ownerFiltered = [];
var _ownerAgentFilter = '';
var _ownerExclFilter = '';
var _ownerTaskFilter = '';
var _ownerTrash = false;
/* Estado comercial del propietario (2026-10-30): 'activos' (default, solo los
   que están en cartera) | 'inactivos' (vendió / no hay contacto, pero se
   conserva TODO su historial) | 'todos'. Es distinto de la papelera
   (_ownerTrash = deleted_at), que es la baja lógica. */
var _ownerStatusFilter = 'activos';
/* KPI "Identidad incompleta" (28/12/2026): owners activos a los que les falta
   email o DNI/CUIT (prerrequisito de captura de la Idea 2). Se limpia al
   cambiar de vista y en el reset de KPIs, igual que los filtros del padrón. */
var _ownerIdentityFilter = false;
var _loadSeq = 0; /* #27: distingue cargas disparadas por init vs deep-links (#tab-leads/owners) */
/* Personas unificadas (Idea 1, 22/12/2026): tercer modo del CRM ('personas').
   LEE la vista crm_personas (leads + owners, columna `tipo`); las escrituras
   siguen yendo a cada tabla por su lado. _personaRoleFilter es el chip
   Todos/Interesados/Propietarios; _personaCounts alimenta los chips y los KPI
   neutros del modo. */
var _personas = [];
var _personaRoleFilter = 'todos';
var _personaCounts = { lead: 0, owner: 0, total: 0 };
var _personaBusy = false;

function $id(id) { return document.getElementById(id); }
function esc(s) {
  if (window.BHUtils && typeof window.BHUtils.esc === 'function') return window.BHUtils.esc(s);
  if (s === null || s === undefined) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
/* Wrapper del escAttr global (BHUtils) con el mismo fallback de esc(): los
   atributos data-* del banner de persona (Idea 1, paso 3) llevan ids. */
function escAttr(s) {
  if (window.BHUtils && typeof window.BHUtils.escAttr === 'function') return window.BHUtils.escAttr(s);
  return esc(s);
}
function safeCssUrl(u) {
  if (window.BHUtils && typeof window.BHUtils.safeCssUrl === 'function') return window.BHUtils.safeCssUrl(u);
  return '';
}
function fmtDate(d) {
  if (!d) return null;
  try { return new Date(d).toLocaleDateString('es-AR', { day:'2-digit', month:'short', year:'numeric' }); } catch (e) { return null; }
}
function fmtDateTime(d) {
  if (!d) return '';
  try { return new Date(d).toLocaleString('es-AR', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' }); } catch (e) { return ''; }
}
function fmtCurrency(v) {
  var n = Number(v);
  if (!isFinite(n)) return '-';
  return n.toLocaleString('es-AR');
}
function toast(msg, type) {
  var t = $id('toastMsg');
  var txt = $id('toastText');
  if (!t || !txt) { try { console.log('[crm]', msg); } catch (e) {} return; }
  txt.textContent = msg;
  t.classList.remove('is-error', 'is-success');
  if (type === 'error') t.classList.add('is-error');
  else if (type === 'success') t.classList.add('is-success');
  t.classList.add('is-visible');
  clearTimeout(window.__crmToastTimer);
  window.__crmToastTimer = setTimeout(function(){ t.classList.remove('is-visible'); }, 3500);
}
function getInitials(name) {
  if (!name) return '?';
  var parts = String(name).trim().split(/\s+/);
  var out = parts.length === 1
    ? parts[0].charAt(0).toUpperCase()
    : (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  /* Hardening 25/12/2026: las iniciales entran CRUDAS a innerHTML en los avatares
     (filas de personas/owners/leads + avatares de agente). Un nombre que empiece por
     '<' rompía el markup de la tabla; esc() en el punto único cubre los 7 sitios. */
  return esc(out);
}
function getAvatarColor(name) {
  var colors = ['#20B8AB','#3b82f6','#8C64DC','#e67e22','#39D98A','#CC3535','#FFB432','#1abc9c','#9b59b6','#e74c3c'];
  var hash = 0;
  for (var i = 0; i < String(name || '').length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return colors[Math.abs(hash) % colors.length];
}

/* Color del avatar del lead por ESTADO (pedido del dueño 03/12/2026):
     vencido (tarea vencida) = rojo
     tarea del día (vence hoy) = naranja
     nuevo = verde
     otros = azul
   Se calcula con las tareas del lead (lead_tasks ya cargadas en loadLeads). */
function getLeadAvatarColor(lead, tasks) {
  var now = Date.now();
  var hoy = new Date(); hoy.setHours(23, 59, 59, 999);
  var vivos = (tasks || []).filter(function (t) { return t.status === 'pendiente' || t.status === 'en_progreso'; });
  var vencida = vivos.some(function (t) { return t.due_at && new Date(t.due_at).getTime() < now; });
  if (vencida) return '#ef4444';
  var delDia = vivos.some(function (t) { return t.due_at && new Date(t.due_at).getTime() <= hoy.getTime(); });
  if (delDia) return '#f59e0b';
  if (normalizeStage(lead.stage || 'nuevo') === 'nuevo') return '#39D98A';
  return '#3b82f6';
}
function getPriority(score) {
  if (score == null) return 'baja';
  if (score >= 70) return 'alta';
  if (score >= 40) return 'media';
  return 'baja';
}
function getPriorityLabel(p) { return p === 'alta' ? 'Alta' : p === 'media' ? 'Media' : 'Baja'; }
function isFollowupDue(d) { if (!d) return false; return new Date(d) <= new Date(); }
function hasRecentActivity(d) {
  if (!d) return false;
  return (Date.now() - new Date(d).getTime()) / 86400000 < 7;
}
function normalizeStage(s) { return LEGACY_STAGE_MAP[s] || s; }

/* -- Orden de la tabla de leads -- */
function nextActionEffectiveDate(l) {
  var rec = _nextActions[l.id];
  if (rec && rec.kind === 'task' && rec.due) return new Date(rec.due).getTime();
  if (l.next_followup_at) return new Date(l.next_followup_at).getTime();
  return null;
}
function sortValueFor(l, key) {
  if (key === 'cliente') return { v: (l.full_name || '').toLowerCase() };
  if (key === 'propiedad') {
    var p = l.props && l.props[0];
    return { v: p && (p.property_code || p.property_title) ? (p.property_code || p.property_title).toLowerCase() : null };
  }
  if (key === 'estado') {
    var idx = LEAD_STATUSES_ALL.indexOf(normalizeStage(l.stage || 'nuevo'));
    return { v: idx < 0 ? LEAD_STATUSES_ALL.length : idx };
  }
  if (key === 'prioridad') {
    return { v: ({ baja: 0, media: 1, alta: 2 }[getPriority(l.lead_score)] || 0) };
  }
  if (key === 'actividad') return { v: l.last_contacted_at ? new Date(l.last_contacted_at).getTime() : null };
  if (key === 'prox') return { v: nextActionEffectiveDate(l) };
  return { v: l.created_at ? new Date(l.created_at).getTime() : null };
}
function applySort() {
  if (SERVER_SORT_COLUMNS[_sortKey]) return;
  var dir = _sortDir === 'asc' ? 1 : -1;
  var key = _sortKey;
  _leads.sort(function (a, b) {
    var sa = sortValueFor(a, key), sb = sortValueFor(b, key);
    if (sa.v == null && sb.v == null) return 0;
    if (sa.v == null) return 1;
    if (sb.v == null) return -1;
    var cmp;
    if (typeof sa.v === 'number') cmp = sa.v - sb.v;
    else cmp = sa.v < sb.v ? -1 : sa.v > sb.v ? 1 : 0;
    return cmp * dir;
  });
}

/* -- Data access (Supabase directo, RLS via sesion) -- */
function db() { return window.supabaseClient; }

async function loadAgents() {
  try {
    var r = await db().from('agents').select('id, full_name').eq('status', 'activo').is('deleted_at', null).order('full_name');
    _agents = (r && r.data) || [];
    window._crmAgents = _agents;
    var sel = $id('crmAgentFilter');
    if (sel) sel.innerHTML = '<option value="">Todos los agentes</option>' +
      '<option value="__none__">Sin asignar</option>' +
      _agents.map(function (a) { return '<option value="' + a.id + '">' + esc(a.full_name) + '</option>'; }).join('');
  } catch (e) { console.warn('[crm] loadAgents:', e.message); }
}

function applyBaseFilters(q) {
  var sv = $id('crmSearch'); if (sv && sv.value.trim()) {
    /* Solo se sanitiza % (rompería el patrón ilike). El _ se DEJA: es wildcard
       inofensivo y hace encontrables los emails con guión bajo (bug real: buscar
       'pame_cucu' lo reemplazaba por 'pame cucu' con espacio y no encontraba nada).
       C1 (auditoría CRM 19/12/2026): además , ( ) — son sintaxis de or() de
       PostgREST y el texto de búsqueda NO puede formar predicados extra ni romper
       la query (RLS es el backstop de datos, pero la sintaxis no debe ser
       inyectable). Mismo criterio que el módulo Propiedades. */
    var s = sv.value.trim().replace(/[%]/g, ' ').replace(/[,()]/g, ' ');
    var ors = ['full_name', 'email', 'phone', 'whatsapp', 'notes', 'preferred_zone'].map(function (f) {
      return f + '.ilike.%' + s + '%';
    }).join(',');
    q = q.or(ors);
  }
  var st = $id('crmStatusFilter'); if (st && st.value) q = q.eq('stage', st.value); else q = q.neq('stage', 'cerrado_perdido');
  /* El chip "ML sin responder" es autoritativo sobre el origen: si está activo
     fuerza source='ml' y el select de origen no aplica (si el usuario cambia el
     origen a mano, el chip se apaga — ver el listener del select). */
  var or = $id('crmOriginFilter'); if (or && or.value && !_mlUntouchedFilter) q = q.eq('source', or.value);
  var tp = $id('crmTipoOperacionFilter'); if (tp && tp.value) q = q.or(operationFilter(tp.value));
  /* Filtro por TIPO DE CLIENTE (2026-11-26, pedido del empleador): separar
     compradores/inquilinos de los colegas-corredores que consultan para un
     cliente propio. Es un eq simple (tipo_cliente), no el filtro de operación:
     un colega no tiene operación definida. */
  var tc = $id('crmTipoClienteFilter'); if (tc && tc.value) q = q.eq('tipo_cliente', tc.value);
  var ag = $id('crmAgentFilter');
  if (ag && ag.value === '__none__') q = q.is('assigned_to', null);
  else if (ag && ag.value) q = q.eq('assigned_to', ag.value);
  if (_hasFollowupFilter) q = q.not('next_followup_at', 'is', 'null');
  if (_kpiFilter === 'nuevos7d') {
    q = q.gte('created_at', new Date(Date.now() - 7 * 86400000).toISOString());
  } else if (_kpiFilter === 'stale48') {
    var staleCut = new Date(Date.now() - 2 * 86400000).toISOString();
    q = q.or('last_contacted_at.is.null,last_contacted_at.lt.' + staleCut)
         .not('stage', 'in', '("cerrado_ganado","cerrado_perdido")');
  } else if (_kpiFilter === 'tasksOverdue' || _kpiFilter === 'tasksSoon' || _kpiFilter === 'tasksPending') {
    /* Leads con tareas vencidas / por vencer en 24h / con cualquier tarea
       pendiente. Los ids se resolvieron en loadLeads (query a lead_tasks) —
       mismo patrón que los filtros de owners. */
    if (_kpiTaskIds && _kpiTaskIds.length) q = q.in('id', _kpiTaskIds);
    else q = q.eq('id', '00000000-0000-0000-0000-000000000000'); /* sin coincidencias */
  } else if (_kpiFilter === 'conversion') {
    /* Conversión: los leads que GANARON (cerrado_ganado). */
    q = q.eq('stage', 'cerrado_ganado');
  } else if (_kpiFilter === 'properties') {
    /* Leads vinculados a al menos una propiedad (lead_properties o
       lead.property_id). Los ids se resolvieron en loadLeads. */
    if (_kpiPropIds && _kpiPropIds.length) q = q.in('id', _kpiPropIds);
    else q = q.eq('id', '00000000-0000-0000-0000-000000000000'); /* sin coincidencias */
  }
  if (_mlUntouchedFilter) {
    /* Leads de Mercado Libre sin contacto en 48 h (mismo corte que el KPI
       "Sin contacto +48h"). Es la fuga medida: 43 leads ML en 60 días → 0
       contactados en menos de 2 h. */
    var mlCut = new Date(Date.now() - 2 * 86400000).toISOString();
    q = q.eq('source', 'ml')
         .or('last_contacted_at.is.null,last_contacted_at.lt.' + mlCut)
         .not('stage', 'in', '("cerrado_ganado","cerrado_perdido")');
  }
  if (_noContactFilter) {
    /* Bandeja "Sin primer contacto" (auditoría 2026-12-02): leads abiertos
       que NUNCA fueron contactados, cualquier origen. El sort default 'prox'
       ya ordena NULLS FIRST → los sin próxima tarea quedan arriba. */
    q = q.is('last_contacted_at', null)
         .not('stage', 'in', '("cerrado_ganado","cerrado_perdido")');
  }
  if (_showTrash) return q.not('deleted_at', 'is', null);
  return q.is('deleted_at', null);
}


function ownerPendingTasks(o) {
  return (_ownerTasks[o.id] || []).filter(function (tk) { return tk.status !== 'completada' && tk.status !== 'cancelada'; });
}
function ownerNextTask(o) {
  var withDue = ownerPendingTasks(o).filter(function (tk) { return !!tk.due_date; });
  if (!withDue.length) return null;
  withDue.sort(function (a, b) { return new Date(a.due_date).getTime() - new Date(b.due_date).getTime(); });
  return withDue[0];
}
function fmtTaskTimeLeft(iso) {
  var diff = new Date(iso).getTime() - Date.now();
  var abs = Math.abs(diff);
  var days = Math.floor(abs / 86400000);
  var hours = Math.floor((abs % 86400000) / 3600000);
  var mins = Math.floor((abs % 3600000) / 60000);
  var human = days > 0 ? days + 'd ' + hours + 'h' : hours > 0 ? hours + 'h ' + mins + 'm' : mins + 'm';
  if (diff < 0) return { text: 'Vencida hace ' + human, overdue: true };
  if (diff < 24 * 3600000) return { text: 'Vence hoy · ' + human, soon: true };
  return { text: 'Vence en ' + human, soon: false };
}
function ownerAgentNames(o) {
  var ps = _ownerProps[o.id] || [];
  var agentIds = new Set();
  if (o.agent_id) agentIds.add(o.agent_id);
  /* A1 (2026-12-19): los brokers de propiedades COPROPIADAS no cuentan como
     agente del owner (la columna es "su" broker, de sus propiedades titulares). */
  ps.forEach(function (p) { if (!p._coOwner && p.agent_id) agentIds.add(p.agent_id); });
  return Array.from(agentIds).map(function (aid) { return (_agentMapById[aid] || '').toLowerCase(); }).join(' ');
}
function ownerSortValueFor(o, key) {
  if (key === 'propietario') return { v: (o.full_name || '').toLowerCase() };
  if (key === 'dni') return { v: (o.dni_cuit || '').toLowerCase() };
  /* S1 (2026-12-19): el orden por cantidad de propiedades cuenta SOLO titulares
     (las copropiedades no cuentan) — mismo criterio que el KPI "Propiedades",
     que cuenta properties.owner_id y no la tabla puente. */
  if (key === 'propiedades') return { v: (_ownerProps[o.id] || []).filter(function (p) { return !p._coOwner; }).length };
  if (key === 'agente') return { v: ownerAgentNames(o) || null };
  if (key === 'tareas') return { v: ownerPendingTasks(o).length };
  if (key === 'exclusivo') return { v: o.exclusive_end ? new Date(o.exclusive_end).getTime() : null };
  if (key === 'prox') { var nt = ownerNextTask(o); return { v: nt ? new Date(nt.due_date).getTime() : null }; }
  return { v: o.created_at ? new Date(o.created_at).getTime() : null };
}
function applyOwnerSort() {
  var dir = _ownerSortDir === 'asc' ? 1 : -1;
  var key = _ownerSortKey;
  _owners.sort(function (a, b) {
    var sa = ownerSortValueFor(a, key), sb = ownerSortValueFor(b, key);
    if (sa.v == null && sb.v == null) return 0;
    if (sa.v == null) return 1;
    if (sb.v == null) return -1;
    var cmp;
    if (typeof sa.v === 'number') cmp = sa.v - sb.v;
    else cmp = sa.v < sb.v ? -1 : sa.v > sb.v ? 1 : 0;
    return cmp * dir;
  });
}

var OWNER_SERVER_SORT = { propietario: 'full_name', dni: 'dni_cuit', exclusivo: 'exclusive_end' };

async function loadOwners() {
  /* Guard de modo: solo renderiza propietarios cuando la vista activa del CRM
     es 'owners'. El realtime llama refreshOwners() en cada cambio de la tabla
     owners — sin el guard, una actualización de un lead en otro modo
     sobreescribiría la tabla con leads y cerraría el panel de detalle. */
  if (_viewMode !== 'owners') return;
  _loadSeq++;
  var c = $id('crmLeadList');
  if (!c) return;
  c.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-dim);">Cargando propietarios...</div>';
  closeDetailPanel();
  try {
    var q0 = _ownerTrash
      ? db().from('owners').select('id', { count: 'exact', head: true }).not('deleted_at', 'is', null)
      : db().from('owners').select('id', { count: 'exact', head: true }).is('deleted_at', null);
    var qw = _ownerTrash
      ? db().from('owners').select('id, full_name, email, phone, preferred_contact, exclusive, exclusive_start, exclusive_end, dni_cuit, address, notes, documents, commission_sale, commission_rent, commission_split, contract_notes, dni_expiry, cuit_expiry, created_at, agent_id, deleted_at, status, status_reason, status_changed_at').not('deleted_at', 'is', null)
      : db().from('owners').select('id, full_name, email, phone, preferred_contact, exclusive, exclusive_start, exclusive_end, dni_cuit, address, notes, documents, commission_sale, commission_rent, commission_split, contract_notes, dni_expiry, cuit_expiry, created_at, agent_id, status, status_reason, status_changed_at').is('deleted_at', null);
    if (_ownerSearch.trim()) {
      /* FIX 2026-10-21: solo se sanitiza % — el _ como wildcard de ilike hace
         encontrables los emails con guión bajo (antes se convertía en espacio).
         C1 (auditoría CRM 19/12/2026): , ( ) también — sintaxis de or() de
         PostgREST que el texto de búsqueda no debe poder formar/romper. */
      var os = _ownerSearch.trim().replace(/[%]/g, ' ').replace(/[,()]/g, ' ');
      var ors = ['full_name', 'email', 'phone', 'dni_cuit', 'address'].map(function (f) { return f + '.ilike.%' + os + '%'; }).join(',');
      var ownerIdsByProp = [];
      try {
        var pr = await db().from('properties').select('owner_id').or('title.ilike.%' + os + '%,property_code.ilike.%' + os + '%').is('deleted_at', null).limit(200);
        ownerIdsByProp = (pr.data || []).map(function (p) { return p.owner_id; }).filter(Boolean);
      } catch (e) { if (window.__BH && window.__BH.logError) window.__BH.logError('CRM owner search by property failed:', e); else console.warn('[crm] owner search by property failed:', e); }
      if (ownerIdsByProp.length) ors += ',id.in.(' + ownerIdsByProp.join(',') + ')';
      q0 = q0.or(ors);
      qw = qw.or(ors);
    }

    /* Filtro de estado comercial (activo / inactivo / todos) — 2026-10-30.
       REGLA: si hay texto de búsqueda NO se aplica el filtro por defecto
       ('activos'): el objetivo de buscar es encontrar a la persona, aunque
       esté desactivada. Si no, el historial de un dueño que vendió su
       propiedad quedaría inaccesible (justo lo que este filtro resuelve). */
    var _stWanted = (!_ownerTrash && _ownerStatusFilter && _ownerStatusFilter !== 'todos') ? _ownerStatusFilter : '';
    var _stSearching = !!_ownerSearch.trim();
    var _stIgnored = (_stWanted === 'activos' && _stSearching);
    if (_stWanted && !_stIgnored) {
      var _stVal = _stWanted === 'inactivos' ? 'inactivo' : 'activo';
      q0 = q0.eq('status', _stVal);
      qw = qw.eq('status', _stVal);
    }

    /* Filtro "Identidad incompleta" (KPI del padrón, 28/12/2026): owners a
       los que les falta email o DNI/CUIT. Predicado SOLO NULL (las '' se
       normalizaron en la migración 20261228000002 + CHECK anti-regresión). */
    if (!_ownerTrash && _ownerIdentityFilter) {
      q0 = q0.or('email.is.null,dni_cuit.is.null');
      qw = qw.or('email.is.null,dni_cuit.is.null');
    }

    /* Filtros desplegables: exclusividad, agente asignado y tareas pendientes.
       Agente y tareas resuelven primero a un set de owner_id (agregan la condicion
       id.in. directo sobre Supabase, sin bajar toda la tabla). */
    if (!_ownerTrash && _ownerExclFilter) {
      var todayIso = new Date().toISOString().slice(0, 10);
      var in30Iso = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
      if (_ownerExclFilter === 'exclusive') { q0 = q0.eq('exclusive', true); qw = qw.eq('exclusive', true); }
      else if (_ownerExclFilter === 'non_exclusive') { q0 = q0.neq('exclusive', true); qw = qw.neq('exclusive', true); }
      else if (_ownerExclFilter === 'vence_30') {
        q0 = q0.eq('exclusive', true).gte('exclusive_end', todayIso).lte('exclusive_end', in30Iso);
        qw = qw.eq('exclusive', true).gte('exclusive_end', todayIso).lte('exclusive_end', in30Iso);
      } else if (_ownerExclFilter === 'vencida') {
        q0 = q0.eq('exclusive', true).not('exclusive_end', 'is', null).lt('exclusive_end', todayIso);
        qw = qw.eq('exclusive', true).not('exclusive_end', 'is', null).lt('exclusive_end', todayIso);
      }
    }
    var idConstraints = [];
    if (!_ownerTrash && _ownerAgentFilter) {
      /* C2 (auditoría CRM 19/12/2026): SIN .limit() — AGENTS.md documenta que un
         limit en queries que alimentan KPIs/filtros trunca EN SILENCIO al crecer
         los datos; los select ya son explícitos y estas tablas son chicas. */
      var pa = await db().from('properties').select('owner_id').eq('agent_id', _ownerAgentFilter).is('deleted_at', null);
      var oa = await db().from('owners').select('id').eq('agent_id', _ownerAgentFilter).is('deleted_at', null);
      idConstraints.push([...new Set(
        (pa.data || []).map(function (p) { return p.owner_id; })
          .concat((oa.data || []).map(function (o) { return o.id; }))
          .filter(Boolean)
      )]);
    }
    if (!_ownerTrash && _ownerTaskFilter) {
      var tq = db().from('owner_tasks').select('owner_id, status, due_date'); /* C2: sin limit (alimenta celdas/filtros del padrón) */
      var tr = await tq;
      var allT = tr.data || [];
      var ovIds, todayOv = new Date().toISOString();
      var openIds = [...new Set(allT.filter(function (t) { return t.status !== 'completada'; }).map(function (t) { return t.owner_id; }))];
      if (_ownerTaskFilter === 'pendientes') ovIds = openIds;
      else if (_ownerTaskFilter === 'vencidas') ovIds = [...new Set(allT.filter(function (t) { return t.status !== 'completada' && t.due_date && t.due_date < todayOv; }).map(function (t) { return t.owner_id; }))];
      else if (_ownerTaskFilter === 'vencen_24') {
        var in24Iso = new Date(Date.now() + 86400000).toISOString();
        ovIds = [...new Set(allT.filter(function (t) { var d = t.due_date ? new Date(t.due_date).getTime() : 0; return t.status !== 'completada' && t.status !== 'cancelada' && d >= Date.now() && d <= Date.now() + 86400000; }).map(function (t) { return t.owner_id; }))];
      }
      else ovIds = [...new Set(allT.filter(function (t) { return t.status === 'completada'; }).map(function (t) { return t.owner_id; }))];
      if (_ownerTaskFilter === 'sin_pendientes') {
        var withOpen = new Set(openIds);
        var ex = await db().from('owners').select('id').is('deleted_at', null); /* C2: sin limit */
        ovIds = (ex.data || []).map(function (o) { return o.id; }).filter(function (id) { return !withOpen.has(id); });
      }
      if (ovIds) idConstraints.push(ovIds);
    }
    if (idConstraints.length && idConstraints[0]) {
      if (idConstraints.length > 1 && idConstraints[1]) {
        var s0 = new Set(idConstraints[1]);
        idConstraints[0] = idConstraints[0].filter(function (id) { return s0.has(id); });
      }
      if (!idConstraints[0].length) {
        var emptyRes = $id('crmLeadList');
        _owners = []; _ownerFiltered = []; _totalRows = 0; _totalPages = 1; _page = 1;
        if (emptyRes) emptyRes.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-dim);">Ningún propietario coincide con los filtros.</div>';
        updateOwnerKpis();
        renderOwnerAlerts();
        var subEmpty = $id('crmSubtitle');
        if (subEmpty) subEmpty.textContent = '0 propietarios (filtro)';
        return;
      }
      q0 = q0.in('id', idConstraints[0]);
      qw = qw.in('id', idConstraints[0]);
    }

    var countRes = await q0;
    _totalRows = (countRes && countRes.count) || 0;
    _totalPages = Math.max(1, Math.ceil(_totalRows / PAGE_SIZE));
    if (_page > _totalPages) _page = _totalPages;
    if (_ownerTrash) {
      qw = qw.order('deleted_at', { ascending: false });
    } else {
      var sortCol = OWNER_SERVER_SORT[_ownerSortKey];
      if (sortCol) qw = qw.order(sortCol, { ascending: _ownerSortDir === 'asc', nullsFirst: false });
    }
    qw = qw.range((_page - 1) * PAGE_SIZE, _page * PAGE_SIZE - 1);
    var r = await qw;
    if (r.error) throw new Error(r.error.message);
    _owners = r.data || [];
    _ownerFiltered = _owners;
    /* cargar agentes (mapa) */
    var aRes = await db().from('agents').select('id, full_name');
    _agents = (aRes.data || []);
    _agents.forEach(function(x){ _agentMapById[x.id] = x.full_name; });
    window._crmAgents = _agents;
    var oaFilter = $id('crmOwnerAgentFilter');
    if (oaFilter && !oaFilter.dataset.filled) {
      oaFilter.dataset.filled = '1';
      var cur = oaFilter.value;
      oaFilter.innerHTML = '<option value="">Agente: todos</option>' +
        _agents.map(function (a) { return '<option value="' + esc(String(a.id)) + '">' + esc(a.full_name || 'Sin nombre') + '</option>'; }).join('');
      oaFilter.value = cur;
    }
// cargar tareas pendientes por owner (no excluidos) + propiedades (titular y copropietario)
    var ids = _owners.map(function (o) { return o.id; });
    _ownerTasks = {};
    _ownerProps = {};
    if (ids.length) {
      var CH = 50, pJobs = [], pCoJobs = [], tJobs = [], k;
      for (k = 0; k < ids.length; k += CH) {
        var chunk = ids.slice(k, k + CH);
        /* X1 (2026-12-19): las propiedades en PAPELERA no se listan como
           propiedades del owner (las RPC del portal ya filtran deleted_at;
           el padrón tampoco debía mostrarlas). */
        pJobs.push(db().from('properties').select('id, title, property_code, price_usd, price_currency, status, owner_id, agent_id').is('deleted_at', null).in('owner_id', chunk).then(function (r) { return r.data || []; }, function () { return []; }));
        // Copropietarios: tabla puente (si la migración aún no está aplicada, falla en silencio).
        // X1: el embed trae deleted_at y se filtra EN EL CLIENTE (los filtros sobre
        // embeds son frágiles entre versiones de PostgREST; la query titular filtra server-side).
        pCoJobs.push(db().from('property_co_owners').select('owner_id, property_id, properties(id, title, property_code, price_usd, price_currency, status, owner_id, agent_id, deleted_at)').in('owner_id', chunk).then(function (r) { return r.data || []; }, function () { return []; }));
        tJobs.push(db().from('owner_tasks').select('owner_id, id, type, description, status, priority, due_date').in('owner_id', chunk).then(function (r) { return r.data || []; }, function () { return []; }));
      }
      var pAll = await Promise.all(pJobs);
      var pCoAll = await Promise.all(pCoJobs);
      var tAll = await Promise.all(tJobs);
      var _seenProp = {};
      pAll.forEach(function (rows) {
        (rows || []).forEach(function (p) {
          if (!_ownerProps[p.owner_id]) _ownerProps[p.owner_id] = [];
          var key = String(p.owner_id) + '|' + String(p.id);
          if (_seenProp[key]) return;
          _seenProp[key] = true;
          _ownerProps[p.owner_id].push(p);
        });
      });
      pCoAll.forEach(function (rows) {
        (rows || []).forEach(function (row) {
          var p = row && row.properties;
          var oid = row && row.owner_id;
          if (!p || !oid || p.deleted_at) return; /* X1: nada de papelera */
          if (!_ownerProps[oid]) _ownerProps[oid] = [];
          var key = String(oid) + '|' + String(p.id);
          if (_seenProp[key]) return;
          _seenProp[key] = true;
          // Clonar para marcar copropiedad sin mutar el objeto compartido.
          var pc = Object.assign({}, p, { _coOwner: true, _titularId: p.owner_id });
          _ownerProps[oid].push(pc);
        });
      });
      tAll.forEach(function (rows) {
        (rows || []).forEach(function (tk) {
          if (!_ownerTasks[tk.owner_id]) _ownerTasks[tk.owner_id] = [];
          _ownerTasks[tk.owner_id].push(tk);
        });
      });
    }
applyOwnerSort();
    renderOwnerList(c);
    updateOwnerKpis();
    renderOwnerAlerts();
    var sub = $id('crmSubtitle');
    if (sub) {
      var _parts = [];
      if (_ownerSearch.trim()) _parts.push('filtro');
      if (_ownerStatusFilter === 'inactivos') _parts.push('desactivados');
      else if (_ownerStatusFilter === 'todos') _parts.push('todos');
      if (_stIgnored) _parts.push('incluye desactivados');
      sub.textContent = _totalRows + ' propietarios' + (_parts.length ? ' (' + _parts.join(' · ') + ')' : '');
    }
  } catch (e) {
    c.innerHTML = '<div style="padding:40px;text-align:center;color:var(--danger);">Error: ' + esc(e.message) + '</div>';
  }
}


/* -- Personas unificadas (Idea 1, 22/12/2026) --
   Lee la vista crm_personas (WITH security_invoker = true): la RLS de `leads`
   y `owners` aplica tal cual (SELECT de owners acotado, SELECT de leads
   abierto). Paginación server-side igual que los leads; el filtro por rol es
   el chip; la búsqueda sanitiza C1 ([,()%]) sobre las columnas comunes de las
   dos tablas. Las escrituras NUNCA pasan por acá: la ficha sigue siendo la de
   cada tabla (panel lateral del lead / expediente del propietario). */
var PERSONA_SEARCH_FIELDS = ['full_name', 'email', 'phone', 'whatsapp', 'dni_cuit', 'address', 'notes', 'preferred_zone'];

async function loadPersonas() {
  /* Guard de modo + anti-ráfaga: el realtime llama refresh() Y refreshOwners()
     en el mismo tick (admin-app.js); con el flag las dos llamadas convergen en
     UNA carga (la lista no se refresca dos veces por un solo cambio). */
  if (_viewMode !== 'personas' || _personaBusy) return;
  _personaBusy = true;
  _loadSeq++;
  var c = $id('crmLeadList');
  if (!c) { _personaBusy = false; return; }
  c.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-dim);">Cargando personas...</div>';
  closeDetailPanel();
  try {
    var sv = $id('crmSearch');
    var s = sv && sv.value.trim() ? sv.value.trim().replace(/[%]/g, ' ').replace(/[,()]/g, ' ') : '';
    var ors = s ? PERSONA_SEARCH_FIELDS.map(function (f) { return f + '.ilike.%' + s + '%'; }).join(',') : '';
    var applySearch = function (q) { return ors ? q.or(ors) : q; };
    var cols = 'id, tipo, full_name, phone, email, whatsapp, dni_cuit, address, stage, source, owner_status, exclusive, exclusive_start, exclusive_end, agent_id, next_followup_at, last_contacted_at, created_at';
    var buildPage = function () {
      var q = applySearch(db().from('crm_personas').select(cols));
      if (_personaRoleFilter !== 'todos') q = q.eq('tipo', _personaRoleFilter);
      return q.order('created_at', { ascending: false }).range((_page - 1) * PAGE_SIZE, _page * PAGE_SIZE - 1);
    };
    var buildCount = function (tipo) {
      var q = applySearch(db().from('crm_personas').select('id', { count: 'exact', head: true }));
      if (tipo) q = q.eq('tipo', tipo);
      return q;
    };
    var res = await Promise.all([
      applySearch(db().from('crm_personas').select('id', { count: 'exact', head: true })),
      buildPage(),
      buildCount('lead'),
      buildCount('propietario'),
      db().from('persona_links').select('id', { count: 'exact', head: true }).eq('status', 'vinculado')
    ]);
    var r = res[1];
    if (r.error) throw new Error(r.error.message);
    _totalRows = (res[0] && res[0].count) || 0;
    _totalPages = Math.max(1, Math.ceil(_totalRows / PAGE_SIZE));
    _personas = r.data || [];
    _personaCounts.total = _totalRows;
    _personaCounts.lead = (res[2] && res[2].count) || 0;
    _personaCounts.owner = (res[3] && res[3].count) || 0;
    var linksCount = (res[4] && res[4].count) || 0;
    if (!_personas.length && _page > _totalPages) {
      _page = _totalPages;
      r = await buildPage();
      if (r.error) throw new Error(r.error.message);
      _personas = r.data || [];
    }
    /* Enriquecimiento de la página visible: agente (nombres) + propiedades por
       fila. Leads: lead_properties ∪ leads.property_id (mismo merge que
       loadLeads); propietarios: properties.owner_id. Dos queries por página,
       sin N+1. */
    _agents.forEach(function (a) { _agentMapById[a.id] = a.full_name; });
    var leadIds = [];
    var ownerIds = [];
    _personas.forEach(function (p) { (p.tipo === 'lead' ? leadIds : ownerIds).push(p.id); });
    /* Índices DINÁMICOS: los jobs se arman condicionalmente, así que leer por
       posición fija (jr[0]/jr[1]/jr[2]) ROMPE el enriquecimiento cuando un
       grupo viene vacío — con el chip "Propietarios" no hay leads en la
       página, jr[2] quedaba undefined y las propiedades del owner se perdían
       (la columna mostraba "—"). Hallazgo de la pasada de auditoría 28/12
       (Idea 1); el harness del modo unificado lo cubre. */
    var jobs = [];
    var jLeads = -1, jLink = -1, jOwner = -1;
    if (leadIds.length) {
      jLeads = jobs.length;
      jobs.push(db().from('leads').select('id, property_id').in('id', leadIds));
      jLink = jobs.length;
      jobs.push(db().from('lead_properties').select('lead_id, property_id').in('lead_id', leadIds));
    }
    if (ownerIds.length) {
      jOwner = jobs.length;
      jobs.push(db().from('properties').select('id, owner_id, property_code, title').in('owner_id', ownerIds).is('deleted_at', null));
    }
    var jr = await Promise.all(jobs);
    var directProp = {};
    if (jLeads > -1 && jr[jLeads] && jr[jLeads].data) jr[jLeads].data.forEach(function (l) { if (l.property_id) directProp[l.id] = l.property_id; });
    var linkProps = {};
    if (jLink > -1 && jr[jLink] && jr[jLink].data) jr[jLink].data.forEach(function (lp) {
      if (!lp || !lp.property_id) return;
      (linkProps[lp.lead_id] = linkProps[lp.lead_id] || []).push(lp.property_id);
    });
    var ownerProps = {};
    if (jOwner > -1 && jr[jOwner] && jr[jOwner].data) jr[jOwner].data.forEach(function (p) {
      (ownerProps[p.owner_id] = ownerProps[p.owner_id] || []).push(p);
    });
    var allPropIds = {};
    Object.keys(directProp).forEach(function (id) { allPropIds[directProp[id]] = true; });
    Object.keys(linkProps).forEach(function (lid) { linkProps[lid].forEach(function (pid) { allPropIds[pid] = true; }); });
    /* Bug preexistente de la Idea 1 (cazado por el guard conductual el
       28/12/2026): los ids de las propiedades de los OWNERS nunca se sumaban a
       allPropIds → propsById no los resolvía → la columna "Propiedades" de la
       lista unificada mostraba "—" en toda fila de propietario. */
    Object.keys(ownerProps).forEach(function (oid) { ownerProps[oid].forEach(function (pr) { allPropIds[pr.id] = true; }); });
    var propsById = {};
    var pidList = Object.keys(allPropIds);
    if (pidList.length) {
      var pr = await db().from('properties').select('id, property_code, title').in('id', pidList);
      (pr.data || []).forEach(function (p) { propsById[p.id] = p; });
    }
    _personas.forEach(function (p) {
      p.agent_name = _agentMapById[p.agent_id] || null;
      /* Set (no indexOf en el loop): dedupe preservando el orden de inserción —
         la propiedad DIRECTA primero, después las vinculadas. */
      var idSet = new Set();
      if (p.tipo === 'lead') {
        if (directProp[p.id]) idSet.add(directProp[p.id]);
        (linkProps[p.id] || []).forEach(function (pid) { idSet.add(pid); });
      } else {
        (ownerProps[p.id] || []).forEach(function (pr2) { idSet.add(pr2.id); });
      }
      p.props = Array.from(idSet).map(function (pid) { return propsById[pid]; }).filter(Boolean).slice(0, 3);
    });
    renderPersonaList(c);
    updatePersonaKpis(linksCount);
    var sub = $id('crmSubtitle');
    if (sub) sub.textContent = _totalRows + ' personas · Idea 1 (lista unificada)' + (_personaRoleFilter !== 'todos' ? ' (' + (_personaRoleFilter === 'lead' ? 'interesados' : 'propietarios') + ')' : '') + (s ? ' · filtro' : '');
  } catch (e) {
    if (window.__BH && window.__BH.logError) window.__BH.logError('CRM personas load failed:', e);
    c.innerHTML = '<div style="padding:40px;text-align:center;color:var(--danger);">Error: ' + esc(e.message) + '</div>';
  } finally {
    _personaBusy = false;
  }
}

function updatePersonaKpis(linksCount) {
  /* 4 slots neutros (el resto de la fila se oculta vía setKpiLabels): el modo
     unificado no tiene KPIs por rol — esos viven en sus modos. */
  setKpiLabels(['Personas', 'Interesados', 'Propietarios', 'Vínculos']);
  setKpiColors('personas');
  var el;
  el = $id('crmKpiTotal'); if (el) el.textContent = _personaCounts.total;
  el = $id('crmKpiNuevo'); if (el) el.textContent = _personaCounts.lead;
  el = $id('crmKpiGanados'); if (el) el.textContent = _personaCounts.owner;
  el = $id('crmKpiPerdidos'); if (el) el.textContent = linksCount;
}

function renderPersonaList(c) {
  var chip = function (role, label, count) {
    var on = _personaRoleFilter === role;
    return '<button type="button" class="crm-role-chip' + (on ? ' is-active' : '') + '" data-role="' + role + '" aria-pressed="' + on + '">' + label + ' <span class="crm-role-chip-count">' + count + '</span></button>';
  };
  var chips = '<div class="crm-role-chips" role="group" aria-label="Filtrar por rol de persona">' +
    /* Los data-role SON los valores de `tipo` de la vista (lead/propietario):
       el chip filtra con .eq('tipo', …) directo, sin mapa intermedio. */
    chip('todos', 'Todos', _personaCounts.total) +
    chip('lead', 'Interesados', _personaCounts.lead) +
    chip('propietario', 'Propietarios', _personaCounts.owner) + '</div>';
  if (!_personas.length) {
    c.innerHTML = chips + '<div style="padding:40px;text-align:center;color:var(--text-dim);">' +
      (_personaRoleFilter === 'lead' ? 'No hay interesados con esos filtros.'
        : _personaRoleFilter === 'propietario' ? 'No hay propietarios con esos filtros.'
        : 'No hay personas con esos filtros.') + '</div>';
    bindPersonaChips(c);
    bindPersonaPaging(c);
    return;
  }
  var rows = '';
  for (var i = 0; i < _personas.length; i++) {
    var p = _personas[i];
    var inits = getInitials(p.full_name);
    var avColor = getAvatarColor(p.full_name);
    var isLead = p.tipo === 'lead';
    var roleBadge = '<span class="crm-role-badge crm-role-badge--' + (isLead ? 'lead' : 'owner') + '">' + (isLead ? 'INTERESADO' : 'PROPIETARIO') + '</span>';
    var meta = [p.email, p.phone || p.whatsapp].filter(Boolean).join(' · ');
    var stateCell;
    if (isLead) {
      var stage = normalizeStage(p.stage || 'nuevo');
      stateCell = '<span class="crm-status-badge crm-status-badge--' + stage + '"><span class="crm-status-dot crm-status-dot--' + stage + '"></span>' + (STATUS_LABELS[stage] || stage) + '</span>' +
        (p.source ? '<div class="crm-meta">' + esc(ORIGIN_LABELS[p.source] || p.source) + '</div>' : '');
    } else if (p.owner_status === 'inactivo') {
      stateCell = '<span class="crm-tipo-chip" style="background:rgba(148,163,184,0.16);color:#94a3b8;">DESACTIVADO</span>';
    } else if (p.exclusive) {
      stateCell = '<span class="crm-tipo-chip crm-tipo-chip--estado">EXCLUSIVO</span>' +
        (p.exclusive_end ? '<div class="crm-meta">hasta ' + esc(fmtDate(p.exclusive_end)) + '</div>' : '');
    } else {
      stateCell = '<span class="crm-muted">—</span>';
    }
    var propCell = p.props && p.props.length
      ? p.props.map(function (pr) { return '<span class="crm-prop-code" title="' + esc(pr.title || '') + '">' + esc(pr.property_code || '—') + '</span>'; }).join(' ')
      : '<span class="crm-muted">—</span>';
    var agentCell = p.agent_name
      ? '<div class="crm-agent-row"><span class="crm-agent-avatar">' + getInitials(p.agent_name) + '</span><span>' + esc(p.agent_name) + '</span></div>'
      : '<span class="crm-muted">—</span>';
    var createdTxt = p.created_at ? fmtDate(p.created_at) : '—';
    rows += '<tr class="crm-row" data-id="' + p.id + '" data-kind="' + p.tipo + '">' +
      '<td><div class="crm-client-row"><span class="crm-client-avatar" style="background:' + avColor + '">' + inits + '</span><div><strong>' + esc(p.full_name) + '</strong> ' + roleBadge +
        (meta ? '<div class="crm-meta">' + esc(meta) + '</div>' : '') + '</div></div></td>' +
      '<td>' + propCell + '</td>' +
      '<td>' + agentCell + '</td>' +
      '<td>' + stateCell + '</td>' +
      '<td>' + createdTxt + '</td>' +
      '<td class="crm-td-actions"><button class="btn-action" data-action="openPersonaFicha" data-id="' + p.id + '" data-kind="' + p.tipo + '" title="' + (isLead ? 'Abrir ficha del interesado' : 'Abrir ficha del propietario') + '"><i class="fas fa-eye"></i></button></td>' +
      '</tr>';
  }
  c.innerHTML = chips +
    '<div class="crm-table-wrap luxury-table-wrap"><table class="luxury-table crm-table">' +
      '<thead><tr><th>Persona</th><th>Propiedades</th><th>Agente</th><th>Estado</th><th>Creado</th><th></th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' + buildPagination();
  bindPersonaChips(c);
  bindPersonaPaging(c);
  /* La ficha se abre con el botón explícito (mismo criterio que la lista de
     leads del 03/12/2026: el click en la fila NO abre formularios). */
  c.querySelectorAll('[data-action="openPersonaFicha"]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      if (this.dataset.kind === 'lead') openDetailPanel(this.dataset.id);
      else if (window.adminApp && window.adminApp.editOwner) window.adminApp.editOwner(this.dataset.id, 'tasks');
    });
  });
}
function bindPersonaChips(c) {
  c.querySelectorAll('.crm-role-chip').forEach(function (b) {
    b.addEventListener('click', function () {
      if (_personaRoleFilter === this.dataset.role) return;
      _personaRoleFilter = this.dataset.role;
      _page = 1;
      loadPersonas();
    });
  });
}
function bindPersonaPaging(c) {
  c.querySelectorAll('[data-page]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      _page = parseInt(this.dataset.page, 10) || 1;
      loadPersonas();
    });
  });
}

/* -- Idea 2 (TRIAL, 27/12/2026): modo "persona" — registro madre por persona --
   Convive EN PARALELO con la Idea 1 (ningún lado se pisa): lee la vista
   personas_resumen (WITH security_invoker, RLS super_admin) y la ficha de
   persona cuelga de las ramas REALES (leads/owners por persona_id) +
   persona_links para los cruces. NO reescribe la ingesta ni fusiona nada solo:
   vincular/desvincular pasa por persona_links con confirmación humana (la
   misma regla que la Idea 1). Reversible: se quita el modo del switch y la
   capa se dropea (DROP VIEW + columnas + tabla); los datos de negocio nunca
   se tocaron. Ver guard: tests/idea2-personas.spec.js. */
var _persona2Busy = false;
var _personas2 = [];
var _persona2KeyHandler = null;
var PERSONA2_SEARCH_FIELDS = ['full_name', 'email', 'phone', 'whatsapp', 'dni_cuit'];

async function loadPersonasV2() {
  if (_viewMode !== 'persona' || _persona2Busy) return;
  _persona2Busy = true;
  _loadSeq++;
  var c = $id('crmLeadList');
  if (!c) { _persona2Busy = false; return; }
  c.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-dim);">Cargando personas (trial Idea 2)...</div>';
  closeDetailPanel();
  try {
    var sv = $id('crmSearch');
    var s = sv && sv.value.trim() ? sv.value.trim().replace(/[%]/g, ' ').replace(/[,()]/g, ' ') : '';
    var ors = s ? PERSONA2_SEARCH_FIELDS.map(function (f) { return f + '.ilike.%' + s + '%'; }).join(',') : '';
    var applySearch = function (q) { return ors ? q.or(ors) : q; };
    var cols = 'id, full_name, email, phone, whatsapp, dni_cuit, n_leads, n_owners, lead_stages, created_at';
    var pageQ = function () {
      return applySearch(db().from('personas_resumen').select(cols))
        .order('created_at', { ascending: false })
        .range((_page - 1) * PAGE_SIZE, _page * PAGE_SIZE - 1);
    };
    var res = await Promise.all([
      applySearch(db().from('personas_resumen').select('id', { count: 'exact', head: true })),
      pageQ(),
      db().from('personas_resumen').select('id', { count: 'exact', head: true }).not('email', 'is', null).neq('email', ''),
      db().from('personas_resumen').select('id', { count: 'exact', head: true }).not('dni_cuit', 'is', null).neq('dni_cuit', ''),
      db().from('personas_resumen').select('id', { count: 'exact', head: true }).gt('n_leads', 0).gt('n_owners', 0),
    ]);
    var r = res[1];
    if (r.error) throw new Error(r.error.message);
    _totalRows = (res[0] && res[0].count) || 0;
    _totalPages = Math.max(1, Math.ceil(_totalRows / PAGE_SIZE));
    _personas2 = r.data || [];
    if (!_personas2.length && _page > _totalPages) {
      _page = _totalPages;
      r = await pageQ();
      if (r.error) throw new Error(r.error.message);
      _personas2 = r.data || [];
    }
    renderPersonasV2(c, {
      total: _totalRows,
      conEmail: (res[2] && res[2].count) || 0,
      conDni: (res[3] && res[3].count) || 0,
      ambos: (res[4] && res[4].count) || 0,
      filtro: s,
    });
    var sub = $id('crmSubtitle');
    if (sub) sub.textContent = _totalRows + ' personas · Idea 2 (registro madre)' + (s ? ' · filtro' : '');
  } catch (e) {
    if (window.__BH && window.__BH.logError) window.__BH.logError('CRM personas V2 load failed:', e);
    c.innerHTML = '<div style="padding:40px;text-align:center;color:var(--danger);">Error: ' + esc(e.message) + '</div>';
  } finally {
    _persona2Busy = false;
  }
}

function renderPersonasV2(c, k) {
  setKpiLabels(['Personas (trial)', 'Con email', 'Con DNI/CUIT', 'Ambos roles']);
  setKpiColors('personas');
  var el;
  el = $id('crmKpiTotal'); if (el) el.textContent = k.total;
  el = $id('crmKpiNuevo'); if (el) el.textContent = k.conEmail;
  el = $id('crmKpiGanados'); if (el) el.textContent = k.conDni;
  el = $id('crmKpiPerdidos'); if (el) el.textContent = k.ambos;
  if (!_personas2.length) {
    var roleNow = ((window.currentProfile || window._bhCurrentProfile || {}).role) || '';
    c.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-dim);">' +
      (k.filtro ? 'Ninguna persona coincide con el filtro.'
        : roleNow !== 'super_admin'
          ? 'La vista "Personas · Idea 2" es de gestión (super_admin). Tu acceso a estas personas sigue por las fichas de lead y de propietario (con sus chips de identidad).'
          : 'Todavía no hay personas. El backfill 1:1 corre con la migración 20261227000001; si ves esto con la migración aplicada, revisá la capa Idea 2.') +
      '</div>' + buildPagination();
    bindPersonasV2Paging(c);
    return;
  }
  var rows = '';
  for (var i = 0; i < _personas2.length; i++) {
    var p = _personas2[i];
    var inits = getInitials(p.full_name);
    var avColor = getAvatarColor(p.full_name);
    var roles = '';
    if (p.n_leads) roles += '<span class="crm-role-badge crm-role-badge--lead">INTERESADO' + (p.n_leads > 1 ? ' ×' + p.n_leads : '') + '</span> ';
    if (p.n_owners) roles += '<span class="crm-role-badge crm-role-badge--owner">PROPIETARIO' + (p.n_owners > 1 ? ' ×' + p.n_owners : '') + '</span> ';
    var meta = [p.email, p.phone || p.whatsapp, p.dni_cuit ? 'DNI ' + p.dni_cuit : ''].filter(Boolean).join(' · ');
    rows += '<tr class="crm-row" data-id="' + p.id + '">' +
      '<td><div class="crm-client-row"><span class="crm-client-avatar" style="background:' + avColor + '">' + inits + '</span><div><strong>' + esc(p.full_name || '—') + '</strong> ' + roles +
      (meta ? '<div class="crm-meta">' + esc(meta) + '</div>' : '') + '</div></div></td>' +
      '<td>' + (p.lead_stages ? '<div class="crm-meta">' + esc(p.lead_stages) + '</div>' : '<span class="crm-muted">—</span>') + '</td>' +
      '<td>' + (p.n_owners ? String(p.n_owners) : '<span class="crm-muted">—</span>') + '</td>' +
      '<td>' + (p.n_leads ? String(p.n_leads) : '<span class="crm-muted">—</span>') + '</td>' +
      '<td>' + (fmtDate(p.created_at) || '—') + '</td>' +
      '<td class="crm-td-actions"><button class="btn-action" data-action="openPersonaV2" data-id="' + p.id + '" title="Abrir ficha de persona"><i class="fas fa-eye"></i></button></td>' +
      '</tr>';
  }
  c.innerHTML = '<div class="crm-table-wrap luxury-table-wrap"><table class="luxury-table crm-table">' +
    '<thead><tr><th>Persona</th><th>Etapas (leads)</th><th>Propiedades</th><th>Leads</th><th>Creado</th><th></th></tr></thead>' +
    '<tbody>' + rows + '</tbody></table></div>' + buildPagination();
  bindPersonasV2Paging(c);
  c.querySelectorAll('[data-action="openPersonaV2"]').forEach(function (b) {
    b.addEventListener('click', function () { openPersonV2Modal(b.dataset.id); });
  });
}
function bindPersonasV2Paging(c) {
  c.querySelectorAll('[data-page]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      _page = parseInt(b.dataset.page, 10) || 1;
      loadPersonasV2();
    });
  });
}

/* Ficha de persona: identidad madre + las dos ramas REALES + los cruces
   registrados en persona_links. Las acciones de vínculo reutilizan
   _setPersonaLink (confirmación humana, traza en ambas fichas): la Idea 2 no
   inventa un segundo mecanismo de vinculación. */
async function openPersonV2Modal(id) {
  try {
    var res = await Promise.all([
      db().from('personas_resumen').select('*').eq('id', id).maybeSingle(),
      db().from('leads').select('id, full_name, stage, source, next_followup_at, created_at, preferred_zone, preferred_type, preferred_rooms, operation_type, budget_usd, notes').eq('persona_id', id).is('deleted_at', null),
      db().from('owners').select('id, full_name, status, exclusive, exclusive_start, exclusive_end, commission_sale, commission_rent, commission_split, bank_name, cbu_cvu, alias_cbu').eq('persona_id', id).is('deleted_at', null),
    ]);
    var p = res[0].data;
    if (!p) { toast('Persona no encontrada', 'error'); return; }
    var leads = res[1].data || [];
    var owners = res[2].data || [];
    var props = [];
    var links = [];
    var tasksCount = {};
    var ownerIds = owners.map(function (o) { return o.id; });
    var leadIds = leads.map(function (l) { return l.id; });
    if (ownerIds.length) {
      var pr2 = await db().from('properties').select('owner_id, property_code, status').in('owner_id', ownerIds).is('deleted_at', null);
      props = pr2.data || [];
    }
    if (leadIds.length) {
      var tk = await db().from('lead_tasks').select('lead_id').in('lead_id', leadIds).in('status', ['pendiente', 'en_progreso']);
      (tk.data || []).forEach(function (t) { tasksCount[t.lead_id] = (tasksCount[t.lead_id] || 0) + 1; });
    }
    if (leadIds.length && ownerIds.length) {
      var lk = await db().from('persona_links').select('lead_id, owner_id, status, note')
        .or('lead_id.in.(' + leadIds.join(',') + '),owner_id.in.(' + ownerIds.join(',') + ')');
      links = lk.data || [];
    }
    renderPersonV2Modal(p, leads, owners, props, links, tasksCount);
  } catch (e) {
    if (window.__BH && window.__BH.logError) window.__BH.logError('CRM persona V2 modal:', e);
    toast('No se pudo abrir la ficha de persona: ' + e.message, 'error');
  }
}

function closePersonV2Modal() {
  /* El handler de Esc se quita SIEMPRE (cerrar por X o click-fuera no lo
     disparaba: quedaba colgado y se acumulaba por cada apertura). */
  if (_persona2KeyHandler) {
    document.removeEventListener('keydown', _persona2KeyHandler);
    _persona2KeyHandler = null;
  }
  var o = $id('personaV2Overlay');
  if (o) o.remove();
}

function renderPersonV2Modal(p, leads, owners, props, links, tasksCount) {
  closePersonV2Modal();
  var overlay = document.createElement('div');
  overlay.id = 'personaV2Overlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10060;background:rgba(2,3,5,0.72);display:flex;align-items:center;justify-content:center;padding:20px;backdrop-filter:blur(3px);';
  var box = document.createElement('div');
  box.style.cssText = 'max-width:780px;width:100%;max-height:86vh;overflow:auto;background:var(--card,#0e131a);border:1px solid var(--line,rgba(255,255,255,0.08));border-radius:14px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.5);';
  var h = '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">' +
    '<div><strong style="font-size:17px;">' + esc(p.full_name || '—') + '</strong> ' +
    (p.n_leads ? '<span class="crm-role-badge crm-role-badge--lead">INTERESADO' + (p.n_leads > 1 ? ' ×' + p.n_leads : '') + '</span> ' : '') +
    (p.n_owners ? '<span class="crm-role-badge crm-role-badge--owner">PROPIETARIO' + (p.n_owners > 1 ? ' ×' + p.n_owners : '') + '</span>' : '') +
    '<div class="crm-meta" style="margin-top:4px;">' + esc([p.email, p.phone, p.whatsapp, p.dni_cuit ? 'DNI ' + p.dni_cuit : ''].filter(Boolean).join(' · ') || 'sin datos de contacto') + '</div>' +
    '<div class="crm-meta">origen: ' + esc(p.origin_ref || '—') + ' · creada ' + esc(fmtDate(p.created_at) || '—') + '</div></div>' +
    '<button type="button" class="modal-x-close" data-pv2-close aria-label="Cerrar" style="background:none;border:none;color:var(--text-dim);font-size:20px;cursor:pointer;"><i class="fas fa-xmark"></i></button></div>';
  /* Rama interesado */
  if (leads.length) {
    h += '<div style="margin-top:14px;font-weight:600;">Rama interesado</div>';
    leads.forEach(function (l) {
      var st = normalizeStage(l.stage || 'nuevo');
      /* Idea 2 (G4): la ficha de persona muestra lo que el lead trae del
         enunciado: qué busca, presupuesto, notas y tareas pendientes. */
      var busca = [l.preferred_zone, l.preferred_type, l.preferred_rooms ? l.preferred_rooms + ' amb.' : '', l.operation_type].filter(Boolean).join(' · ');
      var notas = (l.notes || '').split('\n')[0];
      if (notas.length > 90) notas = notas.slice(0, 90) + '…';
      var t = tasksCount && tasksCount[l.id] ? tasksCount[l.id] : 0;
      h += '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;margin-top:6px;border:1px solid var(--line,rgba(255,255,255,0.08));border-radius:10px;">' +
        '<span style="flex:1;"><span class="crm-status-badge crm-status-badge--' + st + '">' + esc(STATUS_LABELS[st] || st) + '</span> ' +
        '<span class="crm-meta">' + esc(ORIGIN_LABELS[l.source] || l.source || '—') + (l.next_followup_at ? ' · follow-up ' + esc(fmtDate(l.next_followup_at)) : '') + '</span>' +
        '<div class="crm-meta" style="margin-top:3px;">' +
          (busca ? 'Busca: ' + esc(busca) + ' · ' : '') +
          (l.budget_usd ? 'Presupuesto: U$S ' + esc(Number(l.budget_usd).toLocaleString('es-AR')) + ' · ' : '') +
          (t ? t + ' tarea' + (t === 1 ? '' : 's') + ' pendiente' + (t === 1 ? '' : 's') + ' · ' : 'Sin tareas pendientes · ') +
          (notas ? 'Notas: ' + esc(notas) : '') +
        '</div></span>' +
        '<button type="button" class="btn-action" data-pv2-lead="' + escAttr(l.id) + '" title="Abrir el panel del lead"><i class="fas fa-eye"></i> Panel</button></div>';
    });
  }
  /* Rama propietario */
  if (owners.length) {
    h += '<div style="margin-top:14px;font-weight:600;">Rama propietario</div>';
    owners.forEach(function (o) {
      var myProps = props.filter(function (pr) { return pr.owner_id === o.id; });
      /* Idea 2 (G4): el owner muestra su exclusividad con fechas y sus
         comisiones (el enunciado: "sus propiedades, su exclusividad, sus
         comisiones"). */
      var coms = [];
      if (o.commission_sale) coms.push('venta ' + esc(String(o.commission_sale)) + '%');
      if (o.commission_rent) coms.push('alquiler ' + esc(String(o.commission_rent)) + '%');
      if (o.commission_split) coms.push('split ' + esc(String(o.commission_split)) + '%');
      /* Datos bancarios (el enunciado los lista en la rama propietario):
         enmascarados salvo los últimos 4 — la ficha de persona no es el
         lugar para ver un CBU completo (eso vive en el expediente). */
      var bank = [];
      var bankMask = function (v) { var s = String(v || ''); return s ? '••••' + s.slice(-4) : ''; };
      if (o.bank_name) bank.push(esc(o.bank_name));
      if (o.cbu_cvu) bank.push('CBU ' + esc(bankMask(o.cbu_cvu)));
      if (o.alias_cbu) bank.push('alias ' + esc(bankMask(o.alias_cbu)));
      h += '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;margin-top:6px;border:1px solid var(--line,rgba(255,255,255,0.08));border-radius:10px;">' +
        '<span style="flex:1;">' + (o.status === 'inactivo' ? '<span class="crm-tipo-chip" style="background:rgba(148,163,184,0.16);color:#94a3b8;">DESACTIVADO</span>' : o.exclusive ? '<span class="crm-tipo-chip crm-tipo-chip--estado">EXCLUSIVO' + (o.exclusive_end ? ' hasta ' + esc(fmtDate(o.exclusive_end)) : '') + '</span>' : '<span class="crm-meta">' + esc(o.status || '—') + '</span>') +
        ' <span class="crm-meta">' + myProps.length + ' prop' + (myProps.length === 1 ? '' : 'iedades') + (myProps.length ? ' · ' + esc(myProps.map(function (x) { return x.property_code; }).join(', ')) : '') +
        (coms.length ? ' · comisiones: ' + coms.join(', ') : '') +
        (bank.length ? ' · banco: ' + bank.join(' · ') : '') + '</span></span>' +
        '<button type="button" class="btn-action" data-pv2-owner="' + escAttr(o.id) + '" title="Abrir el expediente"><i class="fas fa-eye"></i> Expediente</button></div>';
    });
  }
  /* Cruces registrados */
  if (links.length) {
    h += '<div style="margin-top:14px;font-weight:600;">Cruces registrados (persona_links)</div>';
    links.forEach(function (lk) {
      var lRow = leads.filter(function (x) { return x.id === lk.lead_id; })[0];
      var oRow = owners.filter(function (x) { return x.id === lk.owner_id; })[0];
      h += '<div style="padding:8px 10px;margin-top:6px;border:1px dashed var(--line,rgba(255,255,255,0.12));border-radius:10px;">' +
        '<span class="crm-meta">' + (lk.status === 'vinculado' ? '✔ Vinculados' : lk.status === 'propuesto' ? '… propuesto' : '✘ descartado') + ' · ' +
        esc((lRow && lRow.full_name) || 'lead') + ' ↔ ' + esc((oRow && oRow.full_name) || 'propietario') +
        (lk.note ? ' · ' + esc(lk.note) : '') + '</span></div>';
    });
  }
  /* Acción de vínculo (solo cuando la persona tiene 1 lead + 1 owner vivos) */
  var pair = (leads.length === 1 && owners.length === 1) ? { lead: leads[0], owner: owners[0] } : null;
  if (pair) {
    var existing = links.filter(function (lk) { return lk.lead_id === pair.lead.id && lk.owner_id === pair.owner.id; })[0];
    h += '<div style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap;">';
    if (existing && existing.status === 'vinculado') {
      h += '<span class="crm-meta">✔ Esta persona ya está vinculada (misma persona en las dos ramas).</span>' +
        '<button type="button" class="btn-action" data-pv2-desvincular="' + escAttr(pair.lead.id) + '|' + escAttr(pair.owner.id) + '">Desvincular</button>';
    } else {
      h += '<button type="button" class="btn-action" data-pv2-vincular="' + escAttr(pair.lead.id) + '|' + escAttr(pair.owner.id) + '">¿Es la misma persona? Vincular</button>' +
        (existing ? '<span class="crm-meta">(estado actual: ' + esc(existing.status) + ')</span>' : '') +
        '<button type="button" class="btn-action" data-pv2-descartar="' + escAttr(pair.lead.id) + '|' + escAttr(pair.owner.id) + '">No es la misma persona</button>';
    }
    h += '</div>';
  }
  h += '<div style="margin-top:12px;"><button type="button" class="btn-action" data-pv2-merge="' + escAttr(p.id) + '" title="Unir esta persona con otra ficha existente (misma persona partida por un lead sin nombre o error de identidad)"><i class="fas fa-object-group"></i> Unir con otra persona</button></div>';
  h += '<div class="crm-meta" style="margin-top:10px;">Idea 2 (27-28/12/2026): la identidad vive en esta ficha madre; los datos de negocio siguen en leads/owners. Ninguna acción automática: todo vínculo lo confirma un humano.</div>';
  box.innerHTML = h;
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  overlay.addEventListener('click', function (e) { if (e.target === overlay) closePersonV2Modal(); });
  _persona2KeyHandler = function (e) { if (e.key === 'Escape') closePersonV2Modal(); };
  document.addEventListener('keydown', _persona2KeyHandler);
  box.querySelector('[data-pv2-close]').addEventListener('click', closePersonV2Modal);
  box.querySelectorAll('[data-pv2-lead]').forEach(function (b) {
    b.addEventListener('click', function () { closePersonV2Modal(); if (window.BH_CRM && window.BH_CRM.open) window.BH_CRM.open(b.dataset.pv2Lead); });
  });
  box.querySelectorAll('[data-pv2-owner]').forEach(function (b) {
    b.addEventListener('click', function () { closePersonV2Modal(); if (window.adminApp && window.adminApp.editOwner) window.adminApp.editOwner(b.dataset.pv2Owner, 'tasks'); });
  });
  var askConfirm = async function (title, message, confirmText) {
    return (window.__BH && typeof window.__BH.showConfirmDialog === 'function')
      ? window.__BH.showConfirmDialog({ title: title, message: message, confirmText: confirmText, cancelText: 'Cancelar' })
      : window.confirm(message);
  };
  /* El botón que se deshabilita es el CLICKEADO (pasado por el listener): el
     querySelector genérico deshabilitaba el primero del DOM — con "Vincular" y
     "No es la misma persona" renderizados juntos, clickar el segundo cortocircuitaba el primero. */
  var doLink = async function (btn, pairStr, status, msg) {
    var parts = pairStr.split('|');
    if (btn) btn.disabled = true;
    try {
      var ok = await askConfirm(msg[0], msg[1], msg[2]);
      if (!ok) { if (btn) btn.disabled = false; return; }
      await _setPersonaLink(parts[0], parts[1], status, 'Confirmado en la ficha de persona (trial Idea 2)', (leads[0] && leads[0].full_name) || '');
      toast(status === 'vinculado' ? 'Persona vinculada.' : 'Vínculo descartado.', 'success');
      closePersonV2Modal();
      loadPersonasV2();
    } catch (e) {
      if (btn) btn.disabled = false;
      toast('No se pudo actualizar el vínculo: ' + e.message, 'error');
    }
  };
  box.querySelectorAll('[data-pv2-vincular]').forEach(function (b) {
    b.addEventListener('click', function () { doLink(b, b.dataset.pv2Vincular, 'vinculado', ['¿Es la misma persona?', 'Se vinculan el lead y el propietario de esta ficha (queda trazado en ambas fichas y en persona_links).', 'Vincular']); });
  });
  box.querySelectorAll('[data-pv2-descartar]').forEach(function (b) {
    b.addEventListener('click', function () { doLink(b, b.dataset.pv2Descartar, 'descartado', ['¿No es la misma persona?', 'Queda trazado como descartado: el detector no volverá a proponer este cruce.', 'Descartar']); });
  });
  box.querySelectorAll('[data-pv2-desvincular]').forEach(function (b) {
    b.addEventListener('click', function () { doLink(b, b.dataset.pv2Desvincular, 'descartado', ['¿Desvincular?', 'La persona vuelve a tratarse como dos registros (el vínculo queda trazado como descartado).', 'Desvincular']); });
  });
  box.querySelectorAll('[data-pv2-merge]').forEach(function (b) {
    b.addEventListener('click', function () { openPersonMergeModal(b.dataset.pv2Merge); });
  });
}

/* Idea 2 (28/12/2026): merge MANUAL de personas. Cubre los casos de persona
   partida que el vínculo lead↔propietario no resuelve: un lead SIN nombre (el
   handoff de WhatsApp solo captura teléfono) no puede casar por teléfono+
   nombre y nace persona nueva; también sirve para corregir una identidad
   equivocada. super_admin (RLS de personas + gate dentro de la RPC). Al unir:
   las ramas de la ficha buscada pasan a la ficha abierta, la buscada queda de
   baja lógica (reversible) y queda traza `persona_merge` en audit_log. */
function openPersonMergeModal(sourceId) {
  closePersonMergeModal();
  var overlay = document.createElement('div');
  overlay.id = 'personaMergeOverlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10070;background:rgba(2,3,5,0.72);display:flex;align-items:center;justify-content:center;padding:20px;backdrop-filter:blur(3px);';
  var box = document.createElement('div');
  box.style.cssText = 'max-width:560px;width:100%;max-height:80vh;overflow:auto;background:var(--card,#0e131a);border:1px solid var(--line,rgba(255,255,255,0.08));border-radius:14px;padding:20px;';
  box.innerHTML =
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">' +
      '<strong>Unir con otra persona</strong>' +
      '<button type="button" data-pv2m-close style="background:none;border:none;color:var(--text-dim);font-size:18px;cursor:pointer;" aria-label="Cerrar"><i class="fas fa-xmark"></i></button>' +
    '</div>' +
    '<p class="crm-meta" style="margin:8px 0;">Buscá la ficha de la MISMA persona (nombre, DNI o teléfono). Al unir, sus ramas pasan a esta persona y la buscada queda de baja lógica (reversible con traza).</p>' +
    '<input id="pv2mSearch" type="text" placeholder="Nombre, DNI/CUIT o teléfono…" style="width:100%;padding:9px 12px;border-radius:9px;border:1px solid var(--border-input);background:transparent;color:inherit;font-family:inherit;font-size:13px;">' +
    '<div id="pv2mResults" style="margin-top:10px;display:flex;flex-direction:column;gap:6px;"></div>';
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  overlay.addEventListener('click', function (e) { if (e.target === overlay) closePersonMergeModal(); });
  box.querySelector('[data-pv2m-close]').addEventListener('click', closePersonMergeModal);
  var inp = box.querySelector('#pv2mSearch');
  var res = box.querySelector('#pv2mResults');
  var deb = null;
  inp.addEventListener('input', function () {
    if (deb) clearTimeout(deb);
    deb = setTimeout(function () { runMergeSearch(sourceId, inp.value.trim(), res); }, 350);
  });
  inp.focus();
}
function closePersonMergeModal() {
  var o = $id('personaMergeOverlay');
  if (o) o.remove();
}
async function runMergeSearch(sourceId, q, res) {
  if (!res) return;
  if (!q || q.length < 2) { res.innerHTML = '<span class="crm-meta">Escribí al menos 2 caracteres.</span>'; return; }
  res.innerHTML = '<span class="crm-meta">Buscando…</span>';
  try {
    /* C1 (auditoría 19/12): el texto de búsqueda NO puede formar/romper el
       or() de PostgREST → se sanitizan % y [,()] igual que las otras 5 búsquedas
       del CRM (hallazgo de la pasada de auditoría 28/12: acá faltaba [,()]). */
    var clean = q.replace(/[%]/g, ' ').replace(/[,()]/g, ' ');
    var r = await db().from('personas_resumen')
      .select('id, full_name, dni_cuit, n_leads, n_owners')
      .or('full_name.ilike.%' + clean + '%,dni_cuit.ilike.%' + clean + '%,phone.ilike.%' + clean + '%')
      .neq('id', sourceId)
      .order('created_at', { ascending: false })
      .limit(8);
    if (r.error) throw new Error(r.error.message);
    var rows = r.data || [];
    if (!rows.length) { res.innerHTML = '<span class="crm-meta">Sin coincidencias.</span>'; return; }
    res.innerHTML = rows.map(function (p) {
      return '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--line,rgba(255,255,255,0.08));border-radius:10px;">' +
        '<span><strong>' + esc(p.full_name || '—') + '</strong> <span class="crm-meta">' + esc([p.dni_cuit ? 'DNI ' + p.dni_cuit : '', p.n_leads ? p.n_leads + ' lead(s)' : '', p.n_owners ? p.n_owners + ' prop(s)' : ''].filter(Boolean).join(' · ')) + '</span></span>' +
        '<button type="button" class="btn-action" data-pv2m-target="' + escAttr(p.id) + '">Unir aquí</button></div>';
    }).join('');
    res.querySelectorAll('[data-pv2m-target]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var targetId = b.dataset.pv2mTarget;
        b.disabled = true;
        try {
          var ok = (window.__BH && typeof window.__BH.showConfirmDialog === 'function')
            ? await window.__BH.showConfirmDialog({ title: '¿Unir personas?', message: 'Las ramas de la ficha buscada pasarán a esta persona y la buscada queda de baja lógica (reversible con traza). ¿Continuar?', confirmText: 'Unir', cancelText: 'Cancelar' })
            : window.confirm('¿Unir personas?');
          if (!ok) { b.disabled = false; return; }
          var mg = await db().rpc('personas_merge', { p_source: targetId, p_target: sourceId });
          if (mg.error) throw mg.error;
          var data = mg.data || {};
          if (data.ok === false) throw new Error(data.error || 'no se pudo unir');
          toast('Personas unidas (' + (data.leads || 0) + ' lead(s), ' + (data.owners || 0) + ' owner(s) repuntados).', 'success');
          bhInvalidateSearchCache();
          closePersonMergeModal();
          closePersonV2Modal();
          loadPersonasV2();
        } catch (e) {
          b.disabled = false;
          toast('No se pudo unir: ' + e.message, 'error');
        }
      });
    });
  } catch (e) {
    res.innerHTML = '<span class="crm-meta">Error: ' + esc(e.message) + '</span>';
  }
}

/* -- Detector y vínculo lead ↔ propietario (Idea 1, paso 3, 22/12/2026) --
   La MISMA persona puede existir en las dos tablas (medido el 14/12: 2 cruces
   posibles entre 167 personas). El detector compara el teléfono normalizado
   (normalizeArPhone — el mismo que el dedup del alta) contra los propietarios
   VISIBLES (la RLS de owners manda: un broker nunca ve un propietario ajeno).

   REGLA DURO: NUNCA hay vinculación automática silenciosa. Los 2 cruces
   medidos tienen nombres DISTINTOS (pueden ser familiares): el sistema
   propone, un humano confirma (diálogo en el alta, banner en el panel). Lo
   descartado queda trazado en persona_links y NO se vuelve a proponer. */
var _ownerPhoneIndex = null;

function _phoneKeys(phone, whatsapp) {
  return [normalizeArPhone(phone), normalizeArPhone(whatsapp)].filter(Boolean);
}

async function _loadOwnerPhoneIndex(force) {
  if (_ownerPhoneIndex && !force) return _ownerPhoneIndex;
  try {
    /* owners NO tiene columna `whatsapp` (verificado contra information_schema el
       25/12/2026): seleccionarla devolvía error de columna → data null → el índice
       quedaba vacío en SILENCIO y el detector lead↔propietario nunca proponía nada.
       El teléfono del lado lead ya cubre el cruce; el error ahora se registra. */
    var r = await db().from('owners').select('id, full_name, phone, status').is('deleted_at', null);
    if (r.error) throw new Error(r.error.message);
    _ownerPhoneIndex = (r.data || []).map(function (o) {
      /* owners no tiene `whatsapp`: el cruce del lado propietario es solo phone
         (la lectura o.whatsapp era muerta — siempre undefined). */
      return { owner: o, keys: _phoneKeys(o.phone, null) };
    }).filter(function (x) { return x.keys.length > 0; });
  } catch (e) {
    _ownerPhoneIndex = [];
    if (window.__BH && window.__BH.logError) window.__BH.logError('CRM owner phone index:', e);
  }
  return _ownerPhoneIndex;
}

async function _findOwnerMatch(lead) {
  var idx = await _loadOwnerPhoneIndex();
  var keys = _phoneKeys(lead.phone, lead.whatsapp);
  if (!keys.length) return null;
  for (var i = 0; i < idx.length; i++) {
    for (var j = 0; j < idx[i].keys.length; j++) {
      if (keys.indexOf(idx[i].keys[j]) !== -1) return idx[i].owner;
    }
  }
  return null;
}

async function _getPersonaLinks(leadId) {
  try {
    var r = await db().from('persona_links').select('lead_id, owner_id, status, note').eq('lead_id', leadId);
    if (r.error && window.__BH && window.__BH.logError) window.__BH.logError('CRM persona links:', r.error);
    return r.data || [];
  } catch (e) { return []; }
}

/* Escritura del vínculo: upsert sobre el UNIQUE (lead_id, owner_id) — el mismo
   par nunca se duplica; 'descartado' silencia la propuesta futura. Al confirmar
   deja traza en AMBAS fichas (actividad del lead + timeline del propietario);
   las trazas son best-effort: el vínculo ya quedó guardado. */
/* Invalida la caché de la búsqueda global (TTL 5 min en admin-app.js): tras un
   merge, un vínculo o una fusión, las listas cacheadas seguirían mostrando la
   persona vieja y el dedup de la búsqueda quedó desfasado hasta 5 min. La
   función vive dentro del IIFE de admin-app.js (expuesta vía window.__BH).
   Hallazgo de la pasada de auditoría 28/12 (Idea 2). */
function bhInvalidateSearchCache() {
  try { if (window.__BH && window.__BH.invalidateSearchCache) window.__BH.invalidateSearchCache(); } catch (_) {}
}

async function _setPersonaLink(leadId, ownerId, status, note, leadName) {
  var uid = null;
  try {
    var u = await db().auth.getUser();
    uid = (u && u.data && u.data.user && u.data.user.id) || null;
  } catch (_) { /* sin sesión legible: created_by queda null */ }
  var r = await db().from('persona_links').upsert(
    [{ lead_id: leadId, owner_id: ownerId, status: status, note: note || null, created_by: uid }],
    { onConflict: 'lead_id,owner_id' }
  );
  if (r.error) throw new Error(r.error.message);
  bhInvalidateSearchCache(); /* el vínculo (y el merge que dispara) cambia lo que la búsqueda debe mostrar */
  if (status === 'vinculado') {
    var ownerName = 'propietario';
    try {
      var or = await db().from('owners').select('full_name').eq('id', ownerId).maybeSingle();
      if (or.data && or.data.full_name) ownerName = or.data.full_name;
    } catch (_) { /* best-effort */ }
    try {
      await db().from('lead_activities').insert([{
        lead_id: leadId, activity_type: 'note',
        title: 'Vínculo lead↔propietario',
        description: 'Teléfono coincide con el propietario ' + ownerName + ': la misma persona está en las dos listas (persona_links).'
      }]);
    } catch (e) { /* best-effort: la traza no bloquea el vínculo */ }
    try {
      await db().from('owner_timeline_entries').insert([{
        owner_id: ownerId, type: 'note',
        text: 'Consulta vinculada: el lead "' + (leadName || 'sin nombre') + '" coincide por teléfono con este propietario (persona_links).',
        created_by: uid
      }]);
    } catch (e) { /* best-effort */ }
    /* Idea 2 (27/12/2026): confirmar UNIFICA las personas — la RPC
       (solo super_admin) repunta las ramas a la persona más vieja y
       soft-deleta la absorbida, con traza reversible en audit_log.
       Best-effort: si falla, el vínculo queda y la traza lo registra (el
       modo persona seguiría mostrando dos filas hasta reintentar). */
    try {
      var mg = await db().rpc('personas_link_merge', { p_lead_id: leadId, p_owner_id: ownerId });
      if (mg.error) throw mg.error;
      var mdata = mg.data || {};
      if (mdata.merged) toast('Persona unificada: una sola ficha con sus dos roles.', 'success');
    } catch (e) {
      if (window.__BH && window.__BH.logError) window.__BH.logError('CRM personas_link_merge:', e);
    }
  }
  return true;
}

/* Alta manual del lead (admin-app.js lo llama tras el INSERT): propone el
   vínculo si el teléfono coincide con un propietario visible. Devuelve true si
   quedó vinculado. Nunca falla el alta: el llamador envuelve en try/catch. */
async function suggestOwnerLinkForLead(lead) {
  var idx = await _loadOwnerPhoneIndex(true);
  var keys = _phoneKeys(lead.phone, lead.whatsapp);
  if (!keys.length || !idx.length) return false;
  var hit = null;
  for (var i = 0; i < idx.length && !hit; i++) {
    for (var j = 0; j < idx[i].keys.length; j++) {
      if (keys.indexOf(idx[i].keys[j]) !== -1) { hit = idx[i].owner; break; }
    }
  }
  if (!hit) return false;
  var ok = false;
  if (window.__BH && typeof window.__BH.showConfirmDialog === 'function') {
    ok = await window.__BH.showConfirmDialog({
      title: '¿Misma persona?',
      message: 'El teléfono de ' + (lead.full_name || 'este lead') + ' coincide con el del propietario ' + hit.full_name + '.\n\n¿Vincularlo a su ficha de propietario? (Se anota en ambas fichas; no se borra nada.)',
      confirmText: 'Vincular',
      cancelText: 'No vincular'
    });
  }
  if (!ok) return false;
  await _setPersonaLink(lead.id, hit.id, 'vinculado', 'Confirmado en el alta manual del lead', lead.full_name);
  toast('Lead vinculado al propietario ' + hit.full_name + '.', 'success');
  return true;
}

/* -- Banner del panel del lead: chip de vínculo confirmado o propuesta -- */
function _leadPropIds(lead) {
  return db().from('lead_properties').select('property_id').eq('lead_id', lead.id).then(function (r) {
    var ids = (r.data || []).map(function (x) { return x.property_id; }).filter(Boolean);
    if (lead.property_id && ids.indexOf(lead.property_id) === -1) ids.push(lead.property_id);
    return ids;
  }, function () { return lead.property_id ? [lead.property_id] : []; });
}

function renderPersonaBannerAsync(panel, lead, linksRes) {
  if (!panel || !lead) return;
  /* Acepta array (_getPersonaLinks) o {data} (shape de una query cruda). */
  var links = Array.isArray(linksRes) ? linksRes : ((linksRes && linksRes.data) || []);
  var linked = null;
  for (var i = 0; i < links.length; i++) {
    if (links[i].status === 'vinculado') { linked = links[i]; break; }
  }
  Promise.all([
    _findOwnerMatch(lead),
    linked
      ? db().from('owners').select('id, full_name, status').eq('id', linked.owner_id).maybeSingle().then(function (r) { return r.data || null; }, function () { return null; })
      : Promise.resolve(null),
    _leadPropIds(lead)
  ]).then(function (r) {
    var match = r[0];
    var linkedOwner = r[1];
    var propIds = r[2] || [];
    /* ¿El match es DUEÑO de alguna propiedad que consulta el lead? (el "al
       revés": al vincular, la consulta queda anotada en su ficha). */
    var matchOwnsLeadProp = null;
    if (match && propIds.length) {
      db().from('properties').select('id, owner_id, property_code').in('id', propIds).then(function (pr) {
        var own = (pr.data || []).some(function (p) { return p.owner_id === match.id; });
        renderPersonaBanner(panel, lead, links, linked, linkedOwner, match, own ? (pr.data || []).filter(function (p) { return p.owner_id === match.id; })[0] : null);
      }, function () {
        renderPersonaBanner(panel, lead, links, linked, linkedOwner, match, null);
      });
      return;
    }
    renderPersonaBanner(panel, lead, links, linked, linkedOwner, match, null);
  }).catch(function (e) {
    if (window.__BH && window.__BH.logError) window.__BH.logError('CRM persona banner:', e);
  });
}

function renderPersonaBanner(panel, lead, links, linked, linkedOwner, match, matchProp) {
  var body = panel.querySelector('.crm-side-body');
  if (!body) return;
  var old = body.querySelector('.crm-persona-banner');
  if (old) old.remove();
  var html = '';
  if (linked && linkedOwner) {
    /* Chip cruzado: la persona también está en el padrón → abrir su ficha. */
    html = '<div class="crm-persona-banner crm-persona-banner--link">' +
      '<i class="fas fa-user-tie"></i>' +
      '<span>También es <strong>propietario</strong>: ' +
      '<button type="button" class="crm-persona-linkbtn" data-persona-owner="' + escAttr(linkedOwner.id) + '">' + esc(linkedOwner.full_name || 'propietario') + '</button>' +
      ' — abrir su ficha</span></div>';
  } else if (match && !links.some(function (l) { return l.owner_id === match.id; })) {
    /* Propuesta: el teléfono coincide y el par nunca se resolvió. */
    html = '<div class="crm-persona-banner crm-persona-banner--suggest">' +
      '<i class="fas fa-user-plus"></i>' +
      '<div class="crm-persona-suggest-txt">' +
      '<span><strong>¿No es este el propietario ' + esc(match.full_name || '—') + '?</strong> El teléfono del lead coincide con el suyo.</span>' +
      (matchProp ? '<span class="crm-persona-suggest-prop">Además es dueño de la propiedad que consulta (' + esc(matchProp.property_code || 'sin código') + '): al vincular, la consulta queda anotada en su ficha de propietario.</span>' : '') +
      '<div class="crm-persona-actions">' +
      '<button type="button" class="crm-persona-linkbtn" data-persona-vincular="' + escAttr(match.id) + '">Vincular</button>' +
      '<button type="button" class="crm-persona-dismiss" data-persona-descartar="' + escAttr(match.id) + '">No es la misma persona</button>' +
      '</div></div></div>';
  }
  if (!html) return;
  body.insertAdjacentHTML('afterbegin', html);
  var banner = body.querySelector('.crm-persona-banner');
  banner.querySelectorAll('[data-persona-owner]').forEach(function (b) {
    b.addEventListener('click', function () { openOwners(b.dataset.personaOwner); });
  });
  banner.querySelectorAll('[data-persona-vincular]').forEach(function (b) {
    b.addEventListener('click', async function () {
      var ownerId = this.dataset.personaVincular;
      this.disabled = true;
      try {
        await _setPersonaLink(lead.id, ownerId, 'vinculado', 'Confirmado por el agente en el panel del lead', lead.full_name);
        toast('Vínculo confirmado: la misma persona en las dos listas.', 'success');
        var fresh = await _getPersonaLinks(lead.id);
        renderPersonaBannerAsync(panel, lead, { data: fresh });
      } catch (e) {
        this.disabled = false;
        toast('No se pudo vincular: ' + e.message, 'error');
      }
    });
  });
  banner.querySelectorAll('[data-persona-descartar]').forEach(function (b) {
    b.addEventListener('click', async function () {
      var ownerId = this.dataset.personaDescartar;
      this.disabled = true;
      try {
        await _setPersonaLink(lead.id, ownerId, 'descartado', 'Descartado por el agente en el panel del lead', lead.full_name);
        banner.remove();
      } catch (e) {
        this.disabled = false;
        toast('No se pudo descartar: ' + e.message, 'error');
      }
    });
  });
}

function renderOwnerPropsCell(ownerId) {
  var ps = _ownerProps[ownerId] || [];
  if (!ps.length) return '<span class="crm-muted">—</span>';
  return ps.slice(0, 3).map(function (p) {
    var code = esc(p.property_code || ('PROP-' + String(p.id).slice(0, 6)).toUpperCase());
    var title = esc(p.title || '');
    var price = p.price_usd ? ((p.price_currency === 'ARS' ? '$ ' : 'U$S ') + Number(p.price_usd).toLocaleString('es-AR')) : '';
    var status = esc(p.status || '');
    var co = p._coOwner ? ' · copropietario' : '';
    var tip = title + (price ? ' — ' + price : '') + (status ? ' (' + status + ')' : '') + co;
    var coBadge = p._coOwner ? ' <span style="font-size:9px;opacity:.7;">(co)</span>' : '';
    return '<span class="crm-prop-code" title="' + esc(tip) + '">' + code + coBadge + '</span>';
  }).join('<span style="display:inline-block;width:4px;"></span>') + (ps.length > 3 ? '<span class="crm-prop-code crm-prop-code--muted" title="+">+' + (ps.length - 3) + '</span>' : '');
}


function renderOwnerAgentCell(owner) {
  var ownerId = owner && owner.id;
  var ps = _ownerProps[ownerId] || [];
  var agentIds = new Set();
  if (owner && owner.agent_id) agentIds.add(owner.agent_id);
  /* A1 (2026-12-19): los brokers de propiedades COPROPIADAS no cuentan como
     agente del owner (la columna es "su" broker, de sus propiedades titulares). */
  ps.forEach(function (p) { if (!p._coOwner && p.agent_id) agentIds.add(p.agent_id); });
  if (!agentIds.size) return '<span class="crm-muted">—</span>';
  return Array.from(agentIds).map(function (aid) {
    var nm = _agentMapById[aid] || 'Agente';
    return '<div class="crm-agent-row"><span class="crm-agent-avatar">' + getInitials(nm) + '</span><span style="font-size:12px;">' + esc(nm) + '</span></div>';
  }).join('');
}

/* -- Tabla Owners -- */
function renderOwnerList(c) {
  if (!_owners.length) {
    c.innerHTML = (_ownerTrash
      ? '<div style="padding:40px;text-align:center;color:var(--text-dim);">La papelera de propietarios está vacía.</div>'
      : _ownerStatusFilter === 'inactivos'
      ? '<div style="padding:40px;text-align:center;color:var(--text-dim);">No hay propietarios desactivados.</div>'
      : _ownerSearch.trim()
      ? '<div style="padding:40px;text-align:center;color:var(--text-dim);">Sin propietarios que coincidan con la búsqueda.</div>'
      : '<div style="padding:40px;text-align:center;color:var(--text-dim);">Sin propietarios cargados.</div>');
    return;
  }
  /* Solo el super_admin puede cambiar el estado de un propietario (RLS:
     UPDATE de owners es super_admin-only). */
  var canManageOwnerStatus = !!((window.currentProfile || window._bhCurrentProfile) && (window.currentProfile || window._bhCurrentProfile).role === 'super_admin');
  var sortArrow = function (k) {
    return _ownerSortKey === k ? '<span class="crm-sort-ind">' + (_ownerSortDir === 'asc' ? '▲' : '▼') + '</span>' : '';
  };
  var rows = '';
  for (var i = 0; i < _owners.length; i++) {
    var o = _owners[i];
    var inits = getInitials(o.full_name);
    var avColor = getAvatarColor(o.full_name);
    var tareas = ownerPendingTasks(o);
    var actionClass = tareas.length ? 'crm-activity-dot' : '';
    var contactMetrics = [];
    if (o.email) contactMetrics.push(o.email);
    if (o.phone) contactMetrics.push(o.phone);
    var tareaCell;
    if (tareas.length) {
      var vencidas = tareas.filter(function (tk) { return tk.due_date && new Date(tk.due_date).getTime() < Date.now(); }).length;
      var prox24 = tareas.filter(function (tk) { var t = tk.due_date ? new Date(tk.due_date).getTime() : 0; return t >= Date.now() && t <= Date.now() + 86400000; }).length;
      var tip = tareas.map(function (tk) { return (tk.type || 'Tarea') + (tk.due_date ? ' - vence ' + fmtDate(tk.due_date) : ''); }).join(' | ');
      var cls = vencidas ? 'crm-priority crm-priority--alta' : 'crm-priority crm-priority--media';
      tareaCell = '<span class="' + cls + '" style="cursor:pointer;" title="' + esc(tip) + '" data-action="viewOwnerTasks" data-id="' + o.id + '">' + tareas.length + ' pendiente' + (tareas.length > 1 ? 's' : '') +
        (vencidas ? ' <span style="color:var(--danger);font-weight:800;">(' + vencidas + ' venc.)</span>' : '') +
        (!vencidas && prox24 ? ' <span style="color:var(--warning);font-weight:800;">(' + prox24 + ' próx.)</span>' : '') + '</span>';
    } else {
      tareaCell = '<span class="crm-muted">—</span>';
    }
    var nextTask = ownerNextTask(o);
    var proxCell;
    if (nextTask) {
      var tl = fmtTaskTimeLeft(nextTask.due_date);
      var chipColor = tl.overdue ? 'var(--danger)' : (tl.soon ? 'var(--warning)' : 'var(--accent)');
      var desc = nextTask.description || nextTask.title || nextTask.type || 'Tarea';
      proxCell = '<div style="font-size:12px;color:var(--text-main);font-weight:500;">' + esc(desc.length > 42 ? desc.slice(0, 42) + '…' : desc) + '</div>' +
        '<div style="font-size:11px;font-weight:600;color:' + chipColor + ';margin-top:2px;"><i class="fas fa-clock" style="font-size:10px;margin-right:4px;"></i>' + tl.text + '</div>';
    } else {
      proxCell = '<span class="crm-muted">—</span>';
    }
    /* Estado comercial del propietario (2026-10-30). RLS: UPDATE de owners
       es super_admin-only → el botón solo se muestra a quien puede ejecutarlo. */
    var isInactive = (o.status === 'inactivo');
    var statusChip;
    if (_ownerTrash) {
      statusChip = '<span class="crm-tipo-chip" style="background:rgba(239,68,68,0.12);color:var(--danger);">ELIMINADO</span>';
    } else if (isInactive) {
      var _why = o.status_reason ? (' — ' + o.status_reason) : '';
      var _when = o.status_changed_at ? (' · ' + fmtDate(o.status_changed_at)) : '';
      statusChip = '<span class="crm-tipo-chip" style="background:rgba(148,163,184,0.16);color:#94a3b8;" title="Desactivado' + esc(_why + _when) + '">DESACTIVADO</span>';
    } else if (!o.email || !o.dni_cuit) {
      /* Prerrequisito de la Idea 2 (27/12/2026): sin email ni DNI/CUIT la
         identidad no se puede emparejar con ningún interesado. El chip hace
         visible qué fichas faltan completar (captura humana). */
      statusChip = '<span class="crm-tipo-chip" style="background:rgba(245,158,11,0.14);color:var(--warning);" title="Falta email o DNI/CUIT: completá la ficha para poder emparejar identidad (trial Idea 2)">IDENTIDAD INCOMPLETA</span>';
    } else if (o.exclusive) {
      statusChip = '<span class="crm-tipo-chip crm-tipo-chip--estado">EXCLUSIVO</span>';
    } else {
      statusChip = '';
    }
    rows += '<tr class="crm-row" data-id="' + o.id + '" data-kind="owner">' +
      '<td><div class="crm-client-row"><span class="crm-client-avatar" style="background:' + avColor + '">' + inits + '</span><div><strong>' + esc(o.full_name) + '</strong>' + statusChip + '<div class="crm-meta">' + esc(contactMetrics.join(' · ')) + '</div></div></div></td>' +
      '<td>' + (o.dni_cuit ? '<code style="font-size:11px;color:var(--text-secondary);">' + esc(o.dni_cuit) + '</code>' : '<span class="crm-muted">—</span>') + '</td>' +
      '<td>' + renderOwnerPropsCell(o.id) + '</td>' +
      '<td>' + renderOwnerAgentCell(o) + '</td>' +
      '<td>' + tareaCell + '</td>' +
      '<td>' + (o.exclusive && o.exclusive_end ? fmtDate(o.exclusive_end) : '<span class="crm-muted">—</span>') + '</td>' +
      '<td>' + proxCell + '</td>' +
      '<td class="crm-td-actions">' + (_ownerTrash
        ? '<button class="btn-action" data-action="restoreOwner" data-id="' + o.id + '" title="Restaurar propietario"><i class="fas fa-rotate-left"></i></button>'
        :
        '<button class="btn-action" data-action="viewOwner" data-id="' + o.id + '" title="Ver detalle"><i class="fas fa-eye"></i></button>' +
        '<button class="btn-action crm-icon-action" data-action="addOwnerNote" data-id="' + o.id + '" title="Agregar nota"><i class="fas fa-sticky-note"></i></button>' +
        '<button class="btn-action crm-icon-action" data-action="genOwnerToken" data-id="' + o.id + '" title="Acceso directo al portal (o generar si no tiene token)"><i class="fas fa-key"></i></button>' +
        (canManageOwnerStatus
          ? '<button class="btn-action" data-action="' + (isInactive ? 'reactivateOwner' : 'deactivateOwner') + '" data-id="' + o.id + '" title="' + (isInactive ? 'Reactivar: vuelve a la cartera' : 'Desactivar: deja de recibir alertas, se conserva todo su historial') + '"><i class="fas ' + (isInactive ? 'fa-toggle-on' : 'fa-user-slash') + '"></i></button>'
          : '') +
        '<button class="btn-action" data-action="editOwner" data-id="' + o.id + '" title="Editar"><i class="fas fa-pen"></i></button>' +
        '<button class="btn-action danger" data-action="deleteOwner" data-id="' + o.id + '" title="Eliminar"><i class="fas fa-trash"></i></button>') +
      '</td>' +
    '</tr>';
  }
  c.innerHTML =
    '<div class="crm-table-wrap luxury-table-wrap"><table class="luxury-table crm-table">' +
      '<thead><tr>' +
        '<th class="crm-th-sort" data-sort="propietario">Propietario' + sortArrow('propietario') + '</th>' +
        '<th class="crm-th-sort" data-sort="dni">DNI/CUIT' + sortArrow('dni') + '</th>' +
        '<th class="crm-th-sort" data-sort="propiedades">Propiedades' + sortArrow('propiedades') + '</th>' +
        '<th class="crm-th-sort" data-sort="agente">Agente asignado' + sortArrow('agente') + '</th>' +
        '<th class="crm-th-sort" data-sort="tareas">Tareas pendientes' + sortArrow('tareas') + '</th>' +
        '<th class="crm-th-sort" data-sort="exclusivo">Exclusivo hasta' + sortArrow('exclusivo') + '</th>' +
        '<th class="crm-th-sort" data-sort="prox">Próx. tarea' + sortArrow('prox') + '</th><th></th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>' + buildPagination();
  c.querySelectorAll('.crm-row').forEach(function (r) {
    r.addEventListener('click', function () {
      if (_ownerTrash) return;
      if (window.adminApp && window.adminApp.editOwner) window.adminApp.editOwner(this.dataset.id, 'tasks');
    });
  });
  c.querySelectorAll('[data-action="restoreOwner"]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      var id = this.dataset.id;
      if (window.adminApp && window.adminApp.restoreOwner) {
        /* restoreOwner hace el UPDATE + toast; al resolver, refrescamos la vista del CRM. */
        window.adminApp.restoreOwner(id).then(function () { loadOwners(); }, function () { loadOwners(); });
      }
    });
  });
  c.querySelectorAll('[data-action="viewOwner"],[data-action="addOwnerNote"]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      window.adminApp.editOwner(this.dataset.id, 'tasks');
    });
  });
  c.querySelectorAll('[data-action="genOwnerToken"]').forEach(function (b) {
    b.addEventListener('click', async function (e) {
      e.stopPropagation();
      /* FIX 2026-10-23 (pedido del dueño): la llavecita abre DIRECTO el portal
         si ya hay un token vigente — solo muestra el modal de generación si
         no hay token. Antes siempre abría el modal aunque el token ya existiera,
         obligando a buscar el link dentro del modal (3+ clicks). */
      var ownerId = this.dataset.id;
      try {
        var r = await db().from('owner_portal_tokens')
          .select('token, expires_at')
          .eq('owner_id', ownerId)
          .is('revoked_at', null)
          .gt('expires_at', new Date().toISOString())
          .order('expires_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (r.data && r.data.token) {
          /* Token vigente → abrir el portal directo en pestaña nueva */
          window.open('/portal-propietario.html?token=' + encodeURIComponent(r.data.token), '_blank');
          return;
        }
      } catch (err) {
        /* Si el check falla, caer al modal (comportamiento original) */
        console.warn('[crm] portal token check:', err && err.message);
      }
      /* Sin token (o check falló) → abrir el modal de generación */
      if (window.adminCrmToken && window.adminCrmToken.open) window.adminCrmToken.open(ownerId);
    });
  });
  c.querySelectorAll('[data-action="editOwner"]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      if (window.adminApp && window.adminApp.editOwner) window.adminApp.editOwner(this.dataset.id);
    });
  });
  c.querySelectorAll('[data-action="deleteOwner"]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      if (window.adminApp && window.adminApp.deleteOwner) window.adminApp.deleteOwner(this.dataset.id);
    });
  });
  /* Desactivar / Reactivar propietario (2026-10-30). El modal con el motivo
     obligatorio y las consecuencias vive en admin-propietarios.js
     (window.adminApp.setOwnerStatus) — acá solo se dispara y se refresca. */
  c.querySelectorAll('[data-action="deactivateOwner"],[data-action="reactivateOwner"]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      var id = this.dataset.id;
      var next = this.dataset.action === 'reactivateOwner' ? 'activo' : 'inactivo';
      if (!window.adminApp || !window.adminApp.setOwnerStatus) {
        toast('Acción no disponible.', 'error');
        return;
      }
      window.adminApp.setOwnerStatus(id, next).then(function () {
        loadOwners();
        if (window.updateSidebarBadges) window.updateSidebarBadges();
      }, function () { loadOwners(); });
    });
  });
  c.querySelectorAll('[data-action="viewOwnerTasks"]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      if (window.adminApp && window.adminApp.editOwner) window.adminApp.editOwner(this.dataset.id, 'tasks');
    });
  });
  c.querySelectorAll('th[data-sort]').forEach(function (th) {
    th.addEventListener('click', function () {
      var k = this.dataset.sort;
      if (_ownerSortKey === k) _ownerSortDir = _ownerSortDir === 'asc' ? 'desc' : 'asc';
      else { _ownerSortKey = k; _ownerSortDir = OWNER_DEFAULT_SORT_DIR[k] || 'asc'; }
      applyOwnerSort();
      renderOwnerList(c);
    });
  });
  c.querySelectorAll('[data-page]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      _page = parseInt(this.dataset.page, 10) || 1;
      loadOwners();
    });
  });
}

async function loadLeads() {
  /* Guard de modo: solo renderiza leads cuando la vista activa del CRM
     es 'leads'. El realtime llama refresh() en cada cambio de la tabla
     leads — sin el guard, un cambio de owners (o el modo unificado
     'personas') sobreescribiría la tabla con otra cosa. */
  if (_viewMode !== 'leads') return;
  _loadSeq++;
  var c = $id('crmLeadList');
  if (!c) return;
  c.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-dim);">Cargando prospectos...</div>';
  /* No cerrar el panel lateral acá: refrescar la lista no debe descartar el trabajo
     en curso del lead abierto (asignar agente/propiedad y seguir creando tareas).
     Los cierres intencionales (papelera, eliminar, perdido) llaman closeDetailPanel explicitamente. */
  try {
    /* Filtro KPI por tareas: resolver primero los lead_ids con tareas
       vencidas / por vencer 24h / con tareas pendientes (patrón de los
       filtros de owners). */
    _kpiTaskIds = null;
    if (_kpiFilter === 'tasksOverdue' || _kpiFilter === 'tasksSoon' || _kpiFilter === 'tasksPending') {
      var kpiTq = db().from('lead_tasks').select('lead_id, status, due_at, title').in('status', ['pendiente', 'en_progreso']); /* C2: sin limit (alimenta el filtro KPI de tareas) */
      if (_kpiFilter === 'tasksOverdue') kpiTq = kpiTq.lt('due_at', new Date().toISOString());
      else if (_kpiFilter === 'tasksSoon') kpiTq = kpiTq.gte('due_at', new Date().toISOString()).lte('due_at', new Date(Date.now() + 86400000).toISOString());
      var kpiTr = await kpiTq;
      var kpiIds = [...new Set((kpiTr.data || []).map(function (tk) { return tk.lead_id; }).filter(Boolean))];
      _kpiTaskIds = kpiIds;
    }
    /* Filtro KPI "Propiedades": lead_ids con al menos un inmueble vinculado
       (lead_properties o el campo directo lead.property_id). */
    _kpiPropIds = null;
    if (_kpiFilter === 'properties') {
      try {
        var kpiLp = await db().from('lead_properties').select('lead_id'); /* C2: sin limit */
        var kpiPropSet = new Set((kpiLp.data || []).map(function (r) { return r.lead_id; }).filter(Boolean));
        var kpiDirect = await db().from('leads').select('id').not('property_id', 'is', null); /* C2: sin limit */
        (kpiDirect.data || []).forEach(function (l) { if (l && l.id) kpiPropSet.add(l.id); });
        _kpiPropIds = [...kpiPropSet];
      } catch (e) {
        if (window.__BH && window.__BH.logError) window.__BH.logError('CRM kpi properties load failed:', e);
        _kpiPropIds = [];
      }
    }
    /* PERF (04/12/2026): el count y la página iban SECUENCIALES (count →
       clamp → query): 2 latencias antes de mostrar prospectos. Ahora salen
       en paralelo; si la página pedida quedó fuera de rango (filtros nuevos,
       filas borradas) se reclampa y re-pide la última página real. */
    var buildLeadsQuery = function () {
      var sortCol = SERVER_SORT_COLUMNS[_sortKey];
      var q = applyBaseFilters(db().from('leads').select('id, full_name, email, phone, whatsapp, stage, source, tipo_cliente, operation_type, lead_score, lead_score_breakdown, assigned_to, property_id, next_followup_at, last_contacted_at, created_at'));
      if (sortCol) {
        /* Sort por próxima tarea (default): NULLS FIRST — los leads NUEVOS sin próxima
           tarea quedan arriba de todo (el dueño no tiene que ir a buscar el dato que
           acaba de entrar); entre iguales gana el más reciente. */
        var proxNullsFirst = (_sortKey === 'prox' && _sortDir === 'asc');
        q = q.order(sortCol, { ascending: _sortDir === 'asc', nullsFirst: proxNullsFirst });
        if (_sortKey === 'prox') q = q.order('created_at', { ascending: false });
      }
      return q.range((_page - 1) * PAGE_SIZE, _page * PAGE_SIZE - 1);
    };
    var res = await Promise.all([
      applyBaseFilters(db().from('leads').select('id', { count: 'exact', head: true })),
      buildLeadsQuery()
    ]);
    var countRes = res[0];
    var r = res[1];
    if (r.error) { throw new Error(r.error.message); }
    _totalRows = (countRes && countRes.count) || 0;
    _totalPages = Math.max(1, Math.ceil(_totalRows / PAGE_SIZE));
    _leads = r.data || [];
    if (!_leads.length && _page > _totalPages) {
      _page = _totalPages;
      r = await buildLeadsQuery();
      if (r.error) { throw new Error(r.error.message); }
      _leads = r.data || [];
    }

/* Enriquecer: agente + propiedad (campo directo + join lead_properties) */
    _agents.forEach(function (a) { _agentMapById[a.id] = a.full_name; });
    var leadIds = _leads.map(function (x) { return x.id; });
    var propIds = {};
    _leads.forEach(function (l) { if (l.property_id) propIds[l.property_id] = true; });
    var linkByLead = {};
    if (leadIds.length) {
      try {
        var lpRes = await db().from('lead_properties').select('lead_id, property_id').in('lead_id', leadIds);
        (lpRes.data || []).forEach(function (lp) {
          if (!lp || !lp.property_id) return;
          if (!linkByLead[lp.lead_id]) linkByLead[lp.lead_id] = new Set();
          linkByLead[lp.lead_id].add(lp.property_id);
          propIds[lp.property_id] = true;
        });
      } catch (e) { if (window.__BH && window.__BH.logError) window.__BH.logError('CRM lead_properties load failed:', e); else console.warn('[crm] lead_properties:', e); }
    }
    var props = {};
    var ids = Object.keys(propIds);
    if (ids.length) {
      var pr = await db().from('properties').select('id, title, property_code, image_urls').in('id', ids);
      (pr.data || []).forEach(function (p) { props[p.id] = p; });
    }
    var visitsByLead = {};
    _leadTasksById = {};
    var tasksByLead = _leadTasksById;
    if (leadIds.length) {
      try {
        var vRes = await db().from('visits').select('lead_id, visit_date, status').in('lead_id', leadIds);
        (vRes.data || []).forEach(function (v) { if (!visitsByLead[v.lead_id]) visitsByLead[v.lead_id] = []; visitsByLead[v.lead_id].push(v); });
        var tRes = await db().from('lead_tasks').select('lead_id, status, due_at, title').in('lead_id', leadIds);
        (tRes.data || []).forEach(function (tk) { if (!tasksByLead[tk.lead_id]) tasksByLead[tk.lead_id] = []; tasksByLead[tk.lead_id].push(tk); });
      } catch (e) { if (window.__BH && window.__BH.logError) window.__BH.logError('CRM visits/tasks load failed:', e); else console.warn('[crm] visits/tasks:', e); }
    }
    _leads.forEach(function (l) {
      l.agent_name = _agentMapById[l.assigned_to] || null;
      var pIds = new Set();
      if (l.property_id) pIds.add(l.property_id);
      (linkByLead[l.id] || []).forEach(function (pid) { pIds.add(pid); });
      l.props = Array.from(pIds)
        .filter(function (pid) { return props[pid]; })
        .map(function (pid) { return { property_id: pid, property_code: props[pid].property_code || null, property_title: props[pid].title, image: (props[pid].image_urls || [])[0] || null }; });
    });
    _nextActions = {};
    _leads.forEach(function (l) {
      _nextActions[l.id] = recommendedNextAction(l, visitsByLead[l.id] || [], tasksByLead[l.id] || []);
    });
    applySort();
    renderLeadList(c);
    updateKpis();
    pintarBadgeBandeja(); /* contador del botón con el cache del sidebar RPC */
    refreshNoContactCount(); /* contador del chip "Sin primer contacto" */
    actualizarDupHint();  /* Capa B: aviso inline de duplicados en la búsqueda (best-effort) */
    var sub = $id('crmSubtitle');
    if (sub) sub.textContent = _showTrash ? _totalRows + ' eliminados' : _totalRows + ' prospectos';
    var badge = $id('sideBadgeLeads');
    if (badge && !_showTrash) badge.textContent = _totalRows + ' Activos';
  } catch (e) {
    c.innerHTML = '<div style="padding:40px;text-align:center;color:var(--danger);">Error: ' + esc(e.message) + '</div>';
  }
}

function setKpiLabels(labels) {
  /* Scoped a la fila de KPIs del CRM (#tab-leads): el selector global
     '.crm-kpis .crm-kpi-label' también hitaba las filas de tasaciones
     (admin.html tiene 3 .crm-kpis) y escribía en la primera. */
  var row = document.querySelector('#tab-leads .crm-kpis');
  if (!row) return;
  var els = row.querySelectorAll('.crm-kpi-label');
  var cards = row.querySelectorAll('.crm-kpi');
  var i;
  for (i = 0; i < els.length && i < labels.length; i++) els[i].textContent = labels[i];
  /* Slots sin label → la card entera se oculta (si no quedan cards muertas
     con "0" y labels de otro modo). */
  for (i = labels.length; i < cards.length; i++) {
    cards[i].style.display = 'none';
    if (els[i]) els[i].textContent = '';
  }
  for (i = 0; i < cards.length && i < labels.length; i++) cards[i].style.display = '';
}

/* Colores por slot: el 3er KPI es "Vencidas" (rojo) y el 4to "Vencen en 24h"
   (ámbar) en AMBOS modos — se pintan dinámicos porque en modo leads el 3er
   slot es "Sin contacto +48h" (neutro) y el 4to "Conversión" (teal). */
function setKpiColors(mode) {
  var c3 = $id('crmKpiGanados');
  var c4 = $id('crmKpiPerdidos');
  /* Modo unificado (22/12/2026): los 4 slots son neutros (Personas /
     Interesados / Propietarios / Vínculos) — sin clases de victoria/pérdida. */
  if (mode === 'personas') {
    if (c3) c3.classList.remove('crm-kpi--win', 'crm-kpi--venc', 'crm-kpi--lost', 'crm-kpi--soon');
    if (c4) c4.classList.remove('crm-kpi--win', 'crm-kpi--venc', 'crm-kpi--lost', 'crm-kpi--soon');
    return;
  }
  if (c3) {
    c3.classList.remove('crm-kpi--win', 'crm-kpi--venc');
    c3.classList.add(mode === 'leads' ? 'crm-kpi--win' : 'crm-kpi--venc');
  }
  if (c4) {
    c4.classList.remove('crm-kpi--lost', 'crm-kpi--soon');
    c4.classList.add(mode === 'leads' ? 'crm-kpi--lost' : 'crm-kpi--soon');
  }
}

/* KPI clickeables: Activos=reset, Nuevos(7d), Sin contacto +48h.
   Los bindings son MODE-AWARE: la misma card física representa otra cosa en
   modo propietarios (ej: crmKpiPend = "Tareas pendientes" en leads pero
   "Desactivados" en el padrón) → dos mapas, uno por modo.
   Modo leads:      Total=reset · Nuevos=nuevos7d · Sin contacto=stale48 ·
                    Conversión=conversion · Vencidas=tasksOverdue ·
                    24h=tasksSoon · Pendientes=tasksPending · Propiedades=properties
   Modo propietarios: Propietarios=reset · Desactivados=inactivos */
var KPI_CARD_BINDINGS = { crmKpiTotal: 'reset', crmKpiNuevo: 'nuevos7d', crmKpiGanados: 'stale48', crmKpiPerdidos: 'conversion', crmKpiVenc: 'tasksOverdue', crmKpiSoon: 'tasksSoon', crmKpiPend: 'tasksPending', crmKpiProp: 'properties' };
var OWNER_KPI_CARD_BINDINGS = { crmKpiTotal: 'reset', crmKpiPend: 'inactivos', crmKpiProp: 'identidad' };
function _activeKpiBindings() {
  if (_viewMode === 'owners') return OWNER_KPI_CARD_BINDINGS;
  /* Modo unificado: los KPI son de solo lectura (mezclan dos tablas). */
  if (_viewMode === 'personas') return {};
  /* Trial Idea 2: ids neutros, solo lectura. */
  if (_viewMode === 'persona') return {};
  return KPI_CARD_BINDINGS;
}
function syncKpiCards() {
  var clickable = _viewMode === 'leads' && !_showTrash;
  var ownerMode = _viewMode === 'owners' && !_ownerTrash;
  var map = _activeKpiBindings();
  /* Se recorren TODAS las cards (unión de los 2 mapas): al cambiar de modo
     hay que limpiar las clases de las cards que no aplican, si no quedan
     "clickeables" (y con `is-active`) del modo anterior. */
  var allIds = Object.keys(KPI_CARD_BINDINGS);
  var seen = new Set(allIds);
  Object.keys(OWNER_KPI_CARD_BINDINGS).forEach(function (id) {
    if (!seen.has(id)) { seen.add(id); allIds.push(id); }
  });
  allIds.forEach(function (id) {
    var el = $id(id);
    var card = el && el.closest('.crm-kpi');
    if (!card) return;
    var k = map[id] || '';
    var enabled = (clickable || ownerMode) && !!k;
    card.classList.toggle('crm-kpi--btn', enabled && k !== 'reset');
    card.classList.toggle('is-active', enabled && k !== 'reset' && (
      _viewMode === 'owners'
        ? ((k === 'inactivos' && _ownerStatusFilter === 'inactivos') || (k === 'identidad' && _ownerIdentityFilter))
        : k === _kpiFilter
    ));
    if (enabled && k !== 'reset') card.title = 'Clic para filtrar'; else card.removeAttribute('title');
  });
}
function toggleKpiFilter(key) {
  if (_viewMode === 'personas' || _viewMode === 'persona') return; /* KPIs neutros: no filtran */
  /* Modo propietarios: la única card clickeable es "Desactivados"
     (filtra el padrón por estado) — el resto de KPIs del padrón son de solo
     lectura (mixas de varias fuentes). */
  if (_viewMode === 'owners') {
    if (_ownerTrash) return;
    if (key === 'inactivos') {
      _ownerStatusFilter = (_ownerStatusFilter === 'inactivos') ? 'activos' : 'inactivos';
    } else if (key === 'identidad') {
      _ownerIdentityFilter = !_ownerIdentityFilter;
    } else if (key === 'reset') {
      _ownerStatusFilter = 'activos';
      _ownerIdentityFilter = false;
    } else {
      return;
    }
    var osel = $id('crmOwnerStatusFilter');
    if (osel) osel.value = _ownerStatusFilter;
    _page = 1;
    syncKpiCards();
    loadOwners();
    return;
  }
  if (_viewMode !== 'leads' || _showTrash) return;
  _kpiFilter = (key === 'reset' || _kpiFilter === key) ? '' : key;
  _page = 1;
  syncKpiCards();
  loadLeads();
}
function bindKpiCards() {
  var ids = Object.keys(KPI_CARD_BINDINGS).concat(Object.keys(OWNER_KPI_CARD_BINDINGS));
  ids.forEach(function (id) {
    var el = $id(id);
    var card = el && el.closest('.crm-kpi');
    if (card && !card.dataset.kpiBound) {
      card.dataset.kpiBound = '1';
      card.addEventListener('click', function () {
        /* La card puede tener binding distinto según el modo → se resuelve
           en el momento del clic (no al bindear). Si la card no tiene
           binding en este modo, el clic no hace nada. */
        var map = _activeKpiBindings();
        var key = map[id];
        if (!key) return;
        toggleKpiFilter(key);
      });
    }
  });
}

async function updateOwnerKpis() {
  /* 7 slots usados en modo propietarios (el 8to queda oculto):
     Propietarios · Exclusivos · Vencidas · Vencen en 24h · Tareas pendientes ·
     Propiedades · Desactivados.
     REGLA 2026-10-30: los KPIs del padrón cuentan SOLO propietarios activos.
     Un dueño desactivado (vendió / no hay contacto) no genera alertas ni
     ocupa lugar en la cartera; su historial sigue intacto y visible con el
     filtro "desactivados". */
  setKpiLabels(['Propietarios', 'Exclusivos', 'Vencidas', 'Vencen en 24h', 'Tareas pendientes', 'Propiedades', 'Desactivados', 'Identidad incompleta']);
  setKpiColors('owners');
  try {
    var in24 = new Date(Date.now() + 86400000).toISOString();
    var nowIso = new Date().toISOString();
    /* ids de propietarios activos: se resuelven 1 vez y se reutilizan para
       las tareas y las propiedades (evita N+1 y mantiene el conteo coherente). */
    var actRes = await db().from('owners').select('id, email, dni_cuit').is('deleted_at', null).eq('status', 'activo');
    var activeRows = actRes.data || [];
    var activeIds = activeRows.map(function (o) { return o.id; });
    /* Identidad incompleta (28/12/2026): owners activos a los que les falta
       email o DNI/CUIT. Predicado SOLO NULL: las cadenas '' se normalizaron a
       NULL en la migración 20261228000002 y el CHECK de ahí evita la regresión
       (mismo predicado que usa el filtro del padrón). */
    var identityMissing = activeRows.filter(function (o) { return !o.email || !o.dni_cuit; }).length;
    /* .in() con array vacío devuelve error de sintaxis en PostgREST → se usa
       un id centinela que no existe (resultado = 0, que es lo correcto). */
    var scope = activeIds.length ? activeIds : ['00000000-0000-0000-0000-000000000000'];
    var counts = await Promise.all([
      db().from('owners').select('id', { count: 'exact', head: true }).is('deleted_at', null).eq('status', 'activo'),
      db().from('owners').select('id', { count: 'exact', head: true }).eq('exclusive', true).is('deleted_at', null).eq('status', 'activo'),
      db().from('owner_tasks').select('id', { count: 'exact', head: true }).not('status', 'in', '("completada","cancelada")').lt('due_date', nowIso).in('owner_id', scope),
      db().from('owner_tasks').select('id', { count: 'exact', head: true }).not('status', 'in', '("completada","cancelada")').gte('due_date', nowIso).lte('due_date', in24).in('owner_id', scope),
      db().from('owner_tasks').select('id', { count: 'exact', head: true }).not('status', 'in', '("completada","cancelada")').in('owner_id', scope),
      db().from('properties').select('id', { count: 'exact', head: true }).is('deleted_at', null).not('owner_id', 'is', null).in('owner_id', scope),
      db().from('owners').select('id', { count: 'exact', head: true }).is('deleted_at', null).eq('status', 'inactivo')
    ]);
    var el;
    el = $id('crmKpiTotal'); if (el) el.textContent = counts[0].count || 0;
    el = $id('crmKpiNuevo'); if (el) el.textContent = counts[1].count || 0;
    el = $id('crmKpiGanados'); if (el) el.textContent = counts[2].count || 0;
    el = $id('crmKpiPerdidos'); if (el) el.textContent = counts[3].count || 0;
    el = $id('crmKpiVenc'); if (el) el.textContent = counts[4].count || 0;
    el = $id('crmKpiSoon'); if (el) el.textContent = counts[5].count || 0;
    el = $id('crmKpiPend'); if (el) el.textContent = counts[6].count || 0;
    el = $id('crmKpiProp'); if (el) el.textContent = identityMissing;
  } catch (e) { console.warn('[crm] owner kpis:', e.message); }
}

/* Banner de alertas del padrón de propietarios (migrado del viejo tab Propietarios):
   valor en exclusividad, exclusividades por vencer/vencidas y vencimientos de
   DNI/CUIT. Reemplaza los KPIs ownerKpi* y #ownerDocAlert del módulo original. */
async function renderOwnerAlerts() {
  var el = $id('crmOwnerAlerts');
  if (!el) return;
  if (_viewMode !== 'owners' || _ownerTrash) { el.style.display = 'none'; return; }
  try {
    /* REGLA 2026-10-30: las alertas son de la CARTERA → solo propietarios
       activos. Un dueño desactivado no puede generar exclusividad vencida
       ni DNI/CUIT por vencer: no lo tenemos en operación. */
    /* C2 (auditoría CRM 19/12/2026): sin .limit() — estas filas alimentan el
       banner de alertas (docs/exclusividad) y el "Valor en exclusividad": un
       limit las truncaría en silencio al crecer la cartera (la clase del bug
       histórico del dashboard, AGENTS.md). */
    var oRes = await db().from('owners').select('id, exclusive, exclusive_end, dni_expiry, cuit_expiry').is('deleted_at', null).eq('status', 'activo');
    var owners = oRes.data || [];
    var inactRes = await db().from('owners').select('id', { count: 'exact', head: true }).is('deleted_at', null).eq('status', 'inactivo');
    var inactiveCount = (inactRes && inactRes.count) || 0;
    var now = Date.now();
    var in30 = now + 30 * 86400000;
    var in90 = now + 90 * 86400000;
    var docAlerts = 0, expiring = 0, expiredExcl = 0, exclIds = [];
    owners.forEach(function (o) {
      if (o.dni_expiry && new Date(o.dni_expiry).getTime() < in90) docAlerts++;
      if (o.cuit_expiry && new Date(o.cuit_expiry).getTime() < in90) docAlerts++;
      if (o.exclusive) {
        exclIds.push(o.id);
        if (o.exclusive_end) {
          var t = new Date(o.exclusive_end).getTime();
          if (t < now) expiredExcl++;
          else if (t <= in30) expiring++;
        }
      }
    });
    /* Valor en exclusividad: suma de precio de las props publicadas de dueños exclusivos. */
    var exclValue = 0;
    if (exclIds.length) {
      var pRes = await db().from('properties').select('owner_id, price_usd').in('owner_id', exclIds).eq('is_published', true).is('deleted_at', null); /* C2: sin limit (suma del valor en exclusividad) */
      (pRes.data || []).forEach(function (p) { exclValue += Number(p.price_usd || 0); });
    }
    var chips = '';
    if (exclValue > 0) chips += '<span class="crm-oa-chip crm-oa-chip--info"><i class="fas fa-gem"></i> Valor en exclusividad: USD ' + exclValue.toLocaleString('es-AR') + '</span>';
    if (expiring > 0) chips += '<span class="crm-oa-chip crm-oa-chip--warn"><i class="fas fa-stopwatch"></i> ' + expiring + (expiring > 1 ? ' exclusividades vencen en 30 días' : ' exclusividad vence en 30 días') + '</span>';
    if (expiredExcl > 0) chips += '<span class="crm-oa-chip crm-oa-chip--danger"><i class="fas fa-bell"></i> ' + expiredExcl + (expiredExcl > 1 ? ' exclusividades vencidas' : ' exclusividad vencida') + '</span>';
    if (docAlerts > 0) chips += '<span class="crm-oa-chip crm-oa-chip--warn"><i class="fas fa-id-card"></i> ' + docAlerts + (docAlerts > 1 ? ' documentos DNI/CUIT vencidos o por vencer' : ' documento DNI/CUIT vencido o por vencer') + '</span>';
    /* Propietarios desactivados: no son una alerta (es un estado, no un
       problema), pero se informa para que el dueño sepa que hay historial
       guardado fuera de la cartera. */
    if (inactiveCount > 0) chips += '<span class="crm-oa-chip" style="background:rgba(148,163,184,0.08);border-color:rgba(148,163,184,0.25);color:#94a3b8;"><i class="fas fa-user-slash"></i> ' + inactiveCount + (inactiveCount > 1 ? ' propietarios desactivados' : ' propietario desactivado') + ' (historial conservado)</span>';
    if (!chips) { el.style.display = 'none'; return; }
    el.innerHTML = chips;
    el.style.display = 'flex';
  } catch (e) {
    if (window.__BH && window.__BH.logError) window.__BH.logError('[crm] owner alerts:', e);
    el.style.display = 'none';
  }
}

async function updateKpis() {
  try {
    if (_showTrash) {
      setKpiLabels(['Eliminados', '', '', '', '', '']);
      var elT = $id('crmKpiTotal'); if (elT) elT.textContent = _totalRows;
      ['crmKpiNuevo', 'crmKpiGanados', 'crmKpiPerdidos', 'crmKpiVenc', 'crmKpiSoon'].forEach(function (k) { var e = $id(k); if (e) e.textContent = '—'; });
      return;
    }
    setKpiLabels(['Activos', 'Nuevos (7d)', 'Sin contacto +48h', 'Conversión', 'Tareas vencidas', 'Vencen en 24h', 'Tareas pendientes', 'Propiedades']);
    setKpiColors('leads');
    var CLOSED = ['cerrado_ganado', 'cerrado_perdido'];
    var now = Date.now();
    var sevenDays = new Date(now - 7 * 86400000).toISOString();
    var twoDays = new Date(now - 2 * 86400000).toISOString();
    var leads = db().from('leads');
    var in24 = new Date(now + 86400000).toISOString();
    var counts = await Promise.all([
      leads.select('id', { count: 'exact', head: true }).is('deleted_at', null).neq('stage', 'cerrado_perdido'),
      leads.select('id', { count: 'exact', head: true }).gte('created_at', sevenDays).is('deleted_at', null).neq('stage', 'cerrado_perdido'),
      leads.select('id', { count: 'exact', head: true }).or('last_contacted_at.is.null,last_contacted_at.lt.' + twoDays).not('stage', 'in', '("cerrado_ganado","cerrado_perdido")').is('deleted_at', null),
      leads.select('id', { count: 'exact', head: true }).eq('stage', 'cerrado_ganado').is('deleted_at', null),
      leads.select('id', { count: 'exact', head: true }).in('stage', CLOSED).is('deleted_at', null),
      db().from('lead_tasks').select('id', { count: 'exact', head: true }).in('status', ['pendiente', 'en_progreso']).lt('due_at', new Date().toISOString()),
      db().from('lead_tasks').select('id', { count: 'exact', head: true }).in('status', ['pendiente', 'en_progreso']).gte('due_at', new Date().toISOString()).lte('due_at', in24),
      db().from('lead_tasks').select('id', { count: 'exact', head: true }).in('status', ['pendiente', 'en_progreso']),
    ]);
    /* Propiedades vinculadas a leads (lead_properties + lead.property_id).
       Son los 2 slots que antes quedaban muertos en la fila de KPIs. */
    var propIdsSet = new Set();
    try {
      var lpKpi = await db().from('lead_properties').select('lead_id, property_id'); /* C2: sin limit */
      (lpKpi.data || []).forEach(function (r) { if (r && r.property_id) propIdsSet.add(r.property_id); });
      var lkKpi = await db().from('leads').select('property_id').not('property_id', 'is', null); /* C2: sin limit */
      (lkKpi.data || []).forEach(function (r) { if (r && r.property_id) propIdsSet.add(r.property_id); });
    } catch (e) { console.warn('[crm] kpi propiedades:', e.message); }
    var activos = counts[0].count || 0;
    var nuevos7 = counts[1].count || 0;
    var stale = counts[2].count || 0;
    var ganados = counts[3].count || 0;
    var cerrados = counts[4].count || 0;
    var vencidas = counts[5].count || 0;
    var pronto = counts[6].count || 0;
    var pendientes = counts[7].count || 0;
    var propsCount = propIdsSet.size;
    var conv = cerrados > 0 ? Math.round((ganados / cerrados) * 100) + '%' : '—';
    var el;
    el = $id('crmKpiTotal'); if (el) el.textContent = activos;
    el = $id('crmKpiNuevo'); if (el) el.textContent = nuevos7;
    el = $id('crmKpiGanados'); if (el) el.textContent = stale;
    el = $id('crmKpiPerdidos'); if (el) el.textContent = conv;
    el = $id('crmKpiVenc'); if (el) el.textContent = vencidas;
    el = $id('crmKpiSoon'); if (el) el.textContent = pronto;
    el = $id('crmKpiPend'); if (el) el.textContent = pendientes;
    el = $id('crmKpiProp'); if (el) el.textContent = propsCount;
    syncKpiCards();
  } catch (e) { console.warn('[crm] kpis:', e.message); }
}

/* -- Tabla -- */
function renderLeadList(c) {
  if (!_leads.length) {
    c.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-dim);">' +
      (_showTrash ? 'La papelera está vacía.' : 'No hay prospectos con esos filtros.') + '</div>';
    return;
  }
  var rows = '';
  for (var i = 0; i < _leads.length; i++) {
    var l = _leads[i];
    var stage = normalizeStage(l.stage || 'nuevo');
    var inits = getInitials(l.full_name);
    var avColor = getLeadAvatarColor(l, _leadTasksById[l.id] || []);
    /* Lead NUEVO más llamativo para el agente (pedido del dueño 03/12/2026):
       tag "NUEVO" verde con pulso al lado del nombre, para que no pase
       desapercibido en la lista. */
    var nuevoTag = stage === 'nuevo'
      ? '<span class="crm-nuevo-tag" style="display:inline-block; margin-left:6px; padding:1px 7px; font-size:9.5px; font-weight:800; letter-spacing:0.4px; color:#04140c; background:#39D98A; border-radius:999px; animation:crmNuevoPulse 1.6s ease-in-out infinite;">NUEVO</span>'
      : '';
    var sb = '<span class="crm-status-badge crm-status-badge--' + stage + '"><span class="crm-status-dot crm-status-dot--' + stage + '"></span>' + (STATUS_LABELS[stage] || stage) + '</span>';
    var pr = getPriority(l.lead_score);
    var bk = l.lead_score_breakdown;
    var bkTitle = bk
      ? 'Prioridad ' + (l.lead_score ?? 0) + '/100 — etapa:' + (bk.etapa || 0) + ' contacto:' + (bk.contacto || 0) + ' interés:' + (bk.interes || 0) + ' propiedad:' + (bk.propiedad || 0) + ' origen:' + (bk.origen || 0)
      : 'Prioridad ' + (l.lead_score ?? 0) + '/100';
    var pb = '<span class="crm-priority crm-priority--' + pr + '" title="' + esc(bkTitle) + '">' + getPriorityLabel(pr) + '</span>';
var propCell;
    if (l.props && l.props.length) {
      var p = l.props[0];
      var thumb = p.image
        ? '<img class="crm-prop-thumb" src="' + esc(p.image) + '" alt="" loading="lazy">'
        : '<span class="crm-prop-thumb crm-prop-thumb--empty"><i class="fas fa-house-chimney"></i></span>';
      var code = p.property_code || ('PROP-' + String(p.property_id).slice(0, 6)).toUpperCase();
      propCell = '<div class="crm-prop-row">' + thumb + '<div class="crm-prop-info"><span class="crm-prop-code crm-prop-code--sm" title="' + esc(p.property_title || 'Propiedad') + '">' + esc(code) + '</span><span class="crm-prop-name">' + esc(p.property_title || 'Propiedad') + '</span></div></div>';
    } else {
      propCell = '<span class="crm-prop-name crm-muted">Sin propiedad</span>';
    }
    var agentCell = l.agent_name
      ? '<div class="crm-agent-row"><span class="crm-agent-avatar">' + getInitials(l.agent_name) + '</span><span>' + esc(l.agent_name) + '</span></div>'
      : '<span class="crm-muted">&#8212;</span>';
    var actDot = hasRecentActivity(l.last_contacted_at) ? '<span class="crm-activity-dot"></span> ' : '';
    var actTxt = l.last_contacted_at ? fmtDate(l.last_contacted_at) : '&#8212;';
    var rec = _nextActions[l.id];
    var nextTxt;
    if (rec && rec.kind === 'task') {
      var taskDate = rec.due ? fmtDate(rec.due) : null;
      var overdueTask = rec.due && isFollowupDue(rec.due);
      var soonTask = rec.due && !overdueTask && new Date(rec.due).getTime() <= Date.now() + 86400000;
      nextTxt = '<span class="crm-next-action' +
        (overdueTask ? ' crm-next-action--overdue' : (soonTask ? ' crm-next-action--due' : '')) +
        '" title="' + esc(rec.label) + '">' + (taskDate || 'Tarea') + '</span>';
    } else if (l.next_followup_at) {
      nextTxt = '<span class="crm-next-action' + (isFollowupDue(l.next_followup_at) ? ' crm-next-action--due' : '') + '" title="' + (rec ? esc(rec.label) : 'Próx. acción programada') + '">' + fmtDate(l.next_followup_at) + '</span>';
    } else if (rec && rec.kind === 'recommend') {
      nextTxt = '<span class="crm-next-action crm-next-action--recommend" title="' + esc(rec.label) + '">Recomendar la próxima tarea</span>';
    } else if (rec && rec.kind === 'assign') {
      nextTxt = '<span class="crm-next-action crm-next-action--assign" title="Asignar una tarea pendiente a este lead">Asignar próxima tarea</span>';
    } else {
      nextTxt = '<span class="crm-muted">&#8212;</span>';
    }
    var createdTxt = l.created_at ? fmtDate(l.created_at) : '&#8212;';
    var tipoChip = l.tipo_cliente ? '<span class="crm-tipo-chip crm-tipo-chip--' + esc(l.tipo_cliente) + '">' + esc(TIPO_CLIENTE_LABELS[l.tipo_cliente] || l.tipo_cliente) + '</span>' : '';
    rows +=
      '<tr class="crm-row" data-id="' + l.id + '">' +
        /* P1-7: checkbox de selección (acciones en lote). En la papelera no
           hay selección: un lead eliminado no se reasigna ni se exporta. */
        (_showTrash ? '' : '<td class="crm-td-check"><input type="checkbox" class="crm-row-check" data-id="' + l.id + '"' + (_batchSel.has(l.id) ? ' checked' : '') + ' aria-label="Seleccionar lead"></td>') +
        '<td><div class="crm-client-row"><span class="crm-client-avatar" style="background:' + avColor + '">' + inits + '</span><div><strong>' + esc(l.full_name) + nuevoTag + '</strong>' + tipoChip + '<div class="crm-meta">' + esc(l.email || '') + (l.phone ? ' &middot; ' + esc(l.phone) : '') + '</div></div></div></td>' +
        '<td>' + propCell + '</td>' +
        '<td>' + agentCell + '</td>' +
        '<td>' + sb + '</td>' +
        '<td>' + pb + '</td>' +
        '<td>' + actDot + (actTxt) + '</td>' +
        '<td>' + nextTxt + '</td>' +
        '<td>' + createdTxt + '</td>' +
        '<td class="crm-td-actions">' +
          '<button class="btn-action" data-action="editLead" data-id="' + l.id + '" title="Editar"><i class="fas fa-pen"></i></button>' +
          (_showTrash
            ? '<button class="btn-action" data-action="restoreLead" data-id="' + l.id + '" title="Restaurar"><i class="fas fa-rotate-left"></i></button>'
            : '<button class="btn-action danger" data-action="deleteLead" data-id="' + l.id + '" title="Eliminar"><i class="fas fa-trash"></i></button>') +
        '</td>' +
      '</tr>';
  }
  var sortArrow = function (k) {
    return _sortKey === k ? '<span class="crm-sort-ind">' + (_sortDir === 'asc' ? '\u25B2' : '\u25BC') + '</span>' : '';
  };
  c.innerHTML =
    '<div class="crm-table-wrap luxury-table-wrap"><table class="luxury-table crm-table">' +
      '<thead><tr>' +
        /* P1-7: "seleccionar todos" (sólo la página visible). */
        (_showTrash ? '' : '<th class="crm-td-check"><input type="checkbox" data-crm-batch-all aria-label="Seleccionar todos los leads de esta página"></th>') +
        '<th class="crm-th-sort" data-sort="cliente">Cliente' + sortArrow('cliente') + '</th>' +
        '<th class="crm-th-sort" data-sort="propiedad">Propiedad' + sortArrow('propiedad') + '</th>' +
        '<th>Agente</th>' +
        '<th class="crm-th-sort" data-sort="estado">Estado' + sortArrow('estado') + '</th>' +
        '<th class="crm-th-sort" data-sort="prioridad">Prioridad' + sortArrow('prioridad') + '</th>' +
        '<th class="crm-th-sort" data-sort="actividad">Actividad' + sortArrow('actividad') + '</th>' +
        '<th class="crm-th-sort" data-sort="prox">Prox. Accion' + sortArrow('prox') + '</th>' +
        '<th class="crm-th-sort" data-sort="created">Creado' + sortArrow('created') + '</th><th></th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>' + buildPagination();
  bindListHandlers(c);
}

function buildPagination() {
  var h = '<div class="crm-pagination">';
  if (_page > 1) h += '<button class="btn-action btn-action-labeled" data-page="' + (_page - 1) + '"><i class="fas fa-chevron-left"></i> Anterior</button>';
  h += '<span class="crm-pag-info">Pagina ' + _page + ' de ' + _totalPages + ' (' + _totalRows + ')</span>';
  if (_page < _totalPages) h += '<button class="btn-action btn-action-labeled" data-page="' + (_page + 1) + '">Siguiente <i class="fas fa-chevron-right"></i></button>';
  return h + '</div>';
}

function bindListHandlers(c) {
  if (_selectedLeadId) {
    var sel = c.querySelector('.crm-row[data-id="' + _selectedLeadId + '"]');
    if (sel) sel.classList.add('crm-row--selected');
  }
  c.querySelectorAll('.crm-row').forEach(function (r) {
    r.addEventListener('click', function () {
      c.querySelectorAll('.crm-row--selected').forEach(function (x) { x.classList.remove('crm-row--selected'); });
      r.classList.add('crm-row--selected');
      /* Pedido del dueño (03/12/2026): el form del lead se abre SOLO con el
         botón "Editar", NO con el click en la fila (antes se abría por
         accidente al tocar cualquier parte de la fila). La fila solo se
         marca como seleccionada. */
    });
  });
  c.querySelectorAll('[data-action="viewLead"],[data-action="editLead"],[data-action="deleteLead"],[data-action="restoreLead"]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      var id = this.dataset.id;
      if (this.dataset.action === 'deleteLead') deleteLead(id);
      else if (this.dataset.action === 'restoreLead') { restoreLead(id); return; }
      else openDetailPanel(id);
    });
  });
  c.querySelectorAll('[data-page]').forEach(function (b) {
    b.addEventListener('click', function (e) { e.stopPropagation(); _page = parseInt(this.dataset.page, 10) || 1; loadLeads(); });
  });
  c.querySelectorAll('th[data-sort]').forEach(function (th) {
    th.addEventListener('click', function () {
      var k = this.dataset.sort;
      if (_sortKey === k) _sortDir = _sortDir === 'asc' ? 'desc' : 'asc';
      else { _sortKey = k; _sortDir = DEFAULT_SORT_DIR[k] || 'asc'; }
      _page = 1;
      loadLeads();
    });
  });
  /* P1-7: checkboxes de selección por fila + "seleccionar todos" de la
     página. El checkbox frena la propagación para que al tildarlo no se
     abra la ficha del lead (la fila es clicable). */
  c.querySelectorAll('.crm-row-check').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      batchSelToggle(this.dataset.id, this.checked);
    });
    b.addEventListener('change', batchSyncSelectAll);
  });
  var allBox = c.querySelector('[data-crm-batch-all]');
  if (allBox) {
    allBox.addEventListener('click', function (e) {
      e.stopPropagation();
      var on = this.checked;
      c.querySelectorAll('.crm-row-check').forEach(function (b) {
        b.checked = on;
        if (on) _batchSel.add(b.dataset.id); else _batchSel.delete(b.dataset.id);
      });
      renderBatchBar();
    });
  }
  batchSyncSelectAll();
}

/* ============================================================
   ACCIONES EN LOTE (P1-7 — 2026-11-27).
   Diagnóstico: en 124 leads vivos, cualquier tarea masiva ("reasignar los
   leads de Mercado Libre", "colgar los que no contestan", "exportar la
   cartera") obligaba a abrir lead por lead. Con ~2 minutos por lead, en la
   práctica no se hacía.

   Lo que hay: 4 acciones sobre la selección (reasignar agente, cambiar
   etapa, colgar en espera, exportar CSV).

   Reglas duras:
   · Las escrituras se hacen de a UNA fila (`batchEach`), no con un
     `.in('id', ...)` masivo: la policy `leads_update` evalúa el WITH CHECK
     por fila y un solo fallo (p.ej. un broker reasignando un lead que no
     es suyo) abortaría TODO el lote. Con el loop, cada lead se reporta
     por separado y el resto del lote sigue.
   · Los errores se INFORMAN: nunca se traga un fallo en silencio.
   · La traza va al timeline de cada lead (actividad 'status_change'), que
     es lo que el agente ve cuando abre la ficha.
   · La exportación no deja datos sueltos: el CSV va con BOM (Excel abre
     bien los acentos) y neutraliza la inyección de fórmulas.
   ============================================================ */

var BATCH_CHUNK = 5; /* requests en paralelo por tanda */

/* Corre `fn` sobre cada id, en tandas, y cuenta éxitos/fallos SIN que un
   fallo Aborte el lote. */
async function batchEach(ids, fn) {
  var ok = 0, fail = 0, errores = [];
  for (var i = 0; i < ids.length; i += BATCH_CHUNK) {
    var chunk = ids.slice(i, i + BATCH_CHUNK);
    var rs = await Promise.all(chunk.map(function (id) {
      return Promise.resolve().then(function () { return fn(id); })
        .then(function () { return { ok: true }; })
        .catch(function (e) { return { ok: false, msg: (e && e.message) || String(e) }; });
    }));
    rs.forEach(function (r) {
      if (r.ok) ok++;
      else { fail++; if (errores.length < 3) errores.push(r.msg); }
    });
  }
  return { ok: ok, fail: fail, errores: errores };
}

function batchSelectedIds() { return Array.from(_batchSel); }

/* La barra: sólo aparece con ≥1 seleccionado y desaparece en la papelera
   (un lead eliminado no se reasigna ni se exporta). */
function renderBatchBar() {
  var bar = $id('crmBatchBar');
  if (!bar) return;
  if (_showTrash) { _batchSel.clear(); bar.style.display = 'none'; bar.innerHTML = ''; return; }
  var n = _batchSel.size;
  if (!n) { bar.style.display = 'none'; bar.innerHTML = ''; return; }
  bar.style.display = '';
  var agentOpts = '<option value="">Reasignar agente…</option><option value="__none">— Sin agente —</option>' +
    _agents.map(function (a) { return '<option value="' + a.id + '">' + esc(a.full_name) + '</option>'; }).join('');
  var stageOpts = '<option value="">Cambiar etapa…</option>' +
    LEAD_STATUSES.map(function (s) { return '<option value="' + s + '">' + (STATUS_LABELS[s] || s) + '</option>'; }).join('');
  bar.innerHTML =
    '<div class="crm-batch-inner">' +
      '<span class="crm-batch-count"><i class="fas fa-check-square"></i> <strong>' + n + '</strong> seleccionado' + (n === 1 ? '' : 's') + '</span>' +
      '<select id="crmBatchAgent" class="crm-field-input crm-field-input--select" title="Reasignar el agente de los leads seleccionados">' + agentOpts + '</select>' +
      '<select id="crmBatchStage" class="crm-field-input crm-field-input--select" title="Cambiar la etapa de los leads seleccionados">' + stageOpts + '</select>' +
      '<span class="crm-batch-group"><span class="crm-batch-group-label">En espera</span>' +
        [1, 3, 7].map(function (d) {
          return '<button type="button" class="crm-batch-btn" data-crm-batch-espera="' + d + '" title="Colgar ' + n + ' lead(s) durante ' + d + ' día(s)">' + (d === 7 ? '1 sem' : d + 'd') + '</button>';
        }).join('') +
      '</span>' +
      '<button type="button" class="crm-batch-btn" data-crm-batch-csv title="Descargar los leads seleccionados en CSV"><i class="fas fa-file-csv"></i> CSV</button>' +
      '<button type="button" class="crm-batch-btn crm-batch-btn--ghost" data-crm-batch-clear title="Quitar la selección"><i class="fas fa-xmark"></i></button>' +
    '</div>';

  var agSel = $id('crmBatchAgent');
  if (agSel) agSel.addEventListener('change', async function () {
    var val = this.value;
    if (!val) return;
    this.value = '';
    await batchSetAgent(val);
  });
  var stSel = $id('crmBatchStage');
  if (stSel) stSel.addEventListener('change', async function () {
    var val = this.value;
    if (!val) return;
    this.value = '';
    await batchSetStage(val);
  });
  bar.querySelectorAll('[data-crm-batch-espera]').forEach(function (b) {
    b.addEventListener('click', async function () {
      await batchToEspera(parseInt(this.getAttribute('data-crm-batch-espera'), 10) || 7);
    });
  });
  var csvBtn = bar.querySelector('[data-crm-batch-csv]');
  if (csvBtn) csvBtn.addEventListener('click', function () { batchExportCsv(); });
  var clrBtn = bar.querySelector('[data-crm-batch-clear]');
  if (clrBtn) clrBtn.addEventListener('click', function () { batchSelClear(); });
}

function batchSelToggle(id, on) {
  if (!id) return;
  if (on) _batchSel.add(id); else _batchSel.delete(id);
  renderBatchBar();
}

function batchSelClear() {
  _batchSel.clear();
  var c = $id('crmLeadList');
  if (c) {
    c.querySelectorAll('.crm-row-check').forEach(function (b) { b.checked = false; });
    var all = c.querySelector('[data-crm-batch-all]');
    if (all) { all.checked = false; all.indeterminate = false; }
  }
  renderBatchBar();
}

/* El checkbox de "todos" queda en estado indeterminado si sólo se ticked
   una parte de la página. */
function batchSyncSelectAll() {
  var c = $id('crmLeadList');
  if (!c) return;
  var all = c.querySelector('[data-crm-batch-all]');
  if (!all) return;
  var boxes = Array.from(c.querySelectorAll('.crm-row-check'));
  var sel = boxes.filter(function (b) { return b.checked; }).length;
  all.checked = boxes.length > 0 && sel === boxes.length;
  all.indeterminate = sel > 0 && sel < boxes.length;
}

/* Reporte único de un lote: N actualizados / M con error. */
function batchReport(titulo, res) {
  if (!res.fail) { toast(titulo + ': ' + res.ok + ' lead(s) actualizados.', 'success'); return; }
  var msg = titulo + ': ' + res.ok + ' actualizados, ' + res.fail + ' sin permiso o con error.';
  if (res.errores.length) msg += ' (' + res.errores[0] + ')';
  toast(msg, 'error');
}

/* --- Acción 1: reasignar agente --- */
async function batchSetAgent(agentId) {
  var ids = batchSelectedIds();
  if (!ids.length) return;
  var nuevo = agentId === '__none' ? null : agentId;
  var found = _agents.filter(function (a) { return a.id === agentId; })[0];
  var nombre = agentId === '__none' ? 'Sin agente' : ((found && found.full_name) || 'otro agente');
  var res = await batchEach(ids, async function (id) {
    var r = await db().from('leads').update({ assigned_to: nuevo }).eq('id', id);
    if (r.error) throw new Error(r.error.message);
    try {
      await db().from('lead_activities').insert([{
        lead_id: id, activity_type: 'status_change',
        title: 'Reasignado: ' + nombre
      }]);
    } catch (e) { /* la traza es best-effort: el lead ya quedó reasignado */ }
  });
  batchReport('Reasignación', res);
  if (res.ok) { batchSelClear(); await loadLeads(); }
}

/* --- Acción 2: cambiar etapa (en lote) --- */
async function batchSetStage(stage) {
  var ids = batchSelectedIds();
  if (!ids.length) return;
  stage = normalizeStage(stage);
  /* La razón de pérdida es OBLIGATORIA (mismo criterio que el panel
     lateral): se pide una vez y se aplica a todo el lote. */
  var lost = null;
  if (stage === 'cerrado_perdido') {
    lost = await showLostReasonModal();
    if (!lost) return; /* canceló */
  }
  /* Los leads que hoy están en "cerrado_perdido" y salen de ahí pierden
     su razón (igual que el guardado del panel lateral). */
  var prev = await db().from('leads').select('id, stage').in('id', ids);
  var stageById = {};
  (prev.data || []).forEach(function (l) { stageById[l.id] = normalizeStage(l.stage || 'nuevo'); });
  var res = await batchEach(ids, async function (id) {
    var patch = { stage: stage };
    if (stage === 'cerrado_perdido') patch.lost_reason = lost.reason;
    else if (stageById[id] === 'cerrado_perdido') patch.lost_reason = null;
    var r = await db().from('leads').update(patch).eq('id', id);
    if (r.error) throw new Error(r.error.message);
    try {
      await db().from('lead_activities').insert([{
        lead_id: id, activity_type: 'status_change',
        title: 'Cambio de estado: ' + (STATUS_LABELS[stageById[id]] || stageById[id] || 'nuevo') + ' -> ' + (STATUS_LABELS[stage] || stage),
        description: (stage === 'cerrado_perdido' && lost)
          ? ('Motivo: ' + (lost.label || lost.reason) + (lost.detail ? ' — ' + lost.detail : ''))
          : null
      }]);
    } catch (e) { /* la traza es best-effort */ }
  });
  batchReport('Cambio de etapa', res);
  if (res.ok) { batchSelClear(); await loadLeads(); }
}

/* --- Acción 3: colgar en espera (usa la RPC que suspende las tareas) --- */
async function batchToEspera(dias) {
  var ids = batchSelectedIds();
  if (!ids.length) return;
  var hasta = new Date(Date.now() + dias * 86400000).toISOString();
  var res = await batchEach(ids, async function (id) {
    var r = await db().rpc('lead_pasar_a_espera', { p_lead_id: id, p_hasta: hasta });
    if (r.error) throw new Error(r.error.message);
    var d = r.data || {};
    if (d.error) throw new Error(d.error);
  });
  batchReport('Puesta en espera', res);
  if (res.ok) { batchSelClear(); await loadLeads(); }
}

/* --- Acción 4: exportar a CSV --- */
function csvSafe(v) {
  var s = (v === null || v === undefined) ? '' : String(v);
  /* Neutraliza la inyección de fórmulas (=, +, -, @): Excel las ejecuta. */
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

async function batchExportCsv() {
  var ids = batchSelectedIds();
  if (!ids.length) return;
  var r = await db().from('leads').select('id, full_name, email, phone, stage, source, assigned_to, lead_score, created_at, next_followup_at').in('id', ids);
  if (r.error) { toast('No se pudo exportar: ' + r.error.message, 'error'); return; }
  var rows = r.data || [];
  var agentName = function (id) {
    var a = _agents.filter(function (x) { return x.id === id; })[0];
    return (a && a.full_name) || 'Sin agente';
  };
  var head = ['Nombre', 'Email', 'Teléfono', 'Etapa', 'Origen', 'Agente', 'Prioridad', 'Alta', 'Próximo seguimiento', 'ID'];
  var lines = [head.map(csvSafe).join(',')];
  rows.forEach(function (l) {
    lines.push([
      l.full_name, l.email, l.phone,
      STATUS_LABELS[normalizeStage(l.stage || 'nuevo')] || l.stage,
      (ORIGIN_LABELS[l.source] || l.source || ''),
      agentName(l.assigned_to),
      (l.lead_score === null || l.lead_score === undefined) ? '' : l.lead_score,
      l.created_at ? fmtDate(l.created_at) : '',
      l.next_followup_at ? fmtDateTime(l.next_followup_at) : '',
      l.id
    ].map(csvSafe).join(','));
  });
  /* BOM: sin él, Excel abre los acentos como caracteres rotos. */
  var csv = '\ufeff' + lines.join('\r\n');
  try {
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'leads-bienhaus-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast(rows.length + ' lead(s) exportados.', 'success');
  } catch (e) {
    toast('No se pudo generar el CSV: ' + e.message, 'error');
  }
}


function getLeadTasks(id) {
  return db().from('lead_tasks').select('id, lead_id, title, description, priority, status, due_at, completed_at, type, contact_type, assigned_to, completed_note, remind_before_minutes').eq('lead_id', id).order('created_at', { ascending: false }).limit(50)
    .then(function (r) { return r.data || []; }).catch(function () { return []; });
}

function getLeadVisits(id) {
  return db().from('visits').select('id, visit_date, status, client_name, client_phone, client_email, property_id, notes, agent_id').eq('lead_id', id).order('visit_date', { ascending: false }).limit(20)
    .then(function (r) { return r.data || []; }).catch(function () { return []; });
}

/* -- Contacto rápido y plantillas WhatsApp -- */
/* Precio en el mismo criterio que el resto del CRM: price_usd es la fuente
   de verdad y price_currency define el signo (trigger sync_property_price_fields).
   El precio viejo en `price` queda como fallback para filas históricas. */
function propPriceText(p) {
  if (!p) return '';
  var n = Number(p.price_usd || p.price || 0);
  if (!n) return '';
  return (p.price_currency === 'ARS' ? '$ ' : 'US$ ') + n.toLocaleString('es-AR');
}
var WA_TEMPLATES = [
  { id: 'primer_contacto', label: 'Primer contacto', text: function (c) { return 'Hola ' + (c.nombre || '') + ', te escribo de Bienenhaus Propiedades' + (c.prop ? ' por ' + c.prop : '') + (c.precio ? ' (' + c.precio + ')' : '') + '. ¿Te gustaría que te cuente más o coordinamos una visita?' + (c.link ? '\nFicha: ' + c.link : ''); } },
  { id: 'saludo', label: 'Saludo inicial', text: function (c) { return 'Hola ' + c.nombre + ', te escribo de Bienenhaus Propiedades' + (c.prop ? ' sobre tu consulta por ' + c.prop : ' por tu consulta') + '. ¿Tenés unos minutos para hablar?' + (c.link ? '\nTe comparto la ficha: ' + c.link : ''); } },
  { id: 'seguimiento', label: 'Seguimiento', text: function (c) { return 'Hola ' + c.nombre + ', retomo tu consulta' + (c.prop ? ' por ' + c.prop : '') + '. ¿Sigue vigente tu búsqueda? Cualquier duda estoy a disposición.'; } },
  { id: 'visita_propuesta', label: 'Proponer visita', text: function (c) { return 'Hola ' + c.nombre + ', ¿te viene bien venir a ver la propiedad' + (c.prop ? ' ' + c.prop : '') + ' esta semana? Tengo disponibilidad y te coordinamos la visita.'; } },
  { id: 'post_visita', label: 'Post-visita', text: function (c) { return 'Hola ' + c.nombre + ', gracias por la visita de hoy. Quedo atento a cualquier duda o si querés avanzar con una propuesta.'; } },
  { id: 'compartir_ficha', label: 'Compartir ficha', text: function (c) { return 'Hola ' + c.nombre + ', te comparto la ficha de la propiedad' + (c.prop ? ' ' + c.prop : '') + ':' + (c.link ? '\n' + c.link : ''); } }
];
/* Capa B / mejora 4: la plantilla que se ofrece por default es la de la
   etapa actual del lead (la misma lógica del embudo de LEAD_STATUSES). Es
   sólo una sugerencia: el agente puede elegir cualquier otra. Si la etapa es
   terminal no se sugiere nada — no se va a escribir a quien ya cerró. */
var STAGE_TEMPLATE = {
  nuevo: 'primer_contacto',
  contactado: 'seguimiento',
  calificado: 'compartir_ficha',
  visita_agendada: 'visita_propuesta',
  visita_realizada: 'post_visita',
  negociacion: 'seguimiento',
  cerrado_ganado: '',
  cerrado_perdido: ''
};

// Normalización AR: soporta 00/54/0/9 y el 15 de celulares; tel: sin el 9 (fijos).
var AR_MOBILE_AREAS = { '11': 1, '221': 1, '341': 1, '351': 1 };
function normalizeArPhone(phone) {
  var d = String(phone || '').replace(/\D/g, '');
  if (!d) return null;
  if (d.indexOf('00') === 0) d = d.slice(2);
  if (d.indexOf('549') === 0) d = d.slice(3);
  else if (d.indexOf('54') === 0) d = d.slice(2);
  if (d.indexOf('0') === 0) d = d.slice(1);
  if (d.indexOf('9') === 0 && d.length <= 12) d = d.slice(1);
  var area3 = d.slice(0, 3), area2 = d.slice(0, 2);
  if (AR_MOBILE_AREAS[area3] || AR_MOBILE_AREAS[area2]) {
    var area = AR_MOBILE_AREAS[area3] ? area3 : area2;
    var rest = d.slice(area.length);
    if (rest.indexOf('15') === 0) rest = rest.slice(2); // marcador móvil doméstico, no internacional
    d = area + rest;
  } else if (d.indexOf('15') === 0) {
    d = d.slice(2);
  }
  if (d.length < 8 || d.length > 12) return null;
  return d;
}
function waNumber(phone) {
  var d = normalizeArPhone(phone);
  return d ? '549' + d : null;
}
function telNumber(phone) {
  var d = normalizeArPhone(phone);
  return d ? '54' + d : null;
}

function contactSectionHtml(lead, firstProp, props) {
  var propTitle = firstProp && firstProp.property_title;
  var propLink = firstProp && firstProp.property_code
    ? 'https://bienenhaus.com.ar/fichas/' + encodeURIComponent(firstProp.property_code) + '.html'
    : null;
  var wa = waNumber(lead.whatsapp) || waNumber(lead.phone);
  var tel = telNumber(lead.phone);
  var hasProps = props && props.length > 0;
  var sugTpl = STAGE_TEMPLATE[normalizeStage(lead.stage || 'nuevo')] || '';
  var opts = '<option value="">Plantilla de WhatsApp...</option>' + WA_TEMPLATES.map(function (t) {
    return '<option value="' + t.id + '"' + (t.id === sugTpl ? ' selected' : '') + '>' + t.label + (t.id === sugTpl ? ' (según etapa)' : '') + '</option>';
  }).join('');
  var row = '<div class="crm-contact-row">';
  row += wa
    ? '<a class="crm-contact-btn crm-contact-btn--wa" href="https://wa.me/' + wa + '" target="_blank" rel="noopener"><i class="fab fa-whatsapp"></i> WhatsApp</a>'
    : '<span class="crm-contact-btn is-disabled" title="Sin número de WhatsApp"><i class="fab fa-whatsapp"></i> WhatsApp</span>';
  row += tel
    ? '<a class="crm-contact-btn" href="tel:+' + tel + '"><i class="fas fa-phone"></i> Llamar</a>'
    : '<span class="crm-contact-btn is-disabled" title="Sin teléfono"><i class="fas fa-phone"></i> Llamar</span>';
  row += lead.email
    ? '<a class="crm-contact-btn" href="mailto:' + esc(lead.email) + '"><i class="fas fa-envelope"></i> Email</a>'
    : '<span class="crm-contact-btn is-disabled" title="Sin email"><i class="fas fa-envelope"></i> Email</span>';
  row += hasProps
    ? '<button class="crm-contact-btn" id="crmSurveyBtn" type="button" title="Enviar encuesta de visita por WhatsApp"><i class="fas fa-clipboard-list"></i> Encuesta</button>'
    : '<span class="crm-contact-btn is-disabled" title="Vinculá una propiedad para enviar la encuesta"><i class="fas fa-clipboard-list"></i> Encuesta</span>';
  /* Solicitud de tasación (modelo "PIDE, no HACE", 2026-11-02): los leads
     source='tasacion' esperan que un agente realice el análisis. El botón
     abre el tasacionero en una tab con los datos precargados del lead. */
  if (lead.source === 'tasacion') {
    row += '<button class="crm-contact-btn" id="crmTasacionBtn" type="button" title="Abrir el tasacionero con los datos precargados de este lead"><i class="fas fa-file-signature"></i> Iniciar tasación</button>';
  }
  /* Idea 2 (28/12/2026): enlace inverso — el lead ya tiene su persona madre
     (la siembra el trigger al nacer); este botón abre su ficha unificada. */
  if (lead.persona_id) {
    row += '<button class="crm-contact-btn" id="crmPersonaBtn" type="button" title="Abrir la ficha unificada de esta persona (Idea 2)"><i class="fas fa-id-card"></i> Ver persona</button>';
  }
  if (!lead.assigned_to) {
    row += '<button class="crm-contact-btn crm-contact-btn--assign" id="crmAssignMe" type="button" title="Asignarme este lead"><i class="fas fa-user-check"></i> Asignarme</button>';
  } else if ((window.currentProfile || window._bhCurrentProfile || {}).role === 'super_admin') {
    /* Capa B / mejora 5: traspaso con contexto. La reasignación simple ya
       estaba en el select del panel y en las acciones en lote; acá se agrega
       el pase con nota y con las tareas abiertas del lead. Sólo super_admin:
       la policy leads_update (with_check) NO deja a un agente cambiar
       assigned_to a otro (RLS lo rechaza en silencio). */
    row += '<button class="crm-contact-btn" id="crmHandoffBtn" type="button" title="Pasar este lead a otro agente, con nota y tareas abiertas"><i class="fas fa-right-left"></i> Pasar a otro agente</button>';
  }
  row += '</div>';
  row += '<div class="crm-template-row"><select class="crm-field-input crm-field-input--select" id="crmMsgTemplate" title="Plantilla sugerida según la etapa; podés elegir otra">' + opts + '</select>' +
    '<button class="btn-action' + (wa ? '' : ' is-disabled') + '" id="crmTemplateUse" title="Abrir WhatsApp con la plantilla"' + (wa ? '' : ' disabled') + '><i class="fas fa-paper-plane"></i></button></div>';
  return '<div class="crm-side-section"><h4 class="crm-side-section-title">Contacto</h4>' + row + '</div>';
}

function bindContactActions(panel, lead, firstProp, props, visits) {
  bindSiguientesAcciones(panel, lead);
  var handoffBtn = panel.querySelector('#crmHandoffBtn');
  if (handoffBtn && !handoffBtn.dataset.handoffBound) {
    handoffBtn.dataset.handoffBound = '1';
    handoffBtn.addEventListener('click', function () { openHandoff(lead); });
  }
  var propTitle = firstProp && firstProp.property_title;
  var propPrecio = propPriceText(firstProp);
  /* WhatsApp deja rastro (2026-11-26): el botón wa.me era el único canal sin
     registro en el timeline (la plantilla, la campaña y la encuesta sí
     registraban) → el CRM no sabía que hubo contacto real. El log es
     fire-and-forget: el chat se abre igual aunque falle el insert. */
  var waAnchor = panel.querySelector('.crm-contact-btn--wa');
  if (waAnchor && !waAnchor.dataset.waLogged) {
    waAnchor.dataset.waLogged = '1';
    waAnchor.addEventListener('click', function () {
      try {
        db().from('lead_activities').insert([{
          lead_id: lead.id,
          activity_type: 'note',
          title: 'WhatsApp abierto desde la ficha',
          description: 'Contacto por WhatsApp' + (propTitle ? ' · ' + propTitle : '') + '.'
        }]).then(function () { }, function () { /* el envío ya salió */ });
      } catch (e) { /* el envío ya salió */ }
    });
  }
  var propLink = firstProp && firstProp.property_code
    ? 'https://bienenhaus.com.ar/fichas/' + encodeURIComponent(firstProp.property_code) + '.html'
    : null;
  var useBtn = panel.querySelector('#crmTemplateUse');
  var sel = panel.querySelector('#crmMsgTemplate');
  if (useBtn && sel) {
    useBtn.addEventListener('click', function () {
      var tpl = WA_TEMPLATES.filter(function (t) { return t.id === sel.value; })[0];
      if (!tpl) { toast('Elegí una plantilla.', 'error'); return; }
      var wa = waNumber(lead.whatsapp) || waNumber(lead.phone);
      if (!wa) return;
      var text = tpl.text({ nombre: (lead.full_name || '').split(' ')[0], prop: propTitle, precio: propPrecio, link: propLink });
      var url = 'https://wa.me/' + wa + '?text=' + encodeURIComponent(text);
      /* Anti popup-blocker (28/11/2026): la apertura va ANTES de cualquier
         await, igual que en sendSurveyForProperty. Abrimos una pestaña en
         blanco dentro de la user activation y recién la navegamos al chat. */
      var popup = null;
      try { popup = window.open('about:blank', '_blank'); } catch (_) { popup = null; }
      if (popup) {
        try { popup.location.replace(url); } catch (_) { window.open(url, '_blank', 'noopener'); }
      } else {
        window.open(url, '_blank', 'noopener');
      }
      /* La traza y el contacto son fire-and-forget: el chat ya se abrió. */
      try {
        db().from('lead_activities').insert([{
          lead_id: lead.id,
          activity_type: 'note',
          title: 'WhatsApp enviado (plantilla: ' + tpl.label + ')',
          description: text
        }]).then(function () { }, function () { });
      } catch (e) { /* el envío no se bloquea por el log */ }
      if (tpl.id === 'primer_contacto') {
        /* C6 (auditoría CRM 19/12/2026): el catch silencioso dejaba al lead
           "sin contacto" SIN rastro si el marcado fallaba. OJO: la llamada va
           en UNA sola línea — el guard de tests/cierre-de-dia.spec.js exige la
           cadena `).catch` encadenada (contrato anti popup-blocker / traza
           fire-and-forget). */
        markLeadContacted(lead.id, lead.stage === 'nuevo' ? { stage: 'contactado' } : null).catch(function (e) { console.warn('[crm] markLeadContacted (primer_contacto):', e && e.message); });
      }
    });
  }
  var assignBtn = panel.querySelector('#crmAssignMe');
  if (assignBtn) {
    assignBtn.addEventListener('click', async function () {
      assignBtn.disabled = true;
      try {
        var auth = await db().auth.getUser();
        var uid = auth && auth.data && auth.data.user && auth.data.user.id;
        if (!uid) throw new Error('Sin sesión activa');
        var agentRes = await db().from('agents').select('id, full_name').eq('profile_id', uid).eq('status', 'activo').is('deleted_at', null).maybeSingle();
        if (!agentRes.data) throw new Error('Tu usuario no está vinculado a un agente activo');
        var upd = await db().from('leads').update({ assigned_to: agentRes.data.id }).eq('id', lead.id).is('assigned_to', null);
        if (upd.error) throw new Error(upd.error.message);
        await db().from('lead_activities').insert([{
          lead_id: lead.id,
          activity_type: 'note',
          title: 'Lead asignado a ' + agentRes.data.full_name,
          description: 'Autoasignado desde el panel.'
        }]);
        lead.assigned_to = agentRes.data.id;
        assignBtn.innerHTML = '<i class="fas fa-check"></i> ' + esc(agentRes.data.full_name); /* C3: esc SIEMPRE (auditoría 19/12) */
        assignBtn.disabled = true;
        toast('Lead asignado a ' + agentRes.data.full_name + '.', 'success');
        await loadLeads();
      } catch (e) {
        assignBtn.disabled = false;
        toast('No se pudo asignar: ' + e.message, 'error');
      }
    });
  }
  /* Encuesta de visita (HOJA DE VISITA): desde Contacto, con 1 propiedad enviá directo;
     con varias muestra un modal selector para elegir cuál enviar sin quitar propiedades.
     16/12/2026: el botón RESUELVE el paso que faltaba. Antes, si la visita no
     estaba cerrada, tiraba un toast de error y NO ofrecía ninguna acción (el
     "Fui" vive en la pestaña "Seguimiento") → callejón sin salida: el agente
     tenía que mandar la encuesta a mano. Ahora, si hay una visita abierta de
     esa propiedad, el propio botón ofrece cerrarla (el MISMO camino único de
     cierre, `trasCerrarVisita`) y mandar la encuesta en el mismo clic. */
  var surveyBtn = panel.querySelector('#crmSurveyBtn');
  if (surveyBtn) {
    surveyBtn.addEventListener('click', function () {
      if (!props || !props.length) {
        toast('Este lead no tiene propiedades vinculadas: vinculá la que se visitó antes de enviar la encuesta.', 'error');
        return;
      }
      if (props.length === 1) {
        encuestaDesdeLead(lead, props[0], panel, visits);
      } else {
        showSurveyPropertyPicker(lead, props, panel, visits);
      }
    });
  }
  /* Botón "Iniciar tasación" (leads source='tasacion'): tab nueva con los
     datos del lead precargados en el tasacionero (?lead=<uuid>). Mismo origen:
     la sesión del panel la hereda por localStorage del cliente default. */
  var tasacionBtn = panel.querySelector('#crmTasacionBtn');
  if (tasacionBtn) {
    tasacionBtn.addEventListener('click', function () {
      window.open('/tasacion.html?lead=' + encodeURIComponent(String(lead.id || '')), '_blank', 'noopener');
    });
  }
  var personaBtn = panel.querySelector('#crmPersonaBtn');
  if (personaBtn) {
    personaBtn.addEventListener('click', function () {
      if (window.BH_CRM && window.BH_CRM.openPerson) window.BH_CRM.openPerson(lead.persona_id);
    });
  }
}

/* ============================================================
   HANDOFF ENTRE AGENTES (Capa B / mejora 5, 28/11/2026).
   La reasignación simple ya vivía en el select del panel y en las acciones
   en lote; lo que faltaba era el CONTEXTO: quién pasa el lead, nota para
   quien lo recibe y las tareas abiertas. Sin RPC ni tabla nueva: todo con
   leads / lead_tasks / lead_activities y el mismo panel realtime.
   ============================================================ */
var _handoffOverlay = null;
var HANDOFF_TASK_STATUSES = ['pendiente', 'en_progreso', 'en_espera'];

function cerrarHandoff() {
  if (!_handoffOverlay) return;
  var onKey = _handoffOverlay.__handoffKey;
  if (onKey) document.removeEventListener('keydown', onKey);
  _handoffOverlay.remove();
  _handoffOverlay = null;
}

function openHandoff(lead) {
  cerrarHandoff();
  /* _agents viene de loadAgents(): sólo agentes con status 'activo'. */
  var destinos = _agents.filter(function (a) { return a.id !== lead.assigned_to; });
  if (!destinos.length) { toast('No hay otro agente activo para el traspaso.', 'error'); return; }
  var opts = '<option value="">Elegí el agente…</option>' + destinos.map(function (a) {
    return '<option value="' + esc(a.id) + '">' + esc(a.full_name) + '</option>';
  }).join('');
  var overlay = document.createElement('div');
  overlay.className = 'crm-bandeja-overlay';
  /* z-index 100010 > var(--z-modal) (100000): este diálogo se abre DESDE el
     panel del lead (.crm-side-panel usa --z-modal); con el 10070 heredado de
     la bandeja quedaba DEBAJO del panel y no se veía hasta cerrarlo
     (reporte del dueño 1/12). Mismo patrón modal-sobre-modal de
     admin-propietarios.js (100010). */
  overlay.style.cssText = 'position:fixed;inset:0;z-index:100010;background:rgba(2,3,5,0.7);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;';
  overlay.innerHTML = '<div role="dialog" aria-modal="true" aria-label="Pasar lead a otro agente" style="width:min(520px,100%);background:var(--bg,#05070A);border:1px solid var(--border-subtle);border-radius:16px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.55);">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;">' +
      '<h3 style="margin:0;font-size:16px;color:var(--text-primary);"><i class="fas fa-right-left" style="color:var(--accent);"></i> Pasar a otro agente</h3>' +
      '<button type="button" class="modal-x-close" data-handoff-cancel aria-label="Cerrar" style="background:none;border:none;color:var(--text-dim);font-size:18px;cursor:pointer;"><i class="fas fa-xmark"></i></button>' +
    '</div>' +
    '<p style="margin:0 0 14px;font-size:12px;color:var(--text-dim);">' + esc(lead.full_name || 'Este lead') + ': se mueve el lead y sus tareas abiertas. Queda nota en el historial para que quien recibe no arranque a ciegas.</p>' +
    '<div class="form-field" style="margin-bottom:12px;"><label>Agente de destino</label><select id="handoffAgent" class="crm-field-input crm-field-input--select">' + opts + '</select></div>' +
    '<div class="form-field" style="margin-bottom:16px;"><label>Contexto para quien recibe</label><textarea id="handoffNote" class="crm-field-input" rows="4" placeholder="Ej: hablé con el cliente, quiere verla el sábado. Llamar a las 10."></textarea></div>' +
    '<div style="display:flex;justify-content:flex-end;gap:8px;">' +
      '<button type="button" class="btn-action" data-handoff-cancel>Cancelar</button>' +
      '<button type="button" class="btn-luxury-action" data-handoff-submit><i class="fas fa-right-left"></i> Traspasar</button>' +
    '</div>' +
  '</div>';
  document.body.appendChild(overlay);
  _handoffOverlay = overlay;
  var onKey = function (e) { if (e.key === 'Escape') cerrarHandoff(); };
  overlay.__handoffKey = onKey;
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) cerrarHandoff(); });
  overlay.querySelectorAll('[data-handoff-cancel]').forEach(function (b) { b.addEventListener('click', cerrarHandoff); });
  var submit = overlay.querySelector('[data-handoff-submit]');
  submit.addEventListener('click', async function () {
    var sel = overlay.querySelector('#handoffAgent');
    var note = overlay.querySelector('#handoffNote');
    if (!sel || !sel.value) { toast('Elegí el agente de destino.', 'error'); return; }
    submit.disabled = true;
    try {
      var res = await handoffLead(lead.id, sel.value, note ? note.value.trim() : '');
      cerrarHandoff();
      closeDetailPanel();
      await loadLeads();
      toast('Lead pasado a ' + res.agente + (res.tareas ? ' (' + res.tareas + ' tareas movidas)' : '') + '.' +
        (res.tareasError ? ' Revisá el historial: no se pudieron mover todas las tareas.' : ''), 'success');
    } catch (e) {
      submit.disabled = false;
      toast('No se pudo traspasar: ' + (e && e.message ? e.message : String(e)), 'error');
    }
  });
  var first = overlay.querySelector('#handoffAgent');
  if (first) first.focus();
}

async function handoffLead(leadId, agentId, nota) {
  var destino = _agents.filter(function (a) { return a.id === agentId; })[0];
  if (!destino) throw new Error('Agente de destino no encontrado');
  var lead = _leads.filter(function (l) { return l.id === leadId; })[0];
  if (lead && lead.assigned_to === agentId) throw new Error('El lead ya está con ' + destino.full_name);
  /* El lead PRIMERO: si RLS rechaza el cambio (sólo super_admin puede);
     no se mueve ninguna tarea ni se escribe una nota mentirosa. El .select()
     distingue el error del 0 filas silencioso. */
  var upd = await db().from('leads').update({ assigned_to: agentId }).eq('id', leadId).select('id');
  if (upd && upd.error) throw new Error(upd.error.message);
  if (!upd || !upd.data || !upd.data.length) throw new Error('Sin permiso para traspasar este lead o ya no existe');
  /* Las tareas abiertas siguen al lead para que quien recibe no tenga que
     buscarlas. Un fallo acá NO deshace el traspaso: se reporta en el toast
     y en el historial (best-effort, como la reasignación en lote). */
  var prevRes = await db().from('lead_tasks').select('id').eq('lead_id', leadId).in('status', HANDOFF_TASK_STATUSES);
  if (prevRes && prevRes.error) throw new Error(prevRes.error.message);
  var previas = (prevRes && prevRes.data) || [];
  var movidas = 0;
  var falloTareas = null;
  if (previas.length) {
    var tRes = await db().from('lead_tasks').update({ assigned_to: agentId }).in('id', previas.map(function (t) { return t.id; })).select('id');
    if (tRes && tRes.error) falloTareas = tRes.error.message;
    else movidas = (tRes && tRes.data) ? tRes.data.length : previas.length;
  }
  var quien = (window.currentProfile && window.currentProfile.full_name) || 'un agente';
  var desc = (nota || 'Sin nota de traspaso.') + '\nTareas abiertas pasadas a ' + destino.full_name + ': ' + movidas + '.' +
    (falloTareas ? '\nNo se pudieron mover todas las tareas: ' + falloTareas : '');
  try {
    await db().from('lead_activities').insert([{
      lead_id: leadId,
      activity_type: 'note',
      title: 'Handoff de ' + quien + ' a ' + destino.full_name,
      description: desc
    }]);
  } catch (e) { /* la traza es best-effort: el lead ya quedó traspasado */ }
  return { agente: destino.full_name, tareas: movidas, tareasError: falloTareas };
}

/* Modal selector de propiedad para encuesta cuando el lead tiene varias vinculadas.
   16/12/2026: ya no muestra SÓLO las visitadas — muestra TODAS las vinculadas
   con su estado de visita (completada / abierta / sin visita) para que el
   agente no tenga que adivinar cuál era. El botón de cada una va al MISMO
   flujo (`encuestaDesdeLead`): si la visita está abierta, se cierra y se
   manda la encuesta en el mismo clic. */
function showSurveyPropertyPicker(lead, props, panel, visits) {
  /* Cerrar si ya hay uno abierto */
  var old = document.querySelector('.survey-picker-overlay');
  if (old) old.remove();

  var overlay = document.createElement('div');
  overlay.className = 'survey-picker-overlay';
  var box = document.createElement('div');
  box.className = 'survey-picker-box';
  box.innerHTML =
    '<div class="survey-picker-header">' +
      '<span class="survey-picker-icon"><i class="fas fa-clipboard-list"></i></span>' +
      '<div><h3 class="survey-picker-title">Enviar Encuesta</h3>' +
      '<p class="survey-picker-subtitle">Elegí la propiedad de la visita</p></div>' +
    '</div>' +
    '<div class="survey-picker-body">' +
      props.map(function (p) {
        var completada = (visits || []).some(function (v) { return v.property_id === p.property_id && v.status === 'completada'; });
        var abierta = !!visitaAbiertaDe(visits, p.property_id);
        var estado = completada
          ? '<span style="font-size:10px;color:#00c878;">✓ visita completada</span>'
          : abierta
            ? '<span style="font-size:10px;color:#FFB800;">visita sin cerrar → se cierra y se manda</span>'
            : '<span style="font-size:10px;color:var(--text-dim);">sin visita</span>';
        return '<div class="survey-picker-item" data-prop-id="' + esc(p.property_id) + '" data-prop-title="' + esc(p.property_title || '') + '">' +
          '<div class="survey-picker-info">' +
            '<span class="survey-picker-prop-title">' + esc(p.property_title || 'Propiedad') + '</span>' +
            '<div>' + estado + '</div>' +
          '</div>' +
          '<button type="button" class="survey-picker-send-btn" data-survey-picker-send="' + esc(p.property_id) + '" data-survey-picker-title="' + esc(p.property_title || '') + '"' + (completada || abierta ? '' : ' title="Sin visita de esta propiedad: agendá y realizá la visita antes de enviar la encuesta"') + '>' +
            '<i class="fab fa-whatsapp"></i> ' + (completada ? 'Enviar' : abierta ? 'Cerrar y enviar' : 'Enviar') +
          '</button>' +
        '</div>';
      }).join('') +
    '</div>' +
    '<div class="survey-picker-footer">' +
      '<button type="button" class="btn-ghost survey-picker-close">Cerrar</button>' +
    '</div>';
  overlay.appendChild(box);
  document.body.appendChild(overlay);

  function close() { document.removeEventListener('keydown', onKey); overlay.remove(); }
  function onKey(e) { if (e.key === 'Escape') close(); }
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) close(); });
  box.querySelector('.survey-picker-close').addEventListener('click', close);

  box.querySelectorAll('.survey-picker-send-btn').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var propId = this.dataset.surveyPickerSend;
      var propTitle = this.dataset.surveyPickerTitle;
      var prop = { property_id: propId, property_title: propTitle };
      close();
      encuestaDesdeLead(lead, prop, panel, visits);
    });
  });
}

/* Tras completar la visita: ofrecer mandar la encuesta en el momento.
   `popupPre` (opcional): pestaña ya abierta por el llamador — se usa para que
   el popup del WhatsApp se abra ANTES del diálogo de negociación (el popup
   blocker mata las ventanas abiertas después de un await/interacción). */
async function offerSurveyAfterVisit(leadId, visitId, panel, openEarly, popupPre) {
  var popup = popupPre || null;
  try {
    var vr = await db().from('visits').select('property_id, properties(title)').eq('id', visitId).single();
    if (vr.error || !vr.data || !vr.data.property_id) { if (popup) { try { popup.close(); } catch (_) {} } return; }
    var lr = await db().from('leads').select('id, full_name, whatsapp, phone').eq('id', leadId).single();
    if (lr.error || !lr.data) { if (popup) { try { popup.close(); } catch (_) {} } return; }
    var lead = lr.data;
    if (!waNumber(lead.whatsapp) && !waNumber(lead.phone)) { if (popup) { try { popup.close(); } catch (_) {} } return; }
    /* 28/11/2026: automático tras la visita (el panel y la Agenda usan este
       mismo camino). El cron `survey-reminders-daily` cierra el ciclo si no
       hay respuesta; el botón "Encuesta" del lead sigue sirviendo para reenviar. */
    await sendSurveyForProperty(lead, vr.data.property_id, (vr.data.properties && vr.data.properties.title) || '', panel, openEarly, popup);
  } catch (e) {
    if (popup) { try { popup.close(); } catch (_) {} }
    throw e;
  }
}

/* ── Encuesta de visita (HOJA DE VISITA) ── */
function getLeadSurveys(id) {
  return db().from('visit_surveys').select('property_id, token, finalized, submitted_at, created_at, updated_at, archived_at, answers').eq('lead_id', id)
    .then(function (r) { return r.data || []; }).catch(function () { return []; });
}

/* Cantidad de respuestas guardadas (incluye las parciales, no enviadas). */
function surveyAnswerCount(s) {
  return s && s.answers && typeof s.answers === 'object' ? Object.keys(s.answers).length : 0;
}

/* 1 encuesta por (lead, propiedad): el token queda registrado y se reusa al reenviar. */
async function ensureSurveyToken(leadId, propertyId) {
  /* Solo buscar la encuesta ACTIVA (sin archivar). Sin este filtro, si hay
     encuestas archivadas para el mismo (lead, propiedad), maybeSingle()
     encuentra varias filas y falla con error. */
  var r = await db().from('visit_surveys').select('token, finalized').eq('lead_id', leadId).eq('property_id', propertyId).is('archived_at', null).maybeSingle();
  if (r.error) throw new Error(r.error.message);
  if (r.data) return r.data;
  var token = crypto.randomUUID();
  var ins = await db().from('visit_surveys').insert([{ lead_id: leadId, property_id: propertyId, token: token }]);
  if (!ins.error) return { token: token, finalized: false };
  /* carrera: dos clics simultáneos → ya existe; se relee (solo la activa). */
  if (ins.error && ins.error.code === '23505') {
    var r2 = await db().from('visit_surveys').select('token, finalized').eq('lead_id', leadId).eq('property_id', propertyId).is('archived_at', null).maybeSingle();
    if (r2.error || !r2.data) throw new Error(r2.error ? r2.error.message : 'No se pudo crear la encuesta');
    return r2.data;
  }
  throw new Error(ins.error.message);
}

/* 1/12: ¿hay visita COMPLETADA de este (lead, propiedad)? Un solo helper para
   el funnel (sendSurveyForProperty) y el reset (la encuesta nueva necesita su
   propia visita completada). Fail-open (null): el trigger de la DB aplica la
   misma regla igual (migración 20261201000003). */
async function visitaCompletada(leadId, propId) {
  try {
    var vchk = await db().from('visits').select('id').eq('lead_id', leadId).eq('property_id', propId).eq('status', 'completada').is('deleted_at', null).limit(1);
    return vchk.error ? null : !!(vchk.data && vchk.data.length);
  } catch (_) { return null; }
}

/* Visita SIN cerrar de una propiedad: la más reciente entre 'en_curso',
   'confirmada' y 'pendiente'. Es la que el botón "Encuesta" del lead ofrece
   cerrar para poder mandar la encuesta (16/12/2026). Puro: trabaja sobre el
   array de visitas que el panel ya cargó. */
function visitaAbiertaDe(visits, propId) {
  var cand = (visits || []).filter(function (v) {
    return v && v.property_id === propId && (v.status === 'en_curso' || v.status === 'confirmada' || v.status === 'pendiente');
  });
  if (!cand.length) return null;
  cand.sort(function (a, b) {
    return new Date(b.visit_date || 0).getTime() - new Date(a.visit_date || 0).getTime();
  });
  return cand[0];
}

/* ── ENCUESTA DESDE EL LEAD (16/12/2026): 1 clic y listo ───────────────────
   El flujo que pidió el empleador: abrir el lead → "Encuesta" → se abre
   WhatsApp con el link. Antes el botón tiraba un toast de error cuando la
   visita no estaba cerrada y NO ofrecía ninguna acción (el "Fui" vive en la
   pestaña "Seguimiento") → el agente tenía que mandar la encuesta a mano.
   Ahora el botón resuelve el paso que falta:
     · visita completada → se manda la encuesta (como siempre);
     · visita abierta    → se ofrece cerrarla (el MISMO camino único de
       cierre: `trasCerrarVisita` → negociación + encuesta) y se manda en el
       mismo clic;
     · sin visita        → mensaje claro (hay que agendar y visitar).
   La regla del dueño NO se toca: la encuesta se genera recién con la visita
   `completada` (el trigger de la DB `trg_visit_surveys_completed_visit` sigue
   siendo la ley). */
async function encuestaDesdeLead(lead, prop, panel, visits) {
  if (!lead || !prop || !prop.property_id) return;
  var propId = prop.property_id;
  var propTitle = prop.property_title || '';
  /* La pestaña del WhatsApp se abre en el PRIMER clic (síncrono, antes de
     cualquier await): el popup blocker de Chrome mata las ventanas abiertas
     después de una interacción o de un await. Se reutiliza por todo el
     camino (visita completada → encuesta, o visita abierta → cerrar + enviar)
     y se cierra sola si al final no se usa. */
  var popup = null;
  try { popup = window.open('about:blank', '_blank'); } catch (_) { popup = null; }
  try {
    /* 1) Ya hay visita completada de esta propiedad → se manda directo. */
    var completada = (visits || []).some(function (v) { return v && v.property_id === propId && v.status === 'completada'; });
    if (completada) {
      await sendSurveyForProperty(lead, propId, propTitle, panel, true, popup);
      return;
    }
    /* 2) No hay visita completada: si hay una visita ABIERTA, se ofrece cerrarla
       y mandar la encuesta en el mismo clic. */
    var abierta = visitaAbiertaDe(visits, propId);
    if (abierta) {
      var ok = typeof window.showConfirmDialog === 'function'
        ? await window.showConfirmDialog({
            title: 'Cerrar la visita y enviar la encuesta',
            message: 'La visita del ' + fmtDateTime(abierta.visit_date) + (propTitle ? ' a ' + propTitle : '') + ' todavía no está cerrada.\n\n¿La marcamos como realizada y mandamos la encuesta?',
            icon: 'fas fa-flag-checkered',
            confirmText: 'Marcar "Fui" y enviar'
          })
        : confirm('¿Marcar la visita como realizada y enviar la encuesta?');
      if (!ok) { if (popup) { try { popup.close(); } catch (_) {} } return; }
      /* El MISMO camino único de cierre (negociación + encuesta): se le pasa
         la pestaña ya abierta para que no abra una segunda. */
      try {
        await cerrarVisitaRapido(abierta.id, 'fui', popup);
        /* El panel se refresca para que la visita figure "Completada" y la
           encuesta "Enviada" (cerrarVisitaRapido no refresca por sí solo). */
        if (lead.id) { closeDetailPanel(); openDetailPanel(lead.id); await loadLeads(); }
      } catch (e) {
        if (popup) { try { popup.close(); } catch (_) {} }
        toast('Error al cerrar la visita: ' + e.message, 'error');
      }
      return;
    }
    /* 3) No hay ninguna visita de esta propiedad → hay que agendar y visitar. */
    if (popup) { try { popup.close(); } catch (_) {} }
    toast('No hay visita de esta propiedad: agendá y realizá la visita antes de enviar la encuesta.', 'error');
  } catch (e) {
    if (popup) { try { popup.close(); } catch (_) {} }
    toast('Error al enviar la encuesta: ' + (e && e.message ? e.message : e), 'error');
  }
}

async function sendSurveyForProperty(lead, propId, propTitle, panel, openEarly, popupPre) {
  /* 28/11/2026: en el envío automático abrimos la pestaña ANTES de cualquier
     await. Chrome mantiene la "transient user activation" ~5 s desde el clic
     del agente; después de 3 queries + clipboard el popup puede ser bloqueado
     (mismo patrón de wa-handoff). La URL se escribe sobre esa pestaña abajo.
     `popupPre` (opcional): si el llamador ya abrió la pestaña (p. ej. el
     cierre de visita abre el popup ANTES del diálogo de negociación), se
     reutiliza esa en vez de abrir otra. */
  var popup = popupPre || null;
  if (openEarly && !popup) {
    try { popup = window.open('about:blank', '_blank'); } catch (_) { popup = null; }
  }
  try {
    /* 1/12 (pedido del dueño): la encuesta sólo tiene sentido si el cliente YA
       visitó la propiedad. Sin visita COMPLETADA (enum visit_status) de esta
       propiedad para este lead, no se crea ni se envía nada. Si la consulta
       falla (null) no bloqueamos por UX: el trigger de la DB aplica la misma
       regla igual (migración 20261201000003).
       16/12/2026: si la encuesta YA existe (reenvío) NO hace falta la visita:
       la creó una visita completada y el trigger corre sólo en el INSERT. */
    var visio = await visitaCompletada(lead.id, propId);
    if (visio === false) {
      var yaExiste = await db().from('visit_surveys').select('token').eq('lead_id', lead.id).eq('property_id', propId).is('archived_at', null).maybeSingle();
      if (!yaExiste.data) {
        if (popup) { try { popup.close(); } catch (_) {} }
        toast('Esta propiedad no tiene visita completada para este lead: cerrá la visita ("Fui") antes de enviar la encuesta.', 'error');
        return;
      }
    }
    var s = await ensureSurveyToken(lead.id, propId);
    if (s.finalized) {
      if (popup) { try { popup.close(); } catch (_) {} }
      toast('Este visitante ya respondió la encuesta.', 'info');
      return;
    }
    var link = location.origin + '/encuesta.html?token=' + encodeURIComponent(s.token);
    var firstName = (lead.full_name || '').split(' ')[0] || '';
    var text = 'Hola' + (firstName ? ' ' + firstName : '') + ', ¡gracias por visitar ' + (propTitle || 'la propiedad') + '! ¿Nos ayudás con esta breve encuesta sobre la visita? Tus respuestas quedan guardadas solas:\n' + link;
    var wa = waNumber(lead.whatsapp) || waNumber(lead.phone);
    /* C7 (auditoría CRM 19/12/2026): el toast ya NO afirma "copiado" cuando el
       portapapeles falla — refleja el resultado real. */
    var copied = false;
    try { await navigator.clipboard.writeText(link); copied = true; }
    catch (e) { console.warn('[crm] clipboard:', e && e.message); }
    if (wa) {
      var url = 'https://wa.me/' + wa + '?text=' + encodeURIComponent(text);
      /* 16/12/2026: `opened` se calculaba como `!!popup`, así que cuando el
         envío venía SIN pestaña previa (botón del lead) el toast decía
         SIEMPRE "el navegador bloqueó la pestaña", aunque la ventana se
         hubiera abierto bien. Ahora se mira el resultado real de window.open. */
      var opened = false;
      if (popup) {
        /* Sin `noopener` en la apertura temprana para poder navegarla. La URL
           es nuestra (wa.me + teléfono saneado + texto codificado), no HTML
           del lead. Si el navegador ya la redirigió, caemos al open normal. */
        try { popup.location.replace(url); opened = true; } catch (_) { opened = false; try { opened = !!window.open(url, '_blank', 'noopener'); } catch (_) { opened = false; } }
      } else {
        try { opened = !!window.open(url, '_blank', 'noopener'); } catch (_) { opened = false; }
      }
      /* C7: cada combinación (pestaña abierta/copiado) dice la verdad. */
      if (opened && copied) {
        toast('Link de encuesta copiado. Abriendo WhatsApp…', 'success');
      } else if (opened) {
        toast('Abriendo WhatsApp… (el portapapeles falló)', 'info');
      } else if (copied) {
        toast('Link copiado. Pegalo en el chat del lead (el navegador bloqueó la pestaña).', 'info');
      } else {
        toast('El navegador bloqueó la pestaña y el portapapeles falló: reintentá desde el botón de la encuesta.', 'warning');
      }
    } else {
      if (popup) { try { popup.close(); } catch (_) {} }
      if (copied) {
        toast('Link de encuesta copiado (el lead no tiene WhatsApp).', 'info');
      } else {
        toast('No se pudo copiar el link y el lead no tiene WhatsApp: reintentá desde el botón de la encuesta.', 'warning');
      }
    }
    try {
      await db().from('lead_activities').insert([{
        lead_id: lead.id,
        activity_type: 'note',
        title: 'Encuesta de visita enviada',
        description: 'Propiedad: ' + (propTitle || propId) + ' · Link: ' + link
      }]);
    } catch (_) { /* el envío no se bloquea por el log */ }
    updateSurveyChip(panel, propId, 'sent');
  } catch (e) {
    if (popup) { try { popup.close(); } catch (_) {} }
    toast('Error al generar la encuesta: ' + e.message, 'error');
  }
}

/* Actualiza el estado del chip sin recargar el panel (mantiene la solapa abierta). */
function updateSurveyChip(panel, propId, state) {
  if (!panel) return;
  var badge = panel.querySelector('[data-survey-badge="' + propId + '"]');
  if (badge) {
    if (state === 'done') {
      badge.textContent = '✓ Respondida';
      badge.style.display = '';
      badge.style.color = '#00c878';
      badge.style.background = 'rgba(0,200,120,0.12)';
    } else if (state === 'sent') {
      badge.textContent = 'Enviada';
      badge.style.display = '';
      badge.style.color = '#FFB800';
      badge.style.background = 'rgba(255,184,0,0.12)';
    } else {
      badge.style.display = 'none';
    }
  }
  var btn = panel.querySelector('[data-survey-action="send"][data-prop-id="' + propId + '"]');
  if (btn && state === 'sent') {
    btn.innerHTML = '<i class="fab fa-whatsapp"></i> Reenviar';
    btn.title = 'Reenviar encuesta por WhatsApp';
  } else if (btn && state === 'done') {
    btn.remove();
  }
}

/* Resumen legible de las respuestas (para el diálogo "Ver respuestas"). */
function surveyAnswersText(a) {
  a = a || {};
  var LBL = { ubicacion: 'Ubicación', superficie: 'Superficie', tamano: 'Tamaño', distribucion: 'Distribución', calidad: 'Calidad', precio: 'Precio', conservacion: 'Estado Conservación' };
  var out = [];
  if (a.general != null) out.push('Valoración general: ' + a.general + '/10');
  Object.keys(LBL).forEach(function (k) { if (a[k] != null) out.push(LBL[k] + ': ' + a[k] + '/10'); });
  if (a.compraria) out.push('Compraría: ' + ({ si: 'Sí', no: 'No', quizas: 'Quizás' })[a.compraria]);
  if (a.mas_gusto) out.push('Le gustó: ' + a.mas_gusto);
  if (a.menos_gusto) out.push('No le gustó: ' + a.menos_gusto);
  if (a.por_que) out.push('Por qué: ' + a.por_que);
  return out.join('\n') || 'Sin respuestas registradas.';
}

/* Archiva la encuesta respondida para poder generar una nueva (segunda visita). */
async function resetSurveyForProperty(lead, propId, panel, visits) {
  var ok = typeof window.showConfirmDialog === 'function'
    ? await window.showConfirmDialog({ title: 'Reiniciar encuesta', message: 'La respuesta actual queda archivada (el propietario la sigue viendo en su portal) y el próximo “Encuesta” genera un link nuevo.', icon: 'fas fa-rotate-left', confirmText: 'Reiniciar' })
    : confirm('Archivar la encuesta actual y generar una nueva?');
  if (!ok) return;
  try {
    var r = await db().from('visit_surveys').update({ archived_at: new Date().toISOString() })
      .eq('lead_id', lead.id).eq('property_id', propId).is('archived_at', null);
    if (r.error) throw new Error(r.error.message);
    updateSurveyChip(panel, propId, 'reset');
    var btn = panel.querySelector('[data-survey-action="reset"][data-prop-id="' + propId + '"]');
    if (btn) btn.remove();
    /* 1/12: la encuesta NUEVA necesita SU propia visita completada (segunda
       visita). Si todavía no existe, se muestra el chip "Sin visita" en vez
       de un botón que va a fallar. Mismo helper que el funnel.
       16/12/2026: si hay una visita ABIERTA, en vez del chip se deja el
       botón: el flujo `encuestaDesdeLead` ofrece cerrarla y mandar en el
       mismo clic (así el reinicio no deja al agente en un callejón). */
    var visio = await visitaCompletada(lead.id, propId);
    var sbtn = panel.querySelector('[data-survey-action="send"][data-prop-id="' + propId + '"]');
    if (visio === false) {
      if (sbtn) sbtn.remove();
      var abierta = visitaAbiertaDe(visits, propId);
      var badge2 = panel.querySelector('[data-survey-badge="' + propId + '"]');
      var item2 = badge2 ? badge2.closest('.crm-prop-item') : null;
      if (item2 && !item2.querySelector('[data-survey-sin-visita]')) {
        if (abierta) {
          var nb2 = document.createElement('button');
          nb2.type = 'button';
          nb2.className = 'btn-action';
          nb2.setAttribute('data-survey-action', 'send');
          nb2.setAttribute('data-prop-id', propId);
          nb2.setAttribute('data-prop-title', item2.querySelector('span').textContent || '');
          nb2.style.cssText = 'color:#25d366; border-color:rgba(37,211,102,0.35);';
          nb2.innerHTML = '<i class="fab fa-whatsapp"></i> Encuesta';
          item2.insertBefore(nb2, item2.querySelector('[data-action="removeProp"]'));
          nb2.addEventListener('click', function () {
            encuestaDesdeLead(lead, { property_id: this.dataset.propId, property_title: this.dataset.propTitle }, panel, visits);
          });
          toast('Encuesta archivada. Al mandar la nueva se cierra la visita pendiente.', 'success');
          return;
        }
        var chip = document.createElement('span');
        chip.setAttribute('data-survey-sin-visita', propId);
        chip.title = 'Sin visita completada de esta propiedad para este lead: cerrá la segunda visita (Fui) y recién ahí se puede enviar la encuesta.';
        chip.style.cssText = 'font-size:10px;color:var(--text-dim);display:inline-flex;align-items:center;gap:4px;opacity:.65;white-space:nowrap;';
        chip.innerHTML = '<i class="fas fa-clipboard-list" style="opacity:.6;"></i> Sin visita';
        item2.insertBefore(chip, item2.querySelector('[data-action="removeProp"]'));
      }
      toast('Encuesta archivada. Para generar la nueva, cerrá la segunda visita ("Fui").', 'success');
      return;
    }
    var sbtn2 = sbtn;
    if (!sbtn2) {
      var badge = panel.querySelector('[data-survey-badge="' + propId + '"]');
      var item = badge ? badge.closest('.crm-prop-item') : null;
      if (item) {
        var nb = document.createElement('button');
        nb.type = 'button';
        nb.className = 'btn-action';
        nb.setAttribute('data-survey-action', 'send');
        nb.setAttribute('data-prop-id', propId);
        nb.setAttribute('data-prop-title', item.querySelector('span').textContent || '');
        nb.style.cssText = 'color:#25d366; border-color:rgba(37,211,102,0.35);';
        nb.innerHTML = '<i class="fab fa-whatsapp"></i> Encuesta';
        item.insertBefore(nb, item.querySelector('[data-action="removeProp"]'));
        nb.addEventListener('click', function () {
          encuestaDesdeLead(lead, { property_id: this.dataset.propId, property_title: this.dataset.propTitle }, panel, visits);
        });
      }
    } else {
      sbtn2.innerHTML = '<i class="fab fa-whatsapp"></i> Encuesta';
      sbtn2.title = 'Enviar encuesta de visita por WhatsApp';
    }
    toast('Encuesta archivada. La próxima se genera nueva.', 'success');
  } catch (e) { toast('Error al reiniciar: ' + e.message, 'error'); }
}

function bindSurveyActions(panel, lead, surveys, visits) {
  var active = {};
  (surveys || []).forEach(function (s) { if (!s.archived_at) active[s.property_id] = s; });
  panel.querySelectorAll('[data-survey-action]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      var act = this.dataset.surveyAction;
      var propId = this.dataset.propId;
      if (act === 'send') {
        /* 16/12/2026: el botón de la propiedad usa el MISMO flujo que el
           botón "Encuesta" de Contacto (que resuelve el paso de cerrar la
           visita si falta). */
        encuestaDesdeLead(lead, { property_id: propId, property_title: this.dataset.propTitle }, panel, visits);
      }
      else if (act === 'reset') resetSurveyForProperty(lead, propId, panel, visits);
      else if (act === 'view') {
        var s = active[propId];
        var text = s ? surveyAnswersText(s.answers) : 'Sin respuestas registradas.';
        if (s && !s.finalized && surveyAnswerCount(s)) {
          text = 'Encuesta parcial: el visitante cargó ' + surveyAnswerCount(s) + ' respuesta(s) y no apretó "Enviar".\n\n' + text;
        }
        if (typeof window.showConfirmDialog === 'function') {
          window.showConfirmDialog({ title: 'Encuesta de visita', message: text, icon: 'fas fa-clipboard-list', confirmText: 'Cerrar' });
        } else { alert(text); }
      }
    });
  });
}

/* -- Panel lateral -- */
function getLeadFull(id) {
  return db().from('leads').select('id, full_name, email, phone, whatsapp, stage, stage_previo, source, tipo_cliente, operation_type, lead_score, lead_score_breakdown, assigned_to, property_id, next_followup_at, last_contacted_at, created_at, notes, ml_lead_id, preferred_zone, preferred_type, preferred_rooms, preferred_contact_method, budget_usd, estimated_value, lost_reason, consent_at').eq('id', id).single();
}
var TIMELINE_PAGE = 50;
function getLeadActivities(id, offset) {
  var from = offset || 0;
  return db().from('lead_activities').select('id, lead_id, activity_type, title, description, created_at, created_by').eq('lead_id', id).order('created_at', { ascending: false }).range(from, from + TIMELINE_PAGE - 1)
    .then(function (r) { return r.data || []; }).catch(function () { return []; });
}
function getLeadProps(id) {
  return db().from('lead_properties').select('property_id').eq('lead_id', id)
    .then(function (r) {
      var ids = (r.data || []).map(function (x) { return x.property_id; });
      if (!ids.length) return [];
      return db().from('properties').select('id, title, price_usd, price_currency, property_code').in('id', ids)
        .then(function (pr) {
          return (pr.data || []).map(function (p) { return { property_id: p.id, property_title: p.title, price_usd: p.price_usd, price_currency: p.price_currency || null, property_code: p.property_code || null }; });
        });
    }).catch(function () { return []; });
}

/* ============================================================
   MOTOR DE MATCH LEAD ↔ PROPIEDAD
   Sugiere propiedades del inventario que encajan con las
   preferencias del lead (zona, presupuesto, tipo, ambientes).
   Score 0-100: zona 30 + presupuesto 30 + tipo 20 + ambientes 20.
   ============================================================ */
function computePropertyMatches(lead, allProps, linkedPropIds) {
  if (!lead || !allProps || !allProps.length) return [];
  var zone = (lead.preferred_zone || '').toLowerCase().trim();
  var type = lead.preferred_type || '';
  var rooms = lead.preferred_rooms || null;
  var budget = Number(lead.budget_usd) || null;
  var opType = leadOperation(lead);
  /* Sin preferencias cargadas → no hay match posible */
  if (!zone && !type && !rooms && !budget) return [];

  var linked = new Set(linkedPropIds || []);
  var matches = [];
  allProps.forEach(function(p) {
    if (!p.is_published || p.deleted_at) return;
    if (linked.has(p.id)) return;
    /* Filtro duro: tipo de operación */
    if (opType === 'compra' && p.status !== 'venta') return;
    if (opType === 'alquiler' && p.status !== 'alquiler') return;

    var score = 0;
    var reasons = [];
    /* P6: desglose numérico por criterio. Es el MISMO cálculo de arriba,
       guardado aparte para que el panel pueda explicar el score sin tener que
       adivinarlo ni repetir la lógica en el render. */
    var breakdown = [];
    /* Zona: exacta 30, parcial 20 */
    if (zone && p.zone) {
      var pz = (p.zone || '').toLowerCase().trim();
      if (pz === zone) { score += 30; reasons.push('Zona exacta'); breakdown.push('Zona +30'); }
      else if (pz.indexOf(zone) !== -1 || zone.indexOf(pz) !== -1) { score += 20; reasons.push('Zona cercana'); breakdown.push('Zona +20'); }
    }
    /* Presupuesto: dentro 30, hasta 20% sobre 15 */
    if (budget && p.price_usd) {
      var price = Number(p.price_usd);
      if (price <= budget) { score += 30; reasons.push('En presupuesto'); breakdown.push('Presupuesto +30'); }
      else if (price <= budget * 1.2) { score += 15; reasons.push('Cerca del presupuesto'); breakdown.push('Presupuesto +15'); }
    }
    /* Tipo: 20 */
    if (type && p.property_type && p.property_type === type) { score += 20; reasons.push('Tipo correcto'); breakdown.push('Tipo +20'); }
    /* Ambientes: ±1 → 20 */
    if (rooms && p.rooms && Math.abs(p.rooms - rooms) <= 1) { score += 20; reasons.push('Ambientes'); breakdown.push('Ambientes +20'); }

    if (score >= 20) {
      /* Qué preferencia del lead NO sumó puntos (para explicar el match). */
      var faltan = [];
      if (zone && !breakdown.some(function (b) { return b.indexOf('Zona ') === 0; })) faltan.push('zona');
      if (budget && !breakdown.some(function (b) { return b.indexOf('Presupuesto ') === 0; })) faltan.push('presupuesto');
      if (type && !breakdown.some(function (b) { return b.indexOf('Tipo ') === 0; })) faltan.push('tipo');
      if (rooms && !breakdown.some(function (b) { return b.indexOf('Ambientes ') === 0; })) faltan.push('ambientes');
      matches.push({ id: p.id, code: p.property_code, title: p.title, zone: p.zone,
        price_usd: p.price_usd, price_currency: p.price_currency,
        image: (p.image_urls || [])[0] || null, score: score, reasons: reasons,
        breakdown: breakdown, faltan: faltan });
    }
  });
  return matches.sort(function(a, b) { return b.score - a.score; }).slice(0, 5);
}

function matchScoreBadge(score) {
  var pct = Math.min(100, score);
  var color = pct >= 80 ? 'var(--success)' : pct >= 50 ? 'var(--accent)' : 'var(--warning)';
  var bg = pct >= 80 ? 'rgba(16,185,129,0.12)' : pct >= 50 ? 'rgba(31,200,195,0.12)' : 'rgba(255,184,0,0.12)';
  return '<span style="font-size:10px; font-weight:800; color:' + color + '; background:' + bg + '; padding:2px 8px; border-radius:6px; white-space:nowrap; flex-shrink:0;">' + pct + '%</span>';
}

function renderPropSuggestions(matches) {
  if (!matches || !matches.length) {
    return '<div class="crm-suggest-none"><i class="fas fa-magnifying-glass"></i><span>Sin propiedades que encajen con las preferencias de este lead.</span></div>';
  }
  return matches.map(function(m) {
    var price = m.price_currency === 'ARS' ? '$' + (Number(m.price_usd) || 0).toLocaleString('es-AR') : 'U$S ' + (Number(m.price_usd) || 0).toLocaleString('es-AR');
    var thumb = m.image
      ? '<img class="crm-suggest-thumb" src="' + esc(m.image) + '" alt="">'
      : '<span class="crm-suggest-thumb crm-suggest-thumb--empty"><i class="fas fa-house-chimney"></i></span>';
    return '<div class="crm-suggest-item" data-suggest-prop="' + esc(m.id) + '">' +
      thumb +
      '<div class="crm-suggest-info">' +
        '<span class="crm-suggest-code">' + esc(m.code || '—') + '</span>' +
        '<span class="crm-suggest-title">' + esc(m.title || '') + '</span>' +
        '<span class="crm-suggest-meta">' + esc(price) + (m.zone ? ' · ' + esc(m.zone) : '') + '</span>' +
        '<span class="crm-suggest-reasons">' + (m.breakdown && m.breakdown.length ? m.breakdown.map(esc).join(' · ') : m.reasons.map(esc).join(' · ')) + ' = ' + m.score + ' pts</span>' +
        (m.faltan && m.faltan.length ? '<span class="crm-suggest-faltan">Sin coincidencia: ' + esc(m.faltan.join(', ')) + '</span>' : '') +
      '</div>' +
      matchScoreBadge(m.score) +
      '<button type="button" class="crm-suggest-link" data-suggest-link="' + esc(m.id) + '" title="Vincular esta propiedad al lead"><i class="fas fa-link"></i></button>' +
    '</div>';
  }).join('');
}

/* ============================================================
   DEAL ROOM — workflow de ofertas y contraofertas
   El agente registra lo que el cliente ofrece, lo que el dueño
   contraoferta, y al aceptar se actualiza estimated_value y stage.
   ============================================================ */
var OFFER_TYPE_LBL = { client: 'Oferta del cliente', counter: 'Contraoferta del dueño' };

/* Refresca el historial de ofertas dentro del panel sin cerrarlo. */
async function refreshOffersInPanel(leadId, panel) {
  try {
    var r = await db().from('lead_offers').select('id, lead_id, property_id, offer_type, amount, currency, counterparty, status, conditions, created_at, updated_at').eq('lead_id', leadId).order('created_at', { ascending: false }).limit(10);
    if (r.error) throw new Error(r.error.message);
    var offers = r.data || [];
    /* Buscar la sección de negociación existente o insertarla */
    var propsTab = panel.querySelector('#crmTab-props');
    if (!propsTab) return;
    var existingHistory = propsTab.querySelector('.offer-history');
    if (existingHistory) {
      var section = existingHistory.closest('.crm-side-section');
      if (section) {
        if (offers.length) {
          section.innerHTML = '<h4 class="crm-side-section-title"><i class="fas fa-handshake" style="color:#8b5cf6; margin-right:4px;"></i> Negociación</h4>' +
            '<div class="offer-history">' + renderOfferHistory(offers).replace(/^<div class="crm-side-section">|<\/div>$/g, '') + '</div>';
        } else {
          section.remove();
        }
      }
    } else if (offers.length) {
      /* No existía: insertar al final de la pestaña props */
      var wrap = document.createElement('div');
      wrap.innerHTML = renderOfferHistory(offers);
      var inserted = false;
      var sections = propsTab.querySelectorAll('.crm-side-section');
      sections.forEach(function(s) { if (!inserted) { s.parentNode.insertBefore(wrap, s.nextSibling); inserted = true; } });
    }
    /* Re-bind de botones aceptar/rechazar */
    var lead = { id: leadId };
    panel.querySelectorAll('.offer-accept-btn, .offer-reject-btn').forEach(function(b) {
      b.replaceWith(b.cloneNode(true));
    });
    /* Re-fetch lead para tener el objeto completo */
    var lr = await db().from('leads').select('id, full_name, email, phone, whatsapp, stage, source, tipo_cliente, operation_type, lead_score, assigned_to, property_id, next_followup_at, notes, ml_lead_id, preferred_zone').eq('id', leadId).single();
    if (lr.data) {
      bindOfferActions(panel, lr.data, offers);
    }
  } catch (e) {
    console.warn('[crm] refreshOffersInPanel:', e.message);
  }
}

function showOfferModal(lead, propId, propTitle, panel) {
  var overlay = document.createElement('div');
  overlay.className = 'crm-outcome-overlay';
  var box = document.createElement('div');
  box.className = 'offer-modal-box';
  box.innerHTML =
    '<div class="offer-modal-header">' +
      '<span class="offer-modal-icon"><i class="fas fa-handshake"></i></span>' +
      '<div><h3 class="offer-modal-title">Registrar Oferta</h3>' +
      '<p class="offer-modal-subtitle">' + esc(propTitle || '') + '</p></div>' +
    '</div>' +
    '<div class="offer-modal-fields">' +
      '<div class="crm-side-field-row">' +
        '<div class="crm-side-field"><span class="crm-side-field-label">Monto *</span>' +
          '<input class="crm-field-input" id="offerAmount" type="number" step="1000" min="0" placeholder="Ej: 180000"></div>' +
        '<div class="crm-side-field"><span class="crm-side-field-label">Moneda</span>' +
          '<select class="crm-field-input crm-field-input--select" id="offerCurrency">' +
            '<option value="USD">U$S</option><option value="ARS">$</option></select></div>' +
      '</div>' +
      '<div class="crm-side-field"><span class="crm-side-field-label">Tipo de oferta</span>' +
        '<div class="offer-type-chips">' +
          '<button type="button" class="offer-type-chip is-active" data-otype="client"><i class="fas fa-user"></i> Cliente ofrece</button>' +
          '<button type="button" class="offer-type-chip" data-otype="counter"><i class="fas fa-house"></i> Dueño contraoferta</button>' +
        '</div></div>' +
      '<div class="crm-side-field"><span class="crm-side-field-label">Condiciones (opcional)</span>' +
        '<textarea class="crm-field-input" id="offerConditions" rows="2" placeholder="Ej: sujeto a escritura, 30% al boleto..."></textarea></div>' +
    '</div>' +
    '<div class="offer-modal-actions">' +
      '<button type="button" class="btn-ghost" id="offerCancel">Cancelar</button>' +
      '<button type="button" class="btn-luxury-action" id="offerSave" disabled><i class="fas fa-check"></i> Registrar</button>' +
    '</div>';
  overlay.appendChild(box);
  document.body.appendChild(overlay);

  var offerType = 'client';
  var saveBtn = box.querySelector('#offerSave');
  var amountInput = box.querySelector('#offerAmount');

  function close() { document.removeEventListener('keydown', onKey); overlay.remove(); }
  function onKey(e) { if (e.key === 'Escape') close(); }
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('mousedown', function(e) { if (e.target === overlay) close(); });
  box.querySelector('#offerCancel').addEventListener('click', close);

  box.querySelectorAll('.offer-type-chip').forEach(function(chip) {
    chip.addEventListener('click', function() {
      box.querySelectorAll('.offer-type-chip').forEach(function(c) { c.classList.remove('is-active'); });
      this.classList.add('is-active');
      offerType = this.dataset.otype;
    });
  });

  amountInput.addEventListener('input', function() {
    saveBtn.disabled = !this.value || parseFloat(this.value) <= 0;
  });
  if (amountInput) amountInput.focus();

  saveBtn.addEventListener('click', async function() {
    if (saveBtn.disabled) return; /* anti double-click: doble clic creaba 2 ofertas */
    var amount = parseFloat(amountInput.value);
    if (!amount || amount <= 0) { toast('Ingresá el monto.', 'error'); return; }
    saveBtn.disabled = true;
    var currency = (box.querySelector('#offerCurrency') || {}).value || 'USD';
    var conditions = ((box.querySelector('#offerConditions') || {}).value || '').trim() || null;
    try {
      var r = await db().from('lead_offers').insert([{
        lead_id: lead.id,
        property_id: propId,
        offer_type: offerType,
        amount: amount,
        currency: currency,
        conditions: conditions
      }]);
      if (r.error) throw new Error(r.error.message);

      /* Nota en el historial del lead */
      var fmt = currency === 'ARS' ? '$' + amount.toLocaleString('es-AR') : 'U$S ' + amount.toLocaleString('es-AR');
      await db().from('lead_activities').insert([{
        lead_id: lead.id,
        activity_type: 'note',
        title: OFFER_TYPE_LBL[offerType] + ': ' + fmt,
        description: conditions || ''
      }]);

      /* Si es la primera oferta, mover el lead a negociacion */
      if (offerType === 'client' || offerType === 'counter') {
        var currentStage = lead.stage || 'nuevo';
        if (['nuevo','contactado','calificado','visita_agendada','visita_realizada'].indexOf(currentStage) !== -1) {
          await db().from('leads').update({ stage: 'negociacion' }).eq('id', lead.id);
        }
      }

      toast('Oferta registrada: ' + fmt, 'success');
      close();
      refreshOffersInPanel(lead.id, panel);
      loadLeads();
    } catch (e) { toast('Error: ' + e.message, 'error'); saveBtn.disabled = false; }
  });
}

function renderOfferHistory(offers) {
  if (!offers || !offers.length) return '';
  return '<div class="crm-side-section"><h4 class="crm-side-section-title"><i class="fas fa-handshake" style="color:#8b5cf6; margin-right:4px;"></i> Negociación</h4>' +
    '<div class="offer-history">' +
    offers.map(function(o) {
      var typeLbl = OFFER_TYPE_LBL[o.offer_type] || o.offer_type;
      var fmt = o.currency === 'ARS' ? '$' + Number(o.amount).toLocaleString('es-AR') : 'U$S ' + Number(o.amount).toLocaleString('es-AR');
      var statusCls = o.status === 'accepted' ? 'offer-status--accepted' : o.status === 'rejected' ? 'offer-status--rejected' : 'offer-status--pending';
      var statusLbl = o.status === 'accepted' ? '✓ Aceptada' : o.status === 'rejected' ? '✗ Rechazada' : 'Pendiente';
      var dateStr = o.created_at ? new Date(o.created_at).toLocaleDateString('es-AR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
      return '<div class="offer-history-item ' + statusCls + '" data-offer-id="' + o.id + '" data-offer-amount="' + o.amount + '" data-offer-currency="' + o.currency + '">' +
        '<span class="offer-history-type">' + typeLbl + '</span>' +
        '<span class="offer-history-amount">' + fmt + '</span>' +
        (o.conditions ? '<span class="offer-history-conditions">' + esc(o.conditions) + '</span>' : '') +
        '<span class="offer-history-date">' + dateStr + '</span>' +
        '<span class="offer-history-status">' + statusLbl + '</span>' +
        (o.offer_type === 'client' || o.offer_type === 'counter' ?
          '<div class="offer-history-actions">' +
            '<button type="button" class="btn-action offer-accept-btn" data-offer-id="' + o.id + '" title="Aceptar esta oferta"><i class="fas fa-check"></i> Aceptar</button>' +
            '<button type="button" class="btn-action danger offer-reject-btn" data-offer-id="' + o.id + '" title="Rechazar"><i class="fas fa-times"></i></button>' +
          '</div>' : '') +
      '</div>';
    }).join('') +
    '</div></div>';
}

function bindOfferActions(panel, lead, offers) {
  panel.querySelectorAll('.offer-accept-btn').forEach(function(btn) {
    btn.addEventListener('click', async function(e) {
      e.stopPropagation();
      var offerId = this.dataset.offerId;
      var item = this.closest('.offer-history-item');
      var amount = parseFloat(item.dataset.offerAmount);
      var currency = item.dataset.offerCurrency;
      var fmt = currency === 'ARS' ? '$' + amount.toLocaleString('es-AR') : 'U$S ' + amount.toLocaleString('es-AR');
      var ok = typeof window.showConfirmDialog === 'function'
        ? await window.showConfirmDialog({ title: 'Aceptar oferta', message: '¿Aceptar la oferta de ' + fmt + '? El lead pasa a Ganado y el valor de cierre se actualiza.', icon: 'fas fa-check-circle', confirmText: 'Aceptar oferta' })
        : confirm('¿Aceptar la oferta de ' + fmt + '?');
      if (!ok) return;
      try {
        /* Marcar la oferta como aceptada */
        var r = await db().from('lead_offers').update({ status: 'accepted' }).eq('id', offerId);
        if (r.error) throw new Error(r.error.message);
        /* Actualizar el lead (cierra la tarea de SLA del primer contacto) */
        await markLeadContacted(lead.id, { estimated_value: amount, stage: 'cerrado_ganado' });
        /* Nota en el historial */
        await db().from('lead_activities').insert([{ lead_id: lead.id, activity_type: 'status_change', title: 'Oferta aceptada: ' + fmt + ' — Lead GANADO' }]);
        toast('Oferta aceptada: ' + fmt + ' · Lead ganado 🎉', 'success');
        refreshOffersInPanel(lead.id, panel);
        refreshTimelineInPanel(lead.id, panel);
        loadLeads();
      } catch (e) { toast('Error: ' + e.message, 'error'); }
    });
  });
  panel.querySelectorAll('.offer-reject-btn').forEach(function(btn) {
    btn.addEventListener('click', async function(e) {
      e.stopPropagation();
      var offerId = this.dataset.offerId;
      var item = this.closest('.offer-history-item');
      var fmt = item.querySelector('.offer-history-amount').textContent;
      var ok = typeof window.showConfirmDialog === 'function'
        ? await window.showConfirmDialog({ title: 'Rechazar oferta', message: '¿Rechazar la oferta de ' + fmt + '?', icon: 'fas fa-times-circle', confirmText: 'Rechazar', danger: true })
        : confirm('¿Rechazar la oferta de ' + fmt + '?');
      if (!ok) return;
      try {
        await db().from('lead_offers').update({ status: 'rejected' }).eq('id', offerId);
        await db().from('lead_activities').insert([{ lead_id: lead.id, activity_type: 'note', title: 'Oferta rechazada: ' + fmt }]);
        toast('Oferta rechazada.', 'info');
        refreshOffersInPanel(lead.id, panel);
        refreshTimelineInPanel(lead.id, panel);
      } catch (e) { toast('Error: ' + e.message, 'error'); }
    });
  });
}

function openDetailPanel(id) {
  /* fix de stacking/clipping: el panel vive dentro de #tab-leads, que está dentro de un contenedor con overflow.
     position:fixed quedaría restringido a ese padre (se ve cortado y los clics no escucha). Lo movemos a <body>. */
  var _panelNode = $id('crmSidePanel');
  if (_panelNode && _panelNode.parentNode !== document.body) { document.body.appendChild(_panelNode); }

  _selectedLeadId = id;
  var panel = $id('crmSidePanel');
  if (!panel) return;
  panel.innerHTML = '<div class="modal-box modal-box--xl crm-side-modal"><div class="crm-side-header"><h3>Cargando...</h3></div><div class="crm-side-body"><div style="padding:20px;text-align:center;color:var(--text-dim);">Cargando prospecto...</div></div></div>';
  bindSideOverlayClose(panel);
  panel.classList.add('open');

  Promise.all([getLeadFull(id), getLeadActivities(id), getLeadProps(id), getLeadVisits(id), getLeadTasks(id), getLeadSurveys(id),
    db().from('properties').select('id, title, property_code, zone, property_type, rooms, price_usd, price_currency, status, is_published, image_urls, deleted_at').eq('is_published', true).is('deleted_at', null),
    db().from('lead_offers').select('id, lead_id, property_id, offer_type, amount, currency, counterparty, status, conditions, created_at, updated_at').eq('lead_id', id).order('created_at', { ascending: false }).limit(10),
    /* Idea 1, paso 3: vínculos lead↔propietario del panel (chip o propuesta).
       Best-effort: si la tabla no está o RLS rechaza, _getPersonaLinks = []. */
    _getPersonaLinks(id)
  ])
    .then(function (results) {
      var leadRes = results[0];
      if (leadRes.error) throw new Error(leadRes.error.message);
      var lead = leadRes.data;
      if (!lead) throw new Error('Prospecto no encontrado');
      /* #46: breadcrumb contextual — dónde estás: CRM › <lead>. */
      if (window.__BH && window.__BH.setContext) window.__BH.setContext(lead.full_name || 'Lead');
      var activities = results[1] || [];
      var props = results[2] || [];
      var visits = results[3] || [];
      var tasks = results[4] || [];
      var surveys = results[5] || [];
      var propRes = results[6];
      var allProps = (propRes && propRes.data) ? propRes.data : [];
      var offerRes = results[7];
      var offers = (offerRes && offerRes.data) ? offerRes.data : [];
      var linkedIds = props.map(function(p) { return p.property_id; });
      if (lead.property_id) linkedIds.push(lead.property_id);
      var matches = computePropertyMatches(lead, allProps, linkedIds);
      /* 16/12/2026: la propiedad DIRECTA del lead (leads.property_id) cuenta
         como vinculada aunque falte la fila en lead_properties — la ingesta
         RELA/ML no la creaba (bug corregido + backfill) y el panel decía
         "Sin propiedades vinculadas". Además el fallback viejo traía la
         propiedad sin property_code ni precio (no había link a la ficha) y
         usaba .single() (con 0 filas => error => se cerraba el panel). */
      if (lead.property_id && !props.some(function (p) { return p.property_id === lead.property_id; })) {
        return db().from('properties')
          .select('id, title, property_code, price_usd, price_currency')
          .eq('id', lead.property_id).maybeSingle()
          .then(function (pr) {
            if (pr.data) {
              props = [{
                property_id: pr.data.id,
                property_title: pr.data.title,
                property_code: pr.data.property_code || null,
                price_usd: pr.data.price_usd,
                price_currency: pr.data.price_currency || null
              }].concat(props);
            }
            renderSide(panel, lead, activities, props, visits, tasks, surveys, matches, offers);
            renderPersonaBannerAsync(panel, lead, results[8]);
            return null;
          });
      }
      renderSide(panel, lead, activities, props, visits, tasks, surveys, matches, offers);
      renderPersonaBannerAsync(panel, lead, results[8]);
      return null;
    })
    .catch(function (e) { toast('Error al cargar prospecto: ' + e.message, 'error'); closeDetailPanel(); });
}

function closeDetailPanel() {
  _selectedLeadId = null;
  var panel = $id('crmSidePanel');
  if (panel) panel.classList.remove('open');
  document.querySelectorAll('.crm-row--selected').forEach(function (r) { r.classList.remove('crm-row--selected'); });
  /* #46: panel cerrado → el breadcrumb vuelve al modo (lo repone _syncHeader). */
  if (window.__BH && window.__BH.setContext) window.__BH.setContext(_viewMode === 'owners' ? 'Propietarios' : null);
}

/* El panel del lead NO se cierra con clic fuera de la card: un clic accidental
   no debe descartar el trabajo en curso. Se cierra con la X. */
function bindSideOverlayClose(panel) {
  if (panel.dataset.sideBound) return;
  panel.dataset.sideBound = '1';
}

/* ============================================================
   ETAPA "EN ESPERA" (P1-6 — 2026-11-27).
   Un lead colgado deja de pedir atención: no aparece en la bandeja, sus
   tareas no vencen y no generan avisos hasta su fecha de regreso
   (`leads.next_followup_at`). Al llegar esa fecha vuelve solo a "Mi bandeja"
   y el botón "Reactivar" lo devuelve a la etapa desde la que se colgó
   (`leads.stage_previo`).
   Las RPCs (lead_pasar_a_espera / lead_reactivar) son SECURITY DEFINER y
   replican el alcance de la policy `leads_update` (super_admin, agente
   asignado o agente creador).
   ============================================================ */

/* Toolbar / banner del panel lateral. */
function leadEsperaHtml(lead) {
  if (!lead) return '';
  var stage = normalizeStage(lead.stage || 'nuevo');
  if (stage === 'cerrado_ganado' || stage === 'cerrado_perdido') return '';
  if (stage === 'en_espera') {
    var hasta = lead.next_followup_at ? fmtDateTime(lead.next_followup_at) : 'sin fecha';
    var previo = lead.stage_previo ? (STATUS_LABELS[lead.stage_previo] || lead.stage_previo) : '';
    return '<div class="crm-espera-banner">' +
      '<i class="fas fa-pause-circle"></i>' +
      '<div class="crm-espera-txt"><strong>Lead en espera</strong>' +
      '<span>Vuelve solo a la bandeja el ' + esc(hasta) +
      (previo ? ' · vuelve a "' + esc(previo) + '"' : '') +
      '. Sus tareas quedan suspendidas.</span></div>' +
      '<button type="button" class="btn-action" data-crm-reactivar="' + esc(lead.id) + '"><i class="fas fa-play"></i> Reactivar</button>' +
    '</div>';
  }
  return '<div class="crm-espera-toolbar">' +
    '<span class="crm-espera-toolbar-label"><i class="fas fa-pause"></i> En espera</span>' +
    '<button type="button" class="crm-espera-btn" data-crm-esperar-dias="1" title="Colgar este lead 1 día">1d</button>' +
    '<button type="button" class="crm-espera-btn" data-crm-esperar-dias="3" title="Colgar este lead 3 días">3d</button>' +
    '<button type="button" class="crm-espera-btn" data-crm-esperar-dias="7" title="Colgar este lead una semana">1s</button>' +
  '</div>';
}

/* RPC: pasar a espera (con fecha de regreso). */
async function leadPasarAEspera(leadId, dias) {
  var d = parseInt(dias, 10) || 7;
  var hasta = new Date(Date.now() + d * 86400000).toISOString();
  var r = await db().rpc('lead_pasar_a_espera', { p_lead_id: leadId, p_hasta: hasta });
  if (r.error) throw new Error(r.error.message);
  var res = r.data || {};
  if (res.error) throw new Error(res.error);
  return res;
}

/* RPC: reactivar (vuelve a la etapa previa + reactiva las tareas). */
async function leadReactivar(leadId) {
  var r = await db().rpc('lead_reactivar', { p_lead_id: leadId });
  if (r.error) throw new Error(r.error.message);
  var res = r.data || {};
  if (res.error) throw new Error(res.error);
  return res;
}

/* Listener de los botones "En espera" / "Reactivar" del panel lateral. */
function bindLeadEspera(panel, lead) {
  panel.querySelectorAll('[data-crm-esperar-dias]').forEach(function (b) {
    b.addEventListener('click', async function () {
      var dias = parseInt(this.getAttribute('data-crm-esperar-dias'), 10) || 7;
      b.disabled = true;
      try {
        var r = await leadPasarAEspera(lead.id, dias);
        toast('Lead en espera hasta el ' + fmtDateTime(r.hasta) + '.', 'success');
        closeDetailPanel();
        await loadLeads();
        openDetailPanel(lead.id);
      } catch (e) {
        b.disabled = false;
        toast('No se pudo colgar el lead: ' + e.message, 'error');
      }
    });
  });
  panel.querySelectorAll('[data-crm-reactivar]').forEach(function (b) {
    b.addEventListener('click', async function () {
      b.disabled = true;
      try {
        var r = await leadReactivar(lead.id);
        toast('Lead reactivado: ' + (STATUS_LABELS[r.stage] || r.stage) + '.', 'success');
        closeDetailPanel();
        await loadLeads();
        openDetailPanel(lead.id);
      } catch (e) {
        b.disabled = false;
        toast('No se pudo reactivar: ' + e.message, 'error');
      }
    });
  });
}

function renderSide(panel, lead, activities, props, visits, tasks, surveys, propMatches, offers) {
  /* Pre-computar HTML de sugerencias ANTES del innerHTML (evita issues de
     scope en la concatenación gigante del panel).
     ⚠️ `suggestHtml` TIENE que estar DECLARADA: este archivo corre en
     'use strict', así que una asignación sin `var` a un identificador no
     declarado (o su lectura) lanza ReferenceError y el panel del lead no
     abre NUNCA. El `var` se había perdido al agregar la tarjeta de
     "siguiente mejor acción" (commit a4065e9) — fix 2026-11-27. */
  var suggestHtml = '';
  var siguientesAcciones = siguientesAccionesDe(lead, props, visits, tasks);
  var accionesHtml = siguientesAccionesHtml(siguientesAcciones, lead);
  /* 1/12 — el badge de la pestaña "Seguimiento" cuenta tareas abiertas.
     Se computa acá (renderSide) porque el botón de la pestaña se arma en
     este scope, ANTES de delegar el cuerpo a sideBodyHtml(). */
  var tareasAbiertas = (tasks || []).filter(function (t) { return t.status === 'pendiente' || t.status === 'en_progreso'; }).length;
  if (propMatches && propMatches.length) {
    suggestHtml = '<div class="crm-side-section"><h4 class="crm-side-section-title crm-suggest-title"><i class="fas fa-wand-magic-sparkles" style="color:#8b5cf6; margin-right:4px;"></i> Propiedades Sugeridas</h4>' +
      '<div id="crmSuggestWrap">' + renderPropSuggestions(propMatches) + '</div></div>';
  }
  var offerHtml = renderOfferHistory(offers);
  var stage = normalizeStage(lead.stage || 'nuevo');
  var sopts = LEAD_STATUSES.map(function (s) { return '<option value="' + s + '"' + (stage === s ? ' selected' : '') + '>' + STATUS_LABELS[s] + '</option>'; }).join('');
  var aopts = _agents.map(function (a) { return '<option value="' + a.id + '"' + (lead.assigned_to === a.id ? ' selected' : '') + '>' + esc(a.full_name) + '</option>'; }).join('');
  var oopts = ORIGINS.map(function (o) { return '<option value="' + o + '"' + (lead.source === o ? ' selected' : '') + '>' + (ORIGIN_LABELS[o] || o) + '</option>'; }).join('');
  var tcOpts = TIPO_CLIENTE_OPTS.map(function (t) { return '<option value="' + t + '"' + (lead.tipo_cliente === t ? ' selected' : '') + '>' + esc(TIPO_CLIENTE_LABELS[t] || t) + '</option>'; }).join('');

  var surveyMap = {};
  (surveys || []).forEach(function (s) { if (!s.archived_at) surveyMap[s.property_id] = s; });
  var ph = !props || !props.length
    ? '<div class="crm-side-field-value">Sin propiedades vinculadas</div>'
    : props.map(function (p) {
        var sv = surveyMap[p.property_id];
        var svCount = surveyAnswerCount(sv);
        var svState = !sv ? '' : (sv.finalized ? 'done' : (svCount ? 'partial' : 'sent'));
        var svBadge = svState === 'done'
          ? '<span data-survey-badge="' + esc(p.property_id) + '" style="font-size:10px; font-weight:700; color:#00c878; background:rgba(0,200,120,0.12); border-radius:999px; padding:2px 8px; white-space:nowrap;">✓ Respondida</span>'
          : svState === 'partial'
            ? '<span data-survey-badge="' + esc(p.property_id) + '" style="font-size:10px; font-weight:700; color:var(--accent); background:rgba(31,200,195,0.12); border-radius:999px; padding:2px 8px; white-space:nowrap;">Parcial (' + svCount + ')</span>'
            : svState === 'sent'
              ? '<span data-survey-badge="' + esc(p.property_id) + '" style="font-size:10px; font-weight:700; color:#FFB800; background:rgba(255,184,0,0.12); border-radius:999px; padding:2px 8px; white-space:nowrap;">Enviada</span>'
              : '<span data-survey-badge="' + esc(p.property_id) + '" style="display:none;"></span>';
        var svBtn = '';
        if (svState !== 'done') {
          var svResend = svState === 'sent' || svState === 'partial';
          /* 1/12 (pedido del dueño): sin visita COMPLETADA de esta propiedad no
             se ofrece "Encuesta" (sólo se ve "Reenviar" si ya existía una
             encuesta activa). La regla dura igual la aplica el funnel
             (sendSurveyForProperty) y el trigger de la DB.
             16/12/2026: si hay una visita ABIERTA de esta propiedad también
             se muestra el botón: el flujo resuelve el paso que falta (la
             cierra y manda la encuesta en el mismo clic). */
          var visitoEsta = (visits || []).some(function (v) { return v.property_id === p.property_id && v.status === 'completada'; });
          var abiertaEsta = !!visitaAbiertaDe(visits, p.property_id);
          if (visitoEsta || sv || abiertaEsta) {
            var svTitle = svResend ? 'Reenviar encuesta por WhatsApp'
              : (visitoEsta ? 'Enviar encuesta de visita por WhatsApp'
                : 'Cerrar la visita pendiente y enviar la encuesta por WhatsApp');
            svBtn += '<button type="button" class="btn-action" data-survey-action="send" data-prop-id="' + esc(p.property_id) + '" data-prop-title="' + esc(p.property_title || '') + '" title="' + svTitle + '" style="color:#25d366; border-color:rgba(37,211,102,0.35);"><i class="fab fa-whatsapp"></i>' + (svResend ? ' Reenviar' : ' Encuesta') + '</button>';
          } else {
            /* En vez de desaparecer sin explicación: chip tenue con el motivo. */
            svBtn += '<span title="Sin visita completada de esta propiedad para este lead: cerrá la visita (Fui) y recién ahí se puede enviar la encuesta." style="font-size:10px;color:var(--text-dim);display:inline-flex;align-items:center;gap:4px;opacity:.65;white-space:nowrap;"><i class="fas fa-clipboard-list" style="opacity:.6;"></i> Sin visita</span>';
          }
        }
        if (sv) {
          svBtn += '<button type="button" class="btn-action" data-survey-action="reset" data-prop-id="' + esc(p.property_id) + '" title="Archivar esta encuesta y generar una nueva (segunda visita)" style="color:#FFB800; border-color:rgba(255,184,0,0.35);"><i class="fas fa-rotate-left"></i></button>';
        }
        if (svState === 'done' || svState === 'partial') {
          svBtn += '<button type="button" class="btn-action" data-survey-action="view" data-prop-id="' + esc(p.property_id) + '" title="' + (svState === 'partial' ? 'Ver lo cargado (respuesta parcial)' : 'Ver respuestas') + '" style="color:var(--accent); border-color:rgba(31,200,195,0.35);"><i class="fas fa-eye"></i></button>';
        }
        return '<div class="crm-prop-item"><span>' + esc(p.property_title || 'Propiedad') + '</span>' + svBadge + svBtn +
          '<button type="button" class="btn-action" data-offer-action="new" data-prop-id="' + esc(p.property_id) + '" data-prop-title="' + esc(p.property_title || '') + '" title="Registrar oferta" style="color:#8b5cf6; border-color:rgba(139,92,246,0.3);"><i class="fas fa-handshake"></i></button>' +
          '<button class="btn-action danger" data-action="removeProp" data-prop-id="' + p.property_id + '" title="Quitar"><i class="fas fa-times"></i></button></div>';
      }).join('');

  panel.innerHTML =
    '<div class="modal-box modal-box--xl crm-side-modal">' +
    '<div class="crm-side-header">' +
      '<div class="crm-side-header-info"><span class="crm-status-dot crm-status-dot--' + stage + '"></span><h3 class="crm-side-title">' + esc(lead.full_name) + '</h3>' +
        /* Badge de prioridad en el panel (03/12/2026, pedido del dueño): antes
           solo existía en la lista, así que al cambiar la etapa no se veía el
           cambio en el panel. Se agrega acá y se refresca tras guardar. */
        (function () {
          var pr = getPriority(lead.lead_score);
          return '<span id="crmSidePriority" class="crm-priority crm-priority--' + pr + '" title="Prioridad ' + (lead.lead_score ?? 0) + '/100">' + getPriorityLabel(pr) + '</span>';
        })() +
      '</div>' +
      '<button class="crm-side-close" aria-label="Cerrar"><i class="fas fa-times"></i></button>' +
    '</div>' +
    '<div class="crm-side-body">' +
      leadEsperaHtml(lead) +
      accionesHtml +
      contactSectionHtml(lead, (props && props[0]) || null, props) +
      '<div class="crm-modal-tabs">' +
        '<button type="button" class="crm-tab-btn is-active" data-crm-tab="data">Datos Principales</button>' +
        /* 1/12 (pedido del empleador): "Tareas" + "Historial" se unifican en
           un solo feed "Seguimiento". El nombre va más visible (icono +
           badge de tareas abiertas) porque es la pestaña del día a día. */
        '<button type="button" class="crm-tab-btn crm-tab-btn--seg" data-crm-tab="tasks"><i class="fas fa-stream"></i> Seguimiento<span class="crm-tab-badge" id="crmTabSegBadge"' + (tareasAbiertas > 0 ? '' : ' style="display:none;"') + '>' + tareasAbiertas + '</span></button>' +
        '<button type="button" class="crm-tab-btn" data-crm-tab="props">Propiedades</button>' +
      '</div>' +
      sideBodyHtml(lead, sopts, aopts, oopts, tcOpts, ph, activities, visits, tasks, props, suggestHtml, offerHtml, contarActividadesVisibles(activities)) +
      '<div class="crm-side-save"><button class="btn-luxury-action" id="crmSideSaveBtn" style="width:100%;">Guardar cambios</button></div>' +
    '</div>' +
    '</div>';
  panel.dataset.leadId = lead.id;
  panel.querySelector('.crm-side-close').addEventListener('click', closeDetailPanel);
  bindSideTabs(panel);
  bindSegFiltros(panel);
  panel.querySelectorAll('[data-action="removeProp"]').forEach(function (b) {
    b.addEventListener('click', function () { unlinkProperty(lead.id, this.dataset.propId, panel); });
  });
  bindSideSave(lead, panel);
  bindLeadEspera(panel, lead);
  bindPropSearch(panel, lead.id);
  /* Motor de match: vincular propiedad sugerida al lead */
  panel.querySelectorAll('.crm-suggest-link').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      var propId = this.dataset.suggestLink;
      if (!propId) return;
      linkProperty(lead.id, propId, panel);
      /* quitar la sugerencia de la lista tras vincular */
      var item = this.closest('.crm-suggest-item');
      if (item) {
        item.style.opacity = '0.4';
        item.style.pointerEvents = 'none';
        this.innerHTML = '<i class="fas fa-check"></i>';
        this.style.color = 'var(--success)';
        this.style.borderColor = 'var(--success)';
      }
    });
  });
  bindContactActions(panel, lead, (props && props[0]) || null, props, visits);
  bindSurveyActions(panel, lead, surveys, visits);
  bindLeadTaskForm(panel, lead);
  bindAgendaActions(panel, lead.id);
  bindTlTaskActions(panel, lead.id);
  /* Deal room: botón "Ofertar" en cada propiedad vinculada */
  panel.querySelectorAll('[data-offer-action="new"]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      showOfferModal(lead, this.dataset.propId, this.dataset.propTitle, panel);
    });
  });
  bindOfferActions(panel, lead, offers);
  if (activities.length === TIMELINE_PAGE) {
    var tl = panel.querySelector('#crmTab-tasks .crm-timeline--seguimiento');
    if (tl) {
      var moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'btn-action';
      moreBtn.style.cssText = 'display:block;margin:10px auto 0;';
      moreBtn.innerHTML = '<i class="fas fa-clock-rotate-left"></i> Ver historial anterior';
      moreBtn.addEventListener('click', async function () {
        moreBtn.disabled = true;
        var extra = await getLeadActivities(lead.id, activities.length);
        if (extra.length) {
          activities = activities.concat(extra);
          /* 1/12: feed UNIFICADO — al cargar más historial se reconstruye
             con las tareas también (si no, desaparecían del feed). */
          tl.innerHTML = buildUnifiedTimeline(activities, visits, tasks, lead.id);
          aplicarSegFiltro(panel);
          updateSegBadges(panel, tasks, activities);
          bindTlTaskActions(panel, lead.id);
          bindAgendaActions(panel, lead.id);
        }
        if (extra.length < TIMELINE_PAGE) moreBtn.remove();
        else { moreBtn.disabled = false; tl.appendChild(moreBtn); }
      });
      tl.appendChild(moreBtn);
    }
  }
  /* Ajustar la altura del feed de seguimiento */
  setTimeout(function () { adjustTasksGridLayout(panel); }, 60);
}

function sideBodyHtml(lead, sopts, aopts, oopts, tcOpts, ph, activities, visits, tasks, props, suggestHtml, offerHtml, histCount) {
  var propOpts = (props || []).map(function (p) {
    return '<option value="' + p.property_id + '">' + esc(p.property_title || 'Propiedad') + '</option>';
  }).join('');
  /* 1/12 — SEGUIMIENTO: historial + tareas unificados en un solo feed
     cronológico (más reciente primero). Las visitas ya formaban parte del
     historial; ahora las tareas se intercalan en la misma línea. */
  var segHtml = buildUnifiedTimeline(activities, visits, tasks, lead.id);
  /* Datos del feed para re-filtrar por fecha sin re-fetch (03/12/2026). */
  _segData = { activities: activities, visits: visits, tasks: tasks, leadId: lead.id, range: null };
  var tareasAbiertas = (tasks || []).filter(function (t) { return t.status === 'pendiente' || t.status === 'en_progreso'; }).length;
  return '' +
    '<div class="crm-tab-content" id="crmTab-data">' +
      '<div class="crm-side-section">' +
        '<div class="crm-side-fields">' +
          '<div class="crm-side-field-row">' +
            sideField('Nombre', 'crmDtlName', 'text', lead.full_name) +
            sideField('Email', 'crmDtlEmail', 'email', lead.email) +
          '</div>' +
          '<div class="crm-side-field-row">' +
            /* C8 (auditoría CRM 19/12/2026, observación DOCUMENTADA): el panel
           UNIFICA teléfono/WhatsApp en un solo campo (pre-llena con
           whatsapp || phone). Al guardar, AMBAS columnas toman el valor del
           campo: si el lead tenía dos números distintos, el otro se sobrescribe.
           Diseño intencional de campo único — no "arreglar" sin decisión del dueño. */
        sideField('Teléfono / WhatsApp', 'crmDtlPhone', 'text', lead.whatsapp || lead.phone) +
            '<div class="crm-side-field"><span class="crm-side-field-label">Contacto preferido</span>' +
              /* C9 (auditoría CRM 19/12/2026, observación DOCUMENTADA): sin
                 preferred_contact_method + con WhatsApp → el select pre-selecciona
                 "WhatsApp" y CUALQUIER guardado materializa esa inferencia en la
                 columna. Autocompletado amable — no cambiar sin decisión de producto. */
              '<select class="crm-field-input crm-field-input--select" id="crmDtlPrefContact">' +
              '<option value="">&#8212;</option>' +
              '<option value="phone"' + (lead.preferred_contact_method === 'phone' ? ' selected' : '') + '>Teléfono</option>' +
              '<option value="whatsapp"' + (lead.preferred_contact_method === 'whatsapp' || (!lead.preferred_contact_method && lead.whatsapp) ? ' selected' : '') + '>WhatsApp</option>' +
              '<option value="email"' + (lead.preferred_contact_method === 'email' ? ' selected' : '') + '>Email</option></select></div>' +
          '</div>' +
          '<div class="crm-side-field-row">' +
            '<div class="crm-side-field"><span class="crm-side-field-label">Origen</span><select class="crm-field-input crm-field-input--select" id="crmDtlOrigin">' + oopts + '</select></div>' +
            '<div class="crm-side-field"><span class="crm-side-field-label" title="La operación (compra/venta/alquiler) se completa sola según el tipo">Tipo cliente / operación</span><select class="crm-field-input crm-field-input--select" id="crmDtlTipoCliente"><option value="">&#8212;</option>' + tcOpts + '</select></div>' +
          '</div>' +
          '<div class="crm-side-field-row">' +
            '<div class="crm-side-field"><span class="crm-side-field-label">Agente</span><select class="crm-field-input crm-field-input--select" id="crmDtlAgent"><option value="">Sin agente</option>' + aopts + '</select></div>' +
            /* P1-6: un lead en espera NO tiene select de etapa — la etapa se
               cambia con "Reactivar" (vuelve a la etapa previa). Si el select
               no existe, `collectSideForm` conserva la etapa actual. */
            (normalizeStage(lead.stage || 'nuevo') === 'en_espera'
              ? '<div class="crm-side-field"><span class="crm-side-field-label">Estado</span><div class="crm-side-field-value">En espera — usá "Reactivar" para volver al embudo</div></div>'
              : '<div class="crm-side-field"><span class="crm-side-field-label">Estado</span><select class="crm-field-input crm-field-input--select" id="crmDtlStatus">' + sopts + '</select></div>') +
          '</div>' +
        '</div></div>' +
      '<div class="crm-side-section"><h4 class="crm-side-section-title">Notas</h4>' +
        '<div class="crm-side-fields"><textarea class="crm-field-input" id="crmDtlNotes" rows="4" placeholder="Notas internas del lead...">' + esc(lead.notes || '') + '</textarea></div>' +
      '</div>' +
    '</div>' +
    '<div class="crm-tab-content" id="crmTab-tasks" style="display:none;">' +
      '<div class="crm-task-form">' +
        '<div class="crm-task-chips" id="ltfActionChips">' +
          '<button type="button" class="crm-task-chip is-active" data-lta="contact"><i class="fas fa-phone-volume"></i> Follow up</button>' +
          '<button type="button" class="crm-task-chip" data-lta="visit"><i class="fas fa-house-user"></i> Visita</button>' +
          '<button type="button" class="crm-task-chip" data-lta="note"><i class="fas fa-note-sticky"></i> Nota</button>' +
          '<button type="button" class="crm-task-chip crm-task-chip--danger" data-lta="lost"><i class="fas fa-ban"></i> Perdido</button>' +
        '</div>' +
        '<input type="hidden" id="leadTaskAction" value="contact">' +
        '<div class="crm-side-field-row">' +
          '<div class="crm-side-field" id="ltfContactType"><span class="crm-side-field-label">Tipo de contacto</span>' +
            '<select class="crm-field-input crm-field-input--select" id="leadTaskContactType">' +
              '<option value="telefono">Teléfono</option>' +
              '<option value="whatsapp" selected>WhatsApp</option>' +
              '<option value="email">Mail</option>' +
            '</select></div>' +
          '<div class="crm-side-field" id="ltfPropWrap" style="display:none;"><span class="crm-side-field-label">Propiedad *</span>' +
            '<select class="crm-field-input crm-field-input--select" id="leadTaskProp">' + propOpts + '</select></div>' +
        '</div>' +
        '<div class="crm-side-field" style="margin-bottom:10px;">' +
          '<span class="crm-side-field-label" id="leadTaskDescLabel">Descripción de la tarea *</span>' +
          '<textarea class="crm-field-input" id="leadTaskDesc" rows="1" placeholder="Ej: Llamar al cliente para confirmar interés…"></textarea></div>' +
        '<div class="crm-side-field-row" id="ltfDuePrioRow">' +
          '<div class="crm-side-field" id="ltfDueWrap"><span class="crm-side-field-label" id="leadTaskDueLabel">Fecha límite *</span><input class="crm-field-input" id="leadTaskDue" type="datetime-local"></div>' +
          '<div class="crm-side-field" id="ltfPrioWrap"><span class="crm-side-field-label">Prioridad</span>' +
            '<div class="crm-prio-auto" id="leadTaskPrioBadge"><i class="fas fa-gauge"></i> <span id="leadTaskPrioText">Se asigna según la fecha límite</span></div>' +
            '<input type="hidden" id="leadTaskPriority" value="media">' +
          '</div>' +
        '</div>' +
        '<div class="crm-side-field-row">' +
          '<div class="crm-side-field" id="ltfRemWrap"><span class="crm-side-field-label">Recordatorio (antes de vencer)</span>' +
            '<select class="crm-field-input crm-field-input--select" id="leadTaskRemind">' +
              '<option value="30">30 min</option>' +
              '<option value="60">1 hora</option>' +
              '<option value="180">3 horas</option>' +
              '<option value="1440" selected>1 día</option>' +
              '<option value="2880">2 días</option>' +
              '<option value="4320">3 días</option>' +
            '</select>' +
            '<span class="crm-field-hint" id="leadTaskRemindHint" style="display:none;"></span></div>' +
        '</div>' +
        '<div style="display:flex; justify-content:flex-end; margin-top:10px;">' +
          '<button type="button" class="btn-luxury-action" id="leadTaskAddBtn"><i class="fas fa-plus"></i> <span id="leadTaskAddLabel">Agregar Tarea</span></button>' +
        '</div>' +
      '</div>' +
      '<div class="crm-tasks-grid">' +
        '<div class="crm-tasks-col">' +
          '<div class="crm-seg-head">' +
            '<h4 class="crm-side-section-title crm-seg-title"><i class="fas fa-stream"></i> Seguimiento' +
              '<span class="crm-seg-badges">' +
                '<span class="crm-seg-badge" id="crmSegTareasBadge">' + tareasAbiertas + (tareasAbiertas === 1 ? ' tarea abierta' : ' tareas abiertas') + '</span>' +
                '<span class="crm-seg-badge crm-seg-badge--soft" id="crmSegHistBadge">' + histCount + (histCount === 1 ? ' registro' : ' registros') + '</span>' +
              '</span>' +
            '</h4>' +
            '<div class="crm-seg-filtros" role="group" aria-label="Filtrar seguimiento">' +
              '<button type="button" class="crm-seg-chip is-active" data-seg-filter="todo">Todo</button>' +
              '<button type="button" class="crm-seg-chip" data-seg-filter="tareas">Tareas</button>' +
              '<button type="button" class="crm-seg-chip" data-seg-filter="actividad">Actividad</button>' +
              '<select id="crmSegDateFilter" title="Rango de fechas" style="margin-left:6px; padding:2px 8px; font-size:11px; border:1px solid var(--border-input); border-radius:999px; background:transparent; color:var(--text-secondary);">' +
                '<option value="">Todo el tiempo</option>' +
                '<option value="week">Últimos 7 días</option>' +
                '<option value="month">Últimos 30 días</option>' +
              '</select>' +
            '</div>' +
          '</div>' +
          '<div class="crm-timeline crm-timeline--seguimiento">' + segHtml + '</div>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="crm-tab-content" id="crmTab-props" style="display:none;">' +
      suggestHtml +
      '<div class="crm-side-section">' +
        '<div class="crm-side-fields"><div id="crmDtlPropsWrap">' + ph +
          '<div class="crm-prop-add">' +
            '<input class="crm-field-input" id="crmDtlPropSearch" placeholder="Buscar propiedad por título...">' +
            '<button class="btn-action" id="crmDtlAddProp"><i class="fas fa-plus"></i></button></div>' +
          '</div></div></div>' +
      offerHtml +
    '</div>';
}
/* Calcula la altura disponible para el grid de tareas/historial y la asigna.
   Se llama al abrir el panel, al cambiar de pestaña y al cambiar el modo del form. */
function adjustTasksGridLayout(panel) {
  var grid = panel.querySelector('.crm-tasks-grid');
  var body = panel.querySelector('.crm-side-body');
  var form = grid ? grid.previousElementSibling : null;
  if (!grid || !body || !form) return;
  var bodyH = body.clientHeight;
  var formH = form.offsetHeight;
  var gridTop = grid.getBoundingClientRect().top - body.getBoundingClientRect().top;
  var tabsH = gridTop - formH; /* contacto + tabs + margen arriba del grid */
  var saveBtn = panel.querySelector('.crm-side-save');
  var saveH = saveBtn ? saveBtn.offsetHeight + 16 : 30; /* + margen */
  var gridH = bodyH - gridTop - saveH;
  if (gridH < 120) gridH = 120;
  grid.style.height = gridH + 'px';
}

function bindSideTabs(panel) {
  panel.querySelectorAll('.crm-tab-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var tab = this.dataset.crmTab;
      panel.querySelectorAll('.crm-tab-btn').forEach(function (b) { b.classList.remove('is-active'); });
      this.classList.add('is-active');
      panel.querySelectorAll('.crm-tab-content').forEach(function (c) { c.style.display = 'none'; });
      var target = panel.querySelector('#crmTab-' + tab);
      if (target) target.style.display = 'block';
      if (tab === 'tasks') setTimeout(function () { adjustTasksGridLayout(panel); }, 50);
    });
  });
}
function sideField(label, id, type, val) {
  var v = (val !== null && val !== undefined) ? String(val) : '';
  return '<div class="crm-side-field"><span class="crm-side-field-label">' + label + '</span>' +
    (type === 'number'
      ? '<input class="crm-field-input" id="' + id + '" type="number" value="' + v + '">'
      : '<input class="crm-field-input" id="' + id + '" type="' + type + '" value="' + esc(v) + '">') + '</div>';
}
function buildTimelineHTML(acts) {
  if (!acts || !acts.length) return '<div class="crm-timeline-empty">Sin actividad registrada.</div>';
  var cls = { call: 'crm-dot-call', note: 'crm-dot-note', email: 'crm-dot-email', visit: 'crm-dot-visit', followup: 'crm-dot-fup', status_change: 'crm-dot-status' };
  return acts.map(function (a) {
    var dc = cls[a.activity_type] || cls.note;
    return '<div class="crm-interaction"><span class="crm-interaction-dot ' + dc + '"></span><div class="crm-interaction-body">' +
      '<strong>' + esc(a.title || a.activity_type || '') + '</strong>' +
      '<div class="crm-interaction-text">' + esc(a.description || '') + '</div>' +
      '<div class="crm-interaction-date">' + fmtDateTime(a.created_at) + '</div></div></div>';
  }).join('');
}


function bindSideSave(lead, panel) {
  var btn = panel.querySelector('#crmSideSaveBtn');
  if (!btn) return;
  var originalStage = lead.stage || 'nuevo';
  btn.addEventListener('click', async function () {
    var d = collectSideForm(panel, lead);
    if (!d.full_name) { toast('El nombre es obligatorio.', 'error'); return; }
    var stageChanged = d.stage && normalizeStage(d.stage) !== normalizeStage(originalStage);
    var lostDetailToSave = null;
    var lostResult = null;

    function cancelarPerdido() {
      var stageSel = panel.querySelector('#crmDtlStatus');
      if (stageSel) stageSel.value = normalizeStage(originalStage);
      btn.disabled = false;
      btn.textContent = 'Guardar cambios';
    }

    /* Razón de pérdida obligatoria: si el nuevo estado es cerrado_perdido
       y no lo estaba antes, pedir la razón antes de guardar. */
    if (stageChanged && normalizeStage(d.stage) === 'cerrado_perdido' && normalizeStage(originalStage) !== 'cerrado_perdido') {
      lostResult = await showLostReasonModal();
      if (!lostResult) { cancelarPerdido(); return; }
      d.lost_reason = lostResult.reason;
      /* FIX 2026-10-26 (bug silencioso): el detalle escrito para "Otro" por
         esta vía se descartaba — nunca se persistía. Se guarda tras el update
         exitoso para no dejar nota huérfana si el guardado falla. */
      lostDetailToSave = lostResult;
      toast('Razón registrada: ' + lostResult.label, 'info');
    }

    /* 28/11/2026: un lead historial YA perdido pero sin motivo también lo
       completa al guardar. Antes sólo se pedía si la etapa CAMBIABA, así que
       editar cualquier otro campo de esos leads dejaba el hueco intacto. */
    if (!lostResult && normalizeStage(d.stage) === 'cerrado_perdido' && !lead.lost_reason) {
      lostResult = await showLostReasonModal();
      if (!lostResult) { cancelarPerdido(); return; }
      d.lost_reason = lostResult.reason;
      lostDetailToSave = lostResult;
      toast('Razón registrada: ' + lostResult.label, 'info');
    }

    /* Recuperar lead: si estaba perdido y cambia a otro estado, limpiar la razón */
    if (stageChanged && normalizeStage(originalStage) === 'cerrado_perdido' && normalizeStage(d.stage) !== 'cerrado_perdido') {
      d.lost_reason = null;
    }

    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Guardando...';
    try {
      var r = await db().from('leads').update(d).eq('id', lead.id);
      if (r.error) { throw new Error(r.error.message); }
      /* Nota del motivo de pérdida (vía dropdown): recién tras guardar bien */
      if (lostDetailToSave && lostDetailToSave.detail) {
        try {
          await db().from('lead_activities').insert([{ lead_id: lead.id, activity_type: 'note', title: 'Motivo del rechazo: ' + lostDetailToSave.label, description: lostDetailToSave.detail }]);
        } catch (e) { console.warn('[crm] lost detail note:', e.message); }
      }
      if (stageChanged) {
        await db().from('lead_activities').insert([{
          lead_id: lead.id,
          activity_type: 'status_change',
          title: 'Cambio de estado: ' + (STATUS_LABELS[normalizeStage(originalStage)] || originalStage) + ' -> ' + (STATUS_LABELS[normalizeStage(d.stage)] || d.stage)
        }]);
        await markLeadContacted(lead.id);
      }
      if (stageChanged && normalizeStage(d.stage) === 'cerrado_ganado' && !d.estimated_value && !lead.estimated_value) {
        /* C4 (auditoría CRM 19/12/2026): diálogo del panel (convención del
           módulo); nativo sólo como fallback defensivo (typeof). */
        var val = typeof window.showInputPrompt === 'function'
          ? await window.showInputPrompt({ title: 'Operación ganada', message: 'Valor final de la operación (USD, opcional):', icon: 'fas fa-hand-holding-dollar', placeholder: 'Ej: 250000', confirmText: 'Guardar valor' })
          : prompt('Valor final de la operación (USD, opcional):');
        if (val !== null && val.trim() !== '') {
          var num = parseFloat(val.replace(/[^\d.]/g, ''));
          if (isFinite(num) && num > 0) {
            var rEst = await db().from('leads').update({ estimated_value: num }).eq('id', lead.id);
            if (!rEst.error) {
              lead.estimated_value = num;
              /* C5 (auditoría CRM 19/12/2026): fuera la referencia muerta a
                 #crmDtlEstValue (ese input inline ya no existe — el valor se
                 pide por diálogo; el panel lo refleja en el próximo refresh). */
              toast('Valor de cierre guardado (USD ' + num.toLocaleString('es-AR') + ').', 'success');
            }
          }
        }
      }
      toast('Prospecto actualizado.', 'success');
      _selectedLeadId = lead.id;
      await loadLeads();
      panel.querySelector('.crm-side-title').textContent = d.full_name;
      var dot = panel.querySelector('.crm-status-dot');
      if (dot) dot.className = 'crm-status-dot crm-status-dot--' + normalizeStage(d.stage || originalStage);
      /* Refrescar el badge de prioridad del panel tras guardar (03/12/2026):
         el trigger compute_lead_score recalcula en la DB; se relee el valor
         actualizado y se actualiza el badge en caliente. */
      try {
        var scoreRes = await db().from('leads').select('lead_score').eq('id', lead.id).single();
        var prBadge = panel.querySelector('#crmSidePriority');
        if (prBadge && scoreRes && scoreRes.data) {
          var newScore = scoreRes.data.lead_score;
          var newPr = getPriority(newScore);
          prBadge.className = 'crm-priority crm-priority--' + newPr;
          prBadge.textContent = getPriorityLabel(newPr);
          prBadge.title = 'Prioridad ' + (newScore ?? 0) + '/100';
        }
      } catch (_) { /* no bloquea el guardado si el badge no refresca */ }
    } catch (e) {
      toast('Error: ' + e.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Guardar cambios';
    }
  });
}

function collectSideForm(panel, lead) {
  function v(id) { var el = panel.querySelector('#' + id); return el ? (el.value.trim() || null) : null; }
  var tipo = v('crmDtlTipoCliente');
  return {
    full_name: v('crmDtlName'),
    email: v('crmDtlEmail'),
    /* C8 (2026-12-19): campo único "Teléfono / WhatsApp" — ambas columnas
       toman el mismo valor (el campo pre-llena con whatsapp || phone). */
    phone: v('crmDtlPhone'),
    whatsapp: v('crmDtlPhone'),
    preferred_contact_method: v('crmDtlPrefContact'),
    /* P1-6: si el lead está en espera el <select> de etapa no existe → se
       conserva la etapa actual (si no, el guardado la pisaría con NULL). */
    stage: v('crmDtlStatus') || (lead && lead.stage) || null,
    source: v('crmDtlOrigin'),
    tipo_cliente: tipo,
    /* Un solo campo editable: la operación se deriva del tipo. Si no hay tipo,
       se conserva la operación vieja para no pisar datos heredados.
       'colega' no deriva operación → se conserva la que ya tenía el lead. */
    operation_type: (tipo ? operationFromTipoCliente(tipo) : null) || ((lead && lead.operation_type) || null),
    assigned_to: v('crmDtlAgent') || null,
    notes: v('crmDtlNotes')
  };
}

async function deleteLead(id) {
  /* C4 (auditoría CRM 19/12/2026): diálogo del panel (convención) + typos
     corregidos ("Se marcará como baja lógica"). */
  var okDelete = typeof window.showConfirmDialog === 'function'
    ? await window.showConfirmDialog({ title: 'Eliminar prospecto', message: '¿Eliminar este prospecto? Se marcará como baja lógica (queda en la papelera, restaurable).', icon: 'fas fa-trash-can', confirmText: 'Eliminar', danger: true })
    : confirm('¿Eliminar este prospecto? Se marcará como baja lógica.');
  if (!okDelete) return;
  try {
    var r = await db().from('leads').update({ deleted_at: new Date().toISOString() }).eq('id', id);
    if (r.error) throw new Error(r.error.message);
    toast('Prospecto eliminado.', 'success');
    closeDetailPanel();
    await loadLeads();
  } catch (e) { toast('Error: ' + e.message, 'error'); }
}

async function restoreLead(id) {
  try {
    var r = await db().from('leads').update({ deleted_at: null }).eq('id', id);
    if (r.error) throw new Error(r.error.message);
    toast('Prospecto restaurado.', 'success');
    closeDetailPanel();
    await loadLeads();
  } catch (e) { toast('Error: ' + e.message, 'error'); }
}

/* -- Propiedades vinculadas -- */
async function unlinkProperty(leadId, propertyId, panel) {
  try {
    var r = await db().from('lead_properties').delete().eq('lead_id', leadId).eq('property_id', propertyId);
    if (r.error) throw new Error(r.error.message);
    toast('Propiedad removida.', 'success');
    var props = await getLeadProps(leadId);
    rerenderProps(panel, leadId, props);
  } catch (e) { toast('Error: ' + e.message, 'error'); }
}

function rerenderProps(panel, leadId, props) {
  var wrap = panel.querySelector('#crmDtlPropsWrap');
  if (!wrap) return;
  var ph = !props || !props.length
    ? '<div class="crm-side-field-value">Sin propiedades vinculadas</div>'
    : props.map(function (p) {
        return '<div class="crm-prop-item"><span>' + esc(p.property_title || 'Propiedad') + '</span>' +
          '<button class="btn-action danger" data-action="removeProp" data-prop-id="' + p.property_id + '" title="Quitar"><i class="fas fa-times"></i></button></div>';
      }).join('');
  wrap.innerHTML = ph +
    '<div class="crm-prop-add">' +
      '<input class="crm-field-input" id="crmDtlPropSearch" placeholder="Buscar propiedad por título...">' +
      '<button class="btn-action" id="crmDtlAddProp"><i class="fas fa-plus"></i></button></div>';
  wrap.querySelectorAll('[data-action="removeProp"]').forEach(function (b) {
    b.addEventListener('click', function () { unlinkProperty(leadId, this.dataset.propId, panel); });
  });
  bindPropSearch(panel, leadId);
}

function bindPropSearch(panel, leadId) {
  var btn = panel.querySelector('#crmDtlAddProp');
  var inp = panel.querySelector('#crmDtlPropSearch');
  if (!btn || !inp) return;
  var activeIdx = -1;
  function fmtPrice(p) {
    if (p.price_usd) return (p.price_currency === 'ARS' ? '$ ' : 'US$ ') + Number(p.price_usd).toLocaleString('es-AR');
    if (p.price) return (p.price_currency === 'USD' ? 'US$ ' : '$ ') + Number(p.price).toLocaleString('es-AR');
    return 'Consultar';
  }
  function renderResults(list, query) {
    document.querySelectorAll('.crm-prop-results').forEach(function (el) { el.remove(); });
    activeIdx = -1;
    var wrap = document.createElement('div');
    wrap.className = 'crm-prop-results';
    // position:fixed para que el dropdown no quede recortado por el overflow del panel
    var row = inp.closest('.crm-prop-add') || inp;
    var rect = row.getBoundingClientRect();
    wrap.style.position = 'fixed';
    wrap.style.left = rect.left + 'px';
    wrap.style.top = (rect.bottom + 8) + 'px';
    wrap.style.width = Math.min(rect.width, 1400) + 'px';
    wrap.style.right = 'auto';
    // el panel usa --z-modal (100000): sin override el dropdown fijo queda detrás
    wrap.style.zIndex = '100001';
    var maxH = Math.max(200, window.innerHeight - rect.bottom - 20);
    wrap.style.maxHeight = Math.min(460, maxH) + 'px';
    // react-doctor-disable-next-line dangerous-html-sink -- list.length/query se escapan con esc() antes de inyectar
    var q = panel.querySelector('#crmDtlPropSearch') ? (panel.querySelector('#crmDtlPropSearch').value || '') : '';
    var header = document.createElement('div');
    header.className = 'crm-prop-results-count';
    header.innerHTML = list.length
      ? '<span>' + list.length + ' resultado' + (list.length === 1 ? '' : 's') + (query ? ' para “' + esc(query) + '”' : '') + '</span><b><i class="fas fa-arrow-pointer"></i> Click o Enter</b>'
      : '<span>Sin resultados para “' + esc(query || '') + '”</span>';
    wrap.appendChild(header);
    if (!list.length) {
      document.body.appendChild(wrap);
      attachClose(wrap);
      return;
    }
    list.forEach(function (p, i) {
      var b = document.createElement('button');
      b.className = 'crm-prop-result-btn';
      b.type = 'button';
      b.dataset.idx = i;
      var imgUrl = (p.image_urls && p.image_urls[0]) ? safeCssUrl(p.image_urls[0]) : '';
      var thumb = imgUrl
        ? '<span class="crm-prop-result-thumb" style="background-image:url(' + imgUrl + ')"></span>'
        : '<span class="crm-prop-result-thumb"><i class="fas fa-home"></i></span>';
      b.innerHTML = thumb +
        '<span class="crm-prop-result-text">' +
          '<span class="crm-prop-result-title">' + esc(p.title || 'Propiedad') + '</span>' +
          '<span class="crm-prop-result-code">' + esc(p.property_code || '—') + '</span>' +
        '</span>' +
        '<span class="crm-prop-result-price">' + fmtPrice(p) + '</span>' +
        '<span class="crm-prop-result-check"><i class="fas fa-plus"></i></span>';
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        linkProperty(leadId, p.id, panel);
        inp.focus();
      });
      wrap.appendChild(b);
    });
    document.body.appendChild(wrap);
    attachClose(wrap);
  }
  function attachClose(wrap) {
    function closeOnOutside(e) {
      if (!wrap.contains(e.target) && !inp.contains(e.target)) {
        wrap.remove();
        document.removeEventListener('click', closeOnOutside, true);
        document.removeEventListener('keydown', closeOnKey, true);
      }
    }
    function closeOnKey(e) {
      if (e.key === 'Escape') { wrap.remove(); document.removeEventListener('click', closeOnOutside, true); document.removeEventListener('keydown', closeOnKey, true); }
    }
    setTimeout(function () {
      document.addEventListener('click', closeOnOutside, true);
      document.addEventListener('keydown', closeOnKey, true);
    }, 0);
  }
  inp.addEventListener('keydown', function (e) {
    var wrap = document.querySelector('.crm-prop-results');
    if (!wrap) return;
    var items = wrap.querySelectorAll('.crm-prop-result-btn');
    if (!items.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = e.key === 'ArrowDown'
        ? Math.min(activeIdx + 1, items.length - 1)
        : Math.max(activeIdx - 1, -1);
      items.forEach(function (el, i) { el.classList.toggle('is-active', i === activeIdx); });
      if (items[activeIdx]) items[activeIdx].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && activeIdx >= 0 && items[activeIdx]) {
      e.preventDefault();
      items[activeIdx].click();
    }
  });
  var timer;
  function doSearch(val) {
    /* FIX 2026-10-21: solo % — el _ es wildcard inofensivo de ilike.
       C1 (auditoría CRM 19/12/2026): , ( ) también (sintaxis de or() de PostgREST). */
    var q = val.trim().replace(/[%]/g, ' ').replace(/[,()]/g, ' ');
    if (q.length < 2) {
      document.querySelectorAll('.crm-prop-results').forEach(function (el) { el.remove(); });
      return;
    }
    db().from('properties').select('id, title, property_code, image_urls, price_usd, price, price_currency, zone, address')
      .or('title.ilike.%' + q + '%,property_code.ilike.%' + q + '%,zone.ilike.%' + q + '%,address.ilike.%' + q + '%').limit(12)
      .then(function (r) { renderResults(r.data || [], q); })
      .catch(function (e) { console.warn('[crm] búsqueda de propiedades:', e && e.message); }); /* C10: el fallo deja rastro (antes catch vacío) */
  }
  inp.addEventListener('input', function () {
    clearTimeout(timer);
    var val = this.value;
    timer = setTimeout(function () { doSearch(val); }, 250);
  });
  inp.addEventListener('focus', function () {
    if (this.value.trim().length >= 2) doSearch(this.value);
  });
  btn.addEventListener('click', function () { doSearch(inp.value); });
}

async function linkProperty(leadId, propertyId, panel) {
  try {
    var r = await db().from('lead_properties').insert([{ lead_id: leadId, property_id: propertyId }]);
    if (r.error) throw new Error(r.error.message);
    toast('Propiedad agregada.', 'success');
    var dd = document.querySelectorAll('.crm-prop-results'); dd.forEach(function (el) { el.remove(); });
    var inp = panel.querySelector('#crmDtlPropSearch'); if (inp) inp.value = '';
    var props = await getLeadProps(leadId);
    rerenderProps(panel, leadId, props);
    await db().from('lead_activities').insert([{ lead_id: leadId, activity_type: 'note', title: 'Propiedad vinculada' }]).then(function () {}, function () {});
  } catch (e) { toast('Error: ' + e.message, 'error'); }
}

/* -- Init -- */
function init() {
  /* Re-entrada: cargar la vista que corresponde al modo activo (#27) — antes
     forzaba loadLeads() y si venías de Propietarios la lista quedaba vieja. */
  if (__initialized) { _loadCurrentView(); return; }
  __initialized = true;
  var btn = $id('btnNewLead');
  if (btn && !btn.dataset.crmBound) { btn.dataset.crmBound = '1'; /* el modal existente hace submit a loadCRM */ }
  /* Mi bandeja (2026-11-26): un lugar con TODO lo que hay que atender hoy. */
  var bandejaBtn = $id('crmBandejaBtn');
  if (bandejaBtn && !bandejaBtn.dataset.crmBound) {
    bandejaBtn.dataset.crmBound = '1';
    bandejaBtn.addEventListener('click', openBandeja);
  }
  /* "Mi día" (P1-8, 2026-11-27): las 3 acciones más urgentes del día. */
  var miDiaBtn = $id('crmMiDiaBtn');
  if (miDiaBtn && !miDiaBtn.dataset.crmBound) {
    miDiaBtn.dataset.crmBound = '1';
    miDiaBtn.addEventListener('click', openMiDia);
  }
  /* Bandeja "Siguiente acción" (28/11/2026): misma RPC `mi_dia` y misma
     lógica de `siguientesAccionesDe()` de la ficha, agrupada por lead. */
  var sigBtn = $id('crmSiguienteBtn');
  if (sigBtn && !sigBtn.dataset.crmBound) {
    sigBtn.dataset.crmBound = '1';
    sigBtn.addEventListener('click', openSiguienteAccion);
  }
  /* "Cierre de día" (28/11/2026): las 4 colas en un solo lugar. */
  var cierreBtn = $id('crmCierreDiaBtn');
  if (cierreBtn && !cierreBtn.dataset.crmBound) {
    cierreBtn.dataset.crmBound = '1';
    cierreBtn.addEventListener('click', openCierreDia);
  }
  /* Duplicados (2026-11-26): detección + fusión (sólo super_admin/broker). */
  var dupBtn = $id('crmDuplicadosBtn');
  if (dupBtn && !dupBtn.dataset.crmBound) {
    dupBtn.dataset.crmBound = '1';
    dupBtn.addEventListener('click', openDuplicados);
  }
  /* Capa B / mejora 2: el aviso inline del buscador abre el overlay de fusión
     existente. Delegado en el contenedor: el hint se vuelve a dibujar. */
  var dupHint = $id('crmDupHint');
  if (dupHint && !dupHint.dataset.dupBound) {
    dupHint.dataset.dupBound = '1';
    dupHint.addEventListener('click', function (e) {
      if (e.target.closest('[data-dup-hint-open]')) openDuplicados();
    });
  }
  /* Conversión por origen (2026-11-26): tablero de lectura. */
  var convBtn = $id('crmConversionBtn');
  if (convBtn && !convBtn.dataset.crmBound) {
    convBtn.dataset.crmBound = '1';
    convBtn.addEventListener('click', function () { openConversion(); });
  }
  var search = $id('crmSearch');
if (search) search.addEventListener('input', function () {
    clearTimeout(_searchTimer);
    _searchTimer = setTimeout(function () {
      _page = 1;
      if (_viewMode === 'owners') {
        _ownerSearch = search.value;
        _page = 1;
        loadOwners();
      } else if (_viewMode === 'personas') {
        /* Una sola búsqueda para las dos tablas (la vista lo resuelve). */
        loadPersonas();
      } else {
        loadLeads();
      }
    }, 350);
  });
  ['crmStatusFilter', 'crmOriginFilter', 'crmTipoOperacionFilter', 'crmTipoClienteFilter', 'crmAgentFilter'].forEach(function (id) {
    var el = $id(id);
    if (el) el.addEventListener('change', function () {
      /* Si el usuario cambia el origen a mano, el chip "ML sin responder" se
         apaga: el chip manda sobre el origen (si no, mostraría leads de otro
         origen con el rótulo de Mercado Libre). */
      if (id === 'crmOriginFilter') _resetMlUntouchedFilter();
      _page = 1; loadLeads();
    });
  });
  var orSel = $id('crmOriginFilter');
  if (orSel && !orSel.dataset.filled) {
    orSel.dataset.filled = '1';
    orSel.innerHTML = '<option value="">Todos los origenes</option>' +
      ORIGINS.map(function (o) { return '<option value="' + o + '">' + (ORIGIN_LABELS[o] || o) + '</option>'; }).join('');
  }
  var tpSel = $id('crmTipoOperacionFilter');
  if (tpSel && !tpSel.dataset.filled) {
    tpSel.dataset.filled = '1';
    tpSel.innerHTML = '<option value="">Todos</option>' +
      OPERATION_OPTS.map(function (t) { return '<option value="' + t + '">' + t.charAt(0).toUpperCase() + t.slice(1) + '</option>'; }).join('');
  }
  /* Filtro por tipo de cliente (2026-11-26): comprador / inquilino /
     corredor (colega) y el resto. */
  var tcSel = $id('crmTipoClienteFilter');
  if (tcSel && !tcSel.dataset.filled) {
    tcSel.dataset.filled = '1';
    tcSel.innerHTML = '<option value="">Tipo de cliente: todos</option>' +
      TIPO_CLIENTE_OPTS.map(function (t) { return '<option value="' + t + '">' + (TIPO_CLIENTE_LABELS[t] || t) + '</option>'; }).join('');
  }
  if (!$id('crmFollowupFilter') && $id('crmFollowupWrap')) {
    var wrap = $id('crmFollowupWrap');
    wrap.innerHTML = '<label class="crm-followup-chip">' +
      '<input type="checkbox" id="crmFollowupFilter">' +
      '<span>Solo con followup</span></label>';
  }
  var fup = $id('crmFollowupFilter');
  if (fup && !fup.dataset.bound) {
    fup.dataset.bound = '1';
    fup.addEventListener('change', function () { _hasFollowupFilter = !!this.checked; _page = 1; loadLeads(); });
  }
  /* Chip "ML sin responder (+48h)" (2026-11-02): la fuga comercial medida —
     leads de Mercado Libre sin contacto en 48 h. Reusa la clase del chip de
     followup (sin tocar admin.css). */
  if (!$id('crmMlUntouchedFilter') && $id('crmMlUntouchedWrap')) {
    $id('crmMlUntouchedWrap').innerHTML = '<label class="crm-followup-chip">' +
      '<input type="checkbox" id="crmMlUntouchedFilter">' +
      '<span>ML sin responder (+48h)</span></label>';
  }
  var mlUntouched = $id('crmMlUntouchedFilter');
  if (mlUntouched && !mlUntouched.dataset.bound) {
    mlUntouched.dataset.bound = '1';
    mlUntouched.addEventListener('change', function () {
      _mlUntouchedFilter = !!this.checked;
      _page = 1;
      loadLeads();
    });
  }
  /* Chip "Sin primer contacto" (auditoría 2026-12-02): leads abiertos que
     nunca fueron contactados, con conteo global en el propio chip. Mismo
     patrón que el chip ML (reusa .crm-followup-chip, sin tocar admin.css). */
  if (!$id('crmNoContactFilter') && $id('crmNoContactWrap')) {
    $id('crmNoContactWrap').innerHTML = '<label class="crm-followup-chip">' +
      '<input type="checkbox" id="crmNoContactFilter">' +
      '<span>Sin primer contacto<span id="crmNoContactCount"></span></span></label>';
  }
  var noContact = $id('crmNoContactFilter');
  if (noContact && !noContact.dataset.bound) {
    noContact.dataset.bound = '1';
    noContact.addEventListener('change', function () {
      _noContactFilter = !!this.checked;
      _page = 1;
      loadLeads();
    });
  }
  var oaSel = $id('crmOwnerAgentFilter');
  if (oaSel && !oaSel.dataset.bound) {
    oaSel.dataset.bound = '1';
    oaSel.addEventListener('change', function () { _ownerAgentFilter = this.value; _page = 1; loadOwners(); });
  }
  var oeSel = $id('crmOwnerExclFilter');
  if (oeSel && !oeSel.dataset.bound) {
    oeSel.dataset.bound = '1';
    oeSel.addEventListener('change', function () { _ownerExclFilter = this.value; _page = 1; loadOwners(); });
  }
  var otSel = $id('crmOwnerTaskFilter');
  if (otSel && !otSel.dataset.bound) {
    otSel.dataset.bound = '1';
    otSel.addEventListener('change', function () { _ownerTaskFilter = this.value; _page = 1; loadOwners(); });
  }
  /* Filtro de estado comercial del propietario (activos / desactivados / todos).
     Es DISTINTO de la papelera (que es la baja lógica, otro canal). */
  var osSel = $id('crmOwnerStatusFilter');
  if (osSel && !osSel.dataset.bound) {
    osSel.dataset.bound = '1';
    osSel.addEventListener('change', function () {
      _ownerStatusFilter = this.value || 'activos';
      _page = 1;
      syncKpiCards();
      loadOwners();
    });
  }
  var stSel = $id('crmStatusFilter');
  if (stSel && !stSel.dataset.filled) {
    stSel.dataset.filled = '1';
    stSel.innerHTML = '<option value="">Todos los estados</option>' +
      /* P1-6: el filtro SÍ incluye "en espera" (aunque no sea una etapa del
         embudo): los leads colgados tienen que poder encontrarse. */
      LEAD_STATUSES_ALL.map(function (s) { return '<option value="' + s + '">' + STATUS_LABELS[s] + '</option>'; }).join('');
  }
  var trashBtn = $id('crmTrashToggle');
  if (trashBtn && !trashBtn.dataset.bound) {
    trashBtn.dataset.bound = '1';
    trashBtn.addEventListener('click', function () {
      if (_viewMode === 'owners') {
        _ownerTrash = !_ownerTrash;
        _page = 1;
        closeDetailPanel();
        _syncTrashBtn();
        loadOwners();
        return;
      }
      _showTrash = !_showTrash;
      _kpiFilter = '';
      _resetMlUntouchedFilter();
      _page = 1;
      closeDetailPanel();
      _syncTrashBtn();
      var stFilter = $id('crmStatusFilter');
      if (stFilter) stFilter.disabled = _showTrash;
      syncKpiCards();
      loadLeads();
    });
  }
  /* Export CSV/PDF del padrón (funciones del engine admin-propietarios.js). */
  var ownersCsvBtn = $id('btnExportOwnersCsvCrm');
  if (ownersCsvBtn && !ownersCsvBtn.dataset.bound) {
    ownersCsvBtn.dataset.bound = '1';
    ownersCsvBtn.addEventListener('click', function () {
      if (window.adminApp && window.adminApp.exportOwnersCSV) window.adminApp.exportOwnersCSV();
    });
  }
  var ownersPdfBtn = $id('btnExportOwnersPdfCrm');
  if (ownersPdfBtn && !ownersPdfBtn.dataset.bound) {
    ownersPdfBtn.dataset.bound = '1';
    ownersPdfBtn.addEventListener('click', function () {
      if (window.adminApp && window.adminApp.exportOwnersPDF) window.adminApp.exportOwnersPDF();
    });
  }
  _bindViewModeToggle();
  bindKpiCards();
  syncKpiCards();
  /* #27: restaurar el último modo del CRM persistido (personas/leads/owners).
     Idea 1 (22/12/2026): sin elección explícita guardada el default es la
     vista unificada; un 'leads'/'owners' guardado es una elección explícita
     del usuario y se conserva. */
  try {
    var savedMode = localStorage.getItem('bh_crm_viewmode');
    /* Trial Idea 2 (27/12/2026): 'persona' también es un modo guardable; el
       default sigue siendo la vista unificada de la Idea 1. */
    _viewMode = (savedMode === 'leads' || savedMode === 'owners' || savedMode === 'persona') ? savedMode : 'personas';
    _syncHeader();
  } catch (_) { _viewMode = 'personas'; _syncHeader(); }
  var seqAtInit = _loadSeq;
  loadAgents().then(function () {
    /* Si un deep-link (#tab-leads/owners) ya disparó la carga, no pisarla. */
    if (seqAtInit !== _loadSeq) return;
    _loadCurrentView();
  });
}



/* -- Modo unificado (personas) vs Lead vs Propietario -- */
/* Idea 1 (22/12/2026): el toggle binario Leads↔Propietarios pasa a ser un
   switch segmentado de 3 vistas. 'personas' es la default; las otras dos son
   los modos especializados de siempre (mismos loaders, mismos guards). */
function _loadCurrentView() {
  if (_viewMode === 'owners') loadOwners();
  else if (_viewMode === 'persona') loadPersonasV2();
  else if (_viewMode === 'personas') loadPersonas();
  else loadLeads();
}
function _bindViewModeToggle() {
  var wrap = $id('crmViewSwitch');
  if (wrap && !wrap.dataset.crmBound) {
    wrap.dataset.crmBound = '1';
    wrap.querySelectorAll('[data-view]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var next = this.dataset.view;
        if (!next || next === _viewMode) return;
        closePersonV2Modal(); /* el overlay de persona no sobrevive al cambio de vista */
        _viewMode = next;
        try { localStorage.setItem('bh_crm_viewmode', _viewMode); } catch (_) {}
        _ownerSearch = '';
        _ownerAgentFilter = ''; _ownerExclFilter = ''; _ownerTaskFilter = ''; _ownerIdentityFilter = false;
        /* Al cambiar de vista el estado comercial vuelve a "activos" (el padrón
           operativo). El filtro de papelera es otro canal (baja lógica). */
        _ownerStatusFilter = 'activos';
        ['crmOwnerAgentFilter', 'crmOwnerExclFilter', 'crmOwnerTaskFilter', 'crmOwnerStatusFilter'].forEach(function (id) { var el = $id(id); if (el) el.value = id === 'crmOwnerStatusFilter' ? 'activos' : ''; });
        var sr = $id('crmSearch');
        if (sr) sr.value = '';
        _page = 1;
        /* Al cambiar de vista la papelera vuelve al estado activos (de ambos lados). */
        _showTrash = false; _ownerTrash = false;
        var stFilter = $id('crmStatusFilter');
        if (stFilter) stFilter.disabled = false;
        _syncTrashBtn();
        _syncHeader();
        _loadCurrentView();
      });
    });
  }
  var ownerBtn = $id('btnNewOwnerCrm');
  if (ownerBtn && !ownerBtn.dataset.crmBound) {
    ownerBtn.dataset.crmBound = '1';
    ownerBtn.addEventListener('click', function () {
      /* Alta directa vía engine del padrón (título y form correctos); el chip
         del dashboard queda como fallback si el engine no cargó. */
      if (window.adminApp && window.adminApp.openNewOwner) { window.adminApp.openNewOwner(); return; }
      var chip = document.querySelector('.quick-action-chip[data-action="openOwnerModal"]');
      if (chip) chip.click();
    });
  }
}
function _syncTrashBtn() {
  var btn = $id('crmTrashToggle');
  if (!btn) return;
  var on = _viewMode === 'owners' ? _ownerTrash : _showTrash;
  btn.classList.toggle('is-active', on);
  btn.innerHTML = on
    ? '<i class="fas fa-arrow-left"></i> Volver a activos'
    : '<i class="fas fa-trash-can"></i> Papelera';
  ['crmOwnerAgentFilter', 'crmOwnerExclFilter', 'crmOwnerTaskFilter', 'crmOwnerStatusFilter'].forEach(function (id) {
    var el = $id(id);
    if (el) el.disabled = _viewMode === 'owners' ? _ownerTrash : false;
  });
}
function _syncHeader() {
  var ownersMode = _viewMode === 'owners';
  var personasMode = _viewMode === 'personas';
  var persona2Mode = _viewMode === 'persona';
  var leadsMode = _viewMode === 'leads';
  var wrap = $id('crmViewSwitch');
  var newLead = $id('btnNewLead');
  var newOwnerCrm = $id('btnNewOwnerCrm');
  var titleEl = $id('crmTitle');
  var searchEl = $id('crmSearch');
  var leadOnly = ['crmStatusFilter', 'crmOriginFilter', 'crmTipoOperacionFilter', 'crmTipoClienteFilter', 'crmAgentFilter', 'crmFollowupWrap', 'crmMlUntouchedWrap', 'crmNoContactWrap'];
  var ownerOnly = ['crmOwnerAgentFilter', 'crmOwnerExclFilter', 'crmOwnerTaskFilter', 'crmOwnerStatusFilter'];
  if (wrap) {
    /* Switch segmentado (Idea 1, 22/12/2026): estado activo + aviso de tareas
       vencidas del modo contrario (pedido del empleador del toggle viejo: el
       segmento que NO estás viendo avisa si tiene vencidas). */
    var bc = (window.__BH && window.__BH.lastBadgeCounts) || {};
    wrap.querySelectorAll('[data-view]').forEach(function (b) {
      var v = b.dataset.view;
      b.classList.toggle('is-active', v === _viewMode);
      b.setAttribute('aria-current', v === _viewMode ? 'page' : 'false');
      var dot = b.querySelector('.crm-switch-dot');
      var count = 0;
      if (v === 'leads' && !leadsMode) count = bc.lead_tasks_overdue || 0;
      if (v === 'owners' && !ownersMode) count = bc.owner_tasks_overdue || 0;
      if (!dot) { dot = document.createElement('span'); dot.className = 'crm-switch-dot'; b.appendChild(dot); }
      dot.textContent = count > 0 ? String(count) : '';
      dot.style.display = count > 0 ? '' : 'none';
      b.title = v === 'personas' ? 'Una sola lista: interesados y propietarios'
        : v === 'persona' ? 'Idea 2 (trial): registro madre por persona — sólo super_admin'
        : v === 'leads' ? 'Pipeline de interesados'
        : 'Padrón de propietarios';
    });
  }
  if (newLead) newLead.style.display = leadsMode ? '' : 'none';
  /* Mi bandeja (2026-11-26): botón + contador con el cache del sidebar RPC. */
  var bandejaBtn = $id('crmBandejaBtn');
  if (bandejaBtn) bandejaBtn.style.display = leadsMode ? '' : 'none';
  pintarBadgeBandeja();
  /* "Mi día" (P1-8): sólo en el modo leads (es la agenda del agente). */
  var miDiaBtn = $id('crmMiDiaBtn');
  if (miDiaBtn) miDiaBtn.style.display = leadsMode ? '' : 'none';
  var sigBtn = $id('crmSiguienteBtn');
  if (sigBtn) sigBtn.style.display = leadsMode ? '' : 'none';
  var cierreBtn = $id('crmCierreDiaBtn');
  if (cierreBtn) cierreBtn.style.display = leadsMode ? '' : 'none';
  /* Duplicados (2026-11-26): mismo modo leads; gate de rol en la RPC. */
  var dupBtn = $id('crmDuplicadosBtn');
  if (dupBtn) dupBtn.style.display = leadsMode ? '' : 'none';
  var dupHintEl = $id('crmDupHint');
  if (dupHintEl && !leadsMode) dupHintEl.style.display = 'none';
  var convBtn = $id('crmConversionBtn');
  if (convBtn) convBtn.style.display = leadsMode ? '' : 'none';
  if (newOwnerCrm) newOwnerCrm.style.display = ownersMode ? '' : 'none';
  var tokenCrm = $id('btnGenerateTokenCrm');
  if (tokenCrm) tokenCrm.style.display = ownersMode ? '' : 'none';
  var csvCrm = $id('btnExportOwnersCsvCrm');
  var pdfCrm = $id('btnExportOwnersPdfCrm');
  if (csvCrm) csvCrm.style.display = ownersMode ? '' : 'none';
  if (pdfCrm) pdfCrm.style.display = ownersMode ? '' : 'none';
  /* La papelera no existe en la vista unificada (es un canal por tabla), ni en
     el trial de persona única (lee una vista de sólo lectura). */
  var trashBtn = $id('crmTrashToggle');
  if (trashBtn) trashBtn.style.display = (personasMode || persona2Mode) ? 'none' : '';
  var alertsEl = $id('crmOwnerAlerts');
  if (alertsEl && !ownersMode) alertsEl.style.display = 'none';
  if (searchEl) searchEl.placeholder = persona2Mode ? 'Buscar por nombre, email, teléfono o DNI/CUIT...' : personasMode ? 'Buscar en interesados y propietarios...' : ownersMode ? 'Buscar propietario, CUIT o inmueble...' : 'Buscar nombre, email o teléfono...';
  leadOnly.forEach(function (id) {
    var el = $id(id);
    if (el) el.style.display = leadsMode ? '' : 'none';
  });
  ownerOnly.forEach(function (id) {
    var el = $id(id);
    if (el) el.style.display = ownersMode ? '' : 'none';
  });
  if (titleEl) {
    /* Etiquetado simétrico Idea 1 / Idea 2 (pedido del empleador 28/12/2026):
       los DOS modos de personas se identifican igual para poder compararlos. */
    titleEl.textContent = persona2Mode ? 'Personas · Idea 2 (registro madre)'
      : personasMode ? 'Personas · Idea 1 (lista unificada)'
      : ownersMode ? 'Propietarios y Asignaciones' : 'Leads & CRM';
  }
  /* #46: breadcrumb del modo en el topbar. */
  if (window.__BH && window.__BH.setContext && !document.getElementById('crmSidePanel')?.classList.contains('open')) {
    window.__BH.setContext(ownersMode ? 'Propietarios' : null);
  }
  if (ownersMode) { _kpiFilter = ''; _resetMlUntouchedFilter(); }
  if (personasMode) {
    /* KPIs neutros del modo unificado (los valores los pone loadPersonas). */
    setKpiLabels(['Personas', 'Interesados', 'Propietarios', 'Vínculos']);
    setKpiColors('personas');
  }
  syncKpiCards();
}


/* ctypes */

/* Abre la vista Propietarios del CRM desde fuera del módulo (búsqueda global,
   accesos directos). Si viene ownerId, abre el editor del padrón directamente. */
function openOwners(ownerId) {
  _viewMode = 'owners';
  try { localStorage.setItem('bh_crm_viewmode', 'owners'); } catch (_) {}
  _ownerSearch = ''; _ownerAgentFilter = ''; _ownerExclFilter = ''; _ownerTaskFilter = '';
  _ownerIdentityFilter = false;
  _ownerStatusFilter = 'activos';
  ['crmOwnerAgentFilter', 'crmOwnerExclFilter', 'crmOwnerTaskFilter', 'crmOwnerStatusFilter'].forEach(function (id) { var el = $id(id); if (el) el.value = id === 'crmOwnerStatusFilter' ? 'activos' : ''; });
  var sr = $id('crmSearch');
  if (sr) sr.value = '';
  _page = 1;
  _showTrash = false; _ownerTrash = false; _kpiFilter = '';
  _resetMlUntouchedFilter();
  _syncTrashBtn();
  _syncHeader();
  loadOwners();
  if (ownerId && window.adminApp && window.adminApp.editOwner) window.adminApp.editOwner(ownerId, 'tasks');
}

/* #28: sub-vistas del CRM para deep-links compartibles (#tab-leads/owners).
   Va en BH_CRM porque admin-crm.js carga ANTES que admin-app.js (window.__BH
   todavía no existe en este scope al parsear) — navigateTo la busca acá. */
function handleSubView(tab, sub) {
  if (tab !== 'tab-leads') return false;
  if (sub === 'owners') { openOwners(); return true; }
  return false;
}

/* ============================================================
   SIGUIENTE MEJOR ACCIÓN (2026-11-26): tarjeta al tope de la ficha del lead.
   No inventa nada nuevo: sugiere lo que corresponde según los datos y cada
   botón ejecuta un flujo que ya existía (WhatsApp, visita, tarea, contactado,
   asignarme, sugerencias).
   ============================================================ */

/* Puras y testeables: devuelven hasta 3 acciones en orden de prioridad.
   Prioridad: sin dueño → tarea vencida → ML sin responder → sin contacto
   → visita próxima → contacto viejo → sugerencias → tarea nueva. */
function siguientesAccionesDe(lead, props, visits, tasks) {
  if (!lead) return [];
  /* Pedido del dueño (03/12/2026): un lead NUEVO sin agente asignado NO muestra
     próxima acción — primero hay que asignárselo a alguien (esa es la acción
     pendiente real). Antes sugería WhatsApp/visita/tarea a leads que nadie
     tenía asignados. */
  if (normalizeStage(lead.stage || 'nuevo') === 'nuevo' && !lead.assigned_to) return [];
  var acciones = [];
  /* P1-6: un lead colgado NO necesita acciones — sugerirle "mandar WhatsApp"
     o "tarea vencida" sería ruido (ya lo pausó el agente a propósito). Lo
     único que corresponde es poder reactivarlo. */
  if (normalizeStage(lead.stage || 'nuevo') === 'en_espera') {
    acciones.push({
      id: 'reactivar', label: 'Reactivar el lead', icon: 'fa-play',
      razon: 'Está en espera: vuelve solo a la bandeja cuando llega su fecha de regreso.'
    });
    return acciones;
  }
  var wa = waNumber(lead.whatsapp) || waNumber(lead.phone);
  var vivos = (tasks || []).filter(function (t) { return t.status === 'pendiente' || t.status === 'en_progreso'; });
  var tieneProps = (props || []).length > 0;

  if (!lead.assigned_to) {
    acciones.push({ id: 'asignarme', label: 'Asignármelo', icon: 'fa-user-check', razon: 'Nadie es dueño de este lead: el primero que lo atiende lo pierde.' });
  }
  if (vivos.length) {
    var t = vivos.slice().sort(function (a, b) {
      return (a.due_at ? new Date(a.due_at).getTime() : Infinity) - (b.due_at ? new Date(b.due_at).getTime() : Infinity);
    })[0];
    var vencida = t.due_at && new Date(t.due_at).getTime() < Date.now();
    acciones.push({
      id: 'tarea', label: vencida ? 'Tarea vencida: ' + (t.title || 'pendiente') : 'Tarea: ' + (t.title || 'pendiente'),
      icon: vencida ? 'fa-triangle-exclamation' : 'fa-list-check', tareaId: t.id,
      razon: vencida ? 'Venció ' + fmtDateTime(t.due_at) + ' — completala o reagendala.' : 'Vence ' + fmtDateTime(t.due_at) + '.'
    });
  } else if (lead.source === 'ml' && !lead.last_contacted_at) {
    acciones.push({
      id: 'whatsapp', label: 'Consultó por ML y nadie le respondió', icon: 'fa-comment-slash',
      razon: 'La fuga comercial medida: los leads de ML se pierden sin contacto. Escribile ahora.'
    });
  } else if (!lead.last_contacted_at) {
    acciones.push({
      id: 'whatsapp', label: 'Primer contacto', icon: 'fa-paper-plane',
      razon: 'Sin ningún contacto registrado. El primer mensaje resuelve la mayoría de los leads fríos.'
    });
  }
  var proxima = (visits || []).filter(function (v) { return v.status === 'pendiente' || v.status === 'confirmada'; })
    .sort(function (a, b) { return new Date(a.visit_date) - new Date(b.visit_date); })[0];
  if (proxima && proxima.visit_date && new Date(proxima.visit_date).getTime() - Date.now() < 2 * 86400000 && wa) {
    acciones.push({
      id: 'whatsapp', label: 'Confirmar la visita de ' + fmtDateTime(proxima.visit_date), icon: 'fa-calendar-check',
      razon: 'Visita próxima: sin confirmación se cae. Un mensaje ahora la salva.'
    });
  } else if (lead.last_contacted_at) {
    var dias = Math.floor((Date.now() - new Date(lead.last_contacted_at).getTime()) / 86400000);
    if (dias >= 7) {
      acciones.push({
        id: 'whatsapp', label: 'Sin contacto hace ' + dias + ' días', icon: 'fa-clock-rotate-left',
        razon: 'El seguimiento venció. Un mensaje corto reabre la conversación.'
      });
    }
  }
  if (!tieneProps && wa && acciones.length < 3) {
    acciones.push({
      id: 'sugerencias', label: propMatchesHay(lead) ? 'Ver propiedades que encajan' : 'Vincular una propiedad',
      icon: 'fa-wand-magic-sparkles',
      razon: 'Sin propiedad vinculada no hay qué mostrarle: el match por zona/presupuesto está a un clic.'
    });
  }
  if (acciones.length < 3 && vivos.length === 0) {
    acciones.push({
      id: 'tarea_nueva', label: 'Crear tarea de seguimiento', icon: 'fa-plus',
      razon: 'Sin próxima tarea el lead se enfría solo.'
    });
  }
  if (!wa && acciones.length && acciones[0].id === 'whatsapp') acciones.shift();
  return acciones.slice(0, 3);
}

function propMatchesHay(lead) {
  return !!(lead && (lead.preferred_zone || lead.preferred_type || lead.preferred_rooms || lead.budget_usd));
}

/* Render de la tarjeta: la acción #1 en grande, el resto como chips. */
function siguientesAccionesHtml(acciones, lead) {
  if (!acciones || !acciones.length) return '';
  var prim = acciones[0];
  var botones = acciones.map(function (a, i) {
    return '<button type="button" class="' + (i === 0 ? 'btn-luxury-action' : 'crm-contact-btn') + '" data-sig-accion="' + a.id + '"' +
      (a.tareaId ? ' data-sig-tarea="' + esc(a.tareaId) + '"' : '') +
      ' style="' + (i === 0 ? 'width:100%;justify-content:center;padding:11px 14px;font-size:12.5px;' : '') + '">' +
      '<i class="fas ' + a.icon + '"></i> ' + esc(a.label) + '</button>';
  }).join('');
  return '<div class="crm-side-section crm-sig-accion" style="background:rgba(31,200,195,0.06);border:1px solid rgba(31,200,195,0.25);border-radius:12px;">' +
    '<h4 class="crm-side-section-title" style="margin-bottom:6px;"><i class="fas fa-bolt" style="color:var(--accent); margin-right:4px;"></i> Siguiente acción</h4>' +
    '<div style="font-size:11px;color:var(--text-dim);margin-bottom:10px;">' + esc(prim.razon || '') + '</div>' +
    '<div style="display:flex;flex-direction:column;gap:6px;">' + botones + '</div>' +
  '</div>';
}

/* Un solo listener delegado por panel: cada acción ejecuta un flujo existente. */
function bindSiguientesAcciones(panel, lead) {
  var wrap = panel.querySelector('.crm-sig-accion');
  if (!wrap || wrap.dataset.sigBound) return;
  wrap.dataset.sigBound = '1';
  wrap.addEventListener('click', async function (e) {
    var btn = e.target.closest('[data-sig-accion]');
    if (!btn) return;
    var id = btn.getAttribute('data-sig-accion');
    if (id === 'whatsapp') {
      var wa = waNumber(lead.whatsapp) || waNumber(lead.phone);
      if (!wa) { toast('Sin número de WhatsApp.', 'error'); return; }
      var text = 'Hola ' + (lead.full_name || '').split(' ')[0] + ', te contacto de Bienenhaus Propiedades. ¿Seguís buscando? Te paso opciones que pueden encajar.';
      try {
        await db().from('lead_activities').insert([{ lead_id: lead.id, activity_type: 'note', title: 'WhatsApp enviado (siguiente acción)', description: text }]);
      } catch (e2) { /* el envío no se bloquea por el log */ }
      window.open('https://wa.me/' + wa + '?text=' + encodeURIComponent(text), '_blank', 'noopener');
      return;
    }
    if (id === 'visita') {
      if (window.adminApp && window.adminApp.openVisitModal) {
        window.adminApp.openVisitModal({
          lead_id: lead.id,
          client_name: lead.full_name || '',
          client_phone: lead.whatsapp || lead.phone || '',
          client_email: lead.email || ''
        });
      } else { toast('La agenda no está cargada.', 'error'); }
      return;
    }
    if (id === 'tarea') {
      /* La tarea sugerida es una PENDIENTE: abrir su formulario para
         completarla o reagendarla (mismo flujo del tab Tareas). */
      if (window.CrmTasks && window.CrmTasks.showTaskForm) {
        window.CrmTasks.showTaskForm(lead.id, btn.getAttribute('data-sig-tarea'), panel);
      } else { toast('El módulo de tareas no está cargado.', 'error'); }
      return;
    }
    if (id === 'tarea_nueva') {
      if (window.CrmTasks && window.CrmTasks.showTaskForm) window.CrmTasks.showTaskForm(lead.id, null, panel);
      return;
    }
    if (id === 'contactado') {
      try {
        await markLeadContacted(lead.id, lead.stage === 'nuevo' ? { stage: 'contactado' } : null);
        toast('Lead marcado como contactado.', 'success');
        btn.innerHTML = '<i class="fas fa-check"></i> Listo';
        await loadLeads();
      } catch (e) { toast('No se pudo marcar: ' + e.message, 'error'); }
      return;
    }
    if (id === 'reactivar') {
      /* P1-6: el lead vuelve a la etapa desde la que se colgó. */
      try {
        var r = await leadReactivar(lead.id);
        toast('Lead reactivado: ' + (STATUS_LABELS[r.stage] || r.stage) + '.', 'success');
        btn.innerHTML = '<i class="fas fa-check"></i> Reactivado';
        await loadLeads();
      } catch (e) { toast('No se pudo reactivar: ' + e.message, 'error'); }
      return;
    }
    if (id === 'asignarme') {
      try {
        var auth = await db().auth.getUser();
        var uid = auth && auth.data && auth.data.user && auth.data.user.id;
        if (!uid) throw new Error('Sin sesión activa');
        var agentRes = await db().from('agents').select('id, full_name').eq('profile_id', uid).eq('status', 'activo').is('deleted_at', null).maybeSingle();
        if (!agentRes.data) throw new Error('Tu usuario no está vinculado a un agente activo');
        var upd = await db().from('leads').update({ assigned_to: agentRes.data.id }).eq('id', lead.id).is('assigned_to', null);
        if (upd.error) throw new Error(upd.error.message);
        try {
          await db().from('lead_activities').insert([{ lead_id: lead.id, activity_type: 'note', title: 'Lead asignado a ' + agentRes.data.full_name, description: 'Asignado desde la tarjeta de siguiente acción.' }]);
        } catch (e2) { /* el log no bloquea */ }
        toast('Lead asignado a ' + agentRes.data.full_name + '.', 'success');
        btn.innerHTML = '<i class="fas fa-check"></i> ' + esc(agentRes.data.full_name);
        await loadLeads();
      } catch (e) { toast('No se pudo asignar: ' + e.message, 'error'); }
      return;
    }
    if (id === 'sugerencias') {
      var sug = panel.querySelector('#crmSuggestWrap');
      if (sug) { sug.scrollIntoView({ behavior: 'smooth', block: 'center' }); sug.classList.add('crm-sig-flash'); setTimeout(function () { sug.classList.remove('crm-sig-flash'); }, 1600); }
      else { toast('No hay sugerencias: cargá zona o presupuesto en el lead.', 'error'); }
      return;
    }
  });
}

/* ============================================================
   CONVERSIÓN POR ORIGEN (2026-11-26): el tablero que antes vivía sólo en el
   digest semanal. RPC conversion_por_origen(p_dias) + overlay con toggle
   7/30/90 días. Lectura pura: no escribe nada.
   ============================================================ */
var _convOverlay = null;
var _convDias = 90;

function cerrarConversion() {
  if (_convOverlay) {
    var onKey = _convOverlay.__convKeyHandler;
    if (onKey) document.removeEventListener('keydown', onKey);
    _convOverlay.remove();
    _convOverlay = null;
  }
}

async function openConversion(dias) {
  if (!db()) { toast('Sin conexión con la base.', 'error'); return; }
  if (dias) _convDias = Number(dias);
  cerrarConversion();
  var overlay = document.createElement('div');
  overlay.className = 'crm-bandeja-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10060;background:rgba(2,3,5,0.7);backdrop-filter:blur(4px);display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow-y:auto;';
  overlay.innerHTML = '<div role="dialog" aria-modal="true" aria-label="Conversión por origen" style="width:min(700px,100%);background:var(--bg,#05070A);border:1px solid var(--border-subtle);border-radius:16px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.55);">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:6px;flex-wrap:wrap;">' +
      '<h3 style="margin:0;font-size:16px;color:var(--text-primary);"><i class="fas fa-chart-simple" style="color:#a78bfa;"></i> Conversión por origen</h3>' +
      '<div style="display:flex;gap:6px;align-items:center;">' +
        [7, 30, 90].map(function (d) {
          return '<button type="button" class="crm-contact-btn' + (_convDias === d ? ' is-active' : '') + '" data-conv-dias="' + d + '"' + (_convDias === d ? ' style="color:var(--accent);border-color:rgba(31,200,195,0.4);"' : '') + '>' + d + 'd</button>';
        }).join('') +
        '<button type="button" class="modal-x-close" data-conv-close aria-label="Cerrar" style="background:none;border:none;color:var(--text-dim);font-size:18px;cursor:pointer;"><i class="fas fa-xmark"></i></button>' +
      '</div>' +
    '</div>' +
    '<p style="margin:0 0 14px;font-size:11.5px;color:var(--text-dim);">Leads creados en los últimos ' + _convDias + ' días: cuántos siguen vivos, cuántos se perdieron y cuántos se ganaron, por origen.</p>' +
    '<div data-conv-body style="font-size:12px;">Cargando…</div>' +
  '</div>';
  document.body.appendChild(overlay);
  _convOverlay = overlay;

  var onKey = function (e) { if (e.key === 'Escape') cerrarConversion(); };
  overlay.__convKeyHandler = onKey;
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) cerrarConversion(); });
  var closeBtn = overlay.querySelector('[data-conv-close]');
  if (closeBtn) closeBtn.addEventListener('click', cerrarConversion);
  overlay.addEventListener('click', function (e) {
    var d = e.target.closest('[data-conv-dias]');
    if (d) openConversion(d.getAttribute('data-conv-dias'));
  });

  var body = overlay.querySelector('[data-conv-body]');
  try {
    var r = await db().rpc('conversion_por_origen', { p_dias: _convDias });
    if (r.error) throw new Error(r.error.message);
    var d = r.data || {};
    if (d.error) throw new Error(d.error);
    var filas = d.filas || [];
    if (!filas.length) {
      body.innerHTML = '<div style="font-size:12.5px;color:var(--text-secondary);padding:14px 0;"><i class="fas fa-circle-check" style="color:#4ade80;"></i> Sin leads en los últimos ' + _convDias + ' días.</div>';
      return;
    }
    var filasHtml = filas.map(function (f) {
      var tasa = Number(f.tasa || 0);
      var color = tasa >= 50 ? '#4ade80' : (tasa >= 20 ? '#FFB800' : '#f87171');
      var barra = '<div style="height:6px;border-radius:999px;background:rgba(255,255,255,0.06);margin-top:6px;overflow:hidden;"><div style="height:100%;width:' + Math.min(100, tasa) + '%;background:' + color + ';"></div></div>';
      return '<tr>' +
        '<td style="padding:8px 10px;color:var(--text-primary);font-weight:600;">' + esc(ORIGIN_LABELS[f.source] || f.source) + '</td>' +
        '<td style="padding:8px 10px;text-align:right;color:var(--text-secondary);">' + Number(f.total) + '</td>' +
        '<td style="padding:8px 10px;text-align:right;color:var(--text-secondary);">' + Number(f.vivos) + '</td>' +
        '<td style="padding:8px 10px;text-align:right;color:var(--text-dim);">' + Number(f.perdidos) + '</td>' +
        '<td style="padding:8px 10px;text-align:right;color:var(--text-secondary);">' + Number(f.ganados) + '</td>' +
        '<td style="padding:8px 10px;text-align:right;color:' + color + ';font-weight:700;">' + tasa + '%</td>' +
        '<td style="padding:8px 10px;color:var(--text-dim);font-size:10.5px;white-space:nowrap;">' + esc(fmtDate(f.primero)) + (f.ultimo && f.ultimo !== f.primero ? ' → ' + esc(fmtDate(f.ultimo)) : '') + '</td>' +
      '</tr>' +
      '<tr><td colspan="7" style="padding:0 10px 8px;">' + barra + '</td></tr>';
    }).join('');
    body.innerHTML =
      '<table style="width:100%;border-collapse:collapse;">' +
        '<thead><tr style="color:var(--text-dim);font-size:10.5px;text-transform:uppercase;letter-spacing:.5px;">' +
          '<th style="text-align:left;padding:6px 10px;">Origen</th>' +
          '<th style="text-align:right;padding:6px 10px;">Leads</th>' +
          '<th style="text-align:right;padding:6px 10px;">Vivos</th>' +
          '<th style="text-align:right;padding:6px 10px;">Perdidos</th>' +
          '<th style="text-align:right;padding:6px 10px;">Ganados</th>' +
          '<th style="text-align:right;padding:6px 10px;">Vivos %</th>' +
          '<th style="text-align:left;padding:6px 10px;">Ventana</th>' +
        '</tr></thead>' +
        '<tbody>' + filasHtml + '</tbody>' +
      '</table>' +
      '<p style="margin:12px 0 0;font-size:10.5px;color:var(--text-dim);"><i class="fas fa-circle-info" style="color:#1fc8c3;"></i> "Vivos" = todavía en el embudo (no cerrado ni perdido). La tasa mide supervivencia, no cierre: es la señal de dónde conviene buscar.</p>';
  } catch (err) {
    logError('conversion', err);
    body.innerHTML = '<div style="color:var(--danger);font-size:12px;">No se pudo cargar la conversión: ' + esc(err.message) + '</div>';
  }
}

/* ============================================================
   MI BANDEJA (2026-11-26): "lo que hay que atender HOY" en un solo lugar.
   La información existía pero estaba repartida en 5 lugares y nadie la veía
   (21 tareas vencidas, 6 seguimientos vencidos, 9 leads sin dueño, 10
   consultas de ZonaProp sin tocar). La RPC mi_bandeja(p_user_id) trae las
   5 secciones con alcance por rol (super_admin/broker: todo el equipo;
   agente: lo suyo + lo sin dueño). Las acciones reutilizan los puntos únicos
   del CRM: markLeadContacted (contacto + cierra la tarea de SLA + recalcula
   followup) y el alta de actividades.
   ============================================================ */
var _bandejaOverlay = null;

function bandejaWaLink(telefono, texto) {
  var wa = waNumber(telefono);
  if (!wa) return null;
  var url = 'https://wa.me/' + wa;
  if (texto) url += '?text=' + encodeURIComponent(texto);
  return url;
}

/* --- P0-2 (2026-11-27): posponer en 1 clic (+1d / +3d / +1s) -------------
   Se declara ACÁ (dentro del bloque de la bandeja) a propósito: el guard
   behavioral de `tests/mi-bandeja.spec.js` evalúa el slice del módulo que va
   de `bandejaWaLink` a `openBandeja`, y la bandeja ya ofrece posponer. Si el
   helper viviera fuera de ese slice, el sandbox del test lo encontraría
   undefined y el guard no probaría nada. */
var POSPONER_OPCIONES = [
  { dias: 1, label: '+1d', full: '+1 día' },
  { dias: 3, label: '+3d', full: '+3 días' },
  { dias: 7, label: '+1s', full: '+1 semana' }
];

/* Botones de posponer. `ctx.leadId` + `ctx.tareaId` (opcional). */
function posponerBotonesHtml(ctx) {
  ctx = ctx || {};
  if (!ctx.leadId) return '';
  return '<span class="crm-postponer">' + POSPONER_OPCIONES.map(function (o) {
    return '<button type="button" class="crm-postponer-btn" data-crm-posponer="' + esc(ctx.leadId) + '"' +
      (ctx.tareaId ? ' data-crm-posponer-tarea="' + esc(ctx.tareaId) + '"' : '') +
      ' data-crm-posponer-dias="' + o.dias + '" title="Posponer ' + esc(o.full) + '">' + o.label + '</button>';
  }).join('') + '</span>';
}

/* Mensaje pre-cargado del WhatsApp: mismo tono que las plantillas del panel. */
function bandejaWaTexto(nombre) {
  var n = (nombre || '').split(' ')[0] || '';
  return 'Hola ' + (n ? n + ', ' : '') + 'te contacto de Bienenhaus Propiedades. ¿Seguís buscando? Te paso opciones que pueden encajar.';
}

/* Una fila de la bandeja. `kind` elige las acciones:
   seguimiento/tarea/visita/sin_agente/sin_tocar. */
function bandejaItemHtml(kind, it, verTodos) {
  var puedeEscribir = verTodos || !!it.mios;
  var acciones = '';
  var wa = bandejaWaLink(it.telefono, bandejaWaTexto(it.nombre || it.client_name));
  if (wa) {
    acciones += '<a class="crm-contact-btn crm-contact-btn--wa" href="' + esc(wa) + '" target="_blank" rel="noopener" data-bandeja-wa><i class="fab fa-whatsapp"></i> WhatsApp</a>';
  } else {
    acciones += '<span class="crm-contact-btn is-disabled" title="Sin teléfono"><i class="fab fa-whatsapp"></i> WhatsApp</span>';
  }
  if (kind === 'tarea') {
    acciones += puedeEscribir
      ? '<button type="button" class="crm-contact-btn" data-bandeja-tarea="' + esc(it.tarea_id) + '" data-lead="' + esc(it.lead_id) + '"><i class="fas fa-check"></i> Completar</button>'
      : '<span class="crm-contact-btn is-disabled" title="La tarea es de otro agente">Completar</span>';
    /* P0-2: posponer en 1 clic (+1d / +3d / +1s). */
    if (puedeEscribir) acciones += posponerBotonesHtml({ leadId: it.lead_id, tareaId: it.tarea_id });
  }
  if (kind === 'seguimiento') {
    /* P0-2: posponer el seguimiento del lead (mueve la tarea que lo genera
       o, si no hay, `leads.next_followup_at`). */
    if (puedeEscribir) acciones += posponerBotonesHtml({ leadId: it.lead_id });
  }
  if (kind === 'sin_agente') {
    acciones += '<button type="button" class="crm-contact-btn crm-contact-btn--assign" data-bandeja-asignar="' + esc(it.lead_id) + '"><i class="fas fa-user-check"></i> Asignármelo</button>';
  }
  /* P1-6: un lead que volvió de "en espera" (la fecha de regreso ya pasó) se
     ofrece con "Reactivar" — no con "Marcar contactado": reactivarlo lo
     devuelve a su etapa previa y reactiva sus tareas. */
  if (it.espera) {
    if (puedeEscribir) acciones += '<button type="button" class="crm-contact-btn" data-bandeja-reactivar="' + esc(it.lead_id) + '"><i class="fas fa-play"></i> Reactivar</button>';
  } else if ((kind === 'seguimiento' || kind === 'sin_tocar') && puedeEscribir) {
    acciones += '<button type="button" class="crm-contact-btn" data-bandeja-contactado="' + esc(it.lead_id) + '" data-stage="' + esc(it.stage || '') + '"><i class="fas fa-phone"></i> Marcar contactado</button>';
  }
  if (it.lead_id) {
    acciones += '<button type="button" class="crm-contact-btn" data-bandeja-abrir="' + esc(it.lead_id) + '" title="Abrir el lead en el CRM"><i class="fas fa-folder-open"></i> Abrir</button>';
  }

  var titulo = esc(it.nombre || it.client_name || 'Sin nombre');
  var meta = [];
  if (it.stage) meta.push(STATUS_LABELS[it.stage] || it.stage);
  if (it.source) meta.push(ORIGIN_LABELS[it.source] || it.source);
  if (it.agente) meta.push(it.agente);
  if (kind === 'seguimiento' && it.espera) meta.push('en espera · vuelve ' + fmtDateTime(it.vence));
  else if (kind === 'seguimiento' && it.vence) meta.push('venció ' + fmtDateTime(it.vence));
  if (kind === 'tarea' && it.due_at) meta.push('venció ' + fmtDateTime(it.due_at));
  if (kind === 'visita' && it.visit_date) meta.push(fmtDateTime(it.visit_date));
  if (kind === 'visita' && it.status) meta.push(it.status === 'confirmada' ? 'confirmada' : 'pendiente');
  if (kind === 'sin_agente' && it.created_at) meta.push('alta ' + fmtDate(it.created_at));
  if (it.propiedad) meta.push(it.propiedad);
  var detalle = kind === 'tarea' && it.title ? esc(it.title) : '';

  return '<div class="crm-bandeja-item" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;padding:9px 10px;border:1px solid var(--border-subtle);border-radius:10px;background:rgba(255,255,255,0.02);">' +
    '<div style="min-width:200px;flex:1;">' +
      '<div style="font-size:12.5px;color:var(--text-primary);font-weight:600;">' + titulo + '</div>' +
      (detalle ? '<div style="font-size:11px;color:var(--text-secondary);margin-top:2px;">' + detalle + '</div>' : '') +
      '<div style="font-size:10.5px;color:var(--text-dim);margin-top:2px;">' + esc(meta.join(' · ')) + '</div>' +
    '</div>' +
    '<div style="display:flex;gap:6px;flex-wrap:wrap;">' + acciones + '</div>' +
  '</div>';
}

function bandejaSeccionHtml(rotulo, icono, color, items, total, kind, verTodos, accionHtml) {
  var lista = (items || []).map(function (it) { return bandejaItemHtml(kind, it, verTodos); }).join('');
  if (!lista) {
    lista = '<div style="font-size:11.5px;color:var(--text-dim);padding:6px 2px;">Nada pendiente acá. ✔</div>';
  }
  var mas = total > (items || []).length
    ? '<span style="font-size:10.5px;color:var(--text-dim);">y ' + (total - (items || []).length) + ' más en la lista del CRM</span>'
    : '';
  return '<div style="margin-bottom:18px;">' +
    '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap;">' +
      '<i class="' + icono + '" style="color:' + color + ';font-size:13px;"></i>' +
      '<span style="font-size:12px;font-weight:700;color:var(--text-primary);">' + esc(rotulo) + '</span>' +
      '<span class="nav-badge" style="background:' + color + '22;color:' + color + ';">' + Number(total || 0) + '</span>' +
      mas +
      (accionHtml || '') +
    '</div>' + lista + '</div>';
}

async function openBandeja() {
  if (!db()) { toast('Sin conexión con la base.', 'error'); return; }
  if (_bandejaOverlay) { _bandejaOverlay.remove(); _bandejaOverlay = null; }
  var overlay = document.createElement('div');
  overlay.className = 'crm-bandeja-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10060;background:rgba(2,3,5,0.7);backdrop-filter:blur(4px);display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow-y:auto;';
  overlay.innerHTML = '<div class="crm-bandeja-box" role="dialog" aria-modal="true" aria-label="Mi bandeja" style="width:min(760px,100%);background:var(--bg,#05070A);border:1px solid var(--border-subtle);border-radius:16px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.55);">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:6px;">' +
      '<h3 style="margin:0;font-size:16px;color:var(--text-primary);"><i class="fas fa-inbox" style="color:var(--accent);"></i> Mi bandeja — lo que hay que atender hoy</h3>' +
      '<button type="button" class="modal-x-close" data-bandeja-close aria-label="Cerrar" style="background:none;border:none;color:var(--text-dim);font-size:18px;cursor:pointer;"><i class="fas fa-xmark"></i></button>' +
    '</div>' +
    '<p style="margin:0 0 16px;font-size:11.5px;color:var(--text-dim);">Seguimientos vencidos, tareas vencidas, visitas próximas, leads sin agente y consultas sin tocar — en un solo lugar.</p>' +
    '<div data-bandeja-body style="font-size:12px;">Cargando…</div>' +
  '</div>';
  document.body.appendChild(overlay);
  _bandejaOverlay = overlay;

  var onKey = function (e) { if (e.key === 'Escape') cerrar(); };
  function cerrar() {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    if (_bandejaOverlay === overlay) _bandejaOverlay = null;
  }
  overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) cerrar(); });
  var closeBtn = overlay.querySelector('[data-bandeja-close]');
  if (closeBtn) closeBtn.addEventListener('click', cerrar);
  document.addEventListener('keydown', onKey);

  var body = overlay.querySelector('[data-bandeja-body]');
  try {
    var r = await db().rpc('mi_bandeja');
    if (r.error) throw new Error(r.error.message);
    var d = r.data || {};
    if (d.error) throw new Error(d.error);
    var verTodos = !!d.ver_todos;
    body.innerHTML =
      bandejaSeccionHtml('Seguimientos vencidos', 'fas fa-clock', '#f87171', d.seguimientos, d.seguimientos_total, 'seguimiento', verTodos) +
      bandejaSeccionHtml('Tareas vencidas', 'fas fa-list-check', '#FFB800', d.tareas, d.tareas_total, 'tarea', verTodos) +
      bandejaSeccionHtml('Visitas próximas (7 días)', 'fas fa-calendar-check', '#4ade80', d.visitas, d.visitas_total, 'visita', verTodos) +
      bandejaSeccionHtml('Leads sin agente', 'fas fa-user-slash', '#94a3b8', d.sin_agente, d.sin_agente_total, 'sin_agente', verTodos,
        /* Reparto automático (sólo quien puede repartir: la RPC gatea el rol). */
        (d.sin_agente_total > 0
          ? '<button type="button" class="btn-action" data-bandeja-repartir style="font-size:10.5px;padding:4px 10px;" title="Asignar cada lead sin dueño al agente activo con menos carga"><i class="fas fa-people-arrows"></i> Repartir</button>'
          : '')) +
      bandejaSeccionHtml('Consultas sin tocar', 'fas fa-comment-slash', '#fbbf24', d.sin_tocar, d.sin_tocar_total, 'sin_tocar', verTodos);

    /* Delegación: un solo listener para todas las acciones de la bandeja. */
    body.addEventListener('click', function (e) {
      var wa = e.target.closest('[data-bandeja-wa]');
      if (wa) { registrarWhatsappBandeja(wa); return; }
      var abrir = e.target.closest('[data-bandeja-abrir]');
      if (abrir) { cerrar(); openDetailPanel(abrir.getAttribute('data-bandeja-abrir')); return; }
      var contactado = e.target.closest('[data-bandeja-contactado]');
      if (contactado) { bandejaMarcarContactado(contactado, body); return; }
      var tarea = e.target.closest('[data-bandeja-tarea]');
      if (tarea) { bandejaCompletarTarea(tarea, body); return; }
      var asignar = e.target.closest('[data-bandeja-asignar]');
      if (asignar) { bandejaAsignarme(asignar, body); return; }
      var repartir = e.target.closest('[data-bandeja-repartir]');
      if (repartir) { bandejaRepartir(repartir, body); return; }
      var posponer = e.target.closest('[data-crm-posponer]');
      if (posponer) { doPosponer(posponer, async function () { await loadLeads(); pintarBadgeBandeja(); }); return; }
      var rea = e.target.closest('[data-bandeja-reactivar]');
      if (rea) { bandejaReactivar(rea); return; }
    });
  } catch (err) {
    logError('bandeja', err);
    body.innerHTML = '<div style="color:var(--danger);font-size:12px;">No se pudo cargar la bandeja: ' + esc(err.message) + '</div>';
  }
}

/* Log best-effort del WhatsApp enviado desde la bandeja (feature 7 usa el
   mismo helper). No bloquea el envío: primero se abre el chat. */
async function registrarWhatsappBandeja(anchor) {
  try {
    var item = anchor.closest('.crm-bandeja-item');
    var abrir = item && item.querySelector('[data-bandeja-abrir]');
    var leadId = abrir ? abrir.getAttribute('data-bandeja-abrir') : null;
    if (!leadId) return;
    await db().from('lead_activities').insert([{
      lead_id: leadId,
      activity_type: 'note',
      title: 'WhatsApp enviado (desde Mi bandeja)',
      description: 'Contacto desde la bandeja del día.'
    }]);
  } catch (e) { /* el envío ya se abrió: el log no bloquea */ }
}

async function bandejaMarcarContactado(btn, body) {
  var leadId = btn.getAttribute('data-bandeja-contactado');
  var stage = btn.getAttribute('data-stage') || '';
  btn.disabled = true;
  try {
    /* Punto único del CRM: registra contacto, cierra la tarea de primer
       contacto y recalcula el followup. 'nuevo' pasa a 'contactado'. */
    await markLeadContacted(leadId, stage === 'nuevo' ? { stage: 'contactado' } : null);
    try {
      await db().from('lead_activities').insert([{
        lead_id: leadId,
        activity_type: 'note',
        title: 'Contactado desde Mi bandeja',
        description: 'Marcado como contactado desde la bandeja del día.'
      }]);
    } catch (e2) { /* el log no bloquea */ }
    toast('Lead marcado como contactado.', 'success');
    btn.innerHTML = '<i class="fas fa-check"></i> Listo';
    await loadLeads();
    pintarBadgeBandeja();
  } catch (e) {
    btn.disabled = false;
    toast('No se pudo marcar: ' + e.message, 'error');
  }
}

async function bandejaCompletarTarea(btn, body) {
  var tareaId = btn.getAttribute('data-bandeja-tarea');
  var leadId = btn.getAttribute('data-lead');
  btn.disabled = true;
  try {
    var upd = { status: 'completada', completed_at: new Date().toISOString() };
    var r = await db().from('lead_tasks').update(upd).eq('id', tareaId);
    if (r.error) throw new Error(r.error.message);
    try {
      await db().from('lead_activities').insert([{
        lead_id: leadId,
        activity_type: 'note',
        title: 'Tarea completada desde Mi bandeja',
        description: ''
      }]);
    } catch (e2) { /* el log no bloquea */ }
    /* La tarea vencida podía ser la que generaba el followup: recalcular. */
    await syncLeadFollowup(leadId);
    toast('Tarea completada.', 'success');
    btn.innerHTML = '<i class="fas fa-check"></i> Lista';
    await loadLeads();
    pintarBadgeBandeja();
  } catch (e) {
    btn.disabled = false;
    toast('No se pudo completar: ' + e.message, 'error');
  }
}

async function bandejaAsignarme(btn, body) {
  var leadId = btn.getAttribute('data-bandeja-asignar');
  btn.disabled = true;
  try {
    var auth = await db().auth.getUser();
    var uid = auth && auth.data && auth.data.user && auth.data.user.id;
    if (!uid) throw new Error('Sin sesión activa');
    var agentRes = await db().from('agents').select('id, full_name').eq('profile_id', uid).eq('status', 'activo').is('deleted_at', null).maybeSingle();
    if (!agentRes.data) throw new Error('Tu usuario no está vinculado a un agente activo');
    var upd = await db().from('leads').update({ assigned_to: agentRes.data.id }).eq('id', leadId).is('assigned_to', null);
    if (upd.error) throw new Error(upd.error.message);
    try {
      await db().from('lead_activities').insert([{
        lead_id: leadId,
        activity_type: 'note',
        title: 'Lead asignado a ' + agentRes.data.full_name,
        description: 'Reclamado desde Mi bandeja.'
      }]);
    } catch (e2) { /* el log no bloquea */ }
    toast('Lead asignado a ' + agentRes.data.full_name + '.', 'success');
    btn.innerHTML = '<i class="fas fa-check"></i> ' + esc(agentRes.data.full_name);
    await loadLeads();
    pintarBadgeBandeja();
  } catch (e) {
    btn.disabled = false;
    toast('No se pudo asignar: ' + e.message, 'error');
  }
}

/* P1-6 (2026-11-27): reactivar un lead que volvió de "en espera". */
async function bandejaReactivar(btn) {
  var leadId = btn.getAttribute('data-bandeja-reactivar');
  btn.disabled = true;
  try {
    var r = await db().rpc('lead_reactivar', { p_lead_id: leadId });
    if (r.error) throw new Error(r.error.message);
    var d = r.data || {};
    if (d.error) throw new Error(d.error);
    toast('Lead reactivado: ' + (STATUS_LABELS[d.stage] || d.stage) + '.', 'success');
    await loadLeads();
    pintarBadgeBandeja();
    await openBandeja(); /* re-listar la bandeja */
  } catch (e) {
    btn.disabled = false;
    toast('No se pudo reactivar: ' + e.message, 'error');
  }
}

/* Reparto automático (2026-11-26): cada lead sin dueño va al agente activo
   con menos carga. La RPC gatea el rol (super_admin/broker); si no hay
   agentes activos abre una alerta de supervisión. */
async function bandejaRepartir(btn, body) {
  btn.disabled = true;
  try {
    /* Preview REAL (sin escribir nada): la confirmación dice cuántos leads
       se van a mover y a qué agentes, no una promesa genérica. El cron sigue
       llamando a la RPC sin argumentos (dry_run=false por default). */
    var prev = await db().rpc('repartir_leads_sin_agente', { p_dry_run: true });
    if (prev.error) throw new Error(prev.error.message);
    var pv = prev.data || {};
    if (pv.alerta) {
      toast('No hay agentes activos: se abrió una alerta de supervisión.', 'error');
      btn.disabled = false;
      return;
    }
    var n = Number(pv.asignados || 0);
    if (!n) {
      toast('No hay leads sin agente para repartir.', 'info');
      btn.disabled = false;
      return;
    }
    var agentes = (pv.agentes || []).map(function(a) {
      return (a.nombre || 'Agente') + ' (' + (a.leads_vivos || 0) + ' vivos)';
    }).join(', ');
    var mensaje = n + ' lead(s) sin dueño se asignan al agente activo con menos carga' +
      (agentes ? ' — agentes: ' + agentes : '') +
      '. Cada asignación queda en el historial del lead.';
    var ok = await (window.__BH && window.__BH.showConfirmDialog
      ? window.__BH.showConfirmDialog({
          title: '¿Repartir ' + n + ' lead(s)?',
          message: mensaje,
          confirmText: 'Repartir'
        })
      : Promise.resolve(window.confirm(mensaje)));
    if (!ok) { btn.disabled = false; return; }

    var r = await db().rpc('repartir_leads_sin_agente', { p_dry_run: false });
    if (r.error) throw new Error(r.error.message);
    var d = r.data || {};
    if (d.alerta) { toast('No hay agentes activos: se abrió una alerta de supervisión.', 'error'); }
    else { toast('Repartidos ' + (d.asignados || 0) + ' lead(s) entre los agentes activos.', 'success'); }
    await loadLeads();
    pintarBadgeBandeja();
    await openBandeja(); /* re-listar la bandeja */
  } catch (e) {
    btn.disabled = false;
    toast('No se pudo repartir: ' + e.message, 'error');
  }
}

/* ============================================================
   "MI DÍA" (P1-8 — 2026-11-27): las 3 acciones más urgentes.
   ------------------------------------------------------------
   "Mi bandeja" (2026-11-26) trae TODO lo pendiente: 5 secciones y
   decenas de filas. Para el dueño es un inventario; para el agente que
   tiene que trabajar HOY es demasiado: abre la bandeja, ve 21
   seguimientos + 14 visitas + 9 sin dueño y no sabe por dónde empezar.

   "Mi día" responde la pregunta concreta: ¿qué hago ahora? Muestra las 3
   acciones más urgentes, en orden, con el lead, el teléfono y una acción
   de 1 clic cada una. Los conteos van aparte (abajo) para que el top 3
   no tape el volumen real.

   La RPC `mi_dia` (SECURITY DEFINER, search_path vacío, sin anon) trae los
   ítems ya ordenados por urgencia y con el alcance por rol.
   ============================================================ */
var _miDiaOverlay = null;
/* 28/11/2026: el top 3 no puede tapar el inventario real de vencidas.
   El toggle vive acá (no en el dataset del botón) para sobrevivir al
   refresco de la RPC al completar una tarea. */
var _miDiaVerVencidas = false;

var MI_DIA_TIPO = {
  visita: { icon: 'fas fa-calendar-check', color: '#4ade80', label: 'Visita' },
  espera: { icon: 'fas fa-pause-circle', color: '#94a3b8', label: 'Volver de espera' },
  seguimiento: { icon: 'fas fa-clock', color: '#f87171', label: 'Seguimiento vencido' },
  tarea: { icon: 'fas fa-list-check', color: '#FFB800', label: 'Tarea vencida' },
  contacto: { icon: 'fas fa-comment-slash', color: '#fbbf24', label: 'Nunca contactado' }
};

function miDiaItemHtml(it) {
  var meta = MI_DIA_TIPO[it.tipo] || { icon: 'fas fa-circle', color: '#94a3b8', label: it.tipo || '' };
  var acciones = '';
  if (it.accion === 'agenda') {
    acciones += '<button type="button" class="crm-contact-btn" data-midia-agenda><i class="fas fa-calendar-day"></i> Ver agenda</button>';
  }
  if (it.accion === 'reactivar' && it.lead_id) {
    acciones += '<button type="button" class="crm-contact-btn" data-midia-reactivar="' + esc(it.lead_id) + '"><i class="fas fa-play"></i> Reactivar</button>';
  }
  if (it.accion === 'contactar' && it.lead_id) {
    acciones += '<button type="button" class="crm-contact-btn" data-midia-contactado="' + esc(it.lead_id) + '" data-stage="' + esc(it.stage || '') + '"><i class="fas fa-phone"></i> Marcar contactado</button>';
    var wa = bandejaWaLink(it.telefono, 'Hola ' + (it.nombre || '') + ', te escribimos de Bienenhaus Propiedades.');
    if (wa) acciones += '<a class="crm-contact-btn" href="' + esc(wa) + '" target="_blank" rel="noopener" data-midia-wa><i class="fab fa-whatsapp"></i> WhatsApp</a>';
  }
  if (it.accion === 'tarea' && it.tarea_id) {
    acciones += '<button type="button" class="crm-contact-btn" data-midia-tarea="' + esc(it.tarea_id) + '" data-lead="' + esc(it.lead_id || '') + '"><i class="fas fa-check"></i> Completar</button>';
  }
  if (it.lead_id) {
    acciones += '<button type="button" class="crm-contact-btn" data-midia-abrir="' + esc(it.lead_id) + '" title="Abrir el lead en el CRM"><i class="fas fa-folder-open"></i> Abrir</button>';
  }
  return '<div class="crm-midia-item" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;padding:11px 12px;margin-bottom:8px;border:1px solid var(--border-subtle);border-left:3px solid ' + meta.color + ';border-radius:10px;background:rgba(255,255,255,0.02);">' +
    '<div style="min-width:220px;flex:1;">' +
      '<div style="display:flex;align-items:center;gap:7px;">' +
        '<i class="' + meta.icon + '" style="color:' + meta.color + ';font-size:13px;"></i>' +
        '<span style="font-size:11px;font-weight:700;color:' + meta.color + ';text-transform:uppercase;letter-spacing:.4px;">' + esc(meta.label) + '</span>' +
      '</div>' +
      '<div style="font-size:13px;color:var(--text-primary);font-weight:700;margin-top:4px;">' + esc(it.nombre || 'Sin nombre') + '</div>' +
      '<div style="font-size:11px;color:var(--text-secondary);margin-top:2px;">' + esc(it.detalle || '') + '</div>' +
      (it.telefono ? '<div style="font-size:10.5px;color:var(--text-dim);margin-top:2px;">' + esc(it.telefono) + '</div>' : '') +
    '</div>' +
    '<div style="display:flex;gap:6px;flex-wrap:wrap;">' + acciones + '</div>' +
  '</div>';
}

/* Mini-KPIs del agente: 4 chips compactos con los `conteos` de `mi_dia()`.
   Cada chip lleva la vista del CRM que corresponde y el delegado único
   (bindMiDiaActions) se encarga de navegar — sin segunda RPC ni duplicar
   handlers. `míos` cuando la vista es sólo del agente (Dashboard). */
var MINI_KPIS = [
  { k: 'tareas', l: 'tareas vencidas', icon: 'fas fa-list-check', color: '#FFB800' },
  { k: 'seguimientos', l: 'seguimientos', icon: 'fas fa-clock', color: '#f87171' },
  { k: 'sin_contacto', l: 'sin contacto', icon: 'fas fa-comment-slash', color: '#fbbf24' },
  { k: 'visitas_semana', l: 'visitas esta semana', icon: 'fas fa-calendar-check', color: '#4ade80' }
];

function miniKpisHtml(conteos, soloPropio, body) {
  var c = conteos || {};
  var chips = MINI_KPIS.map(function (x) {
    return '<button type="button" class="crm-mini-kpi" data-midia-kpi="' + x.k + '"' +
      ' title="' + esc(x.l) + ': abrí el panel de Mi día para ver el detalle"' +
      ' style="display:inline-flex;align-items:center;gap:6px;padding:7px 10px;border:1px solid var(--border-subtle);border-radius:9px;background:rgba(255,255,255,0.025);color:var(--text-primary);cursor:pointer;">' +
      '<i class="' + x.icon + '" style="color:' + x.color + ';"></i>' +
      '<span style="font-size:15px;font-weight:800;">' + Number(c[x.k] || 0) + '</span>' +
      '<span style="font-size:10px;color:var(--text-dim);text-transform:uppercase;letter-spacing:.3px;">' + esc(x.l) + '</span>' +
      '</button>';
  }).join('');
  return '<div class="crm-mini-kpis" style="display:flex;flex-wrap:wrap;gap:7px;margin:2px 0 10px;">' + chips +
    (soloPropio ? '<span style="font-size:9.5px;color:var(--text-dim);align-self:center;">mis pendientes</span>' : '') +
    '</div>';
}

function miDiaConteosHtml(conteos) {
  var c = conteos || {};
  var chips = [
    { k: 'visitas', l: 'visitas hoy', color: '#4ade80' },
    { k: 'esperas', l: 'volvieron de espera', color: '#94a3b8' },
    { k: 'seguimientos', l: 'seguimientos vencidos', color: '#f87171' },
    { k: 'tareas', l: 'tareas vencidas', color: '#FFB800' },
    { k: 'sin_contacto', l: 'sin ningún contacto', color: '#fbbf24' }
  ];
  var html = chips.filter(function (x) { return Number(c[x.k] || 0) > 0; }).map(function (x) {
    return '<span class="crm-midia-chip" style="font-size:10.5px;color:' + x.color + ';background:' + x.color + '18;border:1px solid ' + x.color + '40;padding:2px 8px;border-radius:999px;font-weight:700;">' +
      Number(c[x.k] || 0) + ' ' + esc(x.l) + '</span>';
  }).join('');
  if (!html) return '';
  var escColor = Number(c.escaladas || 0) > 0
    ? '<span class="crm-midia-chip" style="font-size:10.5px;color:#f87171;background:rgba(248,113,113,.14);border:1px solid rgba(248,113,113,.4);padding:2px 8px;border-radius:999px;font-weight:700;">' + Number(c.escaladas) + ' escaladas (&gt;7d)</span>'
    : '';
  return '<div class="crm-midia-conteos" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px;padding-top:10px;border-top:1px solid var(--border-subtle);">' + html + escColor + '</div>';
}

/* Lista completa de tareas vencidas (hasta 10) detrás del top 3.
   Misma acción "Completar" que el ítem urgente: delegación única. */
function miDiaVencidasHtml(vencidas) {
  var rows = vencidas || [];
  if (!rows.length) return '';
  var lista = miDiaVencidasListaHtml(rows);
  return '<div style="margin-top:10px;border:1px solid var(--border-subtle);border-radius:10px;overflow:hidden;">' +
    '<button type="button" data-midia-ver-vencidas style="width:100%;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:9px 11px;background:rgba(255,184,0,.06);border:none;color:var(--text-primary);font-size:11px;font-weight:700;cursor:pointer;">' +
      '<span><i class="fas fa-list-check" style="color:#FFB800;margin-right:6px;"></i> Ver todas las tareas vencidas (' + rows.length + ')</span>' +
      '<i class="fas fa-chevron-' + (_miDiaVerVencidas ? 'up' : 'down') + '" style="color:var(--text-dim);"></i>' +
    '</button>' +
    '<div data-midia-vencidas-lista>' + (_miDiaVerVencidas ? lista : '') + '</div>' +
  '</div>';
}

function miDiaVencidasListaHtml(source) {
  var rows = Array.isArray(source) ? source : ((source && source._miDiaVencidas) || []);
  return rows.map(function (t) {
    var escChip = t.escalada
      ? '<span style="font-size:9.5px;font-weight:800;color:#f87171;background:rgba(248,113,113,.14);padding:2px 6px;border-radius:5px;">ESCALADA</span>'
      : '';
    return '<div style="display:flex;align-items:center;gap:8px;padding:7px 9px;border-bottom:1px solid var(--border-subtle);">' +
      '<div style="flex:1;min-width:0;">' +
        '<div style="font-size:11.5px;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(t.titulo || 'Tarea') + ' ' + escChip + '</div>' +
        '<div style="font-size:10px;color:var(--text-dim);">' + esc(t.nombre || '') + ' · ' + esc(t.vencimiento || '') + '</div>' +
      '</div>' +
      '<button type="button" class="status-pill" data-midia-tarea="' + esc(t.tarea_id) + '" data-lead="' + esc(t.lead_id || '') + '" style="cursor:pointer;font-size:10px;white-space:nowrap;"><i class="fas fa-check"></i> Completar</button>' +
      '<button type="button" class="status-pill" data-midia-abrir="' + esc(t.lead_id || '') + '" style="cursor:pointer;font-size:10px;white-space:nowrap;">Abrir</button>' +
    '</div>';
  }).join('');
}

async function miDiaRender(body, sub, soloPropio) {
  try {
    /* p_solo_propio=true lo usa el Dashboard: la visión global de los
       super_admin (ambos agentes lo son) no sirve para "qué hago YO".
       El overlay de la bandeja sigue con el default global. */
    var r = await db().rpc('mi_dia', soloPropio ? { p_solo_propio: true } : {});
    if (r.error) throw new Error(r.error.message);
    var d = r.data || {};
    if (d.error) throw new Error(d.error);
    var items = d.items || [];
    var total = Number(d.total || 0);
    body._miDiaVencidas = d.vencidas || [];
    if (sub) {
      var quien = soloPropio
        ? 'Tus pendientes de hoy.'
        : (d.agente
          ? ('Hoy le toca a <strong style="color:var(--text-primary);">' + esc(d.agente) + '</strong>.')
          : 'Pendientes del equipo.');
      sub.innerHTML = quien + ' ' + total + ' cosa(s) pendientes.';
    }
    body.innerHTML = (items.length
      ? items.map(miDiaItemHtml).join('')
      : '<div style="font-size:12.5px;color:var(--text-secondary);padding:14px 0;"><i class="fas fa-circle-check" style="color:#4ade80;"></i> Nada urgente para hoy. ✔</div>') +
      /* Mini-KPIs del agente (28/11/2026): los MISMOS `conteos` de la RPC,
         en chips compactos y clicables. No es una segunda query ni otra
         vista: el delegado `bindMiDiaActions` ya entiende `data-midia-vista`. */
      miniKpisHtml(d.conteos, soloPropio, body) +
      miDiaConteosHtml(d.conteos) +
      miDiaVencidasHtml(d.vencidas) +
      '<div style="margin-top:10px;"><button type="button" class="status-pill" data-midia-refresh style="cursor:pointer;font-size:10.5px;"><i class="fas fa-rotate"></i> Actualizar</button></div>';
  } catch (err) {
    if (window.__BH && window.__BH.logError) window.__BH.logError('mi dia:', err);
    body.innerHTML = '<div style="color:var(--danger);font-size:12px;">No se pudo cargar Mi día: ' + esc(err.message) + '</div>';
  }
}

async function openMiDia() {
  if (!db()) { toast('Sin conexión con la base.', 'error'); return; }
  if (_miDiaOverlay) { _miDiaOverlay.remove(); _miDiaOverlay = null; }
  var overlay = document.createElement('div');
  overlay.className = 'crm-bandeja-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10060;background:rgba(2,3,5,0.7);backdrop-filter:blur(4px);display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow-y:auto;';
  overlay.innerHTML = '<div class="crm-bandeja-box" role="dialog" aria-modal="true" aria-label="Mi día" style="width:min(720px,100%);background:var(--bg,#05070A);border:1px solid var(--border-subtle);border-radius:16px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.55);">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:6px;">' +
      '<h3 style="margin:0;font-size:16px;color:var(--text-primary);"><i class="fas fa-sun" style="color:#facc15;"></i> Mi día — qué hacer ahora</h3>' +
      '<button type="button" class="modal-x-close" data-midia-close aria-label="Cerrar" style="background:none;border:none;color:var(--text-dim);font-size:18px;cursor:pointer;"><i class="fas fa-xmark"></i></button>' +
    '</div>' +
    '<p data-midia-sub style="margin:0 0 16px;font-size:11.5px;color:var(--text-dim);">Cargando…</p>' +
    '<div data-midia-body style="font-size:12px;">Cargando…</div>' +
  '</div>';
  document.body.appendChild(overlay);
  _miDiaOverlay = overlay;

  var onKey = function (e) { if (e.key === 'Escape') cerrar(); };
  function cerrar() {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    if (_miDiaOverlay === overlay) _miDiaOverlay = null;
  }
  overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) cerrar(); });
  var closeBtn = overlay.querySelector('[data-midia-close]');
  if (closeBtn) closeBtn.addEventListener('click', cerrar);
  document.addEventListener('keydown', onKey);

  var body = overlay.querySelector('[data-midia-body]');
  var sub = overlay.querySelector('[data-midia-sub]');
  bindMiDiaActions(body, { body: body, sub: sub, soloPropio: false, cerrar: cerrar });
  await miDiaRender(body, sub, false);
}

/* Delegación ÚNICA de acciones: la usa el overlay y el panel del Dashboard.
   Así las dos vistas comparten los mismos handlers (no hay flujos duplicados). */
function bindMiDiaActions(body, ctx) {
  if (!body || body.dataset.midiaBound) return;
  body.dataset.midiaBound = '1';
  body.addEventListener('click', function (e) {
    /* ctx.render permite que el mismo delegado atienda "Mi día" y "Cierre de
       día" sin duplicar handlers: cada vista pasa su propia RPC al refrescar. */
    var render = ctx.render || miDiaRender;
    var refresh = e.target.closest('[data-midia-refresh]');
    if (refresh) { refresh.disabled = true; render(ctx.body, ctx.sub, ctx.soloPropio).then(function() { refresh.disabled = false; }); return; }
    /* Mini-KPIs: resaltan el número y llevan al detalle correspondiente del
       MISMO overlay (misma RPC, sin segunda query). En el Dashboard el bloque
       ya es el detalle: el chip se queda marcado como "mío". */
    var mini = e.target.closest('[data-midia-kpi]');
    if (mini) {
      var on = mini.classList.toggle('crm-mini-kpi--on');
      mini.style.boxShadow = on ? '0 0 0 2px rgba(31,200,195,.45)' : '';
      /* En el overlay "Mi día" los KPIs son un resumen del detalle que ya
         está abajo; al tocarlos hacemos scroll al bloque de conteos (no hay
         una vista nueva que abrir y la RPC ya corrió). */
      if (body) {
        var destino = body.querySelector('.crm-midia-conteos');
        if (destino && destino.scrollIntoView) destino.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      return;
    }
    var verVencidas = e.target.closest('[data-midia-ver-vencidas]');
    if (verVencidas) {
      /* Sólo cambia la vista: NO vuelve a llamar a la RPC (evita una
         ráfaga de queries y mantiene el estado al completar una tarea). */
      var lista = verVencidas.parentNode.querySelector('[data-midia-vencidas-lista]');
      if (lista) {
        _miDiaVerVencidas = !_miDiaVerVencidas;
        lista.innerHTML = _miDiaVerVencidas ? miDiaVencidasListaHtml(ctx.body._miDiaVencidas || []) : '';
        verVencidas.querySelector('i.fa-chevron-up, i.fa-chevron-down').className = 'fas fa-chevron-' + (_miDiaVerVencidas ? 'up' : 'down');
      }
      return;
    }
    var abrir = e.target.closest('[data-midia-abrir]');
    if (abrir) { if (ctx.cerrar) ctx.cerrar(); openDetailPanel(abrir.getAttribute('data-midia-abrir')); return; }
    var agenda = e.target.closest('[data-midia-agenda]');
    if (agenda) {
      if (ctx.cerrar) ctx.cerrar();
      if (window.adminApp && window.adminApp.navigateTo) window.adminApp.navigateTo('tab-agenda');
      return;
    }
    var contactado = e.target.closest('[data-midia-contactado]');
    if (contactado) { miDiaMarcarContactado(contactado, ctx.body, ctx.sub, ctx.soloPropio, render); return; }
    var tarea = e.target.closest('[data-midia-tarea]');
    if (tarea) { miDiaCompletarTarea(tarea, ctx.body, ctx.sub, ctx.soloPropio, render); return; }
    var rea = e.target.closest('[data-midia-reactivar]');
    if (rea) { miDiaReactivar(rea, ctx.body, ctx.sub, ctx.soloPropio, render); return; }
    var agendar = e.target.closest('[data-cierre-agendar]');
    if (agendar) { cierreDiaAgendar(agendar, ctx); return; }
    var cerrar = e.target.closest('[data-cierre-cerrar]');
    if (cerrar) { cierreDiaCerrar(cerrar, ctx); return; }
    var encuesta = e.target.closest('[data-cierre-encuesta]');
    if (encuesta) { cierreDiaEncuesta(encuesta, ctx); return; }
  });
}

/* ============================================================
   BANDEJA "SIGUIENTE ACCIÓN" (28/11/2026): la misma lógica de la tarjeta
   del lead (`siguientesAccionesDe`) aplicada a TODOS los leads de `mi_dia`.
   La RPC trae el lead_id y el resumen; por cada uno completamos el lead real
   con queries puntuales, resolvemos la mejor acción y reutilizamos
   `siguientesAccionesHtml` + `bindSiguientesAcciones` (el delegado de la
   ficha). Cero flujos nuevos: los botones ejecutan los mismos handlers
   existentes dentro del panel del lead.
   ============================================================ */
var _sigAccionOverlay = null;

/* El item de `mi_dia` trae lead_id + teléfono; el lead completo y sus
   propiedades/visitas/tareas se piden con queries puntuales (RLS aplica la
   misma visibilidad que el panel del lead). */
async function sigAccionLeadData(item) {
  var leadId = item && item.lead_id;
  if (!leadId) return null;
  try {
    var r = await db().from('leads').select('*').eq('id', leadId).maybeSingle();
    if (r.error || !r.data) return null;
    var lead = r.data;
    var [props, visits, tasks] = await Promise.all([
      db().from('lead_properties').select('property_id, properties(*)').eq('lead_id', leadId),
      db().from('visits').select('id, visit_date, status').eq('lead_id', leadId),
      db().from('lead_tasks').select('id, title, due_at, status').eq('lead_id', leadId)
    ]);
    var propRows = (props.data || []).map(function (p) { return p.properties || p; }).filter(Boolean);
    return {
      lead: lead,
      acciones: siguientesAccionesDe(lead, propRows, visits.data || [], tasks.data || [])
    };
  } catch (err) {
    if (window.__BH && window.__BH.logError) window.__BH.logError('sig accion lead:', err);
    return null;
  }
}

async function openSiguienteAccion() {
  if (!db()) { toast('Sin conexión con la base.', 'error'); return; }
  if (_sigAccionOverlay) { _sigAccionOverlay.remove(); _sigAccionOverlay = null; }
  var overlay = document.createElement('div');
  overlay.className = 'crm-bandeja-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10061;background:rgba(2,3,5,0.7);backdrop-filter:blur(4px);display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow-y:auto;';
  overlay.innerHTML = '<div class="crm-bandeja-box" role="dialog" aria-modal="true" aria-label="Siguiente acción" style="width:min(760px,100%);background:var(--bg,#05070A);border:1px solid var(--border-subtle);border-radius:16px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.55);">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:6px;">' +
      '<h3 style="margin:0;font-size:16px;color:var(--text-primary);"><i class="fas fa-bolt" style="color:var(--accent);"></i> Siguiente acción — por lead</h3>' +
      '<button type="button" class="modal-x-close" data-sig-close aria-label="Cerrar" style="background:none;border:none;color:var(--text-dim);font-size:18px;cursor:pointer;"><i class="fas fa-xmark"></i></button>' +
    '</div>' +
    '<p data-sig-sub style="margin:0 0 16px;font-size:11.5px;color:var(--text-dim);">Cargando…</p>' +
    '<div data-sig-body style="font-size:12px;">Cargando…</div>' +
  '</div>';
  document.body.appendChild(overlay);
  _sigAccionOverlay = overlay;

  var onKey = function (e) { if (e.key === 'Escape') cerrar(); };
  function cerrar() {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    if (_sigAccionOverlay === overlay) _sigAccionOverlay = null;
  }
  overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) cerrar(); });
  var closeBtn = overlay.querySelector('[data-sig-close]');
  if (closeBtn) closeBtn.addEventListener('click', cerrar);
  document.addEventListener('keydown', onKey);

  var body = overlay.querySelector('[data-sig-body]');
  var sub = overlay.querySelector('[data-sig-sub]');
  try {
    var r = await db().rpc('mi_dia', {});
    if (r.error) throw new Error(r.error.message);
    var d = r.data || {};
    if (d.error) throw new Error(d.error);
    /* `mi_dia` trae items + vencidas:-un lead puede estar en ambos. Un set
       de lead_ids para no repetirlo (misma doctrina del claim de ML). */
    var ids = [];
    var vistos = {};
    (d.items || []).concat(d.vencidas || []).forEach(function (it) {
      if (it.lead_id && !vistos[it.lead_id]) { vistos[it.lead_id] = true; ids.push(it); }
    });
    if (sub) sub.innerHTML = 'La misma lógica de la ficha, aplicada a los <strong style="color:var(--text-primary);">' + ids.length + '</strong> lead(s) de hoy.';
    var filas = await Promise.all(ids.map(sigAccionLeadData));
    var html = filas.map(function (f, i) {
      if (!f) return '';
      var item = ids[i];
      var tarjeta = siguientesAccionesHtml(f.acciones, f.lead);
      if (!tarjeta) {
        /* Lead sin acción sugerida (ej. ya cerrado): se muestra igual para
           que el agente pueda abrirlo, pero sin botones muertos. */
        tarjeta = '<div style="font-size:11px;color:var(--text-dim);padding:6px 10px;">Sin acción pendiente — abrilo para revisarlo.</div>';
      }
      return '<div class="crm-sig-bandeja-lead" data-lead-id="' + esc(f.lead.id) + '" style="margin-bottom:12px;border:1px solid var(--border-subtle);border-radius:11px;overflow:hidden;">' +
        '<div style="display:flex;align-items:center;gap:8px;padding:8px 10px;background:rgba(255,255,255,0.02);">' +
          '<div style="flex:1;min-width:0;">' +
            '<div style="font-size:12.5px;font-weight:700;color:var(--text-primary);">' + esc(f.lead.full_name || item.nombre || 'Sin nombre') + '</div>' +
            '<div style="font-size:10.5px;color:var(--text-dim);">' + esc((f.lead.whatsapp || f.lead.phone || item.telefono || '') + ' · ' + (STATUS_LABELS[f.lead.stage] || f.lead.stage || '')) + '</div>' +
          '</div>' +
          '<button type="button" class="status-pill" data-sig-abrir="' + esc(f.lead.id) + '" style="cursor:pointer;font-size:10.5px;"><i class="fas fa-folder-open"></i> Abrir</button>' +
        '</div>' + tarjeta + '</div>';
    }).join('');
    body.innerHTML = html || '<div style="font-size:12.5px;color:var(--text-secondary);padding:14px 0;">Sin leads pendientes hoy. ✔</div>';

    /* Vinculamos el delegado de la ficha ANTES de que exista el primer click.
       Si se hiciera dentro del handler, el primer clic sólo agregaría el
       listener y no ejecutaría la acción (el evento ya pasó por el wrapper). */
    Array.prototype.forEach.call(body.querySelectorAll('.crm-sig-bandeja-lead'), function (wrap) {
      var leadId = wrap.getAttribute('data-lead-id');
      var lead = filas.filter(function (f) { return f && f.lead.id === leadId; })[0];
      if (lead) bindSiguientesAcciones(wrap, lead.lead);
    });
    /* "Abrir" es el único botón propio del overlay (los de acción son los de
       la ficha, manejados por su delegado). */
    body.addEventListener('click', function (e) {
      var abrir = e.target.closest('[data-sig-abrir]');
      if (abrir) { cerrar(); openDetailPanel(abrir.getAttribute('data-sig-abrir')); }
    });
  } catch (err) {
    if (window.__BH && window.__BH.logError) window.__BH.logError('sig accion:', err);
    body.innerHTML = '<div style="color:var(--danger);font-size:12px;">No se pudo cargar Siguiente acción: ' + esc(err.message) + '</div>';
  }
}

/* Panel embebido en el Dashboard: MISMA RPC y MISMAS acciones que la bandeja,
   pero con p_solo_propio=true (el agente ve lo suyo, no la visión global). */
async function mountMiDiaPanel(el, subExterno) {
  if (!el || !db()) return;
  var body = el.querySelector('[data-midia-body]');
  var sub = subExterno || el.querySelector('[data-midia-sub]');
  if (!body) {
    el.innerHTML = '<div data-midia-body style="font-size:12px;">Cargando…</div>';
    body = el.querySelector('[data-midia-body]');
  }
  bindMiDiaActions(body, { body: body, sub: sub, soloPropio: true, cerrar: null });
  await miDiaRender(body, sub, true);
}

/* ============================================================
   CIERRE DE DÍA (28/11/2026): las 4 colas que hoy viven separadas.
   ------------------------------------------------------------
   `mi_dia` responde "qué hago ahora" con el top 3; esta vista responde
   "¿qué me queda para cerrar el día?": tareas vencidas, leads sin
   contacto >48 h, encuestas sin responder y leads sin agente. La RPC
   `cierre_de_dia` es SOLO LECTURA y trae nombre/teléfono/propiedad/
   precio/ficha para que las acciones no necesiten más queries.

   Las acciones NO se reimplementan: usan el MISMO delegado
   (`bindMiDiaActions`) y los puntos únicos del CRM (Completar, Marcar
   contactado, openVisitModal, sendSurveyForProperty, showLostReasonModal
   + markLeadContacted).
   ============================================================ */
var _cierreOverlay = null;
var CIERRE_COLAS = [
  { k: 'tareas', label: 'Tareas vencidas', color: '#FFB800', icon: 'fas fa-list-check' },
  { k: 'sin_contacto', label: 'Sin contacto (>48 h)', color: '#fbbf24', icon: 'fas fa-comment-slash' },
  { k: 'encuestas', label: 'Encuestas pendientes', color: '#60a5fa', icon: 'fas fa-clipboard-list' },
  { k: 'sin_agente', label: 'Sin agente', color: '#a78bfa', icon: 'fas fa-user-clock' }
];

function cierreDiaItemHtml(it) {
  /* safeUrl antes de innerHTML (misma regla del resto del panel): el link
     viene de la RPC, pero el esquema se valida igual. */
  var ficha = it.link && window.BHUtils && typeof window.BHUtils.safeUrl === 'function'
    ? window.BHUtils.safeUrl(it.link) : '';
  var tel = telNumber(it.telefono);
  var llamar = tel
    ? '<a class="crm-contact-btn" href="tel:+' + esc(tel) + '"><i class="fas fa-phone"></i> Llamar</a>'
    : '<span class="crm-contact-btn is-disabled" title="Sin teléfono"><i class="fas fa-phone"></i> Llamar</span>';
  var acciones = llamar;
  if (it.tarea_id) {
    acciones += '<button type="button" class="crm-contact-btn" data-midia-tarea="' + esc(it.tarea_id) + '" data-lead="' + esc(it.lead_id || '') + '"><i class="fas fa-check"></i> Completar</button>';
  }
  if (it.tipo === 'sin_contacto') {
    acciones += '<button type="button" class="crm-contact-btn" data-midia-contactado="' + esc(it.lead_id) + '" data-stage="' + esc(it.stage || '') + '"><i class="fas fa-user-check"></i> Marcar contactado</button>';
  }
  if (it.tipo === 'encuesta' && it.property_id) {
    acciones += '<button type="button" class="crm-contact-btn" data-cierre-encuesta="' + esc(it.lead_id) + '" data-prop-id="' + esc(it.property_id) + '" data-prop="' + esc(it.prop || it.titulo || '') + '" data-tel="' + esc(it.telefono || '') + '" data-nombre="' + esc(it.nombre || '') + '"><i class="fas fa-clipboard-list"></i> Reenviar encuesta</button>';
  }
  if (it.lead_id) {
    acciones += '<button type="button" class="crm-contact-btn" data-cierre-agendar="' + esc(it.lead_id) + '" data-nombre="' + esc(it.nombre || '') + '" data-tel="' + esc(it.telefono || '') + '" data-prop-id="' + esc(it.property_id || '') + '"><i class="fas fa-calendar-day"></i> Agendar</button>';
    acciones += '<button type="button" class="crm-contact-btn" data-cierre-cerrar="' + esc(it.lead_id) + '" data-detalle="' + esc((it.titulo || '') + (it.detalle ? ' — ' + it.detalle : '')) + '"><i class="fas fa-ban"></i> Cerrar con motivo</button>';
    acciones += '<button type="button" class="crm-contact-btn" data-midia-abrir="' + esc(it.lead_id) + '" title="Abrir el lead en el CRM"><i class="fas fa-folder-open"></i> Abrir</button>';
  }
  var precio = propPriceText(it);
  var detalle = [it.titulo, it.detalle].filter(Boolean).join(' · ');
  return '<div class="crm-midia-item" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;padding:10px 12px;margin-bottom:7px;border:1px solid var(--border-subtle);border-radius:10px;background:rgba(255,255,255,0.02);">' +
    '<div style="min-width:220px;flex:1;">' +
      '<div style="font-size:13px;color:var(--text-primary);font-weight:700;">' + esc(it.nombre || 'Sin nombre') + '</div>' +
      '<div style="font-size:11px;color:var(--text-secondary);margin-top:2px;">' + esc(detalle) + '</div>' +
      (it.prop ? '<div style="font-size:10.5px;color:var(--text-dim);margin-top:2px;">' + esc(it.prop) + (precio ? ' · ' + esc(precio) : '') + (ficha ? ' · <a href="' + esc(ficha) + '" target="_blank" rel="noopener">Ver ficha</a>' : '') + '</div>' : '') +
      (it.telefono ? '<div style="font-size:10.5px;color:var(--text-dim);margin-top:2px;">' + esc(it.telefono) + '</div>' : '') +
    '</div>' +
    '<div style="display:flex;gap:6px;flex-wrap:wrap;">' + acciones + '</div>' +
  '</div>';
}

async function cierreDiaRender(body, sub, soloPropio) {
  try {
    var r = await db().rpc('cierre_de_dia', { p_solo_propio: !!soloPropio });
    if (r.error) throw new Error(r.error.message);
    var d = r.data || {};
    if (d.error) throw new Error(d.error);
    var conteos = d.conteos || {};
    var total = 0;
    CIERRE_COLAS.forEach(function (c) { total += Number(conteos[c.k] || 0); });
    if (sub) {
      sub.innerHTML = (soloPropio ? 'Tus colas de hoy.' : (d.agente ? 'Colas de <strong style="color:var(--text-primary);">' + esc(d.agente) + '</strong>.' : 'Colas del equipo.')) +
        ' ' + total + ' cosa(s) pendientes.';
    }
    var html = CIERRE_COLAS.map(function (c) {
      var rows = (d[c.k] || []).slice(0, 20);
      var n = Number(conteos[c.k] || 0);
      var cabecera = '<div style="display:flex;align-items:center;gap:7px;margin:14px 0 7px;">' +
        '<i class="' + c.icon + '" style="color:' + c.color + ';font-size:12px;"></i>' +
        '<span style="font-size:11px;font-weight:700;color:' + c.color + ';text-transform:uppercase;letter-spacing:.4px;">' + esc(c.label) + '</span>' +
        '<span class="nav-badge" style="background:' + c.color + '22;color:' + c.color + ';">' + n + '</span>' +
      '</div>';
      return cabecera + (rows.length
        ? rows.map(cierreDiaItemHtml).join('') + (n > rows.length ? '<div style="font-size:10.5px;color:var(--text-dim);">y ' + (n - rows.length) + ' más…</div>' : '')
        : '<div style="font-size:11.5px;color:var(--text-secondary);padding:4px 0 8px;">Nada pendiente. ✔</div>');
    }).join('');
    body.innerHTML = html + '<div style="margin-top:12px;"><button type="button" class="status-pill" data-midia-refresh style="cursor:pointer;font-size:10.5px;"><i class="fas fa-rotate"></i> Actualizar</button></div>';
  } catch (err) {
    if (window.__BH && window.__BH.logError) window.__BH.logError('cierre de dia:', err);
    body.innerHTML = '<div style="color:var(--danger);font-size:12px;">No se pudo cargar el cierre de día: ' + esc(err.message) + '</div>';
  }
}

async function openCierreDia() {
  if (!db()) { toast('Sin conexión con la base.', 'error'); return; }
  if (_cierreOverlay) { _cierreOverlay.remove(); _cierreOverlay = null; }
  var overlay = document.createElement('div');
  overlay.className = 'crm-bandeja-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10062;background:rgba(2,3,5,0.7);backdrop-filter:blur(4px);display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow-y:auto;';
  overlay.innerHTML = '<div class="crm-bandeja-box" role="dialog" aria-modal="true" aria-label="Cierre de día" style="width:min(860px,100%);background:var(--bg,#05070A);border:1px solid var(--border-subtle);border-radius:16px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.55);">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:6px;">' +
      '<h3 style="margin:0;font-size:16px;color:var(--text-primary);"><i class="fas fa-moon" style="color:#a78bfa;"></i> Cierre de día — lo que queda pendiente</h3>' +
      '<button type="button" class="modal-x-close" data-cierre-close aria-label="Cerrar" style="background:none;border:none;color:var(--text-dim);font-size:18px;cursor:pointer;"><i class="fas fa-xmark"></i></button>' +
    '</div>' +
    '<p data-cierre-sub style="margin:0 0 14px;font-size:11.5px;color:var(--text-dim);">Cargando…</p>' +
    '<div data-cierre-body style="font-size:12px;">Cargando…</div>' +
  '</div>';
  document.body.appendChild(overlay);
  _cierreOverlay = overlay;

  var onKey = function (e) { if (e.key === 'Escape') cerrar(); };
  function cerrar() {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    if (_cierreOverlay === overlay) _cierreOverlay = null;
  }
  overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) cerrar(); });
  var closeBtn = overlay.querySelector('[data-cierre-close]');
  if (closeBtn) closeBtn.addEventListener('click', cerrar);
  document.addEventListener('keydown', onKey);

  var body = overlay.querySelector('[data-cierre-body]');
  var sub = overlay.querySelector('[data-cierre-sub]');
  bindMiDiaActions(body, { body: body, sub: sub, soloPropio: false, cerrar: cerrar, render: cierreDiaRender });
  await cierreDiaRender(body, sub, false);
}

/* Panel del Dashboard: MISMA RPC y acciones, con p_solo_propio=true. */
async function mountCierreDiaPanel(el, subExterno) {
  if (!el || !db()) return;
  var body = el.querySelector('[data-cierre-body]');
  var sub = subExterno || el.querySelector('[data-cierre-sub]');
  if (!body) {
    el.innerHTML = '<div data-cierre-body style="font-size:12px;">Cargando…</div>';
    body = el.querySelector('[data-cierre-body]');
  }
  bindMiDiaActions(body, { body: body, sub: sub, soloPropio: true, cerrar: null, render: cierreDiaRender });
  await cierreDiaRender(body, sub, true);
}

function cierreDiaAgendar(btn, ctx) {
  var leadId = btn.getAttribute('data-cierre-agendar');
  var nombre = btn.getAttribute('data-nombre') || '';
  var tel = btn.getAttribute('data-tel') || '';
  var propId = btn.getAttribute('data-prop-id') || null;
  if (ctx.cerrar) ctx.cerrar();
  function abrir() {
    if (!window.adminApp || !window.adminApp.openVisitModal) { toast('La agenda no está disponible.', 'error'); return; }
    window.adminApp.openVisitModal({ lead_id: leadId, client_name: nombre, client_phone: tel, property_id: propId });
  }
  if (window.adminApp && window.adminApp.navigateTo) {
    Promise.resolve(window.adminApp.navigateTo('tab-agenda')).then(abrir, abrir);
  } else { abrir(); }
}

async function cierreDiaCerrar(btn, ctx) {
  var leadId = btn.getAttribute('data-cierre-cerrar');
  var detalle = btn.getAttribute('data-detalle') || '';
  btn.disabled = true;
  try {
    var lost = await showLostReasonModal(detalle);
    if (!lost) { btn.disabled = false; return; }
    await markLeadContacted(leadId, { stage: 'cerrado_perdido', lost_reason: lost.reason });
    try {
      await db().from('lead_activities').insert([{
        lead_id: leadId, activity_type: 'note',
        title: 'Motivo del rechazo: ' + lost.label,
        description: detalle + (lost.detail && lost.detail !== detalle ? ' — ' + lost.detail : '')
      }]);
    } catch (e2) { /* la nota es best-effort: el motivo ya quedó guardado */ }
    toast('Lead cerrado como perdido: ' + lost.label, 'success');
    await loadLeads();
    pintarBadgeBandeja();
    await (ctx.render || miDiaRender)(ctx.body, ctx.sub, ctx.soloPropio);
  } catch (e) {
    btn.disabled = false;
    toast('No se pudo cerrar: ' + e.message, 'error');
  }
}

async function cierreDiaEncuesta(btn, ctx) {
  var leadId = btn.getAttribute('data-cierre-encuesta');
  var propId = btn.getAttribute('data-prop-id');
  var prop = btn.getAttribute('data-prop') || '';
  var tel = btn.getAttribute('data-tel') || '';
  var nombre = btn.getAttribute('data-nombre') || '';
  btn.disabled = true;
  try {
    await sendSurveyForProperty({ id: leadId, full_name: nombre, whatsapp: tel, phone: tel }, propId, prop, null, true);
  } finally {
    btn.disabled = false;
  }
}

/* "Marcar contactado" (mismo punto único del CRM que usa la bandeja). */
async function miDiaMarcarContactado(btn, body, sub, soloPropio, render) {
  var leadId = btn.getAttribute('data-midia-contactado');
  var stage = btn.getAttribute('data-stage') || '';
  btn.disabled = true;
  try {
    await markLeadContacted(leadId, stage === 'nuevo' ? { stage: 'contactado' } : null);
    try {
      await db().from('lead_activities').insert([{
        lead_id: leadId, activity_type: 'note',
        title: 'Contactado desde Mi día',
        description: 'Marcado como contactado desde Mi día.'
      }]);
    } catch (e2) { /* el log no bloquea */ }
    toast('Lead marcado como contactado.', 'success');
    await loadLeads();
    pintarBadgeBandeja();
    await (render || miDiaRender)(body, sub, soloPropio);
  } catch (e) {
    btn.disabled = false;
    toast('No se pudo marcar: ' + e.message, 'error');
  }
}

/* "Completar" una tarea vencida. */
async function miDiaCompletarTarea(btn, body, sub, soloPropio, render) {
  var tareaId = btn.getAttribute('data-midia-tarea');
  var leadId = btn.getAttribute('data-lead');
  btn.disabled = true;
  try {
    var r = await db().from('lead_tasks').update({ status: 'completada', completed_at: new Date().toISOString() }).eq('id', tareaId);
    if (r.error) throw new Error(r.error.message);
    try {
      await db().from('lead_activities').insert([{
        lead_id: leadId, activity_type: 'note', title: 'Tarea completada desde Mi día', description: ''
      }]);
    } catch (e2) { /* el log no bloquea */ }
    if (leadId) await syncLeadFollowup(leadId);
    toast('Tarea completada.', 'success');
    await loadLeads();
    pintarBadgeBandeja();
    await (render || miDiaRender)(body, sub, soloPropio);
  } catch (e) {
    btn.disabled = false;
    toast('No se pudo completar: ' + e.message, 'error');
  }
}

/* "Reactivar" un lead que volvió de "en espera". */
async function miDiaReactivar(btn, body, sub, soloPropio, render) {
  var leadId = btn.getAttribute('data-midia-reactivar');
  btn.disabled = true;
  try {
    var r = await db().rpc('lead_reactivar', { p_lead_id: leadId });
    if (r.error) throw new Error(r.error.message);
    var d = r.data || {};
    if (d.error) throw new Error(d.error);
    toast('Lead reactivado: ' + (STATUS_LABELS[d.stage] || d.stage) + '.', 'success');
    await loadLeads();
    pintarBadgeBandeja();
    await (render || miDiaRender)(body, sub, soloPropio);
  } catch (e) {
    btn.disabled = false;
    toast('No se pudo reactivar: ' + e.message, 'error');
  }
}

/* Contador del botón: lee el cache del sidebar RPC (get_sidebar_badge_counts
   v4 devuelve 'mi_bandeja' con el MISMO alcance que la bandeja). Sin llamada extra. */
/* Contador del chip "Sin primer contacto" (head count, barato): número GLOBAL
   de leads abiertos nunca contactados — no hereda los demás filtros (es la
   tarea pendiente de la inmobiliaria, mismo criterio que los badges del
   sidebar). Se oculta en 0, salvo que el filtro esté activo (si no, el
   usuario no podría desactivarlo). Best-effort: si falla, el chip queda sin
   número y sigue funcionando como filtro. */
function refreshNoContactCount() {
  var wrap = $id('crmNoContactWrap');
  if (!wrap) return;
  db().from('leads').select('id', { count: 'exact', head: true })
    .is('last_contacted_at', null)
    .is('deleted_at', null)
    .not('stage', 'in', '("cerrado_ganado","cerrado_perdido")')
    .then(function (res) {
      var n = (res && res.count) || 0;
      var cnt = $id('crmNoContactCount');
      if (cnt) cnt.textContent = n ? ' (' + n + ')' : '';
      wrap.style.display = (n || _noContactFilter) ? '' : 'none';
    })
    .catch(function (_e) { /* silencioso: el chip no es crítico */ });
}

function pintarBadgeBandeja() {
  var btn = $id('crmBandejaBtn');
  if (!btn) return;
  var badge = $id('crmBandejaBadge');
  if (!badge) return;
  var n = (window.__BH && window.__BH.lastBadgeCounts && window.__BH.lastBadgeCounts.mi_bandeja) || 0;
  badge.textContent = n > 99 ? '99+' : String(n);
  badge.style.display = n > 0 ? '' : 'none';
  btn.classList.toggle('crm-bandeja--alert', n > 0);
  btn.dataset.bhTip = n > 0
    ? n + ' cosas para atender hoy: seguimientos vencidos, tareas vencidas, leads sin agente y consultas sin tocar'
    : 'Todo al día: nada vencido en tu bandeja';
}

/* ============================================================
   CAPA B / MEJORA 2 — BUSCADOR ANTI-DUPLICADOS (28/11/2026).
   Al buscar en el CRM, si alguno de los leads de la página comparte email o
   teléfono con otro, mostramos una señal inline que abre el overlay de fusión
   existente. No hay lógica de fusión nueva ni RPC nueva: se reutiliza
   leads_duplicados() (cacheada 5 min) y openDuplicados(). Si la RPC no está
   permitida (agente), el hint simplemente no aparece.
   ============================================================ */
var _dupHintCache = { at: 0, ids: null };

async function actualizarDupHint() {
  var hint = $id('crmDupHint');
  if (!hint) return;
  var search = $id('crmSearch');
  var query = search && search.value.trim();
  if (_viewMode !== 'leads' || _showTrash || !query) { hint.style.display = 'none'; return; }
  if (!_dupHintCache.ids || Date.now() - _dupHintCache.at > 300000) {
    try {
      var r = await db().rpc('leads_duplicados');
      var d = r && r.data;
      if (!r || r.error || !d || d.error) { hint.style.display = 'none'; return; }
      var ids = new Set();
      (d.grupos || []).forEach(function (g) {
        var miembros = g.miembros || [];
        if (miembros.length > 1) {
          miembros.forEach(function (m) { if (m && m.lead_id) ids.add(m.lead_id); });
        }
      });
      _dupHintCache = { at: Date.now(), ids: ids };
    } catch (_) { hint.style.display = 'none'; return; }
  }
  /* La RPC puede resolverse después de que el usuario borró la búsqueda o
     cambió de vista: no vuelve a aparecer un aviso viejo. */
  if (_viewMode !== 'leads' || _showTrash || !(search && search.value.trim())) { hint.style.display = 'none'; return; }
  var enPagina = 0;
  (_leads || []).forEach(function (l) { if (_dupHintCache.ids.has(l.id)) enPagina++; });
  if (!enPagina) { hint.style.display = 'none'; return; }
  hint.innerHTML = '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px;border:1px solid rgba(96,165,250,0.35);border-radius:10px;background:rgba(96,165,250,0.08);color:var(--text-primary);font-size:12px;">' +
    '<i class="fas fa-clone" style="color:#60a5fa;"></i>' +
    '<span>' + enPagina + ' de los contactos de esta página ' + (enPagina === 1 ? 'tiene' : 'tienen') + ' otro lead con el mismo email o teléfono. Revisá antes de cargar uno nuevo.</span>' +
    '<button type="button" class="btn-action" data-dup-hint-open style="margin-left:auto;"><i class="fas fa-code-merge"></i> Ver duplicados</button>' +
  '</div>';
  hint.style.display = '';
}

/* ============================================================
   DUPLICADOS (2026-11-26): 48 de 124 leads viven en 38 grupos con el mismo
   email o teléfono. La RPC leads_duplicados() los detecta; fusionar_leads()
   consolida el historial en el principal y manda el duplicado a la papelera.
   Sólo super_admin/broker (lo gatea la RPC).
   ============================================================ */
var _dupOverlay = null;

function cerrarDuplicados() {
  if (_dupOverlay) {
    var onKey = _dupOverlay.__dupKeyHandler;
    if (onKey) document.removeEventListener('keydown', onKey);
    _dupOverlay.remove();
    _dupOverlay = null;
  }
}

async function openDuplicados() {
  if (!db()) { toast('Sin conexión con la base.', 'error'); return; }
  cerrarDuplicados();
  var overlay = document.createElement('div');
  overlay.className = 'crm-bandeja-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10060;background:rgba(2,3,5,0.7);backdrop-filter:blur(4px);display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow-y:auto;';
  overlay.innerHTML = '<div role="dialog" aria-modal="true" aria-label="Leads duplicados" style="width:min(760px,100%);background:var(--bg,#05070A);border:1px solid var(--border-subtle);border-radius:16px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.55);">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:6px;">' +
      '<h3 style="margin:0;font-size:16px;color:var(--text-primary);"><i class="fas fa-clone" style="color:#60a5fa;"></i> Leads duplicados</h3>' +
      '<button type="button" class="modal-x-close" data-dup-close aria-label="Cerrar" style="background:none;border:none;color:var(--text-dim);font-size:18px;cursor:pointer;"><i class="fas fa-xmark"></i></button>' +
    '</div>' +
    '<p style="margin:0 0 16px;font-size:11.5px;color:var(--text-dim);">Mismo email o mismo teléfono (últimos 8 dígitos). Elegí cuál conservar y fusioná: el historial, tareas, propiedades y visitas vivas pasan al lead que elijas y el otro queda en la papelera (recuperable).</p>' +
    '<div data-dup-body style="font-size:12px;">Cargando…</div>' +
  '</div>';
  document.body.appendChild(overlay);
  _dupOverlay = overlay;

  var onKey = function (e) { if (e.key === 'Escape') cerrarDuplicados(); };
  overlay.__dupKeyHandler = onKey;
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) cerrarDuplicados(); });
  var closeBtn = overlay.querySelector('[data-dup-close]');
  if (closeBtn) closeBtn.addEventListener('click', cerrarDuplicados);

  var body = overlay.querySelector('[data-dup-body]');
  try {
    var r = await db().rpc('leads_duplicados');
    if (r.error) throw new Error(r.error.message);
    var d = r.data || {};
    if (d.error) throw new Error(d.error === 'solo super_admin o broker' ? 'Sólo super_admin o broker pueden ver y fusionar duplicados.' : d.error);
    var grupos = d.grupos || [];
    if (!grupos.length) {
      body.innerHTML = '<div style="font-size:12.5px;color:var(--text-secondary);padding:14px 0;"><i class="fas fa-circle-check" style="color:#4ade80;"></i> No hay duplicados detectados. ✔</div>';
      return;
    }
    body.innerHTML = grupos.map(function (g, gi) {
      var miembros = (g.miembros || []).map(function (m, mi) {
        return '<label style="display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border:1px solid var(--border-subtle);border-radius:10px;background:rgba(255,255,255,0.02);cursor:pointer;">' +
          '<input type="radio" name="dup-principal-' + gi + '" value="' + esc(m.lead_id) + '"' + (mi === 0 ? ' checked' : '') + ' style="margin-top:2px;accent-color:var(--accent);" />' +
          '<span style="min-width:0;flex:1;">' +
            '<span style="display:block;font-size:12.5px;color:var(--text-primary);font-weight:600;">' + esc(m.nombre || 'Sin nombre') + '</span>' +
            '<span style="display:block;font-size:10.5px;color:var(--text-dim);margin-top:2px;">' +
              esc([STATUS_LABELS[m.stage] || m.stage, ORIGIN_LABELS[m.source] || m.source, m.telefono || m.email || '', fmtDate(m.created_at)].filter(Boolean).join(' · ')) +
            '</span>' +
          '</span>' +
        '</label>';
      }).join('');
      return '<div style="margin-bottom:18px;">' +
        '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">' +
          '<i class="fas fa-' + (g.tipo === 'email' ? 'envelope' : 'phone') + '" style="color:#60a5fa;font-size:12px;"></i>' +
          '<span style="font-size:12px;font-weight:700;color:var(--text-primary);">' + (g.tipo === 'email' ? 'Mismo email' : 'Mismo teléfono') + '</span>' +
          '<span class="nav-badge" style="background:rgba(96,165,250,0.15);color:#60a5fa;">' + Number(g.n) + '</span>' +
        '</div>' +
        '<div style="display:grid;gap:6px;">' + miembros + '</div>' +
        '<div style="margin-top:8px;text-align:right;">' +
          '<button type="button" class="btn-action" data-dup-fusionar="' + gi + '"><i class="fas fa-code-merge"></i> Fusionar en el elegido</button>' +
        '</div>' +
      '</div>';
    }).join('');
    body.addEventListener('click', async function (e) {
      var btn = e.target.closest('[data-dup-fusionar]');
      if (!btn) return;
      var gi = Number(btn.getAttribute('data-dup-fusionar'));
      var grupo = grupos[gi];
      if (!grupo) return;
      var sel = body.querySelector('input[name="dup-principal-' + gi + '"]:checked');
      var principal = sel ? sel.value : null;
      var miembros = grupo.miembros || [];
      var duplicado = miembros.filter(function (m) { return m.lead_id !== principal; });
      if (!principal || duplicado.length === 0) { toast('Elegí cuál lead conservar.', 'error'); return; }
      var nombrePrincipal = (miembros.filter(function (m) { return m.lead_id === principal; })[0] || {}).nombre || 'el elegido';
      var ok = await (window.__BH && window.__BH.showConfirmDialog
        ? window.__BH.showConfirmDialog({
            title: '¿Fusionar ' + duplicado.length + ' lead' + (duplicado.length === 1 ? '' : 's') + '?',
            message: 'El historial, tareas, propiedades y visitas vivas pasan a "' + nombrePrincipal + '". El resto queda en la papelera con el motivo "duplicado" (recuperable).',
            confirmText: 'Fusionar',
            danger: true
          })
        : Promise.resolve(window.confirm('¿Fusionar? El otro lead queda en la papelera.')));
      if (!ok) return;
      btn.disabled = true;
      try {
        /* SECUENCIAL A PROPÓSITO (no paralelizar): cada RPC mueve hijos de un
           duplicado hacia el MISMO principal; en paralelo las dos transacciones
           pelean por el mismo conjunto y una puede fallar a medias. */
        for (var i = 0; i < duplicado.length; i++) {
          var res = await db().rpc('fusionar_leads', { p_principal: principal, p_duplicado: duplicado[i].lead_id });
          if (res.error) throw new Error(res.error.message);
        }
        bhInvalidateSearchCache(); /* la fusión repunta personas y borra el lead duplicado: la caché de búsqueda queda vieja */
        toast('Leads fusionados en ' + nombrePrincipal + '.', 'success');
        await loadLeads();
        await openDuplicados(); /* re-listar: los grupos fusionados desaparecen */
      } catch (err) {
        btn.disabled = false;
        toast('No se pudo fusionar: ' + err.message, 'error');
      }
    });
  } catch (err) {
    logError('duplicados', err);
    body.innerHTML = '<div style="color:var(--danger);font-size:12px;">No se pudieron detectar duplicados: ' + esc(err.message) + '</div>';
  }
}

/* markLeadContacted se publica porque admin-crm-tasks.js (que carga ANTES
   que este archivo) lo necesita al completar una tarea: es el punto único
   que registra contacto, cierra la tarea de SLA y recalcula el followup.
   17/12/2026: también se publica `syncLeadFollowup` — el formulario rápido
   de tareas de admin-crm-tasks.js crea tareas y debe recalcular
   `leads.next_followup_at` (si no, el lead queda fuera de la cola de
   seguimientos: caso medido con el lead "Lucrecia"). */
window.BH_CRM = { init: init, refresh: function () { return _viewMode === 'persona' ? loadPersonasV2() : _viewMode === 'personas' ? loadPersonas() : loadLeads(); }, close: closeDetailPanel, open: openDetailPanel, openPerson: function (id) { _viewMode = 'persona'; try { localStorage.setItem('bh_crm_viewmode', _viewMode); } catch (_) {} _syncHeader(); _loadCurrentView(); openPersonV2Modal(id); }, refreshOwners: function () { return _viewMode === 'persona' ? loadPersonasV2() : _viewMode === 'personas' ? loadPersonas() : loadOwners(); }, openOwners: openOwners, handleSubView: handleSubView,
  /* Idea 1, paso 3 (22/12/2026): el detector/vínculo lo consume admin-app.js
     (alta manual de lead) y admin-propietarios.js (chips del expediente). */
  suggestOwnerLinkForLead: suggestOwnerLinkForLead, personaLinksFor: _getPersonaLinks, stageLabel: function (s) { var st = normalizeStage(s || 'nuevo'); return STATUS_LABELS[st] || st; }, normalizeArPhone: normalizeArPhone, waNumber: waNumber, telNumber: telNumber, sendSurvey: sendSurveyForProperty, refreshTasksInPanel: refreshTasksInPanel, markLeadContacted: markLeadContacted, syncLeadFollowup: syncLeadFollowup, openBandeja: openBandeja, pintarBadgeBandeja: pintarBadgeBandeja, openDuplicados: openDuplicados, openConversion: openConversion, cerrarVisitaRapido: cerrarVisitaRapido, trasCerrarVisita: trasCerrarVisita, reprogramarVisitaRapido: reprogramarVisitaRapido, leadPasarAEspera: leadPasarAEspera, leadReactivar: leadReactivar, openMiDia: openMiDia, openSiguienteAccion: openSiguienteAccion, mountMiDiaPanel: mountMiDiaPanel, openCierreDia: openCierreDia, mountCierreDiaPanel: mountCierreDiaPanel, showLostReasonModal: showLostReasonModal, setLostReason: setLostReason, openLostReasonBackfill: openLostReasonBackfill, batchSetAgent: batchSetAgent, batchSetStage: batchSetStage, batchToEspera: batchToEspera, batchExportCsv: batchExportCsv, batchSelClear: batchSelClear };

/* --- Generación de token portal desde CRM (en modo propietarios) --- */
(function () {
  var modal = $id('ownerTokenModal');
  if (!modal) return;
  var _lastToken = null;
  var _lastOwnerId = null;
  var _lastDays = null;

  function open(ownerId) {
    populateTokenOwnerSelect(ownerId || null);
    var res = $id('tokenResult');
    if (res) res.style.display = 'none';
    var noteEl = $id('tokenResultNote');
    if (noteEl) { noteEl.style.display = 'none'; noteEl.textContent = ''; }
    var forceBtn = $id('btnForceToken');
    if (forceBtn) forceBtn.style.display = 'none';
    var d = $id('tokenDays');
    if (d) d.value = '30';
    if (modal) { modal.classList.add('is-open'); document.body.style.overflow = 'hidden'; }
  }

  function close() { if (modal) { modal.classList.remove('is-open'); document.body.style.overflow = ''; } }

  async function populateTokenOwnerSelect(preId) {
    var sel = $id('tokenOwnerSelect');
    if (!sel) return;
    if (!_owners || !_owners.length) await loadOwners();
    sel.innerHTML = '<option value="">— Seleccionar propietario —</option>' +
      (_owners || []).map(function (o) {
        return '<option value="' + esc(String(o.id)) + '"' + (preId === o.id ? ' selected' : '') + '>' + esc(o.full_name) + (o.phone ? ' · ' + esc(o.phone) : '') + '</option>';
      }).join('');
  }

  function fmtTokenExpiry(iso) {
    if (!iso) return 'vigencia permanente (sin vencimiento)';
    var ms = new Date(iso).getTime() - Date.now();
    var date = new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
    if (ms <= 0) return 'venció el ' + date;
    var days = Math.floor(ms / 86400000);
    if (days >= 1) return 'vence en ' + days + (days === 1 ? ' día' : ' días') + ' (' + date + ')';
    return 'vence hoy (' + date + ')';
  }

  /* Muestra el resultado del modal (token vigente o recién generado) marcando
     cuándo se reutilizó el acceso existente del propietario. */
  function showTokenResult(token, expiresAtIso, reused) {
    var out = $id('tokenResult');
    var codeEl = $id('tokenResultCode');
    var linkEl = $id('tokenResultLink');
    var noteEl = $id('tokenResultNote');
    var forceBtn = $id('btnForceToken');
    var link = location.origin + '/portal-propietario.html?token=' + encodeURIComponent(token);
    /* Los botones de copiar leen de acá: también debe funcionar cuando solo se
       mostró el token vigente y nada nuevo se generó. */
    _lastToken = token;
    if (codeEl) codeEl.textContent = token;
    if (linkEl) linkEl.textContent = link;
    if (noteEl) {
      noteEl.style.display = '';
      noteEl.textContent = reused
        ? 'Acceso vigente reutilizado — ' + fmtTokenExpiry(expiresAtIso) + '. No se generó un código nuevo.'
        : '✓ Código nuevo generado — copialo y compartíselo al propietario.';
      noteEl.style.color = reused ? 'var(--text-dim)' : 'var(--accent)';
    }
    if (forceBtn) forceBtn.style.display = reused ? '' : 'none';
    if (out) out.style.display = 'block';
  }

  function generate(days) {
    var rnd = crypto.getRandomValues(new Uint8Array(5));
    var chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    var out = '';
    for (var i = 0; i < 5; i++) out += chars[rnd[i] % chars.length];
    return out;
  }

  async function onGenerate(evOrForce) {
    var sel = $id('tokenOwnerSelect');
    var d = $id('tokenDays');
    var ownerId = sel && sel.value;
    var days = parseInt(d && d.value, 10);
    if (!ownerId) { toast('Seleccioná un propietario', 'error'); return; }
    if (!days || days < 1) { toast('Ingresá una duración válida', 'error'); return; }

    /* forceNew llega SOLO de "Generar un código nuevo igualmente"; el listener
       del botón pasa el MouseEvent como primer arg — no confundir. */
    var forceNew = evOrForce === true;

    var btn = $id('btnCreateToken');
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Generando...'; }
    try {
      var sess = await db().auth.getSession();
      var uid = sess && sess.data && sess.data.session && sess.data.session.user ? sess.data.session.user.id : null;

      if (!forceNew) {
        // Reutilizar el token vigente del propietario: owner_portal_tokens tiene
        // UNIQUE(owner_id) y generar sin mirar iría por upsert y rompería el link
        // que el dueño ya tiene funcionando. Si RLS niega la lectura NO seguimos
        // (generar a ciegas destruiría el token que no pudimos leer).
        var chk = await db().from('owner_portal_tokens')
          .select('token, expires_at, revoked_at')
          .eq('owner_id', ownerId)
          .maybeSingle();
        if (chk.error) throw chk.error;
        var row = chk.data;
        var isActive = row && !row.revoked_at && (!row.expires_at || new Date(row.expires_at).getTime() > Date.now());
        if (isActive) {
          showTokenResult(row.token, row.expires_at, true);
          toast('Ya tiene un acceso vigente: ' + fmtTokenExpiry(row.expires_at), 'info');
          return;
        }
      }

      var token = generate(days);
      var expiresAt = new Date(Date.now() + days * 86400000).toISOString();
      var res = await db().from('owner_portal_tokens').upsert([{
        owner_id: ownerId,
        token: token,
        scopes: ['read_properties', 'read_commissions', 'read_documents'],
        expires_at: expiresAt,
        revoked_at: null,
        created_by: uid
      }], { onConflict: 'owner_id' });
      if (res.error) throw res.error;

      _lastToken = token; _lastOwnerId = ownerId; _lastDays = days;
      showTokenResult(token, expiresAt, false);
      toast('Token generado: ' + token, 'success');
    } catch (e) {
      toast('Error: ' + (e && e.message ? e.message : 'no se pudo generar'), 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-key"></i> Generar & asignar'; }
    }
  }

  function bind() {
    var closeBtn = modal.querySelector('[data-action="closeTokenModal"]');
    if (closeBtn) closeBtn.addEventListener('click', close);
    var createBtn = $id('btnCreateToken');
    if (createBtn) createBtn.addEventListener('click', onGenerate);
    var forceBtn = $id('btnForceToken');
    if (forceBtn) forceBtn.addEventListener('click', async function () {
      var ok = typeof window.showConfirmDialog === 'function'
        ? await window.showConfirmDialog({
            title: '¿Generar un código nuevo?',
            message: 'El código vigente dejará de funcionar de inmediato y el propietario deberá usar el nuevo link. Continuar?',
            icon: 'fas fa-key',
            confirmText: 'Generar nuevo',
            danger: true
          })
        : confirm('Generar un código nuevo? El vigente deja de funcionar.');
      if (ok) onGenerate(true);
    });
    var ct = $id('btnCopyToken');
    if (ct) ct.addEventListener('click', function () {
      if (!_lastToken) return;
      navigator.clipboard.writeText(_lastToken).then(function(){ toast('Código copiado', 'success'); });
    });
    var cl = $id('btnCopyLink');
    if (cl) cl.addEventListener('click', function () {
      if (!_lastToken) return;
      var link = location.origin + '/portal-propietario.html?token=' + encodeURIComponent(_lastToken);
      navigator.clipboard.writeText(link).then(function(){ toast('Link copiado', 'success'); });
    });
    var headerBtn = $id('btnGenerateTokenCrm');
    if (headerBtn && !headerBtn.dataset.bound) {
      headerBtn.dataset.bound = '1';
      headerBtn.addEventListener('click', function () { open(null); });
    }
  }

  window.adminCrmToken = { open: open, close: close };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
window.initCrm = init;

var VISIT_STATUS_LABELS = { pendiente: 'Pendiente', confirmada: 'Confirmada', en_curso: 'En curso', completada: 'Completada', cancelada: 'Cancelada' };

// Nota obligatoria con el modal del sistema (mismo estilo que el resto del panel).
// Reintenta mientras esté vacía; cancelar devuelve null.
async function askRequiredVisitNote() {
  var ask = typeof window.showInputPrompt === 'function'
    ? function () { return window.showInputPrompt({ title: 'Completar visita', message: '¿Cómo salió la visita? Describí el resultado (obligatorio):', icon: 'fas fa-flag-checkered', placeholder: 'Ej: Le gustó la propiedad pero pidió tiempo para decidir…', confirmText: 'Guardar resultado' }); }
    : function () { return Promise.resolve(prompt('¿Cómo salió la visita? Describí el resultado (obligatorio):')); };
  var t = await ask();
  if (t === null) return null;
  t = String(t).trim();
  if (!t) { toast('Escribí el resultado de la visita.', 'error'); return askRequiredVisitNote(); }
  return t;
}

async function updateVisitStatus(visitId, newStatus, leadId, panel, cancelReason) {
  var visitOutcome = null;
  if (newStatus === 'completada') {
    visitOutcome = await askRequiredVisitNote();
    if (visitOutcome === null) { toast('No se completó la visita: falta el resultado.', 'error'); return; }
  }
  try {
    var patch = { status: newStatus };
    var nowIso = new Date().toISOString();
    if (newStatus === 'confirmada') patch.confirmed_at = nowIso;
    if (newStatus === 'completada') { patch.check_out = nowIso; patch.confirmed_at = nowIso; }
    if (newStatus === 'en_curso') patch.check_in = nowIso;
    if (newStatus === 'cancelada' && cancelReason) patch.cancel_reason = cancelReason;
    var r = await db().from('visits').update(patch).eq('id', visitId);
    if (r.error) throw new Error(r.error.message);
    /* 2026-12-09: la etapa del lead la manda la DB (trigger
       trg_visits_lead_completed_auto: sólo 'visita_agendada' → 'visita_realizada';
       NUNCA pisa 'negociacion' ni un cierre). El JS ya NO hace update({stage}) →
       antes bajaba de 'negociacion' a 'visita_realizada' al marcar "Fui" en una
       visita vieja, y además se saltaba el trigger si el lead no estaba en
       'visita_agendada'. */
    if (newStatus === 'completada' && leadId) {
      try {
        await db().from('lead_activities').insert([{ lead_id: leadId, activity_type: 'note', title: 'Resultado de la visita', description: visitOutcome }]);
      } catch (e) { console.warn('[crm] nota de actividad:', e && e.message); } /* C10: el best-effort ahora deja rastro (antes catch vacío) */
    }
    if ((newStatus === 'cancelada' || newStatus === 'confirmada') && leadId) {
      try {
        await db().from('lead_activities').insert([{
          lead_id: leadId,
          activity_type: 'note',
          title: newStatus === 'confirmada' ? 'Visita confirmada (panel)' : 'Visita cancelada (panel)',
          description: (cancelReason || '').trim() || null
        }]);
      } catch (e) { console.warn('[crm] nota de actividad:', e && e.message); } /* C10 */
    }
    toast('Visita ' + (VISIT_STATUS_LABELS[newStatus] || newStatus).toLowerCase() + '.', 'success');
    if (newStatus === 'completada' && leadId) {
      /* 2026-12-09: un ÚNICO camino de cierre (negociación + encuesta). */
      try { await trasCerrarVisita(leadId, visitId, panel); } catch (e) { console.warn('[crm] post-cierre de visita:', e && e.message); }
    }
    closeDetailPanel();
    openDetailPanel(leadId);
    await loadLeads();
  } catch (e) { toast('Error: ' + e.message, 'error'); }
}

/* ============================================================
   CIERRE DE VISITA EN 1 CLIC (P0-3 — 2026-11-27).
   Diagnóstico: las visitas quedaban abiertas y nadie las cerraba desde la
   ficha del lead (2 alertas `visit_overdue` falsas sobre visitas que ya
   habían pasado; el cierre exigía abrir un modal y escribir el resultado).
   El agente llega de la visita: quiere marcarla y seguir trabajando.

   Tres acciones, un clic cada una, desde la ficha del lead Y desde la Agenda:
     · "Fui"      → status='completada' (cierre rápido; el resultado largo
                     sigue disponible con el botón "Completar…").
     · "No fui"   → status='no_show' (el cliente no asistió).
     · "Reprogramar" → +1 día / +3 días / +1 semana a la MISMA hora, con
                     status→'pendiente' y los recordatorios reiniciados (si
                     no, la visita reprogramada nunca recibía aviso).
   ============================================================ */

/* Cierre rápido: 'fui' | 'no_show'.
   `popupPre` (opcional): pestaña ya abierta por el llamador (flujo "Encuesta"
   desde el lead) — se reutiliza en vez de abrir otra. */
async function cerrarVisitaRapido(visitId, accion, popupPre) {
  var vr = await db().from('visits')
    .select('id, lead_id, client_name, visit_date, status, agent_id, property_id, confirmed_at')
    .eq('id', visitId).maybeSingle();
  if (vr.error) throw new Error(vr.error.message);
  if (!vr.data) throw new Error('La visita ya no existe');
  var v = vr.data;
  var nowIso = new Date().toISOString();
  var patch = {};
  var titulo = '';
  var desc = '';

  if (accion === 'fui') {
    patch = { status: 'completada', check_out: nowIso, confirmed_at: v.confirmed_at || nowIso };
    titulo = 'Visita realizada';
    desc = 'Cierre rápido: la visita se marcó como realizada.';
  } else if (accion === 'no_show') {
    patch = { status: 'no_show' };
    titulo = 'No asistió a la visita';
    desc = 'Cierre rápido: el cliente no asistió.';
  } else {
    throw new Error('Acción desconocida: ' + accion);
  }

  var up = await db().from('visits').update(patch).eq('id', visitId);
  if (up.error) throw new Error(up.error.message);

  /* 2026-12-09: la etapa la pone la DB (trigger), no el JS. Antes el update
     forzado bajaba de 'negociacion' a 'visita_realizada' al marcar "Fui" en una
     visita vieja. */
  if (v.lead_id) {
    try {
      await db().from('lead_activities').insert([{
        lead_id: v.lead_id,
        activity_type: 'note',
        title: titulo,
        description: desc
      }]);
    } catch (e) { console.warn('[crm] nota de actividad:', e && e.message); } /* C10 */
  }
  toast(accion === 'fui' ? 'Visita marcada como realizada.' : 'Visita marcada como no asistió.', 'success');
  if (accion === 'fui' && v.lead_id) {
    /* 2026-12-09: un ÚNICO camino de cierre (negociación + encuesta). */
    try { await trasCerrarVisita(v.lead_id, visitId, null, popupPre || null); } catch (_) {}
  }
  return v;
}

/* ── FIX 2026-12-09: UN ÚNICO CAMINO al cerrar una visita ────────────────────
   El flujo se contradecía según DÓNDE se cerraba:
     · Ficha del lead, botón "Completar…"  → lead a 'visita_realizada', sin preguntar nada.
     · Ficha del lead / Agenda, botón "Fui" (1 clic) → idem.
     · Agenda, modal de la visita → `confirm()` NATIVO "¿Mover a Negociación?" y
       de ahí el lead saltaba DIRECTO a 'negociacion' (sin pasar por
       'visita_realizada').
     · Agenda, check-out ("Salida registrada") → ni negociaba ni preguntaba nada.
   Dos acciones idénticas → resultados distintos. Ahora los CUATRO caminos
   (ficha "Completar…", ficha "Fui", Agenda 1-clic, modal y check-out de la
   Agenda) hacen EXACTAMENTE lo mismo:
     1) la visita queda 'completada' ⇒ la DB mueve el lead a 'visita_realizada'
        (trigger trg_visits_lead_completed_auto: sólo desde 'visita_agendada';
        NUNCA se pisa 'negociacion' ni un cierre),
     2) se pregunta con el DIÁLOGO DEL PANEL (no confirm() nativo) si el lead
        pasa a 'negociacion',
     3) se ofrece la encuesta de visita (hoja de visita).
   La etapa del lead la manda la DB: el JS ya NO hace `update({stage})` al
   cerrar — antes lo pisaba a la fuerza y bajaba de 'negociacion' a
   'visita_realizada' al marcar "Fui" en una visita vieja. */
async function trasCerrarVisita(leadId, visitId, panel, popupPre) {
  if (!leadId) return;
  /* La pestaña del WhatsApp de la encuesta se abre ANTES de cualquier await y
     ANTES del diálogo de negociación: el popup blocker mata las ventanas
     abiertas después de una interacción del usuario (mismo patrón de wa-handoff
     y de la encuesta post-visita). Si al final no se usa, se cierra.
     `popupPre` (opcional): si el llamador ya la abrió (flujo "Encuesta" desde
     el lead), se reutiliza esa en vez de abrir otra. */
  var popup = popupPre || null;
  if (!popup) {
    try { popup = window.open('about:blank', '_blank'); } catch (_) { popup = null; }
  }
  try {
    var lr = await db().from('leads').select('id, stage, full_name').eq('id', leadId).maybeSingle();
    if (lr.error || !lr.data) { if (popup) { try { popup.close(); } catch (_) {} } return; }

    /* 2) ¿Negociación? Sólo si la DB dejó el lead en 'visita_realizada'
       (si ya estaba en 'negociacion' o en un cierre, no se toca nada). */
    if (lr.data.stage === 'visita_realizada') {
      var ok = typeof window.showConfirmDialog === 'function'
        ? await window.showConfirmDialog({
            title: 'Visita realizada',
            message: '¿Pasás el lead a Negociación?',
            icon: 'fas fa-handshake',
            confirmText: 'Pasar a Negociación'
          })
        : confirm('¿Pasar el lead a Negociación?');
      if (ok) {
        /* El filtro de etapa evita la carrera: si otro usuario movió el lead
           entre la lectura y el update, no se pisa. */
        var up = await db()
          .from('leads')
          .update({ stage: 'negociacion', updated_at: new Date().toISOString() })
          .eq('id', leadId)
          .in('stage', ['visita_realizada']);
        if (up.error) toast('No se pudo mover el lead a Negociación: ' + up.error.message, 'error');
        else toast('Lead movido a Negociación.', 'success');
      }
    }

    /* 3) Encuesta de visita (hoja de visita): exige visita completada. */
    try { await offerSurveyAfterVisit(leadId, visitId, panel || null, true, popup); } catch (_) { if (popup) { try { popup.close(); } catch (_) {} } }
  } catch (e) {
    if (popup) { try { popup.close(); } catch (_) {} }
    console.warn('[crm] post-cierre de visita:', e && e.message);
  }
}

/* Reprograma la visita N días hacia adelante, a la misma hora. */
async function reprogramarVisitaRapido(visitId, dias) {
  dias = parseInt(dias, 10) || 1;
  var vr = await db().from('visits')
    .select('id, lead_id, client_name, visit_date, reschedule_count')
    .eq('id', visitId).maybeSingle();
  if (vr.error) throw new Error(vr.error.message);
  if (!vr.data) throw new Error('La visita ya no existe');
  var v = vr.data;
  var base = v.visit_date ? new Date(v.visit_date) : new Date();
  if (isNaN(base.getTime())) base = new Date();
  var nuevo = new Date(base.getTime() + dias * 86400000);
  var up = await db().from('visits').update({
    visit_date: nuevo.toISOString(),
    status: 'pendiente',
    reschedule_count: (v.reschedule_count || 0) + 1,
    check_in: null,
    check_out: null,
    /* Los recordatorios se reinician: la visita reprogramada tiene que volver
       a avisar (24 h y 2 h) para la fecha nueva. */
    reminder_24h_sent_at: null,
    reminder_2h_sent_at: null
  }).eq('id', visitId);
  if (up.error) throw new Error(up.error.message);
  if (v.lead_id) {
    try {
      await db().from('lead_activities').insert([{
        lead_id: v.lead_id,
        activity_type: 'note',
        title: 'Visita reprogramada',
        description: fmtDateTime(v.visit_date) + ' → ' + fmtDateTime(nuevo.toISOString()) + ' (+' + dias + 'd)'
      }]);
    } catch (e) { console.warn('[crm] nota de actividad:', e && e.message); } /* C10 */
  }
  toast('Visita reprogramada para el ' + fmtDateTime(nuevo.toISOString()) + '.', 'success');
  return v;
}

/* Grupo compacto de cierre rápido (se muestra al hacer hover en la fila). */
function visitaCierreRapidoHtml(visitId) {
  return '<span class="crm-visit-quick">' +
    '<button type="button" class="crm-visit-quick-btn crm-visit-quick-btn--ok" data-visit-action="done" data-visit-id="' + esc(visitId) + '" title="Fui — la visita se realizó"><i class="fas fa-check"></i> Fui</button>' +
    '<button type="button" class="crm-visit-quick-btn crm-visit-quick-btn--no" data-visit-action="no_show" data-visit-id="' + esc(visitId) + '" title="No fui — el cliente no asistió"><i class="fas fa-user-slash"></i> No fui</button>' +
    '<button type="button" class="crm-visit-quick-btn" data-visit-action="reprogramar_1" data-visit-id="' + esc(visitId) + '" title="Reprogramar a mañana (misma hora)"><i class="fas fa-rotate-right"></i> +1d</button>' +
    '<button type="button" class="crm-visit-quick-btn" data-visit-action="reprogramar_3" data-visit-id="' + esc(visitId) + '" title="Reprogramar a 3 días (misma hora)"><i class="fas fa-rotate-right"></i> +3d</button>' +
    '<button type="button" class="crm-visit-quick-btn" data-visit-action="reprogramar_7" data-visit-id="' + esc(visitId) + '" title="Reprogramar a una semana (misma hora)"><i class="fas fa-rotate-right"></i> +1s</button>' +
    '</span>';
}

async function rescheduleVisit(visitId, leadId, panel) {
  var input = typeof window.showInputPrompt === 'function'
    ? await window.showInputPrompt({ title: 'Reprogramar visita', message: 'Nueva fecha y hora (YYYY-MM-DDTHH:mm):', icon: 'fas fa-clock', placeholder: '2026-10-02T10:30', confirmText: 'Reprogramar' })
    : prompt('Nueva fecha y hora (YYYY-MM-DDTHH:mm):');
  if (!input) return;
  try {
    var prev = await db().from('visits').select('visit_date').eq('id', visitId).single();
    var r = await db().from('visits').update({ visit_date: new Date(input).toISOString(), status: 'pendiente' }).eq('id', visitId);
    if (r.error) throw new Error(r.error.message);
    try {
      await db().from('lead_activities').insert([{
        lead_id: leadId,
        activity_type: 'note',
        title: 'Visita reprogramada',
        description: (prev.data ? fmtDateTime(prev.data.visit_date) : '?') + ' → ' + fmtDateTime(new Date(input).toISOString())
      }]);
    } catch (e) { console.warn('[crm] nota de actividad:', e && e.message); } /* C10 */
    toast('Visita reprogramada.', 'success');
    closeDetailPanel(); openDetailPanel(leadId);
    await loadLeads();
  } catch (e) { toast('Error: ' + e.message, 'error'); }
}

function bindAgendaActions(panel, leadId) {
  panel.querySelectorAll('[data-visit-action]').forEach(function (b) {
    b.addEventListener('click', async function () {
      var vid = this.dataset.visitId;
      var act = this.dataset.visitAction;
      if (act === 'confirm') updateVisitStatus(vid, 'confirmada', leadId, panel);
      else if (act === 'complete') updateVisitStatus(vid, 'completada', leadId, panel);
      else if (act === 'start') updateVisitStatus(vid, 'en_curso', leadId, panel);
      else if (act === 'duplicate') duplicateVisit(vid, leadId, panel);
      else if (act === 'cancel') {
        var reason = typeof window.showInputPrompt === 'function'
          ? await window.showInputPrompt({ title: 'Cancelar visita', message: 'Motivo de la cancelación (opcional):', icon: 'fas fa-times', placeholder: 'Ej: El cliente avisó que no puede asistir…', confirmText: 'Continuar' })
          : prompt('Motivo de la cancelación (opcional):');
        if (reason === null) return;
        var confirmCancel = typeof window.showConfirmDialog === 'function'
          ? await window.showConfirmDialog({ title: 'Cancelar visita', message: 'La visita quedará marcada como cancelada.', icon: 'fas fa-times', confirmText: 'Cancelar visita' })
          : confirm('Cancelar esta visita?');
        if (!confirmCancel) return;
        updateVisitStatus(vid, 'cancelada', leadId, panel, String(reason).trim() || null);
      }
      else if (act === 'reschedule') rescheduleVisit(vid, leadId, panel);
      /* P0-3: cierre de 1 clic */
      else if (act === 'done' || act === 'no_show') {
        try {
          await cerrarVisitaRapido(vid, act);
          closeDetailPanel();
          if (leadId) openDetailPanel(leadId);
          await loadLeads();
        } catch (e) { toast('Error: ' + e.message, 'error'); }
      }
      else if (act === 'reprogramar_1' || act === 'reprogramar_3' || act === 'reprogramar_7') {
        var dias = act === 'reprogramar_1' ? 1 : (act === 'reprogramar_3' ? 3 : 7);
        try {
          await reprogramarVisitaRapido(vid, dias);
          closeDetailPanel();
          if (leadId) openDetailPanel(leadId);
          await loadLeads();
        } catch (e) { toast('Error: ' + e.message, 'error'); }
      }
    });
  });
}

async function duplicateVisit(vid, leadId, panel) {
  try {
    var r = await db().from('visits').select('id, lead_id, property_id, visit_date, status, client_name, client_phone, client_email, notes, agent_id').eq('id', vid).single();
    if (r.error || !r.data) throw new Error(r.error && r.error.message);
    var v = r.data;
    var copy = {
      property_id: v.property_id,
      lead_id: v.lead_id,
      client_name: v.client_name,
      client_phone: v.client_phone,
      client_email: v.client_email,
      agent_id: v.agent_id,
      duration_minutes: v.duration_minutes,
      notes: v.notes,
      status: 'pendiente',
      visit_date: new Date(new Date(v.visit_date).getTime() + 7 * 86400000).toISOString(),
      confirmation_token: crypto.randomUUID()
    };
    var ins = await db().from('visits').insert([copy]);
    if (ins.error) throw new Error(ins.error.message);
    toast('Visita duplicada para la semana siguiente.', 'success');
    closeDetailPanel(); openDetailPanel(leadId);
    await loadLeads();
  } catch (e) { toast('Error: ' + e.message, 'error'); }
}

var LEAD_TASK_TYPE_LABELS = { contact: 'Contacto', document: 'Documento', commission: 'Comisión', alert: 'Alerta', note: 'Nota interna' };
var CONTACT_TYPE_LABELS = { telefono: 'Teléfono', whatsapp: 'WhatsApp', email: 'Mail' };

async function syncLeadFollowup(leadId) {
  try {
    /* 2026-10-20: misma definición que el chip recommendedNextAction — TODAS las
       tareas pendientes (antes solo type='contact', y divergía del sort/listado). */
    var r = await db().from('lead_tasks').select('due_at').eq('lead_id', leadId)
      .in('status', ['pendiente', 'en_progreso']).not('due_at', 'is', null).order('due_at', { ascending: true }).limit(1);
    if (r.error) return;
    var next = (r.data && r.data[0] && r.data[0].due_at) || null;
    await db().from('leads').update({ next_followup_at: next }).eq('id', leadId);
  } catch (e) { console.warn('[crm] sync followup:', e.message); }
}

/* ============================================================
   POSPONER EN 1 CLIC (P0-2 — 2026-11-27).
   Diagnóstico: 21 tareas vencidas y 6 seguimientos vencidos en el CRM, sin
   ninguna forma de "corazonar" el plazo. El agente tenía que abrir el
   editor de tarea y escribir la fecha a mano para sacarse un vencimiento
   de encima — y many veces no lo hacía, así que el backlog crecía.

   Tres atajos, un clic cada uno: +1 día / +3 días / +1 semana.
   · Si hay TAREA: se mueve `lead_tasks.due_at` y se recalcula el followup
     del lead (`syncLeadFollowup`).
   · Si NO hay tarea (seguimiento del lead): se mueve la tarea pendiente
     que lo genera; si el lead no tiene ninguna, se mueve
     `leads.next_followup_at` directo.
   · `reminder_sent_at` se limpia: al posponer, el aviso automático tiene
     que volver a dispararse para la nueva fecha (si no, la tarea nueva
     nunca avisaba).
   ============================================================ */

/* Mueve el vencimiento. Devuelve un texto con lo que se movió. */
async function posponerLead(leadId, tareaId, dias) {
  if (!leadId) throw new Error('Falta el lead');
  dias = parseInt(dias, 10) || 1;
  var tId = tareaId || null;
  var tituloTarea = '';

  if (!tId) {
    /* Sin tarea explícita → la pendiente más próxima es la que genera el
       followup del lead (así el "Seguimiento vencido" no vuelve a salir). */
    var tr = await db().from('lead_tasks')
      .select('id, due_at, title')
      .eq('lead_id', leadId)
      .in('status', ['pendiente', 'en_progreso'])
      .not('due_at', 'is', null)
      .order('due_at', { ascending: true })
      .limit(1);
    if (tr.error) throw new Error(tr.error.message);
    if (tr.data && tr.data.length) {
      tId = tr.data[0].id;
      tituloTarea = tr.data[0].title || '';
    }
  }

  var ahora = new Date();
  if (tId) {
    if (!tituloTarea) {
      var one = await db().from('lead_tasks').select('title').eq('id', tId).maybeSingle();
      tituloTarea = (one.data && one.data.title) || '';
    }
    var tr2 = await db().from('lead_tasks').select('due_at').eq('id', tId).maybeSingle();
    if (tr2.error) throw new Error(tr2.error.message);
    if (!tr2.data) throw new Error('La tarea ya no existe');
    var base = ahora;
    if (tr2.data.due_at) {
      var cur = new Date(tr2.data.due_at);
      /* Una tarea vencida se pospone desde HOY (no desde su vencimiento:
         "posponer 1 día" tiene que sacarla del rojo, no dejarla en rojo). */
      if (!isNaN(cur.getTime()) && cur.getTime() > base.getTime()) base = cur;
    }
    var nuevo = new Date(base.getTime() + dias * 86400000);
    var up = await db().from('lead_tasks')
      .update({ due_at: nuevo.toISOString(), reminder_sent_at: null })
      .eq('id', tId);
    if (up.error) throw new Error(up.error.message);
    await syncLeadFollowup(leadId);
    return { que: 'tarea', titulo: tituloTarea, hasta: nuevo };
  }

  /* Sin tarea: se mueve el followup del lead. */
  var lr = await db().from('leads').select('next_followup_at').eq('id', leadId).maybeSingle();
  if (lr.error) throw new Error(lr.error.message);
  var baseL = ahora;
  if (lr.data && lr.data.next_followup_at) {
    var curL = new Date(lr.data.next_followup_at);
    if (!isNaN(curL.getTime()) && curL.getTime() > baseL.getTime()) baseL = curL;
  }
  var nuevoL = new Date(baseL.getTime() + dias * 86400000);
  var upL = await db().from('leads').update({ next_followup_at: nuevoL.toISOString() }).eq('id', leadId);
  if (upL.error) throw new Error(upL.error.message);
  return { que: 'seguimiento', titulo: '', hasta: nuevoL };
}

/* Acción de posponer (delegada). `onDone` refresca lo que haga falta. */
async function doPosponer(btn, onDone) {
  var leadId = btn.getAttribute('data-crm-posponer');
  var tareaId = btn.getAttribute('data-crm-posponer-tarea');
  var dias = parseInt(btn.getAttribute('data-crm-posponer-dias'), 10) || 1;
  var op = POSPONER_OPCIONES.filter(function (o) { return o.dias === dias; })[0];
  btn.disabled = true;
  try {
    var r = await posponerLead(leadId, tareaId, dias);
    try {
      await db().from('lead_activities').insert([{
        lead_id: leadId,
        activity_type: 'note',
        title: 'Seguimiento pospuesto ' + (op ? op.full : ('+' + dias + 'd')),
        description: r.que === 'tarea'
          ? 'Tarea "' + (r.titulo || 'sin título') + '" movida al ' + fmtDateTime(r.hasta.toISOString()) + '.'
          : 'Próximo seguimiento movido al ' + fmtDateTime(r.hasta.toISOString()) + '.'
      }]);
    } catch (e2) { /* la traza no bloquea la acción */ }
    toast('Pospuesto ' + (op ? op.full : '') + ' — ' + fmtDateTime(r.hasta.toISOString()), 'success');
    if (typeof onDone === 'function') await onDone();
  } catch (e) {
    btn.disabled = false;
    toast('No se pudo posponer: ' + e.message, 'error');
  }
}

/* ─── SLA de primer contacto (2026-11-02) ───
   TODOS los canales que crean leads solos (ML, tasación web, landing,
   comentarios de YouTube) crean esta tarea con 2 h de plazo desde
   _shared/firstContact.ts. Cuando el agente registra el contacto, la tarea
   se cierra sola: si no, quedaría viva y el badge "tareas vencidas" del
   sidebar mentaría. El cierre es por PREFIJO del título: la primera versión
   del backend usaba títulos por canal ("Primer contacto — lead ML") y así
   se cierran también las ya creadas. */
var FIRST_CONTACT_TASK_TITLE = 'Primer contacto';

async function completeFirstContactTask(leadId) {
  try {
    var r = await db().from('lead_tasks')
      .update({
        status: 'completada',
        completed_at: new Date().toISOString(),
        completed_note: 'Primer contacto registrado'
      })
      .eq('lead_id', leadId)
      .ilike('title', FIRST_CONTACT_TASK_TITLE + '%')
      .in('status', ['pendiente', 'en_progreso']);
    if (r.error) console.warn('[crm] close first-contact task:', r.error.message);
  } catch (e) { console.warn('[crm] close first-contact task:', e.message); }
}

/** Punto único para registrar contacto: actualiza last_contacted_at, cierra la
    tarea de SLA y recalcula el próximo followup. Antes cada path actualizaba
    last_contacted_at por su cuenta y la tarea de SLA quedaba viva para siempre. */
async function markLeadContacted(leadId, patch) {
  var upd = Object.assign({}, patch || {});
  upd.last_contacted_at = new Date().toISOString();
  var r = await db().from('leads').update(upd).eq('id', leadId);
  if (r.error) throw new Error(r.error.message);
  await completeFirstContactTask(leadId);
  /* Si el caller fijó next_followup_at (p.ej. agenda de visita), NO se recalcula:
     syncLeadFollowup lo pisaría con la tarea pendiente más próxima. */
  if (!('next_followup_at' in upd)) await syncLeadFollowup(leadId);
  return r;
}

/* ============================================================
   RAZÓN DE PÉRDIDA — modal con opciones estructuradas
   Reemplaza el confirm simple: el agente DEBE elegir por qué
   se perdió el lead antes de marcarlo como cerrado_perdido.
   ============================================================ */
var LOST_REASONS = [
  { id: 'presupuesto',  label: 'Presupuesto',       icon: 'fas fa-money-bill-wave',   desc: 'No puede pagar el precio' },
  { id: 'ubicacion',    label: 'Ubicación',          icon: 'fas fa-map-pin',           desc: 'La zona no le sirve' },
  { id: 'encontro_otra',label: 'Encontró otra',      icon: 'fas fa-building-circle-check', desc: 'Compró/alquiló con otro' },
  { id: 'no_responde',  label: 'No responde',        icon: 'fas fa-phone-slash',       desc: 'Dejó de contestar' },
  { id: 'financiamiento',label: 'Financiamiento',   icon: 'fas fa-credit-card',       desc: 'No consigue crédito/hipoteca' },
  { id: 'timing',       label: 'Timing',              icon: 'fas fa-hourglass-half',    desc: 'No es el momento' },
  { id: 'perdio_interes',label: 'Perdió interés',    icon: 'fas fa-heart-crack',       desc: 'Se arrepintió / desistió' },
  { id: 'sin_propiedad',label: 'Sin propiedad adecuada', icon: 'fas fa-house-circle-xmark', desc: 'No hay inventario que le encaje' },
  { id: 'duplicado',    label: 'Duplicado',           icon: 'fas fa-clone',             desc: 'Lead repetido en el CRM' }
];
var LOST_REASON_LABELS = {};
LOST_REASONS.forEach(function(r) { LOST_REASON_LABELS[r.id] = r.label; });
LOST_REASON_LABELS.otro = 'Otro';

/* FIX 2026-10-26 (pedido del dueño): el texto del panel ES el detalle — el
   modal solo categoriza. prefill: descripción ya escrita en el panel, con la
   que se pre-carga el campo de "Otro" (opcional, ya no exige escribir de
   nuevo). El detalle solo se lee para "otro" (si no, el prefill duplicaría
   el texto en la nota). */
function showLostReasonModal(prefill) {
  return new Promise(function(resolve) {
    var overlay = document.createElement('div');
    overlay.className = 'crm-outcome-overlay';
    var box = document.createElement('div');
    box.className = 'lost-reason-box';
    box.innerHTML =
      '<div class="lost-reason-header">' +
        '<span class="lost-reason-icon"><i class="fas fa-ban"></i></span>' +
        '<div><h3 class="lost-reason-title">¿Por qué se perdió?</h3>' +
        '<p class="lost-reason-subtitle">Elegí la razón principal — esto ayuda a mejorar</p></div>' +
      '</div>' +
      '<div class="lost-reason-options">' +
        LOST_REASONS.map(function(r) {
          return '<button type="button" class="lost-reason-option" data-reason="' + r.id + '" data-label="' + r.label + '">' +
            '<i class="' + r.icon + '"></i>' +
            '<span class="lost-reason-option-label">' + r.label + '</span>' +
            '<span class="lost-reason-option-desc">' + r.desc + '</span>' +
          '</button>';
        }).join('') +
        '<button type="button" class="lost-reason-option lost-reason-option--other" data-reason="otro" data-label="Otro">' +
          '<i class="fas fa-ellipsis"></i>' +
          '<span class="lost-reason-option-label">Otro</span>' +
          '<span class="lost-reason-option-desc">Podés sumar detalle (opcional)</span>' +
        '</button>' +
      '</div>' +
      '<div class="lost-reason-detail-wrap" style="display:none;">' +
        '<input class="crm-field-input" id="lostReasonDetail" placeholder="Contanos qué pasó..." style="width:100%;">' +
      '</div>' +
      '<div class="lost-reason-actions">' +
        '<button type="button" class="btn-ghost" id="lostReasonCancel">Cancelar</button>' +
        '<button type="button" class="btn-luxury-action" id="lostReasonConfirm" disabled><i class="fas fa-ban"></i> Marcar perdido</button>' +
      '</div>';
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    var selected = null;
    var confirmBtn = box.querySelector('#lostReasonConfirm');
    var detailWrap = box.querySelector('.lost-reason-detail-wrap');
    var detailInput = box.querySelector('#lostReasonDetail');
    /* Pre-cargar con lo que el agente ya escribió en el panel (si vino) */
    if (detailInput && prefill) detailInput.value = prefill;

    function close(result) {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      resolve(result);
    }
    function onKey(e) { if (e.key === 'Escape') close(null); }
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('mousedown', function(e) { if (e.target === overlay) close(null); });
    box.querySelector('#lostReasonCancel').addEventListener('click', function() { close(null); });

    box.querySelectorAll('.lost-reason-option').forEach(function(opt) {
      opt.addEventListener('click', function() {
        box.querySelectorAll('.lost-reason-option').forEach(function(o) { o.classList.remove('is-active'); });
        this.classList.add('is-active');
        selected = { reason: this.dataset.reason, label: this.dataset.label };
        confirmBtn.disabled = false;
        detailWrap.style.display = this.dataset.reason === 'otro' ? '' : 'none';
        if (this.dataset.reason === 'otro' && detailInput) detailInput.focus();
      });
    });

    confirmBtn.addEventListener('click', function() {
      if (!selected) return;
      /* El detalle solo aplica a "otro" — para las categorías conocidas el
         texto del panel ya es la nota (concatenar el prefill duplicaría). */
      var detail = selected.reason === 'otro' && detailInput && detailInput.value.trim()
        ? detailInput.value.trim()
        : null;
      close({ reason: selected.reason, label: selected.label, detail: detail });
    });
  });
}

/* Completar el motivo de un lead ya perdido (los históricos sin razón).
   La usa el Dashboard y la deja trazada en el timeline del lead. */
async function setLostReason(leadId, lost) {
  if (!leadId || !lost || !lost.reason) return false;
  var r = await db().from('leads').update({ lost_reason: lost.reason }).eq('id', leadId);
  if (r.error) throw new Error(r.error.message);
  try {
    await db().from('lead_activities').insert([{
      lead_id: leadId, activity_type: 'note',
      title: 'Motivo del rechazo: ' + lost.label,
      description: lost.detail || null
    }]);
  } catch (e2) { /* la nota es best-effort: el motivo ya quedó guardado */ }
  return true;
}

/* ── Backfill GUIADO de motivos históricos (28/11/2026) ──
   35 leads perdidos sin motivo. La RPC es SÓLO LECTURA y sugiere la razón
   desde el último evento del timeline. NADA se escribe hasta que el agente
   confirma: por fila o en lote, con el mismo setLostReason del modal. */
var _lostBackfillOverlay = null;

async function openLostReasonBackfill() {
  if (!db()) { toast('Sin conexión con la base.', 'error'); return; }
  if (_lostBackfillOverlay) { _lostBackfillOverlay.remove(); _lostBackfillOverlay = null; }
  var r = await db().rpc('crm_motivos_pendientes', { p_limit: 50 });
  if (r.error) throw new Error(r.error.message);
  var d = r.data || {};
  var rows = d.leads || [];
  if (!rows.length) { toast('No hay motivos pendientes.', 'info'); return; }

  var opciones = LOST_REASONS.concat([{ id: 'otro', label: 'Otro' }]).map(function (x) {
    return '<option value="' + esc(x.id) + '">' + esc(x.label) + '</option>';
  }).join('');
  var overlay = document.createElement('div');
  overlay.className = 'crm-bandeja-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10061;background:rgba(2,3,5,0.7);backdrop-filter:blur(4px);display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow-y:auto;';
  overlay.innerHTML = '<div class="crm-bandeja-box" role="dialog" aria-modal="true" aria-label="Completar motivos históricos" style="width:min(880px,100%);background:var(--bg,#05070A);border:1px solid var(--border-subtle);border-radius:16px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.55);">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:6px;">' +
      '<h3 style="margin:0;font-size:16px;color:var(--text-primary);"><i class="fas fa-list-check" style="color:#FFB800;"></i> Completar motivos históricos</h3>' +
      '<button type="button" class="modal-x-close" data-bf-close aria-label="Cerrar" style="background:none;border:none;color:var(--text-dim);font-size:18px;cursor:pointer;"><i class="fas fa-xmark"></i></button>' +
    '</div>' +
    '<p style="margin:0 0 14px;font-size:11.5px;color:var(--text-dim);">' + Number(d.total || rows.length) + ' lead(s) perdido(s) sin motivo. Las sugerencias salen del historial: <strong>revisalas y confirmá</strong>. No se escribe nada hasta que hagas clic en Guardar o en el botón de lote.</p>' +
    '<div data-bf-list style="max-height:55vh;overflow-y:auto;border:1px solid var(--border-subtle);border-radius:10px;">' +
      rows.map(function (x, i) {
        var sug = LOST_REASON_LABELS[x.sugerido] || x.label || 'Otro';
        /* Un motivo sugerido fuera del catálogo (o NULL) debe caer en "Otro":
           sin esta marca el select cae al primero ("Presupuesto") y guardaría
           un motivo inventado por la UI. */
        var pick = LOST_REASON_LABELS[x.sugerido] ? x.sugerido : 'otro';
        return '<div data-bf-row="' + esc(x.lead_id) + '" style="display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border-bottom:1px solid var(--border-subtle);">' +
          '<input type="checkbox" data-bf-check checked aria-label="Incluir en el lote" style="margin-top:4px;accent-color:var(--accent);">' +
          '<div style="flex:1;min-width:0;">' +
            '<div style="font-size:12.5px;font-weight:700;color:var(--text-primary);">' + esc(x.nombre) + '</div>' +
            '<div style="font-size:10.5px;color:var(--text-dim);overflow-wrap:break-word;">Sugerencia: <strong style="color:#FFB800;">' + esc(sug) + '</strong> · ' + esc(x.indicio || '') + '</div>' +
          '</div>' +
          '<select data-bf-sel class="crm-field-input" style="width:180px;flex-shrink:0;font-size:11px;">' + opciones.replace('value="' + esc(pick) + '"', 'value="' + esc(pick) + '" selected') + '</select>' +
          '<button type="button" data-bf-save class="status-pill" style="cursor:pointer;font-size:10.5px;white-space:nowrap;">Guardar</button>' +
        '</div>';
      }).join('') +
    '</div>' +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:14px;flex-wrap:wrap;">' +
      '<span data-bf-status style="font-size:11px;color:var(--text-dim);"></span>' +
      '<button type="button" data-bf-batch class="btn-luxury-action" style="font-size:11.5px;"><i class="fas fa-check-double"></i> Aplicar seleccionados</button>' +
    '</div>' +
  '</div>';
  document.body.appendChild(overlay);
  _lostBackfillOverlay = overlay;

  function cerrar() { document.removeEventListener('keydown', onKey); overlay.remove(); if (_lostBackfillOverlay === overlay) _lostBackfillOverlay = null; }
  function onKey(e) { if (e.key === 'Escape') cerrar(); }
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) cerrar(); });
  overlay.querySelector('[data-bf-close]').addEventListener('click', cerrar);

  async function aplicar(fila) {
    var id = fila.getAttribute('data-bf-row');
    var sel = fila.querySelector('[data-bf-sel]');
    var reason = sel.value;
    var opt = sel.options[sel.selectedIndex];
    var btn = fila.querySelector('[data-bf-save]');
    if (btn.disabled) return false;
    btn.disabled = true;
    try {
      await setLostReason(id, { reason: reason, label: opt ? opt.text : reason, detail: null });
      fila.style.opacity = '0.55';
      fila.querySelector('[data-bf-check]').checked = false;
      btn.innerHTML = '<i class="fas fa-check"></i> Guardado';
      return true;
    } catch (e) {
      btn.disabled = false;
      toast('No se pudo guardar: ' + e.message, 'error');
      return false;
    }
  }

  overlay.addEventListener('click', async function (e) {
    var save = e.target.closest('[data-bf-save]');
    if (save) { await aplicar(save.closest('[data-bf-row]')); return; }
    var batch = e.target.closest('[data-bf-batch]');
    if (!batch) return;
    var filas = Array.prototype.slice.call(overlay.querySelectorAll('[data-bf-row]')).filter(function (f) {
      var ch = f.querySelector('[data-bf-check]');
      var btn = f.querySelector('[data-bf-save]');
      return ch && ch.checked && btn && !btn.disabled;
    });
    if (!filas.length) { toast('No hay filas seleccionadas.', 'info'); return; }
    var dialog = window.__BH && window.__BH.showConfirmDialog;
    var ok = typeof dialog === 'function'
      ? await dialog({ title: 'Confirmar motivos', message: 'Se van a guardar ' + filas.length + ' motivo(s). Cada uno quedará trazado en el timeline del lead. ¿Continuar?', icon: 'fas fa-check-double', confirmText: 'Guardar ' + filas.length })
      : window.confirm('¿Guardar ' + filas.length + ' motivo(s)?');
    if (!ok) return;
    batch.disabled = true;
    var status = overlay.querySelector('[data-bf-status]');
    var guardados = 0;
    /* SECUENCIAL A PROPÓSITO: el status de progreso es por-item y aplicar()
       puede fallar fila por fila; en paralelo se perdería el conteo exacto. */
    for (var i = 0; i < filas.length; i++) {
      if (await aplicar(filas[i])) guardados++;
      status.textContent = 'Procesados ' + (i + 1) + ' de ' + filas.length + ' · ' + guardados + ' guardados';
    }
    batch.disabled = false;
    toast(guardados + ' motivo(s) guardados.', 'success');
    if (window.BH_CRM && window.BH_CRM.refresh) window.BH_CRM.refresh();
  });
}

function bindLeadTaskForm(panel, lead) {
  var leadId = lead.id;
  var actionSel = panel.querySelector('#leadTaskAction');
  var addBtn = panel.querySelector('#leadTaskAddBtn');
  if (!actionSel || !addBtn) return;
  var agentId = lead.assigned_to || null;
  var blocks = {
    contactType: panel.querySelector('#ltfContactType'),
    propWrap: panel.querySelector('#ltfPropWrap'),
    duePrioRow: panel.querySelector('#ltfDuePrioRow'),
    prio: panel.querySelector('#ltfPrioWrap'),
    rem: panel.querySelector('#ltfRemWrap')
  };
  var descLabel = panel.querySelector('#leadTaskDescLabel');
  var descInput = panel.querySelector('#leadTaskDesc');
  var dueInput = panel.querySelector('#leadTaskDue');
  var dueLabel = panel.querySelector('#leadTaskDueLabel');
  var addLabel = panel.querySelector('#leadTaskAddLabel');
  var prioInput = panel.querySelector('#leadTaskPriority');
  var prioText = panel.querySelector('#leadTaskPrioText');
  var prioBadge = panel.querySelector('#leadTaskPrioBadge');
  var remSel = panel.querySelector('#leadTaskRemind');
  var remHint = panel.querySelector('#leadTaskRemindHint');
  var VISIBLE = {
    contact: ['contactType', 'duePrioRow', 'prio', 'rem'],
    visit: ['propWrap', 'duePrioRow'],
    note: [],
    lost: []
  };
  var LABELS = {
    contact: { desc: 'Descripción de la tarea *', due: 'Fecha límite *', btn: 'Agregar Tarea', ph: 'Ej: Llamar al cliente para confirmar interés…' },
    visit: { desc: 'Notas para la visita (opcional)', due: 'Fecha y hora de la visita *', btn: 'Agendar Visita', ph: 'Ej: Señas de la casa, con quién venir, etc.' },
    note: { desc: 'Nota interna *', due: '', btn: 'Guardar Nota', ph: 'Ej: El cliente pidió que lo contactemos en enero…' },
    lost: { desc: 'Motivo del rechazo *', due: '', btn: 'Marcar Perdido', ph: 'Ej: Compró por otra inmobiliaria…' }
  };
  var PRIO_META = {
    urgente: { text: 'Urgente (menos de 24 h)', cls: 'is-urgente', icon: 'fa-fire' },
    alta: { text: 'Alta (menos de 3 días)', cls: 'is-alta', icon: 'fa-arrow-up' },
    media: { text: 'Media (menos de 7 días)', cls: 'is-media', icon: 'fa-minus' },
    baja: { text: 'Baja (más de 7 días)', cls: 'is-baja', icon: 'fa-arrow-down' }
  };
  function hoursUntil(dueValue) {
    if (!dueValue) return null;
    var t = new Date(dueValue).getTime();
    if (isNaN(t)) return null;
    return (t - Date.now()) / 3600000;
  }
  function refreshPrio() {
    if (!prioInput || !prioText || !prioBadge) return;
    var h = hoursUntil(dueInput && dueInput.value);
    var key = h == null ? null : (h <= 0 || h <= 24 ? 'urgente' : h <= 72 ? 'alta' : h <= 168 ? 'media' : 'baja');
    prioInput.value = key || 'media';
    prioBadge.classList.remove('is-urgente', 'is-alta', 'is-media', 'is-baja', 'is-empty');
    if (!key) {
      prioBadge.classList.add('is-empty');
      prioText.textContent = 'Se asigna según la fecha límite';
      return;
    }
    prioBadge.classList.add(PRIO_META[key].cls);
    prioText.textContent = PRIO_META[key].text;
  }
  function refreshRemind() {
    if (!remSel) return;
    var h = hoursUntil(dueInput && dueInput.value);
    var limitMin = h == null ? Infinity : Math.max(0, h * 60);
    var firstOk = null;
    Array.prototype.forEach.call(remSel.options, function (o) {
      var ok = parseInt(o.value, 10) <= limitMin;
      o.disabled = !ok;
      if (ok && firstOk == null) firstOk = o.value;
      if (ok) remSel.value = o.value; // quedarse con la opción más grande que todavía entra
    });
    if (!firstOk) {
      Array.prototype.forEach.call(remSel.options, function (o) { o.disabled = false; });
      remSel.value = '30';
    }
    if (remHint) {
      remHint.textContent = h != null && h <= 0 ? 'La fecha ya venció: elegí una fecha futura.' : '';
      remHint.style.display = remHint.textContent ? '' : 'none';
    }
  }
  function applyAction() {
    var a = actionSel.value;
    var vis = new Set(VISIBLE[a] || []);
    Object.keys(blocks).forEach(function (k) {
      if (blocks[k]) blocks[k].style.display = vis.has(k) ? '' : 'none';
    });
    var l = LABELS[a];
    if (descLabel) descLabel.textContent = l.desc;
    if (descInput) descInput.placeholder = l.ph;
    if (dueLabel && l.due) dueLabel.textContent = l.due;
    if (addLabel) addLabel.textContent = l.btn;
    addBtn.classList.toggle('crm-task-add--danger', a === 'lost');
    refreshPrio();
    refreshRemind();
    /* Recalcular la altura de las columnas porque el form cambió de tamaño */
    setTimeout(function () { adjustTasksGridLayout(panel); }, 50);
  }
  actionSel.addEventListener('change', applyAction);
  var chipWrap = panel.querySelector('#ltfActionChips');
  if (chipWrap) {
    chipWrap.addEventListener('click', function (ev) {
      var chip = ev.target && ev.target.closest ? ev.target.closest('.crm-task-chip') : null;
      if (!chip) return;
      chipWrap.querySelectorAll('.crm-task-chip').forEach(function (c) { c.classList.toggle('is-active', c === chip); });
      actionSel.value = chip.dataset.lta || 'contact';
      applyAction();
      addBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }
  if (dueInput) dueInput.addEventListener('change', function () { refreshPrio(); refreshRemind(); });
  if (dueInput) dueInput.addEventListener('input', function () { refreshPrio(); refreshRemind(); });
  applyAction();

  addBtn.addEventListener('click', async function () {
    var action = actionSel.value;
    var desc = (panel.querySelector('#leadTaskDesc').value || '').trim();
    var due = panel.querySelector('#leadTaskDue').value;
    addBtn.disabled = true;
    try {
      if (action === 'contact') {
        var contactType = panel.querySelector('#leadTaskContactType').value || null;
        var priority = (prioInput && prioInput.value) || 'media';
        var remind = parseInt(remSel && remSel.value, 10) || 1440;
        if (!desc) { toast('Escribí la descripción de la tarea.', 'error'); return; }
        if (!due) { toast('Ingresá la fecha límite.', 'error'); return; }
        var dayStart = new Date(due); dayStart.setHours(0, 0, 0, 0);
        var dayEnd = new Date(due); dayEnd.setHours(23, 59, 59, 999);
        try {
          var dup = await db().from('lead_tasks').select('id').eq('lead_id', leadId)
            .ilike('title', desc)
            .gte('due_at', dayStart.toISOString()).lte('due_at', dayEnd.toISOString())
            .in('status', ['pendiente', 'en_progreso']).limit(1);
          if (dup.data && dup.data.length) { toast('Esa tarea ya existe para este lead ese día.', 'error'); return; }
        } catch (e) { console.warn('[crm] task dup-check:', e.message); }
        var ins = await db().from('lead_tasks').insert([{
          lead_id: leadId,
          title: desc,
          type: 'contact',
          contact_type: contactType,
          priority: priority,
          status: 'pendiente',
          due_at: new Date(due).toISOString(),
          remind_before_minutes: remind,
          assigned_to: agentId
        }]);
        if (ins.error) throw new Error(ins.error.message);
        await syncLeadFollowup(leadId);
        toast('Tarea creada.', 'success');
        // 1/12: un solo refresco del feed unificado (tareas + actividad + visitas)
        await refreshSeguimiento(leadId, panel);
      } else if (action === 'visit') {
        if (!due) { toast('Seleccioná fecha y hora.', 'error'); return; }
        var propSel = panel.querySelector('#leadTaskProp');
        var propId = propSel && propSel.value ? propSel.value : null;
        if (!propId) { toast('Vinculá una propiedad al lead primero.', 'error'); return; }
        if (['nuevo', 'contactado', 'calificado'].indexOf(normalizeStage(lead.stage || 'nuevo')) !== -1) {
          await db().from('leads').update({ stage: 'visita_agendada' }).eq('id', leadId);
        }
        var vIns = await db().from('visits').insert([{
          property_id: propId,
          client_name: lead.full_name || '',
          client_phone: lead.whatsapp || lead.phone || null,
          client_email: lead.email || null,
          visit_date: new Date(due).toISOString(),
          status: 'pendiente',
          lead_id: leadId,
          agent_id: agentId,
          notes: desc || null
        }]);
        if (vIns.error) throw new Error(vIns.error.message);
        await markLeadContacted(leadId, { next_followup_at: new Date(due).toISOString() });
        toast('Visita agendada.', 'success');
        refreshTimelineInPanel(leadId, panel);
      } else if (action === 'note') {
        if (!desc) { toast('Escribí la nota.', 'error'); return; }
        var nIns = await db().from('lead_activities').insert([{
          lead_id: leadId,
          activity_type: 'note',
          title: 'Nota',
          description: desc
        }]);
        if (nIns.error) throw new Error(nIns.error.message);
        await markLeadContacted(leadId);
        toast('Nota guardada.', 'success');
        refreshTimelineInPanel(leadId, panel);
      } else if (action === 'lost') {
        if (!desc) { toast('Escribí el motivo del rechazo.', 'error'); return; }
        /* FIX 2026-10-26: el texto del panel ES el detalle — se pre-carga el
           modal y ya no hay que escribir el motivo dos veces. */
        var lostResult = await showLostReasonModal(desc);
        if (!lostResult) return;
        await markLeadContacted(leadId, { stage: 'cerrado_perdido', lost_reason: lostResult.reason });
        await db().from('lead_activities').insert([{ lead_id: leadId, activity_type: 'note', title: 'Motivo del rechazo: ' + lostResult.label, description: desc + (lostResult.detail && lostResult.detail !== desc ? ' — ' + lostResult.detail : '') }]);
        toast('Marcado como perdido: ' + lostResult.label, 'success');
        closeDetailPanel();
        await loadLeads();
        return;
      }
      /* Después de crear tarea/visita/nota: refrescar la lista de leads en background
         SIN cerrar/abrir el panel. La lista de tareas ya se refrescó arriba con
         refreshTasksInPanel(); el panel queda donde está con los datos actualizados. */
      /* FIX 2026-10-26 (reporte del dueño): limpiar la descripción tras guardar —
         se quedaba el mensaje anterior y el agente arrastraba texto viejo a la
         próxima tarea (o topaba con el anti-duplicado). La fecha límite se
         conserva: encadenar tareas del mismo horario es el caso común. */
      var descIn = panel.querySelector('#leadTaskDesc');
      if (descIn) descIn.value = '';
      loadLeads();
    } catch (e) {
      toast('Error: ' + e.message, 'error');
    } finally {
      addBtn.disabled = false;
    }
  });
}

/* -- Acciones de tareas dentro del timeline unificado -- */
async function doCompleteTlTask(item, leadId, panel) {
  var taskId = item.getAttribute('data-task-id');
  if (!taskId || !window.CrmTasks || !window.CrmTasks.completeTask) return;
  try {
    var done = await window.CrmTasks.completeTask(taskId, item, panel);
    if (!done) return;
    item.classList.add('crm-tl-task--done');
    var chip = item.querySelector('.crm-tl-status');
    if (chip) { chip.textContent = 'Completada'; chip.classList.add('crm-tl-status--done'); }
    await syncLeadFollowup(leadId);
    refreshTimelineInPanel(leadId, panel);
    await loadLeads();
  } catch (e) { console.warn('[crm] complete task:', e.message); }
}

async function doDeleteTlTask(item, leadId, panel) {
  var taskId = item.getAttribute('data-task-id');
  if (!taskId || !window.CrmTasks || !window.CrmTasks.deleteTask) return;
  /* C4 (auditoría CRM 19/12/2026): diálogo del panel (convención) + typo corregido. */
  var okDelTask = typeof window.showConfirmDialog === 'function'
    ? await window.showConfirmDialog({ title: 'Eliminar tarea', message: '¿Eliminar esta tarea?', icon: 'fas fa-trash-can', confirmText: 'Eliminar', danger: true })
    : confirm('¿Eliminar esta tarea?');
  if (!okDelTask) return;
  try {
    await window.CrmTasks.deleteTask(taskId, item);
    await syncLeadFollowup(leadId);
    await loadLeads();
  } catch (e) { console.warn('[crm] delete task:', e.message); }
}

function bindTlTaskActions(panel, leadId) {
  panel.querySelectorAll('.crm-tl-task').forEach(function (item) {
    var cb = item.querySelector('.crm-task-checkbox');
    if (cb && !cb.dataset.crmTaskBound) {
      cb.dataset.crmTaskBound = '1';
      cb.addEventListener('change', function () { doCompleteTlTask(item, leadId, panel); });
    }
    var del = item.querySelector('.crm-tl-task-del');
    if (del && !del.dataset.crmTaskBound) {
      del.dataset.crmTaskBound = '1';
      del.addEventListener('click', function (e) { e.stopPropagation(); doDeleteTlTask(item, leadId, panel); });
    }
    var edit = item.querySelector('.crm-tl-task-edit');
    if (edit && !edit.dataset.crmTaskBound) {
      edit.dataset.crmTaskBound = '1';
      edit.addEventListener('click', function (e) { e.stopPropagation(); doEditTlTask(item, leadId, panel); });
    }
  });
  /* P0-2: posponer (+1d / +3d / +1s) — un clic por opción, sin modal. */
  panel.querySelectorAll('[data-crm-posponer]').forEach(function (b) {
    if (b.dataset.crmPosponerBound) return;
    b.dataset.crmPosponerBound = '1';
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      doPosponer(b, async function () {
        await refreshSeguimiento(leadId, panel);
      });
    });
  });
}

/* 1/12 — SEGUIMIENTO: reconstruye el feed unificado (tareas + actividad +
   visitas) dentro del panel, sin cerrarlo. Reemplaza a los dos refrescos
   de antes (tareas / historial por separado): un solo render consistente,
   con badges y filtro reaplicados y acciones re-bindeadeadas. */
async function refreshSeguimiento(leadId, panel) {
  var feed = panel.querySelector('.crm-timeline--seguimiento');
  if (!feed) return;
  try {
    var r = await db().from('lead_tasks').select('id, lead_id, title, description, priority, status, due_at, completed_at, type, contact_type, assigned_to, completed_note').eq('lead_id', leadId)
      .order('completed_at', { ascending: false, nullsLast: true })
      .order('due_at', { ascending: true });
    if (r.error) throw new Error(r.error.message);
    var tasks = r.data || [];
    var acts = await getLeadActivities(leadId);
    var visits = await getLeadVisits(leadId);
    feed.innerHTML = buildUnifiedTimeline(acts, visits, tasks, leadId);
    updateSegBadges(panel, tasks, acts);
    aplicarSegFiltro(panel);
    bindTlTaskActions(panel, leadId);
    bindAgendaActions(panel, leadId);
  } catch (e) {
    console.warn('[crm] refreshSeguimiento:', e.message);
  }
}
/* Alias para los llamadores existentes (tareas y timeline). */
async function refreshTasksInPanel(leadId, panel) { return refreshSeguimiento(leadId, panel); }
async function refreshTimelineInPanel(leadId, panel) { return refreshSeguimiento(leadId, panel); }

/* Badges del feed: tareas abiertas, registros y el contador en la pestaña. */
function updateSegBadges(panel, tasks, acts) {
  var abiertas = (tasks || []).filter(function (t) { return t.status === 'pendiente' || t.status === 'en_progreso'; }).length;
  var tb = panel.querySelector('#crmSegTareasBadge');
  if (tb) tb.textContent = abiertas + (abiertas === 1 ? ' tarea abierta' : ' tareas abiertas');
  /* 17/12/2026 — el contador de registros cuenta lo QUE SE VE: las notas de
     escalado automático quedan en la base pero no en el feed. */
  var visibles = contarActividadesVisibles(acts);
  var hb = panel.querySelector('#crmSegHistBadge');
  if (hb) hb.textContent = visibles + (visibles === 1 ? ' registro' : ' registros');
  var tab = panel.querySelector('#crmTabSegBadge');
  if (tab) {
    tab.textContent = String(abiertas);
    tab.style.display = abiertas > 0 ? '' : 'none';
  }
}

/* Filtro del feed (Todo / Tareas / Actividad) por clase del contenedor:
   sobrevive a los re-renders porque se reaplica en refreshSeguimiento. */
function aplicarSegFiltro(panel) {
  var feed = panel.querySelector('.crm-timeline--seguimiento');
  if (!feed) return;
  var activo = panel.querySelector('.crm-seg-chip.is-active');
  var f = activo ? activo.dataset.segFilter : 'todo';
  feed.classList.remove('f-tareas', 'f-actividad');
  if (f === 'tareas') feed.classList.add('f-tareas');
  if (f === 'actividad') feed.classList.add('f-actividad');
}
function bindSegFiltros(panel) {
  panel.querySelectorAll('.crm-seg-chip').forEach(function (b) {
    b.addEventListener('click', function () {
      panel.querySelectorAll('.crm-seg-chip').forEach(function (x) { x.classList.remove('is-active'); });
      this.classList.add('is-active');
      aplicarSegFiltro(panel);
    });
  });
  /* Filtro de fechas del feed: re-renderiza con el rango elegido y re-aplica
     el filtro de chips (Todo/Tareas/Actividad) encima. */
  var df = panel.querySelector('#crmSegDateFilter');
  if (df && !df.dataset.bound) {
    df.dataset.bound = '1';
    df.addEventListener('change', function () {
      if (!_segData) return;
      _segData.range = df.value || null;
      var feed = panel.querySelector('.crm-timeline--seguimiento');
      if (feed) feed.innerHTML = buildUnifiedTimeline(_segData.activities, _segData.visits, _segData.tasks, _segData.leadId, _segData.range);
      aplicarSegFiltro(panel);
    });
  }
}

/* Editar una tarea desde el timeline: abre el modal de edición de CrmTasks,
   y al guardar refresca la lista en el panel actual. */
async function doEditTlTask(item, leadId, panel) {
  var taskId = item.getAttribute('data-task-id');
  if (!taskId) return;
  try {
    var r = await db().from('lead_tasks').select('id, lead_id, title, description, priority, status, due_at, completed_at, type, contact_type, assigned_to, completed_note').eq('id', taskId).single();
    if (r.error || !r.data) { toast('No se encontró la tarea.', 'error'); return; }
    var task = r.data;
    showEditTaskModal(task, leadId, panel);
  } catch (e) {
    toast('Error al cargar la tarea: ' + e.message, 'error');
  }
}

/* Modal de edición de tarea (misma identidad visual que el resto del panel). */
function showEditTaskModal(task, leadId, panel) {
  var overlay = document.createElement('div');
  overlay.className = 'crm-outcome-overlay';
  overlay.dataset.taskId = task.id;
  var box = document.createElement('div');
  box.className = 'crm-edit-task-box';
  var prioOpts = ['baja','media','alta','urgente'].map(function (p) {
    return '<option value="' + p + '"' + (p === task.priority ? ' selected' : '') + '>' +
      (p.charAt(0).toUpperCase() + p.slice(1)) + '</option>';
  }).join('');
  var dueVal = task.due_at ? task.due_at.slice(0, 16) : '';
  box.innerHTML =
    '<div class="crm-edit-task-header">' +
      '<span class="crm-edit-task-icon"><i class="fas fa-edit"></i></span>' +
      '<h3 class="crm-edit-task-title">Editar tarea</h3>' +
    '</div>' +
    '<div class="crm-edit-task-fields">' +
      '<div class="crm-side-field"><span class="crm-side-field-label">Título</span>' +
        '<input class="crm-field-input" id="editTaskTitle" value="' + esc(task.title) + '" placeholder="Título de la tarea"></div>' +
      '<div class="crm-side-field"><span class="crm-side-field-label">Descripción</span>' +
        '<textarea class="crm-field-input" id="editTaskDesc" rows="2" placeholder="Descripción (opcional)">' + esc(task.description || '') + '</textarea></div>' +
      '<div class="crm-side-field-row">' +
        '<div class="crm-side-field"><span class="crm-side-field-label">Prioridad</span>' +
          '<select class="crm-field-input crm-field-input--select" id="editTaskPriority">' + prioOpts + '</select></div>' +
        '<div class="crm-side-field"><span class="crm-side-field-label">Vence</span>' +
          '<input class="crm-field-input" id="editTaskDue" type="datetime-local" step="600" value="' + esc(dueVal) + '"></div>' +
      '</div>' +
    '</div>' +
    '<div class="crm-edit-task-actions">' +
      '<button type="button" class="btn-ghost" id="editTaskCancel">Cancelar</button>' +
      '<button type="button" class="btn-luxury-action" id="editTaskSave"><i class="fas fa-check"></i> Guardar</button>' +
    '</div>';
  overlay.appendChild(box);
  document.body.appendChild(overlay);

  function close() {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
  }
  function onKey(e) { if (e.key === 'Escape') close(); }
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) close(); });

  var titleInput = box.querySelector('#editTaskTitle');
  if (titleInput) titleInput.focus();

  box.querySelector('#editTaskCancel').addEventListener('click', close);
  box.querySelector('#editTaskSave').addEventListener('click', async function () {
    var title = (box.querySelector('#editTaskTitle') || {}).value.trim();
    if (!title) { toast('El título es obligatorio.', 'error'); return; }
    var data = {
      title: title,
      description: (box.querySelector('#editTaskDesc') || {}).value.trim() || null,
      priority: (box.querySelector('#editTaskPriority') || {}).value || 'media',
      due_at: (box.querySelector('#editTaskDue') || {}).value || null
    };
    try {
      var r = await db().from('lead_tasks').update(data).eq('id', task.id);
      if (r.error) throw new Error(r.error.message);
      toast('Tarea actualizada.', 'success');
      close();
      await refreshTasksInPanel(leadId, panel);
      await syncLeadFollowup(leadId);
    } catch (e) { toast('Error: ' + e.message, 'error'); }
  });
}

/* ============================================================
   LÍNEA DE TIEMPO UNIFICADA -- actividades + visitas + tareas
   "Lo que está pasando" en un solo feed cronológico.
   ============================================================ */

/* 16/12/2026 — El "follow-up vencido" auto-generado (tarea con la marca
   `[alert:<id>]`) duplicaba la gestión real del lead: el dueño tenía que
   completar DOS veces el mismo lead. Ahora se cancela (status='cancelada')
   y NO se muestra en el lead: queda la tarea real del agente, que ya
   aparece en rojo como vencida. Las tareas canceladas a mano siguen
   visibles (son historial del agente). */
function esTareaFollowVencidoCancelada(t) {
  return !!(t && t.status === 'cancelada' && typeof t.description === 'string' && t.description.indexOf('[alert:') !== -1);
}

/* 17/12/2026 — La nota "Tarea escalada automáticamente" es el eco del
   escalado (>7 días) en el timeline del lead: medido, 24 notas en 14 leads
   (justo las "actividades de cosas vencidas" que pidió quitar el empleador).
   La nota NO se borra (queda en la base como historial): sólo se oculta del
   feed. La alerta de Supervisión + el chip "escaladas" de Mi día siguen
   dando la visibilidad de lo que hay que atender. */
function esNotaEscaladaAutomatica(a) {
  return !!(a && a.title === 'Tarea escalada automáticamente');
}

/* Cuántas actividades se VEEN en el feed (las notas de escalado quedan en la
   base pero no se muestran). */
function contarActividadesVisibles(activities) {
  return (activities || []).filter(function (a) { return !esNotaEscaladaAutomatica(a); }).length;
}

function buildUnifiedTimeline(activities, visits, tasks, leadIdCtx, dateRange) {
  var taskStatusLbl = (window.CrmTasks && window.CrmTasks.statusLabels) || { pendiente: 'Pendiente', en_progreso: 'En progreso', completada: 'Completada', cancelada: 'Cancelada' };
  var taskPrioLbl = (window.CrmTasks && window.CrmTasks.priorityLabels) || { baja: 'Baja', media: 'Media', alta: 'Alta', urgente: 'Urgente' };
  function prioClass(p) {
    var m = { baja: 'crm-task-priority--baja', media: 'crm-task-priority--media', alta: 'crm-task-priority--alta', urgente: 'crm-task-priority--urgente' };
    return m[p] || m.media;
  }
  var items = [];
  /* Filtro de fechas del feed (pedido del dueño 03/12/2026): 'week' (últimos 7
     días) o 'month' (últimos 30 días) acota los ítems a ese rango; null = todo. */
  function enRango(ts) {
    if (!dateRange) return true;
    var t = new Date(ts).getTime();
    if (isNaN(t)) return false;
    var dias = dateRange === 'week' ? 7 : 30;
    return (Date.now() - t) <= dias * 86400000;
  }
  (activities || []).forEach(function (a) {
    /* las visitas ya se renderizan desde la tabla visits; la actividad 'visit' (Visita agendada) duplicaría cada visita */
    if (a.activity_type === 'visit') return;
    /* 17/12/2026 — el eco del escalado (>7d) no va al feed: el timeline del
       lead muestra la gestión, no el ruido de lo que venció (ver
       `esNotaEscaladaAutomatica`). */
    if (esNotaEscaladaAutomatica(a)) return;
    items.push({
      _ts: a.created_at,
      html: '<div class="crm-interaction">' +
        '<span class="crm-interaction-dot ' + (a.activity_type === 'status_change' ? 'crm-dot--status' : 'crm-dot--' + (a.activity_type || 'note')) + '"></span>' +
        '<div class="crm-interaction-body">' +
          '<strong>' + esc(a.title || a.activity_type || '') + '</strong>' +
          (a.description ? '<div class="crm-interaction-text">' + esc(a.description) + '</div>' : '') +
          '<div class="crm-interaction-date">' + fmtDateTime(a.created_at) + '</div>' +
        '</div></div>'
    });
  });
  (visits || []).forEach(function (v) {
    var st = v.status || 'pendiente';
    var dt = new Date(v.visit_date).getTime();
    var isPast = !isNaN(dt) && dt < Date.now();
    var vencida = isPast && (st === 'pendiente' || st === 'confirmada');
    var actions = '';
    if (st === 'pendiente') actions += '<button class="crm-visit-btn" data-visit-action="confirm" data-visit-id="' + v.id + '" title="Confirmar" style="color:var(--success);"><i class="fas fa-check"></i></button>';
    if (st === 'pendiente' || st === 'confirmada') {
      actions += '<button class="crm-visit-btn" data-visit-action="start" data-visit-id="' + v.id + '" title="Iniciar visita" style="color:#60a5fa;"><i class="fas fa-play"></i></button>';
      actions += '<button class="crm-visit-btn" data-visit-action="complete" data-visit-id="' + v.id + '" title="Completar" style="color:var(--accent);"><i class="fas fa-check-double"></i></button>';
      actions += '<button class="crm-visit-btn" data-visit-action="reschedule" data-visit-id="' + v.id + '" title="Reprogramar" style="color:var(--warning);"><i class="fas fa-clock"></i></button>';
      actions += '<button class="crm-visit-btn" data-visit-action="duplicate" data-visit-id="' + v.id + '" title="Duplicar visita" style="color:var(--text-secondary);"><i class="fas fa-copy"></i></button>';
      actions += '<button class="crm-visit-btn" data-visit-action="cancel" data-visit-id="' + v.id + '" title="Cancelar" style="color:var(--danger);"><i class="fas fa-times"></i></button>';
    }
    if (st === 'en_curso') {
      actions += '<button class="crm-visit-btn" data-visit-action="complete" data-visit-id="' + v.id + '" title="Finalizar y completar" style="color:var(--accent);"><i class="fas fa-flag-checkered"></i></button>';
    }
    /* P0-3: cierre de 1 clic (Fui / No fui / reprogramar). Sólo tiene sentido
       mientras la visita siga abierta. */
    if (st === 'pendiente' || st === 'confirmada' || st === 'en_curso') {
      actions += visitaCierreRapidoHtml(v.id);
    }
    items.push({
      _ts: v.visit_date,
      html: '<div class="crm-interaction crm-tl-visit">' +
        '<span class="crm-interaction-dot crm-dot--visit"></span>' +
        '<div class="crm-interaction-body">' +
          '<strong>Visita: ' + (VISIT_STATUS_LABELS[st] || st) + (vencida ? ' <span class="crm-tl-vencida">(vencida)</span>' : '') + '</strong>' +
          (v.notes ? '<div class="crm-interaction-text">' + esc(v.notes) + '</div>' : '') +
          '<div class="crm-interaction-date">' + fmtDateTime(v.visit_date) + '</div>' +
          (actions ? '<div class="crm-tl-inline-actions">' + actions + '</div>' : '') +
        '</div></div>'
    });
  });
  (tasks || []).forEach(function (t) {
    /* 16/12/2026 — Los follows vencidos cancelados no van al feed (ver
       `esTareaFollowVencidoCancelada`): el lead queda con UNA sola gestión. */
    if (esTareaFollowVencidoCancelada(t)) return;
    /* P1-6: una tarea suspendida (lead en espera) no se overdue ni se pospone:
       está colgada a propósito hasta que el lead vuelva. */
    var suspendido = t.status === 'en_espera';
    var isDone = t.status === 'completada' || t.status === 'cancelada';
    var checked = t.status === 'completada' ? ' checked' : '';
    var disabled = (isDone || suspendido) ? ' disabled' : '';
    var dueStr = t.due_at ? fmtDateTime(t.due_at) : '';
    var overdue = t.due_at && !isDone && !suspendido && new Date(t.due_at).getTime() < Date.now();
    var stl = t.status === 'completada' ? 'Completada' : t.status === 'cancelada' ? 'Cancelada' : (taskStatusLbl[t.status] || t.status || 'Pendiente');
    var typeLbl = LEAD_TASK_TYPE_LABELS[t.type] || '';
    var contactLbl = CONTACT_TYPE_LABELS[t.contact_type] || '';
    var agent = t.assigned_to ? _agents.filter(function (a) { return a.id === t.assigned_to; })[0] : null;
    /* P0-2: posponer en 1 clic (+1d / +3d / +1s) sobre la tarea. El grupo
       se muestra al pasar el mouse por la fila (CSS) para no saturar la
       timeline de botones. */
    var posponer = (isDone || suspendido) ? '' : posponerBotonesHtml({ leadId: t.lead_id || leadIdCtx, tareaId: t.id });
    items.push({
      _ts: t.created_at || t.due_at,
      html: '<div class="crm-interaction crm-tl-task' + (isDone ? ' crm-tl-task--done' : '') + '" data-task-id="' + t.id + '">' +
        '<span class="crm-interaction-dot crm-dot--task"></span>' +
        '<div class="crm-interaction-body">' +
          '<div class="crm-tl-task-head">' +
            '<strong>' + esc(t.title || 'Tarea') + '</strong>' +
            '<span class="crm-tl-task-actions">' +
              '<label class="crm-task-check" title="Completar tarea"><input type="checkbox" class="crm-task-checkbox"' + checked + disabled + '><span class="crm-task-check-visual"></span></label>' +
              (!isDone ? '<button class="crm-tl-task-edit" aria-label="Editar tarea" title="Editar"><i class="fas fa-edit"></i></button>' : '') +
              '<button class="crm-tl-task-del" aria-label="Eliminar tarea"><i class="fas fa-trash"></i></button>' +
            '</span>' +
          '</div>' +
          (t.description ? '<div class="crm-interaction-text">' + esc(t.description) + '</div>' : '') +
          (t.completed_note ? '<div class="crm-tl-completed-note"><i class="fas fa-check-circle"></i> ' + esc(t.completed_note) + '</div>' : '') +
          (posponer ? '<div class="crm-tl-task-postpone">' + posponer + '</div>' : '') +
          '<div class="crm-tl-task-meta">' +
            (typeLbl ? '<span class="crm-task-priority crm-task-priority--media" style="background:rgba(255,255,255,0.06); color:var(--text-secondary);">' + typeLbl + '</span>' : '') +
            (contactLbl ? '<span class="crm-task-priority crm-task-priority--media" style="background:rgba(255,255,255,0.06); color:var(--text-secondary);">' + contactLbl + '</span>' : '') +
            '<span class="crm-task-priority ' + prioClass(t.priority) + '">' + (taskPrioLbl[t.priority] || 'Media') + '</span>' +
            (dueStr ? '<span class="crm-task-due' + (overdue ? ' crm-task-due--overdue' : '') + '">' + dueStr + '</span>' : '') +
            (agent ? '<span class="crm-task-due">→ ' + esc(agent.full_name) + '</span>' : '') +
            '<span class="crm-tl-status' + (t.status === 'completada' ? ' crm-tl-status--done' : (suspendido ? ' crm-tl-status--espera' : '')) + '">' + stl + '</span>' +
          '</div>' +
          '<div class="crm-interaction-date">' + fmtDateTime(t.created_at) + '</div>' +
        '</div></div>'
    });
  });
  items.sort(function (a, b) { return new Date(b._ts) - new Date(a._ts); });
  if (dateRange) items = items.filter(function (it) { return enRango(it._ts); });
  if (!items.length) return '<div class="crm-timeline-empty">' + (dateRange ? 'Sin actividad en ese rango de fechas.' : 'Sin actividad registrada.') + '</div>';
  return items.map(function (it) { return it.html; }).join('');
}

/* próxima acción: prioriza la tarea pendiente más próxima; si no hay, recomendar Followup */
function recommendedNextAction(lead, visits, tasks) {
  var pending = (tasks || []).filter(function (t) { return t.status === 'pendiente' || t.status === 'en_progreso'; });
  if (pending.length) {
    pending.sort(function (a, b) {
      var da = a.due_at ? new Date(a.due_at).getTime() : Infinity;
      var db = b.due_at ? new Date(b.due_at).getTime() : Infinity;
      return da - db;
    });
    var t = pending[0];
    return { kind: 'task', due: t.due_at || null, label: (t.title || 'Tarea') + (t.due_at ? ' · ' + fmtDate(t.due_at) : '') };
  }
  if (!lead.last_contacted_at) return { kind: 'recommend', label: 'Sin contacto aún. Sugerencia: llamada o WhatsApp.' };
  var days = Math.floor((Date.now() - new Date(lead.last_contacted_at).getTime()) / 86400000);
  if (days >= 7) return { kind: 'recommend', label: 'Sin contacto desde hace ' + days + ' días. Considerar followup.' };
  return { kind: 'assign', label: 'Asignar próxima tarea' };
}
})();
