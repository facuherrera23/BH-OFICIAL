/* ============================================================
   admin-supervision.js — Centro de Supervisión (autocontenido)
   Equipo · Actividad Global · Detalle por empleado
   ============================================================ */

(function () {
  'use strict';

  var PAGE_SIZE = 30;
  var ONLINE_MS = 15 * 60 * 1000;

  var ROLE_META = {
    super_admin: { label: 'Super Admin', color: '#EF4444' },
    broker:      { label: 'Broker',       color: '#FACC15' },
    agente:      { label: 'Agente',       color: '#1FC8C3' }
  };

  var MODULE_META = {
    properties:  { icon: 'fa-home',       color: '#1FC8C3', label: 'propiedad'    },
    crm:         { icon: 'fa-user-plus',  color: '#3B82F6', label: 'lead'         },
    portales:    { icon: 'fa-store',      color: '#FACC15', label: 'publicación'  },
    tasaciones:  { icon: 'fa-calculator', color: '#10B981', label: 'tasación'     },
    agenda:      { icon: 'fa-calendar',   color: '#8B5CF6', label: 'visita'       },
    owners:      { icon: 'fa-key',        color: '#E67E22', label: 'propietario'  },
    cms:         { icon: 'fa-globe',      color: '#06B6D4', label: 'sitio web'    },
    brokers:     { icon: 'fa-user-tie',   color: '#F472B6', label: 'agente'       },
    users:       { icon: 'fa-user-shield',color: '#EF4444', label: 'usuario'      },
    chat:        { icon: 'fa-comments',   color: '#25D366', label: 'chat'         },
    config:      { icon: 'fa-cog',        color: '#6B7280', label: 'config'       },
    rela:        { icon: 'fa-building',   color: '#FB923C', label: 'RELA'         },
    supervision: { icon: 'fa-shield-alt', color: '#94A3B8', label: 'sistema'      }
  };

  var ACTION_VERBS = {
    insert:          'Creó',
    create:          'Creó',
    update:          'Editó',
    delete:          'Eliminó',
    remove:          'Eliminó',
    update_sensitive:'Modificó (sensible)',
    ml_publish:      'Publicó en ML',
    rela_publish:    'Publicó en RELA',
    rela_catalogs_sync: 'Sincronizó catálogos RELA',
    message_received:'Recibió mensaje de',
    anomaly_detected:'Anomalía detectada en',
    supervision_notify_failed: 'Falló notificación de',
    test:            'Prueba en'
  };

  var _view = 'team';
  var _profiles = [];
  var _profilesById = {};
  var _currentUserId = null;
  var _currentUserName = null;
  var _currentUserRole = null;
  var _currentUserEmail = null;
  var _detPage = 0;
  var _feedPage = 0;
  var _detModuleFilter = '';
  var _detSearch = '';
  var _quickFilter = null;
  var _humansOnly = true;
  var _autoRefreshTimer = null;
  var _bound = false;
  var _boardCache = null;
  var _feedCache = [];

  /* AUDIT T8 (31/12/2026): esta copia NO escapaba el apóstrofe y no
     delegaba en BHUtils — divergencia real de las 8 copias del repo
     (una corrección en la canónica no llegaba acá). Ahora delega con el
     mismo fallback completo que admin-crm-tasks/admin-crm/social-inbox. */
  function esc(s) {
    if (window.BHUtils && typeof window.BHUtils.esc === 'function') return window.BHUtils.esc(s);
    if (s === null || s === undefined) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function $(id) { return document.getElementById(id); }
  function db() { return window.supabaseClient; }

  function initials(name) {
    if (!name) return '?';
    return name.trim().split(/\s+/).slice(0, 2).map(function(w) { return w.charAt(0); }).join('').toUpperCase();
  }

  function timeAgo(iso) {
    if (!iso) return 'Nunca';
    var diff = Date.now() - new Date(iso).getTime();
    if (diff < 0) return 'Ahora';
    var mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Ahora';
    if (mins < 60) return 'hace ' + mins + ' min';
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) return 'hace ' + hrs + 'h';
    var days = Math.floor(hrs / 24);
    return 'hace ' + days + ' día' + (days > 1 ? 's' : '');
  }

  function fmtTime(iso) {
    return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  }

  function fmtDateHeader(iso) {
    var d = new Date(iso);
    var today = new Date(); today.setHours(0,0,0,0);
    var thatDay = new Date(d); thatDay.setHours(0,0,0,0);
    var diffDays = Math.round((today - thatDay) / 86400000);
    var label = d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
    if (diffDays === 0) return 'Hoy — ' + label;
    if (diffDays === 1) return 'Ayer — ' + label;
    return label;
  }

  function fmtDateTime(iso) {
    return new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function todayStart() {
    var d = new Date(); d.setHours(0, 0, 0, 0); return d;
  }

  /* M1 auditoría 19/12/2026: computeActiveMs() fue ELIMINADA (quedó sin
     llamadores) — su regla (gaps <= 30 min + 5 min) vive ahora en el SQL de
     bh_sup_today_stats / bh_sup_week_comparison (columna active_ms), que
     agrega server-side sin truncar audit_log. */

  function fmtMinutes(ms) {
    if (ms < 60 * 1000) return '<1 min';
    var m = Math.round(ms / 60000);
    if (m < 60) return m + ' min';
    var h = Math.floor(m / 60);
    var rest = m % 60;
    return rest ? h + 'h ' + rest + 'm' : h + ' h';
  }

  function showErr(containerId, err) {
    var el = $(containerId);
    if (el) el.innerHTML = '<div class="sup-act-empty" style="color:var(--danger);"><i class="fas fa-exclamation-triangle"></i>Error: ' + esc(err.message || 'desconocido') + '</div>';
  }

  function setLoading(containerId, text) {
    var el = $(containerId);
    if (el) el.innerHTML = '<div class="sup-act-empty"><i class="fas fa-spinner fa-spin"></i>' + esc(text || 'Cargando...') + '</div>';
  }

  async function fetchProfiles() {
    var res = await db().from('profiles').select('id, full_name, email, role, is_active').eq('is_active', true).order('full_name');
    if (res.error) throw res.error;
    return res.data || [];
  }

  /* M1 auditoría 19/12/2026: agregación server-side (RPC bh_sup_last_activity).
     Antes: select con .limit(1000) ordenado desc sobre audit_log (~5.000
     filas/día) → los usuarios cuya última actividad quedaba fuera de las 1000
     más recientes desaparecían del mapa ("sin actividad"). Ventana 365 días:
     sin actividad en un año = inactivo. */
  async function fetchLastActivity(userIds) {
    if (!userIds.length) return {};
    var res = await db().rpc('bh_sup_last_activity', {
      p_user_ids: userIds,
      p_since: new Date(Date.now() - 365 * 86400000).toISOString()
    });
    if (res.error) return {};
    return res.data || {};
  }

  function renderInactiveToday(profiles, stats) {
    var el = $('supInactiveBanner');
    if (!el) return;
    var inactive = profiles.filter(function(p) { return !stats[p.id] || !stats[p.id].total; });
    if (!inactive.length) { el.style.display = 'none'; return; }
    el.style.display = 'flex';
    el.innerHTML = '<i class="fas fa-user-clock" style="color:var(--warning);"></i>' +
      '<div style="flex:1;"><span style="color:#fff; font-weight:600;">Sin actividad hoy:</span> ' +
      '<span style="color:var(--text-muted); font-size:13px;">' + inactive.map(function(p) { return esc(p.full_name); }).join(', ') + '</span></div>';
  }

  /* M1 auditoría 19/12/2026: RPC bh_sup_today_stats (antes select con
     .limit(2000) que truncaba el día en días movidos — la ingesta real es
     ~5.000 filas/día). El SQL calcula `active_ms` con la misma regla que
     tenía computeActiveMs (gaps <= 30 min + 5 min) y los buckets de módulos
     con el mismo orden del if/else-if viejo. */
  async function fetchTodayStats() {
    var res = await db().rpc('bh_sup_today_stats', { p_day_start: todayStart().toISOString() });
    if (res.error) throw res.error;
    return res.data || {};
  }

  function renderDeletesBanner(stats) {
    var el = $('supDeletesBanner');
    if (!el) return;
    var withDeletes = Object.keys(stats).filter(function(uid) { return stats[uid].deletes > 0; });
    if (!withDeletes.length) { el.style.display = 'none'; return; }
    var total = withDeletes.reduce(function(s, uid) { return s + stats[uid].deletes; }, 0);
    el.style.display = 'flex';
    el.innerHTML = '<i class="fas fa-exclamation-triangle" style="color:var(--danger);"></i>' +
      '<div style="flex:1;"><strong style="color:#fff;">' + total + ' eliminación' + (total > 1 ? 'es' : '') + ' hoy</strong> ' +
      '<span style="color:var(--text-dim); font-size:12px;">— ' + withDeletes.map(function(uid) {
        var p = _profilesById[uid];
        return (p ? p.full_name : 'Sistema') + ' (' + stats[uid].deletes + ')';
      }).join(', ') + '</span></div>' +
      '<button type="button" class="status-pill pending" id="supDeletesViewBtn" style="padding:5px 12px; font-size:11px; cursor:pointer;">Ver detalle</button>';
    var btn = $('supDeletesViewBtn');
    if (btn) btn.addEventListener('click', function() {
      showView('feed');
      _feedPage = 0;
      _quickFilter = { kind: 'delete' };
      var tabC = $('supQuickDeletes');
      if (tabC) tabC.classList.add('is-active', 'danger');
      loadFeed();
    });
  }

  async function fetchRecentErrors() {
    var since = new Date(Date.now() - 7 * 86400000);
    var res = await db().from('audit_log').select('id', { count: 'exact', head: true }).gte('created_at', since.toISOString()).not('status', 'in', '("success","ok")');
    return res.count || 0;
  }

  async function fetchLatestEvent() {
    var res = await db().from('audit_log').select('user_id, action, module, entity_label, created_at').neq('module', 'supervision').order('created_at', { ascending: false }).limit(1);
    return (res.data && res.data[0]) || null;
  }

  async function fetchAlerts(status, severity) {
    var q = db().from('supervision_alerts')
      .select('id, user_id, module, severity, alert_type, title, description, evidence, status, created_at, acknowledged_by, acknowledged_at, resolved_by, resolved_at')
      .order('created_at', { ascending: false })
      .limit(100);
    if (status) q = q.eq('status', status);
    if (severity) q = q.eq('severity', severity);
    var res = await q;
    if (res.error) throw res.error;
    return res.data || [];
  }

  /* FIX 28/11/2026: `supervision_alerts` NO tiene `updated_at` (columnas
     reales: acknowledged_at / resolved_at / dismissed_at). Escribirla hacía
     que "Reconocer" y "Resolver" fallaran con error de PostgREST en silencio. */
  async function currentUid() {
    var fn = window.supabaseClient && window.supabaseClient.auth && window.supabaseClient.auth.getSession
      ? function() { return window.supabaseClient.auth.getSession(); } : null;
    if (!fn) return null;
    try {
      var s = await fn();
      return s && s.data && s.data.session && s.data.session.user ? s.data.session.user.id : null;
    } catch (_) { return null; }
  }

  async function updateAlertStatus(id, newStatus) {
    var uid = await currentUid();
    var patch = { status: newStatus };
    var now = new Date().toISOString();
    if (newStatus === 'acknowledged') { patch.acknowledged_by = uid; patch.acknowledged_at = now; }
    if (newStatus === 'resolved') { patch.resolved_by = uid; patch.resolved_at = now; }
    if (newStatus === 'dismissed') { patch.dismissed_by = uid; patch.dismissed_at = now; }
    var res = await db().from('supervision_alerts').update(patch).eq('id', id);
    if (res.error) throw res.error;
  }

  /* 28/11/2026 — Convertir una alerta en tarea accionable. Las alertas
     `lead_followup_overdue` traen en `evidence` el lead, el agente y la fecha
     de vencimiento: se trasladan a `lead_tasks` (misma tabla que usa el CRM).
     El ID de la alerta queda como marca en `description` para no duplicar
     aunque el usuario haga doble clic antes de que recargue la lista.
     16/12/2026 — Si el lead YA tiene una gestión viva, NO se crea una
     segunda tarea (era la doble gestión del dueño: "tengo que ingresar a
     dos gestiones a darle completado"). La alerta se apoya en la tarea real. */
  async function alertToTask(alert) {
    var ev = (alert && alert.evidence && typeof alert.evidence === 'object') ? alert.evidence : {};
    var leadId = ev.lead_id || null;
    if (!leadId) throw new Error('Esta alerta no tiene un lead asociado.');
    var marca = '[alert:' + alert.id + ']';
    var prev = await db().from('lead_tasks').select('id').eq('lead_id', leadId).like('description', '%' + marca + '%').limit(1);
    if (prev.error) throw prev.error;
    if (prev.data && prev.data.length) return { taskId: prev.data[0].id, yaCubierta: false };

    /* Follow-up vencido: si el lead tiene una gestión viva, ésa es la gestión
       (no se duplica). Sólo se crea la tarea si el lead no tiene ninguna. */
    if (alert.alert_type === 'lead_followup_overdue') {
      var viva = await db().from('lead_tasks').select('id, title, due_at')
        .eq('lead_id', leadId)
        .in('status', ['pendiente', 'en_progreso'])
        .not('due_at', 'is', null)
        .order('due_at', { ascending: true })
        .limit(1);
      if (viva.error) throw viva.error;
      if (viva.data && viva.data.length) {
        var existente = viva.data[0];
        try {
          await db().from('supervision_alerts').update({
            status: 'assigned',
            assigned_at: new Date().toISOString(),
            notes: 'Cubierto por la tarea ' + existente.id + ' — la gestión sigue en la tarea del lead (no se duplica)'
          }).eq('id', alert.id);
        } catch (_) { /* best-effort */ }
        return { taskId: existente.id, yaCubierta: true, titulo: existente.title || '' };
      }
    }

    /* Tarea escalada (vencida hace >7 días): la tarea que originó la alerta
       suele seguir viva —crear otra igual es la misma doble gestión. Sólo se
       crea si la original ya no existe.
       17/12/2026: si la original ya NO está vigente (completada, cancelada o
       borrada), NO se crea una tarea nueva: se resuelve la alerta y se avisa.
       Antes se creaba una segunda gestión sobre un lead que ya había
       terminado su tarea (justo lo que pidió eliminar el empleador). */
    if (alert.alert_type === 'task_overdue_escalated' && ev.task_id) {
      var esc = await db().from('lead_tasks').select('id, title, status').eq('id', ev.task_id).maybeSingle();
      if (esc.error) throw esc.error;
      if (esc.data && esc.data.status !== 'completada' && esc.data.status !== 'cancelada') {
        try {
          await db().from('supervision_alerts').update({
            status: 'assigned',
            assigned_at: new Date().toISOString(),
            notes: 'Cubierto por la tarea ' + esc.data.id + ' — la gestión sigue en la tarea original (no se duplica)'
          }).eq('id', alert.id);
        } catch (_) { /* best-effort */ }
        return { taskId: esc.data.id, yaCubierta: true, titulo: esc.data.title || '' };
      }
      /* La tarea original ya no está vigente → cero tareas nuevas. */
      var estadoReal = (esc.data && esc.data.status) ? esc.data.status : 'borrada';
      try {
        await db().from('supervision_alerts').update({
          status: 'resolved',
          resolved_at: new Date().toISOString(),
          notes: 'La tarea original ya no está vigente (' + estadoReal + '): no se creó una segunda gestión.'
        }).eq('id', alert.id);
      } catch (_) { /* best-effort */ }
      return {
        taskId: null,
        yaCubierta: true,
        titulo: (esc.data && esc.data.title) || '',
        mensaje: 'La tarea de esa alerta ya está ' + (estadoReal === 'borrada' ? 'borrada' : estadoReal) + ': no se creó otra.'
      };
    }

    var due = ev.due_at && !isNaN(Date.parse(ev.due_at)) ? new Date(ev.due_at).toISOString() : null;
    var uid = await currentUid();
    var ins = await db().from('lead_tasks').insert([{
      lead_id: leadId,
      title: (alert.title || 'Seguimiento pendiente').substring(0, 180),
      description: (marca + ' ' + (alert.description || 'Tarea creada desde una alerta de supervisión.')).substring(0, 2000),
      status: 'pendiente',
      priority: alert.severity === 'critical' || alert.severity === 'high' ? 'alta' : 'media',
      type: 'contact',
      due_at: due,
      assigned_to: ev.assigned_to || null,
      created_by: uid
    }]).select('id');
    if (ins.error) throw ins.error;
    var taskId = ins.data && ins.data[0] && ins.data[0].id;

    /* La alerta pasa a "assigned" deja de pedir atención en el listado de
       abiertas, sin borrar su historial. best-effort: si esto falla, la tarea
       ya quedó creada y el dedup evita duplicarla. */
    try {
      await db().from('supervision_alerts').update({
        status: 'assigned',
        assigned_to: ev.assigned_to || null,
        assigned_by: uid,
        assigned_at: new Date().toISOString(),
        notes: 'Convertida en tarea ' + (taskId || '')
      }).eq('id', alert.id);
    } catch (_) { /* la tarea es lo importante */ }
    return { taskId: taskId || true, yaCubierta: false };
  }

  async function fetchEntityHistory(entityLabel) {
    var res = await db().from('audit_log')
      .select('id, user_id, action, module, entity_label, entity_type, changed_fields, metadata, status, created_at')
      .eq('entity_label', entityLabel)
      .neq('module', 'supervision')
      .order('created_at', { ascending: false })
      .limit(100);
    if (res.error) throw res.error;
    return res.data || [];
  }

  async function fetchUserActivity(userId, page) {
    var from = page * PAGE_SIZE;
    var to = from + PAGE_SIZE - 1;
    var q = db().from('audit_log')
      .select('id, action, module, entity_label, entity_type, changed_fields, metadata, status, created_at, table_name, record_id')
      .eq('user_id', userId)
      .neq('module', 'supervision')
      .order('created_at', { ascending: false });
    if (_detModuleFilter) q = q.eq('module', _detModuleFilter);
    if (_detSearch) q = q.ilike('entity_label', '%' + _detSearch + '%');
    var res = await q.range(from, to);
    if (res.error) throw res.error;
    return res.data || [];
  }

  /* M1 auditoría 19/12/2026: RPC bh_sup_user_summary (antes select con
     .limit(1000) → sub-contaba a usuarios intensivos). Los bordes los sigue
     calculando el cliente (medianoche local) para espejar la semántica vieja. */
  async function fetchUserSummary(userId) {
    var dayStart = todayStart();
    var twoWeeksAgo = new Date(dayStart.getTime() - 13 * 86400000);
    var thisWeekStart = new Date(dayStart.getTime() - 6 * 86400000);
    var res = await db().rpc('bh_sup_user_summary', {
      p_user_id: userId,
      p_day_start: dayStart.toISOString(),
      p_two_weeks_ago: twoWeeksAgo.toISOString(),
      p_this_week_start: thisWeekStart.toISOString()
    });
    if (res.error) throw res.error;
    var d = res.data || {};
    return { today: d.today || 0, week: d.week || 0, lastWeek: d.last_week || 0, errors: d.errors || 0 };
  }

  /* M1 auditoría 19/12/2026: RPC bh_sup_week_comparison. El select viejo
     (.limit(3000), TODOS los usuarios, 14 días ≈ 70.000 filas, SIN order)
     quedaba truncado SIEMPRE y de forma no determinista. active_ms y modules
     los agrega el SQL; el esqueleto por perfil (usuarios sin filas = ceros)
     se arma acá, igual que antes. */
  async function fetchWeekComparison() {
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var since = new Date(today); since.setDate(since.getDate() - 13);
    var weekStart = new Date(today.getTime() - 6 * 86400000);
    var res = await db().rpc('bh_sup_week_comparison', {
      p_since: since.toISOString(),
      p_week_start: weekStart.toISOString()
    });
    if (res.error) return [];
    var byUser = {};
    _profiles.forEach(function(p) {
      byUser[p.id] = { id: p.id, name: p.full_name, role: p.role, thisWeek: 0, lastWeek: 0, modules: {}, activeMs: 0 };
    });
    (res.data || []).forEach(function(r) {
      var u = byUser[r.user_id];
      if (!u) return;
      u.thisWeek = r.this_week || 0;
      u.lastWeek = r.last_week || 0;
      u.modules = r.modules || {};
      u.activeMs = r.active_ms || 0;
    });
    return Object.keys(byUser).map(function(k) { return byUser[k]; })
      .sort(function(a, b) { return b.thisWeek - a.thisWeek; });
  }

  async function fetchErrors() {
    var since = new Date(Date.now() - 30 * 86400000);
    var res = await db().from('audit_log')
      .select('id, user_id, role_snapshot, action, module, entity_label, table_name, record_id, status, error_code, metadata, created_at')
      .not('status', 'in', '("success","ok")')
      .gte('created_at', since.toISOString())
      .order('created_at', { ascending: false })
      .limit(200);
    if (res.error) throw res.error;
    return res.data || [];
  }

  /* M1 auditoría 19/12/2026: RPC bh_sup_top_entities (antes select con
     .limit(2000) sobre 7 días ≈ 35.000 filas → siempre truncado). El RPC
     devuelve los top 300 grupos BRUTOS (module, entity_label); el relabel de
     UUIDs con MODULE_META + merge + top 5 sigue en el cliente (es
     presentación y MODULE_META vive acá). */
  async function fetchTopEntities() {
    var since = new Date(); since.setHours(0, 0, 0, 0); since.setDate(since.getDate() - 6);
    var res = await db().rpc('bh_sup_top_entities', { p_since: since.toISOString(), p_limit: 300 });
    if (res.error) return [];
    var byKey = {};
    (res.data || []).forEach(function(r) {
      var label = r.entity_label;
      if (label && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(label)) label = (MODULE_META[r.module] || {}).label || 'registro';
      var key = r.module + '|' + label;
      if (!byKey[key]) byKey[key] = { label: label, module: r.module, count: 0, last: r.last };
      byKey[key].count += r.count;
      if (r.last > byKey[key].last) byKey[key].last = r.last;
    });
    return Object.keys(byKey).map(function(k) { return byKey[k]; }).sort(function(a, b) { return b.count - a.count; }).slice(0, 5);
  }

  async function fetchDayCount(offsetDays) {
    var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offsetDays);
    var next = new Date(d.getTime() + 86400000);
    var res = await db().from('audit_log').select('id', { count: 'exact', head: true }).neq('module', 'supervision').gte('created_at', d.toISOString()).lt('created_at', next.toISOString());
    return res.count || 0;
  }

  function copyDailySummary() {
    if (!_boardCache) return;
    var now = new Date();
    var lines = [
      'REPORTE DE ACTIVIDAD — ' + now.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).toUpperCase(),
      'Generado: ' + now.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }),
      ''
    ];
    var sorted = _profiles.slice().sort(function(a, b) {
      return (_boardCache.stats[b.id] || { total: 0 }).total - (_boardCache.stats[a.id] || { total: 0 }).total;
    });
    sorted.forEach(function(p) {
      var st = _boardCache.stats[p.id] || { props: 0, leads: 0, ml: 0, other: 0, errors: 0, total: 0 };
      var last = _boardCache.lastAct[p.id];
      var window_ = (st.first && st.last)
        ? ' [' + fmtTime(st.first) + ' – ' + fmtTime(st.last) + ']'
        : '';
      var parts = [];
      if (st.props) parts.push(st.props + ' prop.');
      if (st.leads) parts.push(st.leads + ' leads');
      if (st.ml) parts.push(st.ml + ' portales');
      if (st.other) parts.push(st.other + ' otros');
      if (st.errors) parts.push(st.errors + ' ERRORES');
      var detail = parts.length ? parts.join(' · ') : 'sin actividad';
      lines.push('• ' + p.full_name + window_ + ': ' + detail);
    });
    lines.push('');
    lines.push('Total equipo: ' + sorted.reduce(function(s, p) { return s + (_boardCache.stats[p.id] || { total: 0 }).total; }, 0) + ' acciones');
    lines.push('— Centro de Supervisión · Bienenhaus Propiedades');

    var text = lines.join('\n');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function() {
        var btn = $('supCopySummaryBtn');
        if (btn) {
          var orig = btn.innerHTML;
          btn.innerHTML = '<i class="fas fa-check"></i> ¡Copiado!';
          btn.style.color = '#10B981';
          setTimeout(function() { btn.innerHTML = orig; btn.style.color = ''; }, 2500);
        }
      });
    }
  }

  async function fetchAuditDetail(id) {
    var res = await db().from('audit_log')
      .select('old_data, new_data, changed_fields, ip, user_agent, table_name, record_id, metadata')
      .eq('id', id)
      .single();
    if (res.error) throw res.error;
    return res.data;
  }

  /* M1 auditoría 19/12/2026: RPC bh_sup_user_7day (antes select con
     .limit(1000)). Los buckets (7 días locales + tramos de 4 h de la ventana
     completa) los agrega el SQL en la timezone que manda el cliente (p_tz)
     para espejar toDateString()/getHours() del código viejo. */
  async function fetchUser7Day(userId) {
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var since = new Date(today); since.setDate(since.getDate() - 13);
    var daysStart = new Date(today); daysStart.setDate(daysStart.getDate() - 6);
    var tz = 'America/Argentina/Buenos_Aires';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || tz; } catch (_) { /* fallback ART */ }
    var res = await db().rpc('bh_sup_user_7day', {
      p_user_id: userId,
      p_since: since.toISOString(),
      p_days_start: daysStart.toISOString(),
      p_tz: tz
    });
    if (res.error) return { days: [], hours: [] };
    var data = res.data || {};
    var dayMap = {};
    (data.days || []).forEach(function(d) { dayMap[d.day] = d.count; });
    var hourMap = {};
    (data.hours || []).forEach(function(h) { hourMap[h.bucket] = h.count; });
    var days = [];
    for (var i = 0; i < 7; i++) {
      var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (6 - i));
      var ymd = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      days.push({ label: d.toLocaleDateString('es-AR', { weekday: 'short' }).replace('.', ''), count: dayMap[ymd] || 0, ymd: d.toDateString() });
    }
    var hourBuckets = [];
    for (var h = 0; h < 24; h += 4) {
      hourBuckets.push({ from: h, to: h + 4, label: String(h).padStart(2, '0') + 'h', count: hourMap[h] || 0 });
    }
    return { days: days, hours: hourBuckets };
  }

  async function fetchGlobalFeed(page) {
    var from = page * PAGE_SIZE;
    var to = from + PAGE_SIZE - 1;
    var q = db().from('audit_log')
      .select('id, user_id, role_snapshot, action, module, entity_label, entity_type, changed_fields, metadata, status, created_at')
      .neq('module', 'supervision')
      .order('created_at', { ascending: false });

    if (_humansOnly) q = q.not('role_snapshot', 'is', null);
    if (_quickFilter && _quickFilter.kind === 'delete') q = q.eq('action', 'delete');
    if (_quickFilter && _quickFilter.kind === 'sensitive') q = q.in('action', ['update_sensitive', 'delete', 'anomaly_detected']);
    if (_quickFilter && _quickFilter.kind === 'errors') q = q.not('status', 'in', '("success","ok")');
    if (_quickFilter && _quickFilter.kind === 'price') q = q.or('changed_fields.cs.["price"],changed_fields.cs.["price_usd"]');

    var userId = $('supFeedUserFilter') ? $('supFeedUserFilter').value : '';
    var module = $('supFeedModuleFilter') ? $('supFeedModuleFilter').value : '';
    var action = $('supFeedActionFilter') ? $('supFeedActionFilter').value : '';
    var status = $('supFeedStatusFilter') ? $('supFeedStatusFilter').value : '';
    var fromDt = $('supFeedFrom') ? $('supFeedFrom').value : '';
    var toDt = $('supFeedTo') ? $('supFeedTo').value : '';
    var search = $('supFeedSearch') ? $('supFeedSearch').value.trim() : '';

    if (userId) q = q.eq('user_id', userId);
    if (module) q = q.eq('module', module);
    if (action) q = q.eq('action', action);
    if (status) q = q.eq('status', status);
    if (fromDt) q = q.gte('created_at', new Date(fromDt + 'T00:00:00').toISOString());
    if (toDt) q = q.lte('created_at', new Date(toDt + 'T23:59:59').toISOString());
    if (search) q = q.ilike('entity_label', '%' + search + '%');

    var res = await q.range(from, to);
    if (res.error) throw res.error;
    return res.data || [];
  }

  function downloadCSV(filename, rows) {
    if (!rows.length) return;
    var header = Object.keys(rows[0]);
    var csv = [header.join(';')].concat(rows.map(function(r) {
      return header.map(function(k) {
        var v = r[k];
        if (v === null || v === undefined) return '';
        v = String(v).replace(/"/g, '""').replace(/\n/g, ' ');
        return '"' + v + '"';
      }).join(';');
    })).join('\r\n');
    var blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    var a = document.createElement('a');
    var blobUrl = URL.createObjectURL(blob);
    a.href = blobUrl;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(blobUrl);
  }

  function activityToCsvRows(entries) {
    return entries.map(function(e) {
      var p = _profilesById[e.user_id];
      return {
        fecha: fmtDateTime(e.created_at),
        usuario: (p && p.full_name) || e.user_id || 'sistema',
        accion: ACTION_VERBS[e.action] || e.action,
        modulo: e.module,
        entidad: e.entity_label || '',
        campos_modificados: (e.changed_fields || []).join(', '),
        estado: e.status || ''
      };
    });
  }

  function showEntityHistory(entityLabel, moduleName) {
    var existing = $('supEntityModal');
    if (existing) existing.remove();
    var meta = MODULE_META[moduleName] || { icon: 'fa-circle', color: '#1FC8C3', label: moduleName };
    var modal = document.createElement('div');
    modal.id = 'supEntityModal';
    modal.style.cssText = 'position:fixed; inset:0; z-index:9999; display:flex; align-items:flex-start; justify-content:center; padding:40px 20px; background:rgba(0,0,0,0.72); overflow-y:auto;';
    modal.innerHTML =
      '<div style="background:#111827; border:1px solid var(--border-subtle); border-radius:18px; width:100%; max-width:700px; padding:0; overflow:hidden; margin:auto;">' +
        '<div style="display:flex; align-items:center; gap:14px; padding:20px 24px; border-bottom:1px solid var(--border-subtle); background:rgba(255,255,255,0.02);">' +
          '<div class="sup-act-icon" style="width:40px; height:40px; flex-shrink:0; background:' + meta.color + '18; color:' + meta.color + '; border:1px solid ' + meta.color + '44;"><i class="fas ' + meta.icon + '"></i></div>' +
          '<div style="flex:1;">' +
            '<div style="font-family:var(--font-heading); font-size:17px; color:#fff; font-weight:700;">' + esc(entityLabel) + '</div>' +
            '<div style="font-size:10.5px; color:var(--text-dim); text-transform:uppercase; letter-spacing:.6px; margin-top:2px;">' + esc(meta.label) + ' · historial completo</div>' +
          '</div>' +
          '<button type="button" id="supEntityClose" style="background:none; border:none; color:var(--text-muted); cursor:pointer; padding:8px;"><i class="fas fa-times"></i></button>' +
        '</div>' +
        '<div id="supEntityBody" style="max-height:520px; overflow-y:auto; padding:16px 24px;">' +
          '<div class="sup-act-empty"><i class="fas fa-spinner fa-spin"></i>Cargando historial...</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modal);
    var body = $('supEntityBody');
    $('supEntityClose').addEventListener('click', function() { modal.remove(); });
    var esc2 = esc;
    fetchEntityHistory(entityLabel).then(function(entries) {
      if (!entries.length) {
        body.innerHTML = '<div class="sup-act-empty"><i class="fas fa-inbox"></i>Sin historial</div>';
        return;
      }
      body.innerHTML = entries.map(function(e) {
        var m = MODULE_META[e.module] || { icon: 'fa-circle', color: '#6B7280' };
        var verb = ACTION_VERBS[e.action] || e.action;
        var p = _profilesById[e.user_id];
        var who = (p && p.full_name) || 'Sistema';
        var failed = e.status && e.status !== 'success' && e.status !== 'ok';
        var changes = (e.changed_fields && e.changed_fields.length) ? e.changed_fields.filter(function(c) { return c !== 'updated_at'; }).join(', ') : '';
        return '<div style="display:flex; gap:12px; padding:10px 0; border-bottom:1px solid rgba(255,255,255,0.04); font-size:12.5px;">' +
          '<div style="color:var(--text-dim); min-width:100px; font-family:ui-monospace,monospace; white-space:nowrap;">' + fmtTime(e.created_at) + '<br><span style="font-size:10px;">' + new Date(e.created_at).toLocaleDateString('es-AR') + '</span></div>' +
          '<div style="flex:1;">' +
            '<span style="color:' + m.color + '; font-weight:600;">' + esc2(verb) + '</span> ' +
            (changes ? '<code style="font-size:10.5px; background:rgba(31,200,195,0.06); padding:1px 6px; border-radius:4px; color:var(--accent);">' + esc2(changes) + '</code> ' : '') +
            (failed ? ' <span style="color:var(--danger); font-size:10px; text-transform:uppercase; font-weight:700;">' + esc2(e.status) + '</span>' : '') +
            '<div style="color:var(--text-dim); font-size:11px; margin-top:3px;">' + esc2(who) + '</div>' +
          '</div>' +
        '</div>';
      }).join('');
    }).catch(function(err) {
      body.innerHTML = '<div class="sup-act-empty" style="color:var(--danger);"><i class="fas fa-exclamation-triangle"></i>' + esc(err.message) + '</div>';
    });
  }

  function renderKpis(todayStats, errorCount, latest, perUser) {
    var todayWithDelta = perUser.totalToday;
    var deltaNote = '';
    if (perUser.yesterday > 0) {
      var deltaToday = todayWithDelta - perUser.yesterday;
      var pct = Math.round((deltaToday / perUser.yesterday) * 100);
      if (pct !== 0) deltaNote = (pct > 0 ? '+' + pct : String(pct)) + '% vs ayer';
    }
    setText('supKpiToday', String(todayWithDelta));
    setText('supKpiTodaySub', deltaNote || 'en todo el sistema');
    setText('supKpiActive', String(perUser.activeUsers));
    setText('supKpiActiveSub', 'de ' + _profiles.length + ' miembros');
    setText('supKpiErrors', String(errorCount));
    setText('supKpiErrorsSub', errorCount > 0 ? 'revisar actividad' : 'todo en orden');
    if (latest) {
      var p = _profilesById[latest.user_id];
      setText('supKpiLast', timeAgo(latest.created_at));
      setText('supKpiLastSub', ((p && p.full_name) || 'Sistema') + ' · ' + (ACTION_VERBS[latest.action] || latest.action));
    } else {
      setText('supKpiLast', '—');
    }
  }

  function setText(id, txt) {
    var el = $(id);
    if (el) el.textContent = txt;
  }

  function renderTeamBoard(profiles, lastActivity, stats, roleFilter) {
    var grid = $('supTeamGrid');
    if (!grid) return;

    var list = roleFilter ? profiles.filter(function(p) { return p.role === roleFilter; }) : profiles;

    if (!list.length) {
      grid.innerHTML = '<div style="text-align:center;padding:60px;grid-column:1/-1;color:var(--text-dim);"><i class="fas fa-user-slash" style="font-size:32px;margin-bottom:10px;"></i><div>No hay usuarios con ese rol</div></div>';
      return;
    }

    var now = Date.now();
    grid.innerHTML = list.map(function(p) {
      var meta = ROLE_META[p.role] || { label: p.role, color: '#6B7280' };
      var st = stats[p.id] || { props: 0, leads: 0, ml: 0, other: 0, errors: 0, total: 0 };
      var last = lastActivity[p.id];
      var online = last && (now - new Date(last).getTime()) < ONLINE_MS;
      var lastTxt = online ? '<span style="color:#10B981;font-weight:600;">En línea ahora</span>' : 'Última vez: ' + timeAgo(last);
      var errBadge = st.errors > 0 ? '<div style="font-size:10px;color:var(--danger);margin-top:6px;"><i class="fas fa-exclamation-circle"></i> ' + st.errors + ' error' + (st.errors > 1 ? 'es' : '') + ' hoy</div>' : '';

      var digitalDay = '';
      if (st.total > 0 && st.first && st.last) {
        var t1 = fmtTime(st.first);
        var t2 = fmtTime(st.last);
        var activeMs = st.active_ms || 0;
        digitalDay = '<div style="font-size:10px;color:var(--text-dim);margin-top:8px;"><i class="fas fa-clock"></i> Hoy: ' + t1 + (t1 !== t2 ? ' – ' + t2 : '') +
          (activeMs > 0 ? ' <span style="color:var(--accent); margin-left:4px;">' + fmtMinutes(activeMs) + ' activo</span>' : '') + '</div>';
      }

      return '<div class="sup-team-card" data-uid="' + esc(p.id) + '" role="button" tabindex="0" style="cursor:pointer;' + (st.errors > 0 ? ' border-left:3px solid var(--danger);' : '') + '">' +
        '<div class="stc-status ' + (online ? 'online' : 'offline') + '" title="' + (online ? 'En línea' : 'Desconectado') + '"></div>' +
        '<div class="stc-header">' +
          '<div class="stc-avatar" style="background:' + meta.color + '22;color:' + meta.color + ';border:1px solid ' + meta.color + '44;">' + esc(initials(p.full_name)) + '</div>' +
          '<div><div class="stc-name">' + esc(p.full_name) + '</div>' +
          '<div class="stc-role">' + esc(meta.label) + '</div></div>' +
        '</div>' +
        '<div class="stc-last">' + lastTxt + '</div>' +
        '<div class="stc-stats">' +
          '<div class="stc-stat"><div class="stc-stat-num" style="color:#1FC8C3;">' + st.props + '</div><div class="stc-stat-label">Props</div></div>' +
          '<div class="stc-stat"><div class="stc-stat-num" style="color:#3B82F6;">' + st.leads + '</div><div class="stc-stat-label">Leads</div></div>' +
          '<div class="stc-stat"><div class="stc-stat-num" style="color:#FACC15;">' + st.ml + '</div><div class="stc-stat-label">Portales</div></div>' +
          '<div class="stc-stat"><div class="stc-stat-num" style="color:#8B5CF6;">' + st.total + '</div><div class="stc-stat-label">Total hoy</div></div>' +
        '</div>' + digitalDay + errBadge + '</div>';
    }).join('');

    grid.querySelectorAll('.sup-team-card').forEach(function(card) {
      card.addEventListener('click', function() {
        var uid = card.dataset.uid;
        var p = _profilesById[uid];
        if (p) openDetail(uid, p.full_name, p.role, p.email);
      });
    });
  }

  function renderDetailHeader(name, role, email) {
    var meta = ROLE_META[role] || { label: role, color: '#6B7280' };
    var el = $('supEmployeeHeader');
    if (!el) return;
    el.innerHTML =
      '<div style="width:60px;height:60px;border-radius:50%;background:' + meta.color + '22;color:' + meta.color + ';display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:700;border:2px solid ' + meta.color + '44;flex-shrink:0;">' + esc(initials(name)) + '</div>' +
      '<div style="flex:1;"><div style="font-family:var(--font-heading);font-size:22px;color:#fff;font-weight:700;">' + esc(name) + '</div>' +
      '<div style="font-size:12px;color:' + meta.color + ';text-transform:uppercase;letter-spacing:1px;margin-top:4px;">' + esc(meta.label) + '</div>' +
      (email ? '<div style="font-size:12px;color:var(--text-dim);margin-top:4px;">' + esc(email) + '</div>' : '') + '</div>';
  }

  function renderEmployeeStats(sum) {
    var el = $('supEmployeeStats');
    if (!el) return;
    var delta = sum.week - sum.lastWeek;
    var deltaTxt = delta === 0 ? 'sin cambio' : (delta > 0 ? '+' + delta + ' vs semana anterior' : delta + ' vs semana anterior');
    var deltaColor = delta === 0 ? 'var(--text-dim)' : (delta > 0 ? '#10B981' : '#EF4444');
    el.innerHTML =
      '<div class="sup-kpi"><div class="sup-kpi-label">Hoy</div><div class="sup-kpi-num" style="color:#1FC8C3;">' + sum.today + '</div><div class="sup-kpi-sub">acciones</div></div>' +
      '<div class="sup-kpi"><div class="sup-kpi-label">Esta semana</div><div class="sup-kpi-num" style="color:#fff;">' + sum.week + '</div><div class="sup-kpi-sub" style="color:' + deltaColor + ';">' + esc(deltaTxt) + '</div></div>' +
      '<div class="sup-kpi"><div class="sup-kpi-label">Semana anterior</div><div class="sup-kpi-num" style="color:#8B5CF6;">' + sum.lastWeek + '</div><div class="sup-kpi-sub">para comparar</div></div>' +
      '<div class="sup-kpi"><div class="sup-kpi-label">Errores (14d)</div><div class="sup-kpi-num" style="color:' + (sum.errors ? '#EF4444' : '#10B981') + ';">' + sum.errors + '</div><div class="sup-kpi-sub">' + (sum.errors ? 'requieren atención' : 'sin errores') + '</div></div>';
  }

  function buildRow(e, showUser) {
    var meta = MODULE_META[e.module] || { icon: 'fa-circle', color: '#6B7280', label: e.module };
    var verb = ACTION_VERBS[e.action] || e.action;
    var rawLabel = e.entity_label;
    if (rawLabel && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawLabel)) rawLabel = null;
    var entity = rawLabel || meta.label;
    var failed = e.status && e.status !== 'success' && e.status !== 'ok';
    var status = failed ? ' <span class="sup-act-chip" style="background:rgba(239,68,68,0.15);color:var(--danger);">' + esc(e.status) + '</span>' : '';
    var changes = (e.changed_fields && e.changed_fields.length)
      ? ' <span class="sup-act-chip" style="background:rgba(255,184,0,0.12);color:var(--warning);">' + e.changed_fields.length + ' cambio' + (e.changed_fields.length > 1 ? 's' : '') + '</span>' : '';
    var ml = (e.metadata && e.metadata.permalink)
      ? ' <a href="' + esc(e.metadata.permalink) + '" target="_blank" rel="noopener" style="color:#FACC15;font-size:11px;text-decoration:underline;">Ver ML</a>' : '';
    var userLine = '';
    if (showUser) {
      var p = _profilesById[e.user_id];
      userLine = '<span class="sup-act-user">' + esc((p && p.full_name) || 'Sistema') + '</span>';
    }
    return '<div class="sup-act-row' + (failed ? ' sup-act-row-failed' : '') + '" data-aid="' + esc(e.id) + '" data-entity="' + esc(entity) + '" data-module="' + esc(e.module) + '">' +
      '<div class="sup-act-time">' + fmtTime(e.created_at) + '</div>' +
      '<div class="sup-act-icon" style="background:' + meta.color + '18;color:' + meta.color + ';border:1px solid ' + meta.color + '33;"><i class="fas ' + meta.icon + '"></i></div>' +
      '<div class="sup-act-text">' + userLine + '<strong style="color:#fff;">' + esc(verb) + '</strong> <span class="sup-act-ent" style="color:' + meta.color + ';font-weight:600; cursor:pointer; text-decoration:underline; text-decoration-style:dotted; text-underline-offset:2px;" title="Ver historial completo">' + esc(entity) + '</span>' + status + changes + ml + (e.id ? '<span class="sup-expand-hint"><i class="fas fa-chevron-down"></i> cambios</span>' : '') + '</div>' +
    '</div>';
  }

  function fmtDiffVal(v) {
    if (v === null || v === undefined || v === '') return '<em style="opacity:.6;">vacío</em>';
    if (typeof v === 'object') return esc(JSON.stringify(v)).substring(0, 120);
    return esc(String(v)).substring(0, 150);
  }

  function renderDetailPanel(d) {
    var fields = d.changed_fields || [];
    var oldD = d.old_data || {};
    var newD = d.new_data || {};
    var rows = '';
    fields.forEach(function(f) {
      if (f === 'updated_at') return;
      rows += '<tr><td class="sup-diff-field">' + esc(f) + '</td>' +
        '<td class="sup-diff-old">' + fmtDiffVal(oldD[f]) + '</td>' +
        '<td class="sup-diff-arrow"><i class="fas fa-arrow-right"></i></td>' +
        '<td class="sup-diff-new">' + fmtDiffVal(newD[f]) + '</td></tr>';
    });
    var meta = '';
    if (d.metadata && typeof d.metadata === 'object') {
      var mKeys = Object.keys(d.metadata);
      if (mKeys.length) {
        meta = '<div style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap;">' +
          mKeys.map(function(k) {
            var v = d.metadata[k];
            if (v === null || v === undefined) v = '—';
            else if (typeof v === 'object') v = JSON.stringify(v);
            return '<span style="font-size:10.5px; background:rgba(255,255,255,0.04); padding:3px 8px; border-radius:6px; color:var(--text-dim);"><strong style="color:#fff;">' + esc(k) + ':</strong> ' + esc(String(v).substring(0, 60)) + '</span>';
          }).join('') +
        '</div>';
      }
    }
    var tech = '<div style="margin-top:10px; font-size:10.5px; color:var(--text-dim); display:flex; gap:14px; flex-wrap:wrap;">' +
      (d.table_name ? '<span>Tabla: <code>' + esc(d.table_name) + '</code></span>' : '') +
      (d.record_id ? '<span>Registro: <code>' + esc(String(d.record_id).substring(0, 18)) + '…</code></span>' : '') +
      (d.ip ? '<span>IP: <code>' + esc(d.ip) + '</code></span>' : '') +
      '</div>' + meta;
    if (!rows && !tech) return '<div style="padding:8px 0; color:var(--text-dim); font-size:11px;">Sin detalle adicional registrado.</div>';
    return (rows ? '<table class="sup-diff-table"><tbody>' + rows + '</tbody></table>' : '') + tech;
  }

  function toggleDetail(rowEl, container) {
    var next = rowEl.nextElementSibling;
    if (next && next.classList.contains('sup-diff')) {
      next.remove();
      rowEl.classList.remove('expanded');
      return;
    }
    var aid = rowEl.dataset.aid;
    if (!aid) return;
    var holder = document.createElement('div');
    holder.className = 'sup-diff';
    holder.innerHTML = '<div style="color:var(--text-dim); font-size:11px; padding:6px 0;"><i class="fas fa-spinner fa-spin"></i> Cargando detalle...</div>';
    rowEl.after(holder);
    fetchAuditDetail(aid).then(function(d) {
      holder.innerHTML = renderDetailPanel(d);
    }).catch(function(err) {
      holder.innerHTML = '<div style="color:var(--danger); font-size:11px;">Error: ' + esc(err.message) + '</div>';
    });
  }

  function renderDayChart(days) {
    var el = $('supEmployeeChart');
    if (!el) return;
    var max = Math.max(1, Math.max.apply(null, days.map(function(d) { return d.count; })));
    el.innerHTML = days.map(function(d) {
      var pct = Math.round((d.count / max) * 100);
      return '<div class="sup-chart-bar" title="' + esc(d.label) + ': ' + d.count + ' acciones">' +
        '<div class="sup-chart-num">' + (d.count || '') + '</div>' +
        '<div class="sup-chart-fill" style="height:' + Math.max(4, pct) + '%;"></div>' +
        '<div class="sup-chart-day">' + esc(d.label) + '</div>' +
      '</div>';
    }).join('');
  }

  function renderHourChart(buckets) {
    var el = $('supHourChart');
    if (!el) return;
    var max = Math.max(1, Math.max.apply(null, buckets.map(function(b) { return b.count; })));
    el.innerHTML = buckets.map(function(b) {
      var pct = Math.round((b.count / max) * 100);
      return '<div class="sup-chart-bar" title="' + b.label + ': ' + b.count + ' acciones">' +
        '<div class="sup-chart-num">' + (b.count || '') + '</div>' +
        '<div class="sup-chart-fill" style="height:' + Math.max(4, pct) + '%; background:linear-gradient(180deg, rgba(139,92,246,0.85), rgba(139,92,246,0.25));"></div>' +
        '<div class="sup-chart-day">' + esc(b.label) + '</div>' +
      '</div>';
    }).join('');
  }

  var SEVERITY_META = {
    critical: { color: '#EF4444', label: 'Crítica' },
    high:     { color: '#F97316', label: 'Alta' },
    medium:   { color: '#FACC15', label: 'Media' },
    low:      { color: '#6B7280', label: 'Baja' }
  };

  function renderWeekComparison(weekData) {
    var el = $('supWeekComparison');
    if (!el) return;
    if (!weekData.length) { el.innerHTML = '<div style="color:var(--text-dim); font-size:12px;">Sin datos de la última semana.</div>'; return; }
    var max = Math.max.apply(null, weekData.map(function(u) { return u.thisWeek; })) || 1;
    el.innerHTML = weekData.map(function(u) {
      var pct = Math.round((u.thisWeek / max) * 100);
      var trend = '';
      if (u.thisWeek > u.lastWeek) trend = '<span style="color:#10B981; font-size:10px;">▲ +' + (u.thisWeek - u.lastWeek) + '</span>';
      else if (u.thisWeek < u.lastWeek) trend = '<span style="color:#EF4444; font-size:10px;">▼ -' + (u.lastWeek - u.thisWeek) + '</span>';
      else trend = '<span style="color:var(--text-dim); font-size:10px;">=</span>';
      var topModule = Object.keys(u.modules).sort(function(a, b) { return u.modules[b] - u.modules[a]; })[0];
      var topModuleLabel = topModule ? (MODULE_META[topModule] || { label: topModule }).label : '—';
      return '<div style="display:flex; align-items:center; gap:12px; padding:8px 0; border-bottom:1px solid rgba(255,255,255,0.04);">' +
        '<div style="min-width:140px; font-size:12.5px; color:#fff; font-weight:600;">' + esc(u.name) + '</div>' +
        '<div style="flex:1; background:rgba(255,255,255,0.04); border-radius:4px; height:8px; overflow:hidden;"><div style="height:100%; width:' + pct + '%; background:linear-gradient(90deg, rgba(31,200,195,0.6), rgba(31,200,195,0.3)); border-radius:4px; transition:width .4s;"></div></div>' +
        '<div style="min-width:60px; text-align:right; font-size:12px; color:#fff; font-weight:700;">' + u.thisWeek + ' acciones</div>' +
        '<div style="min-width:70px; text-align:right;">' + trend + '</div>' +
        '<div style="min-width:90px; font-size:10.5px; color:var(--text-dim); text-align:right;">' + esc(topModuleLabel) + '</div>' +
        '<div style="min-width:80px; font-size:10.5px; color:var(--accent); text-align:right;" title="Tiempo estimado activo esta semana (ventanas de ≤30 min entre acciones)">' + (u.thisWeek > 0 ? '≈ ' + fmtMinutes(u.activeMs) : '—') + '</div>' +
      '</div>';
    }).join('');
  }

  function renderTopEntities(entities) {
    var el = $('supTopEntities');
    if (!el) return;
    if (!entities.length) { el.innerHTML = '<div style="color:var(--text-dim); font-size:12px;">Sin datos últimos 7 días.</div>'; return; }
    el.innerHTML = entities.map(function(e, i) {
      var meta = MODULE_META[e.module] || { icon: 'fa-circle', color: '#6B7280' };
      return '<div style="display:flex; align-items:center; gap:12px; padding:8px 0; border-bottom:1px solid rgba(255,255,255,0.04);">' +
        '<div style="width:22px; height:22px; border-radius:6px; background:' + meta.color + '22; color:' + meta.color + '; font-size:10px; font-weight:700; display:flex; align-items:center; justify-content:center; flex-shrink:0;">' + (i+1) + '</div>' +
        '<div class="sup-act-icon" style="width:26px; height:26px; font-size:11px; background:' + meta.color + '18; color:' + meta.color + '; border:1px solid ' + meta.color + '33; flex-shrink:0;"><i class="fas ' + meta.icon + '"></i></div>' +
        '<div style="flex:1; font-size:12.5px; color:#fff; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + esc(e.label) + '</div>' +
        '<div style="font-size:11px; color:var(--text-dim);">' + e.count + ' acciones</div>' +
      '</div>';
    }).join('');
  }

  function renderSummaryPanels() {
    Promise.all([fetchWeekComparison(), fetchTopEntities()]).then(function(res) {
      renderWeekComparison(res[0]);
      renderTopEntities(res[1]);
    }).catch(function(err) { console.error('[sup] panels:', err); });
  }

  function renderErrors(events) {
    var el = $('supErrorsList');
    if (!el) return;
    if (!events.length) {
      el.innerHTML = '<div class="sup-act-empty" style="background:rgba(255,255,255,0.02); border:1px solid var(--border-subtle); border-radius:16px;"><i class="fas fa-check-circle" style="color:#10B981;"></i>Sin errores en los últimos 30 días</div>';
      setText('supErrorsCount', '');
      return;
    }
    var critCount = events.filter(function(e) { return e.status === 'critical'; }).length;
    setText('supErrorsCount', events.length + ' evento' + (events.length !== 1 ? 's' : '') + ' con error (30d)' + (critCount ? ' · ' + critCount + ' críticos' : ''));
    // react-doctor-disable-next-line dangerous-html-sink -- todos los campos dinámicos pasan por esc(); meta/keys escapados abajo
    el.innerHTML = events.map(function(e) {
      var m = MODULE_META[e.module] || { icon: 'fa-circle', color: '#6B7280', label: e.module || '—' };
      var verb = ACTION_VERBS[e.action] || e.action;
      var p = _profilesById[e.user_id];
      var who = (p && p.full_name) || (e.role_snapshot ? 'Sistema (' + e.role_snapshot + ')' : 'Sistema');
      var crit = e.status === 'critical';
      var mKeys = (e.metadata && typeof e.metadata === 'object') ? Object.keys(e.metadata) : [];
      var metaHtml = mKeys.length
        ? '<div class="sup-err-meta" style="display:none; margin-top:8px; gap:6px; flex-wrap:wrap;">' +
          mKeys.map(function(k) {
            var v = e.metadata[k];
            if (v === null || v === undefined) v = '—';
            else if (typeof v === 'object') v = JSON.stringify(v);
            return '<span style="font-size:10.5px; background:rgba(255,255,255,0.04); padding:3px 8px; border-radius:6px; color:var(--text-dim);"><strong style="color:#fff;">' + esc(k) + ':</strong> ' + esc(String(v).substring(0, 60)) + '</span>';
          }).join('') + '</div>'
        : '';
      return '<div class="sup-err-row" style="background:rgba(255,255,255,0.02); border:1px solid var(--border-subtle); border-left:4px solid ' + (crit ? '#EF4444' : '#F97316') + '; border-radius:12px; padding:14px 18px; cursor:' + (mKeys.length ? 'pointer' : 'default') + ';">' +
        '<div style="display:flex; gap:12px; align-items:center; flex-wrap:wrap;">' +
          '<span style="font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; padding:3px 8px; border-radius:6px; background:' + (crit ? 'rgba(239,68,68,0.15)' : 'rgba(249,115,22,0.12)') + '; color:' + (crit ? '#EF4444' : '#F97316') + ';">' + esc(e.status) + '</span>' +
          '<div class="sup-act-icon" style="width:26px; height:26px; font-size:11px; background:' + m.color + '18; color:' + m.color + '; border:1px solid ' + m.color + '33;"><i class="fas ' + m.icon + '"></i></div>' +
          '<div style="flex:1; font-size:13px; color:#fff;"><strong>' + esc(verb) + '</strong>' + (verb.indexOf(' en ') === -1 ? ' en ' + esc(m.label) : '') +
            (e.entity_label ? ' · <span style="color:' + m.color + ';">' + esc(e.entity_label) + '</span>' : '') +
            (e.table_name ? ' <span style="font-size:11px; color:var(--text-dim);">(tabla ' + esc(e.table_name) + ')</span>' : '') +
          '</div>' +
          '<div style="font-size:11.5px; color:var(--text-dim); white-space:nowrap;">' + esc(who) + '</div>' +
          '<div style="font-size:11.5px; color:var(--text-dim); font-family:ui-monospace,monospace; white-space:nowrap;">' + fmtDateTime(e.created_at) + '</div>' +
          (mKeys.length ? '<i class="fas fa-chevron-down" style="color:var(--text-dim); font-size:11px;"></i>' : '') +
        '</div>' + metaHtml + '</div>';
    }).join('');

    el.querySelectorAll('.sup-err-row').forEach(function(row) {
      row.addEventListener('click', function() {
        var meta = row.querySelector('.sup-err-meta');
        if (!meta) return;
        var open = meta.style.display !== 'none';
        meta.style.display = open ? 'none' : 'flex';
      });
    });
  }

  async function loadErrors() {
    var el = $('supErrorsList');
    if (el) el.innerHTML = '<div class="sup-act-empty" style="background:rgba(255,255,255,0.02); border:1px solid var(--border-subtle); border-radius:16px;"><i class="fas fa-spinner fa-spin"></i>Cargando errores...</div>';
    try {
      renderErrors(await fetchErrors());
    } catch (err) {
      console.error('[sup] errors:', err);
      if (el) el.innerHTML = '<div class="sup-act-empty" style="color:var(--danger);"><i class="fas fa-exclamation-triangle"></i>Error: ' + esc(err.message) + '</div>';
    }
  }

  /* P0-1 (27/11/2026): el panel mostraba 25 alertas abiertas y 19 eran ruido
     viejo. Para que "abierta" no vuelva a ser sinónimo de "urgente", cada
     alerta abierta creada en las últimas 24 h se marca como NUEVA y la
     cabecera muestra cuántas hay. */
  var ALERT_NUEVA_HORAS = 24;

  function esAlertaNueva(a) {
    if (!a || !a.created_at) return false;
    if (a.status && a.status !== 'open') return false;
    var t = new Date(a.created_at).getTime();
    if (isNaN(t)) return false;
    return (Date.now() - t) < ALERT_NUEVA_HORAS * 3600000;
  }

  var _alertsCache = [];

  function renderAlerts(alerts) {
    var el = $('supAlertsList');
    if (!el) return;
    _alertsCache = alerts || [];
    var nuevas = (alerts || []).filter(esAlertaNueva).length;
    var chip = $('supAlertsNewChip');
    if (chip) {
      if (nuevas > 0) {
        chip.textContent = nuevas + ' nueva' + (nuevas !== 1 ? 's' : '') + ' (24 h)';
        chip.style.display = '';
      } else {
        chip.style.display = 'none';
      }
    }
    if (!alerts.length) {
      el.innerHTML = '<div class="sup-act-empty" style="background:rgba(255,255,255,0.02); border:1px solid var(--border-subtle); border-radius:16px;"><i class="fas fa-check-circle" style="color:#10B981;"></i>No hay alertas en ese estado</div>';
      return;
    }
    // react-doctor-disable-next-line dangerous-html-sink -- campos dinámicos escapados con esc(); severity desde SEVERITY_META estático
    el.innerHTML = alerts.map(function(a) {
      var meta = SEVERITY_META[a.severity] || SEVERITY_META.medium;
      var p = _profilesById[a.user_id];
      var actor = p ? p.full_name : 'Sistema';
      var moduleLabel = (MODULE_META[a.module] || {}).label || a.module || '—';
      var nueva = esAlertaNueva(a);
      var evidence = '';
      if (a.evidence && typeof a.evidence === 'object') {
        var keys = Object.keys(a.evidence);
        if (keys.length) {
          evidence = '<div style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap;">' +
            keys.slice(0, 4).map(function(k) {
              var v = a.evidence[k];
              if (typeof v === 'object') v = JSON.stringify(v);
              return '<span style="font-size:10.5px; background:rgba(255,255,255,0.04); padding:3px 8px; border-radius:6px; color:var(--text-dim);"><strong style="color:#fff;">' + esc(k) + ':</strong> ' + esc(String(v).substring(0, 50)) + '</span>';
            }).join('') +
          '</div>';
        }
      }
      return '<div style="background:rgba(255,255,255,0.02); border:1px solid var(--border-subtle); border-left:4px solid ' + meta.color + '; border-radius:12px; padding:18px 20px;">' +
        '<div style="display:flex; gap:12px; align-items:flex-start; justify-content:space-between; flex-wrap:wrap;">' +
          '<div style="flex:1; min-width:0;">' +
            '<div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-bottom:6px;">' +
              '<span style="font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; padding:3px 8px; border-radius:6px; background:' + meta.color + '22; color:' + meta.color + ';">' + meta.label + '</span>' +
              (nueva ? '<span style="font-size:10px; font-weight:800; letter-spacing:.5px; padding:3px 8px; border-radius:6px; background:rgba(31,200,195,.18); color:#1FC8C3; border:1px solid rgba(31,200,195,.4);">NUEVA</span>' : '') +
              '<span style="font-size:11px; color:var(--text-dim);">' + esc(moduleLabel) + '</span>' +
              '<span style="font-size:11px; color:var(--text-dim);">·</span>' +
              '<span style="font-size:11px; color:var(--text-dim);">' + timeAgo(a.created_at) + '</span>' +
              (a.user_id ? '<span style="font-size:11px; color:var(--text-dim);">· ' + esc(actor) + '</span>' : '') +
            '</div>' +
            '<div style="font-size:14px; font-weight:600; color:#fff; margin-bottom:4px;">' + esc(a.title) + '</div>' +
            (a.description ? '<div style="font-size:12.5px; color:var(--text-secondary); line-height:1.5;">' + esc(a.description) + '</div>' : '') +
            evidence +
          '</div>' +
          (a.status === 'open' ? '<div style="display:flex; gap:8px; flex-shrink:0;">' +
            '<button type="button" class="status-pill active sup-alert-act" data-aid="' + esc(a.id) + '" data-act="acknowledged" style="padding:6px 12px; font-size:11px; cursor:pointer;"><i class="fas fa-check"></i> Reconocer</button>' +
            '<button type="button" class="status-pill pending sup-alert-act" data-aid="' + esc(a.id) + '" data-act="resolved" style="padding:6px 12px; font-size:11px; cursor:pointer;"><i class="fas fa-check-double"></i> Resolver</button>' +
            (a.evidence && a.evidence.lead_id ? '<button type="button" class="status-pill sup-alert-task" data-aid="' + esc(a.id) + '" style="padding:6px 12px; font-size:11px; cursor:pointer;" title="Crea una tarea en el CRM con el lead, el agente y el vencimiento de la alerta"><i class="fas fa-list-check"></i> Convertir en tarea</button>' : '') +
          '</div>' : '<span style="font-size:11px; color:' + meta.color + '; font-weight:600; text-transform:uppercase;">' + esc(a.status) + '</span>') +
        '</div></div>';
    }).join('');
    setText('supAlertsCount', alerts.length + ' alerta' + (alerts.length !== 1 ? 's' : ''));
  }

  /* ==================== VISTA ENVÍOS (traza — P0-4) ====================
     `crm_envios` es el log de los envíos del CRM (una fila por envío con su
     resultado). Antes sólo existía la alerta `crm_email_broken`: cuando algo
     fallaba, y NUNCA se veía lo que sí salió. */
  var ENVIO_ORIGEN_LABEL = {
    notify_new_lead: 'Lead nuevo',
    lead_task_reminder: 'Recordatorio de tarea',
    visit_reminder: 'Recordatorio de visita',
    commission: 'Comisión'
  };
  var ENVIO_ESTADO_META = {
    enviado: { label: 'Enviado', color: '#10B981', icon: 'check-circle' },
    error: { label: 'Error', color: '#EF4444', icon: 'exclamation-triangle' },
    omitido: { label: 'Omitido', color: '#F59E0B', icon: 'minus-circle' }
  };

  async function fetchEnvios() {
    var q = db().from('crm_envios')
      .select('id, origen, canal, estado, destinatario, asunto, proveedor, lead_id, agente_id, visita_id, tarea_id, error, created_at')
      .order('created_at', { ascending: false })
      .limit(200);
    var estado = $('supEnviosEstadoFilter') ? $('supEnviosEstadoFilter').value : '';
    var origen = $('supEnviosOrigenFilter') ? $('supEnviosOrigenFilter').value : '';
    if (estado) q = q.eq('estado', estado);
    if (origen) q = q.eq('origen', origen);
    var res = await q;
    if (res.error) throw res.error;
    return res.data || [];
  }

  function renderEnvios(rows) {
    var el = $('supEnviosList');
    if (!el) return;
    if (!rows.length) {
      el.innerHTML = '<div class="sup-act-empty" style="background:rgba(255,255,255,0.02); border:1px solid var(--border-subtle); border-radius:16px;"><i class="fas fa-inbox" style="color:#1FC8C3;"></i>Todavía no hay envíos registrados</div>';
      setText('supEnviosCount', '');
      return;
    }
    var errores = rows.filter(function(r) { return r.estado === 'error'; }).length;
    el.innerHTML = rows.map(function(r) {
      var meta = ENVIO_ESTADO_META[r.estado] || { label: r.estado, color: '#94A3B8', icon: 'circle' };
      var origenLabel = ENVIO_ORIGEN_LABEL[r.origen] || r.origen || '—';
      var ctx = [];
      if (r.lead_id) ctx.push('lead');
      if (r.agente_id) ctx.push('agente');
      if (r.visita_id) ctx.push('visita');
      if (r.tarea_id) ctx.push('tarea');
      return '<div style="background:rgba(255,255,255,0.02); border:1px solid var(--border-subtle); border-left:4px solid ' + meta.color + '; border-radius:12px; padding:14px 18px;">' +
        '<div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-bottom:4px;">' +
          '<span style="font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; padding:3px 8px; border-radius:6px; background:' + meta.color + '22; color:' + meta.color + ';"><i class="fas fa-' + meta.icon + '"></i> ' + esc(meta.label) + '</span>' +
          '<span style="font-size:11px; color:var(--text-dim);">' + esc(origenLabel) + '</span>' +
          (r.canal ? '<span style="font-size:11px; color:var(--text-dim);">· ' + esc(r.canal) + '</span>' : '') +
          (r.proveedor ? '<span style="font-size:11px; color:var(--text-dim);">· ' + esc(r.proveedor) + '</span>' : '') +
          (ctx.length ? '<span style="font-size:11px; color:var(--text-dim);">· ' + esc(ctx.join(' · ')) + '</span>' : '') +
          '<span style="flex:1;"></span>' +
          '<span style="font-size:11px; color:var(--text-dim);">' + timeAgo(r.created_at) + '</span>' +
        '</div>' +
        '<div style="font-size:13px; color:#fff; font-weight:600;">' + esc(r.asunto || '(sin asunto)') + '</div>' +
        '<div style="font-size:12px; color:var(--text-secondary); margin-top:2px;">' + esc(r.destinatario || '—') + '</div>' +
        (r.error ? '<div style="font-size:12px; color:#EF4444; margin-top:6px; word-break:break-word;"><i class="fas fa-exclamation-triangle"></i> ' + esc(r.error) + '</div>' : '') +
      '</div>';
    }).join('');
    setText('supEnviosCount', rows.length + ' envío' + (rows.length !== 1 ? 's' : '') + (errores ? ' · ' + errores + ' con error' : ''));
  }

  async function loadEnvios() {
    var el = $('supEnviosList');
    if (el) el.innerHTML = '<div class="sup-act-empty" style="background:rgba(255,255,255,0.02); border:1px solid var(--border-subtle); border-radius:16px;"><i class="fas fa-spinner fa-spin"></i>Cargando envíos...</div>';
    try {
      renderEnvios(await fetchEnvios());
      refreshEnviosBadge();
    } catch (err) {
      console.error('[sup] envios:', err);
      if (el) el.innerHTML = '<div class="sup-act-empty" style="color:var(--danger);"><i class="fas fa-exclamation-triangle"></i>Error: ' + esc(err.message) + '</div>';
    }
  }

  async function refreshEnviosBadge() {
    try {
      var res = await db().from('crm_envios').select('id', { count: 'exact', head: true }).eq('estado', 'error');
      var n = res.count || 0;
      var badge = $('supEnviosBadge');
      if (badge) {
        if (n > 0) { badge.textContent = n > 99 ? '99+' : String(n); badge.style.display = ''; }
        else badge.style.display = 'none';
      }
    } catch (_) { console.error('[sup] refreshEnviosBadge:', _); }
  }

  function renderFeedEntries(containerId, entries, append, showUser) {
    var el = $(containerId);
    if (!el) return;

    if (!entries.length && !append) {
      el.innerHTML = '<div class="sup-act-empty"><i class="fas fa-inbox"></i>Sin actividad con esos filtros</div>';
      return;
    }

    var groups = {};
    var order = [];
    entries.forEach(function(e) {
      var key = fmtDateHeader(e.created_at);
      if (!groups[key]) { groups[key] = []; order.push(key); }
      groups[key].push(e);
    });

    var html = '';
    order.forEach(function(dateKey) {
      html += '<div class="sup-act-date-sep">' + esc(dateKey) + '</div>';
      groups[dateKey].forEach(function(e) { html += buildRow(e, showUser); });
    });

    if (append) el.insertAdjacentHTML('beforeend', html);
    else el.innerHTML = html;
  }

  function showView(name) {
    _view = name;
    var team = $('supTeamBoard');
    var feed = $('supGlobalFeedView');
    var detail = $('supEmployeeDetail');
    var alerts = $('supAlertsView');
    var errors = $('supErrorsView');
    var anomalies = $('supAnomaliesView');
    var envios = $('supEnviosView');
    if (team) team.style.display = name === 'team' ? 'block' : 'none';
    if (feed) feed.style.display = name === 'feed' ? 'block' : 'none';
    if (detail) detail.style.display = name === 'detail' ? 'block' : 'none';
    if (alerts) alerts.style.display = name === 'alerts' ? 'block' : 'none';
    if (errors) errors.style.display = name === 'errors' ? 'block' : 'none';
    if (anomalies) anomalies.style.display = name === 'anomalies' ? 'block' : 'none';
    if (envios) envios.style.display = name === 'envios' ? 'block' : 'none';
    var tabTeam = $('supTabTeam');
    var tabFeed = $('supTabFeed');
    var tabAlerts = $('supTabAlerts');
    var tabErrors = $('supTabErrors');
    var tabAnomalies = $('supTabAnomalies');
    var tabEnvios = $('supTabEnvios');
    if (tabTeam) tabTeam.classList.toggle('is-active', name === 'team' || name === 'detail');
    if (tabFeed) tabFeed.classList.toggle('is-active', name === 'feed');
    if (tabAlerts) tabAlerts.classList.toggle('is-active', name === 'alerts');
    if (tabErrors) tabErrors.classList.toggle('is-active', name === 'errors');
    if (tabAnomalies) tabAnomalies.classList.toggle('is-active', name === 'anomalies');
    if (tabEnvios) tabEnvios.classList.toggle('is-active', name === 'envios');
  }

  function openDetail(uid, uname, urole, uemail) {
    _currentUserId = uid;
    _currentUserName = uname;
    _currentUserRole = urole;
    _currentUserEmail = uemail;
    _detPage = 0;
    _detModuleFilter = '';
    _detSearch = '';
    var mf = $('supActivityModuleFilter');
    if (mf) mf.value = '';
    var ds = $('supDetailSearch');
    if (ds) ds.value = '';
    showView('detail');
    renderDetailHeader(uname, urole, uemail);
    var statsEl = $('supEmployeeStats');
    if (statsEl) statsEl.innerHTML = '<div class="sup-kpi"><div class="sup-kpi-label">Cargando</div><div class="sup-kpi-num">…</div></div>';
    setLoading('supEmployeeActivity');
      /* B1 auditoría 19/12/2026: antes `.catch(function() {})` mudo — si las
         stats fallaban, el detalle del empleado quedaba en "Cargando" sin
         rastro. Ahora el error se traza (no se muestra toast: el feed de
         abajo tiene su propio manejo de error). */
      fetchUserSummary(uid).then(renderEmployeeStats).catch(function(err) { console.error('[sup] user summary:', err); });
      fetchUser7Day(uid).then(function(d) { renderDayChart(d.days); renderHourChart(d.hours); }).catch(function(err) { console.error('[sup] user 7day:', err); });
    loadDetailActivity().catch(function(err) { console.error('[sup] detail:', err); showErr('supEmployeeActivity', err); });
  }

  async function loadDetailActivity() {
    var entries = await fetchUserActivity(_currentUserId, _detPage);
    renderFeedEntries('supEmployeeActivity', entries, _detPage > 0, false);
    var more = $('supEmployeeLoadMore');
    if (more) more.style.display = entries.length === PAGE_SIZE ? 'inline-flex' : 'none';
  }

  async function loadBoard() {
    var grid = $('supTeamGrid');
    if (!grid) return;
    grid.innerHTML = '<div style="text-align:center;padding:60px;grid-column:1/-1;color:var(--accent);"><i class="fas fa-spinner fa-spin" style="font-size:28px;margin-bottom:10px;"></i><div>Cargando equipo...</div></div>';

    try {
      if (!db()) throw new Error('Sin conexión con Supabase');
      if (!_profiles.length) {
        _profiles = await fetchProfiles();
        _profilesById = {};
        _profiles.forEach(function(p) { _profilesById[p.id] = p; });
        var feedUserFilter = $('supFeedUserFilter');
        if (feedUserFilter && feedUserFilter.options.length <= 1) {
          _profiles.forEach(function(p) {
            var opt = document.createElement('option');
            opt.value = p.id;
            opt.textContent = p.full_name;
            feedUserFilter.appendChild(opt);
          });
        }
      }
      var userIds = _profiles.map(function(p) { return p.id; });
      var results = await Promise.all([
        fetchLastActivity(userIds),
        fetchTodayStats(),
        fetchRecentErrors(),
        fetchLatestEvent(),
        fetchDayCount(-1)
      ]);
      var lastAct = results[0];
      var stats = results[1];
      var errCount = results[2];
      var latest = results[3];
      var yesterdayCount = results[4];

      var totalToday = 0;
      var activeUsers = 0;
      Object.keys(stats).forEach(function(uid) {
        totalToday += stats[uid].total;
        if (stats[uid].total > 0) activeUsers++;
      });

      renderKpis(stats, errCount, latest, { totalToday: totalToday, activeUsers: activeUsers, yesterday: yesterdayCount });
      renderDeletesBanner(stats);
      renderInactiveToday(_profiles, stats);

      var roleFilter = $('supRoleFilter') ? $('supRoleFilter').value : '';
      _boardCache = { profiles: _profiles, lastAct: lastAct, stats: stats };
      renderTeamBoard(_profiles, lastAct, stats, roleFilter);
      renderSummaryPanels();
    } catch (err) {
      console.error('[sup] loadBoard:', err);
      showErr('supTeamGrid', err);
    }
  }

  async function loadFeed() {
    setLoading('supGlobalFeed');
    try {
      var entries = await fetchGlobalFeed(_feedPage);
      _feedCache = _feedPage === 0 ? entries : _feedCache.concat(entries);
      renderFeedEntries('supGlobalFeed', entries, _feedPage > 0, true);
      setText('supFeedCount', _feedCache.length + ' evento' + (_feedCache.length !== 1 ? 's' : '') + ' cargados');
      var more = $('supFeedLoadMore');
      if (more) more.style.display = entries.length === PAGE_SIZE ? 'inline-flex' : 'none';
    } catch (err) {
      console.error('[sup] feed:', err);
      showErr('supGlobalFeed', err);
    }
  }

  function exportBoard() {
    if (!_boardCache) return;
    var rows = _profiles.map(function(p) {
      var st = _boardCache.stats[p.id] || { props: 0, leads: 0, ml: 0, other: 0, errors: 0, total: 0 };
      var last = _boardCache.lastAct[p.id];
      return {
        nombre: p.full_name,
        email: p.email || '',
        rol: (ROLE_META[p.role] || {}).label || p.role,
        ultima_actividad: last ? fmtDateTime(last) : 'Nunca',
        propiedades_hoy: st.props,
        leads_hoy: st.leads,
        portales_hoy: st.ml,
        total_hoy: st.total,
        errores_hoy: st.errors
      };
    });
    downloadCSV('equipo-supervision-' + new Date().toISOString().slice(0, 10) + '.csv', rows);
  }

  function exportFeed() {
    downloadCSV('actividad-global-' + new Date().toISOString().slice(0, 10) + '.csv', activityToCsvRows(_feedCache));
  }

  /* L1 auditoría 19/12/2026: paginación real con .range() — PostgREST capa
     a 1000 filas por respuesta, así que el .limit(1000) viejo truncaba el
     export EN SILENCIO para usuarios con más de 1000 acciones. Tope 20
     páginas (20.000 filas) con aviso si se alcanzó. B1: el error ya no se
     traga (`if (res.error) return;` mudo) — queda trazado. */
  function exportUserActivity() {
    var container = $('supEmployeeActivity');
    if (!container) return;
    var PAGE = 1000, MAX_PAGES = 20;
    var all = [];
    var collect = function(page) {
      db().from('audit_log')
        .select('id, user_id, action, module, entity_label, entity_type, changed_fields, metadata, status, created_at')
        .eq('user_id', _currentUserId)
        .neq('module', 'supervision')
        .order('created_at', { ascending: false })
        .range(page * PAGE, page * PAGE + PAGE - 1)
        .then(function(res) {
          if (res.error) {
            console.error('[sup] exportUserActivity página ' + page + ':', res.error);
            if (!all.length) return; // sin dato alguno: mejor CSV vacío que error mudo… se traza y corta
          }
          var rows = res.data || [];
          all = all.concat(rows);
          if (!res.error && rows.length === PAGE && page + 1 < MAX_PAGES) { collect(page + 1); return; }
          if (!res.error && rows.length === PAGE) console.warn('[sup] exportUserActivity: tope de ' + (MAX_PAGES * PAGE) + ' filas alcanzado — el CSV va truncado');
          var safeName = (_currentUserName || 'usuario').replace(/\s+/g, '-').toLowerCase();
          downloadCSV('actividad-' + safeName + '-' + new Date().toISOString().slice(0, 10) + '.csv', activityToCsvRows(all));
        });
    };
    collect(0);
  }

  async function loadAlerts() {
    var el = $('supAlertsList');
    if (el) el.innerHTML = '<div class="sup-act-empty" style="background:rgba(255,255,255,0.02); border:1px solid var(--border-subtle); border-radius:16px;"><i class="fas fa-spinner fa-spin"></i>Cargando alertas...</div>';
    try {
      var status = $('supAlertStatusFilter') ? $('supAlertStatusFilter').value : 'open';
      var severity = $('supAlertSeverityFilter') ? $('supAlertSeverityFilter').value : '';
      var alerts = await fetchAlerts(status, severity);
      renderAlerts(alerts);
    } catch (err) {
      console.error('[sup] alerts:', err);
      if (el) el.innerHTML = '<div class="sup-act-empty" style="color:var(--danger);"><i class="fas fa-exclamation-triangle"></i>Error: ' + esc(err.message) + '</div>';
    }
  }

  async function refreshAlertsBadge() {
    try {
      var res = await db().from('supervision_alerts').select('id', { count: 'exact', head: true }).eq('status', 'open');
      var n = res.count || 0;
      var badge = $('supAlertsBadge');
      if (badge) {
        if (n > 0) { badge.textContent = n > 99 ? '99+' : String(n); badge.style.display = ''; }
        else badge.style.display = 'none';
      }
      var side = $('sideBadgeSupervision');
      if (side) {
        if (n > 0) {
          side.textContent = n > 99 ? '99+' : String(n);
          side.style.display = '';
          /* #7: pulso mientras haya alertas abiertas sin atender. */
          side.classList.add('nav-badge--pulse');
        } else {
          side.style.display = 'none';
          side.classList.remove('nav-badge--pulse');
        }
      }
    } catch (_) { console.error('[sup] refreshBadge:', _); }
  }

  async function refreshErrorsBadge() {
    try {
      var n = await fetchRecentErrors();
      var badge = $('supErrorsBadge');
      if (!badge) return;
      if (n > 0) { badge.textContent = n > 99 ? '99+' : String(n); badge.style.display = ''; }
      else badge.style.display = 'none';
    } catch (_) { console.error('[sup] refreshErrorsBadge:', _); }
  }

  /* ==================== VISTA ANOMALÍAS (motor estadístico) ====================
     El cron de detección corre solo y acumula supervision_anomalies; la vista
     supervision_anomalies_recent expone la ventana reciente. Hasta hoy esa
     data se calculaba al vacío (5.167 filas sin UI). La vista ANOMALÍAS trae:
     resumen por módulo, filtros, paginación y acciones reconocer/resolver
     (escrituras a la tabla BASE — la vista solo es de lectura). */
  var _anomPage = 0;

  function anomalyFilters() {
    return {
      module: $('supAnomalyModuleFilter') ? $('supAnomalyModuleFilter').value : '',
      status: $('supAnomalyStatusFilter') ? $('supAnomalyStatusFilter').value : 'open',
      severity: $('supAnomalySeverityFilter') ? $('supAnomalySeverityFilter').value : ''
    };
  }

  async function fetchAnomalies(page) {
    var from = page * PAGE_SIZE;
    var f = anomalyFilters();
    var q = db().from('supervision_anomalies_recent')
      .select('id, metric, module, action, observed_value, expected_mean, z_score, percentile_rank, severity, status, time_window, user_id, created_at, acknowledged_at, resolved_at')
      .order('created_at', { ascending: false });
    if (f.module) q = q.eq('module', f.module);
    if (f.status) q = q.eq('status', f.status);
    if (f.severity) q = q.eq('severity', f.severity);
    var res = await q.range(from, from + PAGE_SIZE - 1);
    if (res.error) throw res.error;
    return res.data || [];
  }

  async function fetchAnomalySummary() {
    var res = await db().from('supervision_anomalies_recent').select('module, status');
    if (res.error) throw res.error;
    var rows = res.data || [];
    var byModule = {};
    rows.forEach(function(r) {
      if (!byModule[r.module]) byModule[r.module] = { total: 0, open: 0 };
      byModule[r.module].total++;
      if (r.status === 'open') byModule[r.module].open++;
    });
    return { total: rows.length, byModule: byModule };
  }

  function fmtAnomalyNum(v) {
    var n = Number(v);
    if (!isFinite(n)) return '—';
    if (n === 0) return '0';
    if (Math.abs(n) >= 1000) return n.toLocaleString('es-AR', { maximumFractionDigits: 0 });
    return n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  }

  function renderAnomalySummary(summary) {
    var el = $('supAnomalySummary');
    if (!el) return;
    var mods = Object.keys(summary.byModule).sort(function(a, b) {
      return summary.byModule[b].total - summary.byModule[a].total;
    });
    var html = '<div class="sup-kpi"><div class="sup-kpi-label">Anomalías recientes</div><div class="sup-kpi-num" style="color:var(--warning);">' + summary.total + '</div><div class="sup-kpi-sub">ventana del motor estadístico</div></div>';
    html += mods.map(function(m) {
      var meta = MODULE_META[m] || { icon: 'fa-shield-alt', color: '#94A3B8' };
      var mm = summary.byModule[m];
      return '<div class="sup-kpi"><div class="sup-kpi-label"><i class="fas ' + meta.icon + '" style="color:' + meta.color + '; margin-right:6px;"></i>' + esc(m) + '</div><div class="sup-kpi-num" style="color:' + meta.color + ';">' + mm.total + '</div><div class="sup-kpi-sub">' + mm.open + ' abiertas</div></div>';
    }).join('');
    el.innerHTML = html;
  }

  function renderAnomalies(list, append) {
    var el = $('supAnomaliesList');
    if (!el) return;
    if (!list.length && !append) {
      el.innerHTML = '<div class="sup-act-empty" style="background:rgba(255,255,255,0.02); border:1px solid var(--border-subtle); border-radius:16px;"><i class="fas fa-check-circle" style="color:#10B981;"></i>No hay anomalías con esos filtros</div>';
      setText('supAnomaliesCount', '');
      return;
    }
    var html = list.map(function(a) {
      var meta = SEVERITY_META[a.severity] || SEVERITY_META.medium;
      var p = a.user_id ? _profilesById[a.user_id] : null;
      var actor = p ? p.full_name : 'Sistema';
      var moduleMeta = MODULE_META[a.module] || { label: a.module };
      var actionLabel = ACTION_VERBS[a.action] || a.action || '—';
      var zNum = Number(a.z_score);
      /* z=0 + observado==esperado → flag por percentil en ventana de baja
         actividad: es señal débil y se marca como tal para no alarmar al dueño. */
      var weakSignal = (zNum === 0 && Number(a.observed_value) === Number(a.expected_mean));
      return '<div style="background:rgba(255,255,255,0.02); border:1px solid var(--border-subtle); border-left:4px solid ' + meta.color + '; border-radius:12px; padding:16px 18px;' + (weakSignal ? ' opacity:0.75;' : '') + '">' +
        '<div style="display:flex; gap:12px; align-items:flex-start; justify-content:space-between; flex-wrap:wrap;">' +
          '<div style="flex:1; min-width:0;">' +
            '<div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-bottom:6px;">' +
              '<span style="font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; padding:3px 8px; border-radius:6px; background:' + meta.color + '22; color:' + meta.color + ';">' + meta.label + '</span>' +
              '<span style="font-size:11px; color:var(--text-dim);">' + esc(moduleMeta.label || a.module || '—') + ' · ' + esc(a.metric || '—') + '</span>' +
              '<span style="font-size:11px; color:var(--text-dim);">·</span>' +
              '<span style="font-size:11px; color:var(--text-dim);">' + esc(actionLabel) + '</span>' +
              '<span style="font-size:11px; color:var(--text-dim);">·</span>' +
              '<span style="font-size:11px; color:var(--text-dim);">ventana ' + esc(a.time_window || '—') + '</span>' +
              '<span style="font-size:11px; color:var(--text-dim);">·</span>' +
              '<span style="font-size:11px; color:var(--text-dim);">' + timeAgo(a.created_at) + '</span>' +
              (a.user_id ? '<span style="font-size:11px; color:var(--text-dim);">· ' + esc(actor) + '</span>' : '') +
              (weakSignal ? '<span style="font-size:10px; color:var(--text-dim); background:rgba(255,255,255,0.04); padding:2px 8px; border-radius:6px;">señal débil (percentil en ventana de baja actividad)</span>' : '') +
            '</div>' +
            '<div style="display:flex; gap:8px; flex-wrap:wrap;">' +
              '<span style="font-size:11px; background:rgba(255,255,255,0.04); padding:3px 8px; border-radius:6px; color:var(--text-dim);">Observado: <strong style="color:#fff;">' + fmtAnomalyNum(a.observed_value) + '</strong></span>' +
              '<span style="font-size:11px; background:rgba(255,255,255,0.04); padding:3px 8px; border-radius:6px; color:var(--text-dim);">Esperado: ' + fmtAnomalyNum(a.expected_mean) + '</span>' +
              '<span style="font-size:11px; background:rgba(255,255,255,0.04); padding:3px 8px; border-radius:6px; color:var(--text-dim);">z: ' + fmtAnomalyNum(a.z_score) + '</span>' +
              '<span style="font-size:11px; background:rgba(255,255,255,0.04); padding:3px 8px; border-radius:6px; color:var(--text-dim);">percentil: ' + fmtAnomalyNum(a.percentile_rank) + '</span>' +
            '</div>' +
          '</div>' +
          (a.status === 'open'
            ? '<div style="display:flex; gap:8px; flex-shrink:0;">' +
              '<button type="button" class="status-pill active sup-anomaly-act" data-aid="' + esc(a.id) + '" data-act="acknowledged" style="padding:6px 12px; font-size:11px; cursor:pointer;"><i class="fas fa-check"></i> Reconocer</button>' +
              '<button type="button" class="status-pill pending sup-anomaly-act" data-aid="' + esc(a.id) + '" data-act="resolved" style="padding:6px 12px; font-size:11px; cursor:pointer;"><i class="fas fa-check-double"></i> Resolver</button>' +
            '</div>'
            : '<span style="font-size:11px; color:' + meta.color + '; font-weight:600; text-transform:uppercase;">' + esc(a.status) + '</span>') +
        '</div></div>';
    }).join('');
    if (append) el.insertAdjacentHTML('beforeend', html);
    else el.innerHTML = html;
    setText('supAnomaliesCount', (append ? (_anomPage + 1) * PAGE_SIZE - (PAGE_SIZE - list.length) : list.length) + ' mostradas');
  }

  async function updateAnomalyStatus(id, newStatus) {
    var uid = null;
    try { var s = await window.supabaseClient.auth.getSession(); uid = s && s.data && s.data.session && s.data.session.user ? s.data.session.user.id : null; } catch (_) {}
    var patch = { status: newStatus, updated_at: new Date().toISOString() };
    if (newStatus === 'acknowledged') { patch.acknowledged_by = uid; patch.acknowledged_at = new Date().toISOString(); }
    if (newStatus === 'resolved') { patch.resolved_by = uid; patch.resolved_at = new Date().toISOString(); }
    /* La vista _recent es de lectura: la escritura va a la tabla base (mismo id). */
    var res = await db().from('supervision_anomalies').update(patch).eq('id', id);
    if (res.error) throw res.error;
  }

  async function loadAnomalies() {
    var el = $('supAnomaliesList');
    if (el) el.innerHTML = '<div class="sup-act-empty" style="background:rgba(255,255,255,0.02); border:1px solid var(--border-subtle); border-radius:16px;"><i class="fas fa-spinner fa-spin"></i>Cargando anomalías...</div>';
    _anomPage = 0;
    try {
      var summary = await fetchAnomalySummary();
      renderAnomalySummary(summary);
      var list = await fetchAnomalies(0);
      renderAnomalies(list, false);
      var more = $('supAnomalyLoadMore');
      if (more) more.style.display = list.length === PAGE_SIZE ? 'inline-flex' : 'none';
    } catch (err) {
      console.error('[sup] anomalies:', err);
      if (el) el.innerHTML = '<div class="sup-act-empty" style="color:var(--danger);"><i class="fas fa-exclamation-triangle"></i>Error: ' + esc(err.message) + '</div>';
    }
  }

  async function loadMoreAnomalies() {
    _anomPage++;
    var list = await fetchAnomalies(_anomPage);
    renderAnomalies(list, true);
    var more = $('supAnomalyLoadMore');
    if (more) more.style.display = list.length === PAGE_SIZE ? 'inline-flex' : 'none';
  }

  async function refreshAnomaliesBadge() {
    try {
      var res = await db().from('supervision_anomalies_recent').select('id', { count: 'exact', head: true }).eq('status', 'open');
      var n = res.count || 0;
      var badge = $('supAnomaliesBadge');
      if (badge) {
        if (n > 0) { badge.textContent = n > 99 ? '99+' : String(n); badge.style.display = ''; }
        else badge.style.display = 'none';
      }
    } catch (_) { console.error('[sup] refreshAnomaliesBadge:', _); }
  }

  function bind() {
    if (_bound) return;
    _bound = true;

    var tabTeam = $('supTabTeam');
    if (tabTeam) tabTeam.addEventListener('click', function() {
      showView('team');
      loadBoard();
    });

    var tabFeed = $('supTabFeed');
    if (tabFeed) tabFeed.addEventListener('click', function() {
      showView('feed');
      _feedPage = 0;
      loadFeed();
    });

    var tabAnomalies = $('supTabAnomalies');
    if (tabAnomalies) tabAnomalies.addEventListener('click', function() {
      showView('anomalies');
      loadAnomalies();
    });
    var anomModule = $('supAnomalyModuleFilter');
    if (anomModule) anomModule.addEventListener('change', loadAnomalies);
    var anomStatus = $('supAnomalyStatusFilter');
    if (anomStatus) anomStatus.addEventListener('change', loadAnomalies);
    var anomSeverity = $('supAnomalySeverityFilter');
    if (anomSeverity) anomSeverity.addEventListener('change', loadAnomalies);
    var anomRefresh = $('supAnomalyRefreshBtn');
    if (anomRefresh) anomRefresh.addEventListener('click', function() { loadAnomalies(); refreshAnomaliesBadge(); });
    var anomMore = $('supAnomalyLoadMore');
    if (anomMore) anomMore.addEventListener('click', function() {
      loadMoreAnomalies().catch(function(err) { console.error('[sup] anomalyMore:', err); });
    });

    var refresh = $('supRefreshBtn');
    if (refresh) refresh.addEventListener('click', function() { _profiles = []; loadBoard(); });

    var roleFilter = $('supRoleFilter');
    if (roleFilter) roleFilter.addEventListener('change', function() {
      if (_boardCache) renderTeamBoard(_boardCache.profiles, _boardCache.lastAct, _boardCache.stats, this.value);
    });

    var exportBtn = $('supExportBtn');
    if (exportBtn) exportBtn.addEventListener('click', exportBoard);

    var copyBtn = $('supCopySummaryBtn');
    if (copyBtn) copyBtn.addEventListener('click', copyDailySummary);

    var back = $('supBackToTeamBtn');
    if (back) back.addEventListener('click', function() {
      _currentUserId = null;
      showView('team');
    });

    var detModule = $('supActivityModuleFilter');
    if (detModule) detModule.addEventListener('change', function() {
      _detModuleFilter = this.value;
      _detPage = 0;
      if (_currentUserId) loadDetailActivity().catch(function(err) { showErr('supEmployeeActivity', err); });
    });

    var detMore = $('supEmployeeLoadMore');
    if (detMore) detMore.addEventListener('click', function() {
      _detPage++;
      if (_currentUserId) loadDetailActivity().catch(function(err) { showErr('supEmployeeActivity', err); });
    });

    var feedApply = $('supFeedApplyBtn');
    if (feedApply) feedApply.addEventListener('click', function() {
      _feedPage = 0;
      loadFeed();
    });

    var feedSearch = $('supFeedSearch');
    if (feedSearch) {
      /* FIX 2026-10-21 (pedido del dueño): filtrado en vivo con debounce — igual
         que el resto de los buscadores del panel. Antes solo funcionaba con Enter
         y parecía no hacer nada al tipear. Enter sigue andando (corta el debounce). */
      var _feedSearchTimer = null;
      feedSearch.addEventListener('input', function() {
        clearTimeout(_feedSearchTimer);
        _feedSearchTimer = setTimeout(function() { _feedPage = 0; loadFeed(); }, 350);
      });
      feedSearch.addEventListener('keydown', function(ev) {
        if (ev.key === 'Enter') { clearTimeout(_feedSearchTimer); _feedPage = 0; loadFeed(); }
      });
    }

    var feedMore = $('supFeedLoadMore');
    if (feedMore) feedMore.addEventListener('click', function() {
      _feedPage++;
      loadFeed();
    });

    var feedExport = $('supFeedExportBtn');
    if (feedExport) feedExport.addEventListener('click', exportFeed);

    var userExport = $('supExportUserActivityBtn');
    if (userExport) userExport.addEventListener('click', exportUserActivity);

    var detSearch = $('supDetailSearch');
    if (detSearch) {
      /* FIX 2026-10-21: mismo criterio que supFeedSearch — en vivo con debounce. */
      var _detSearchTimer = null;
      detSearch.addEventListener('input', function() {
        clearTimeout(_detSearchTimer);
        _detSearchTimer = setTimeout(function() {
          _detSearch = detSearch.value.trim();
          _detPage = 0;
          if (_currentUserId) loadDetailActivity().catch(function(err) { showErr('supEmployeeActivity', err); });
        }, 350);
      });
      detSearch.addEventListener('keydown', function(ev) {
        if (ev.key === 'Enter') {
          clearTimeout(_detSearchTimer);
          _detSearch = this.value.trim();
          _detPage = 0;
          if (_currentUserId) loadDetailActivity().catch(function(err) { showErr('supEmployeeActivity', err); });
        }
      });
    }

    ['supGlobalFeed', 'supEmployeeActivity'].forEach(function(cid) {
      var c = $(cid);
      if (!c) return;
      c.addEventListener('click', function(ev) {
        var ent = ev.target.closest('.sup-act-ent');
        if (ent) {
          ev.stopPropagation();
          var row = ent.closest('.sup-act-row');
          if (row && row.dataset.entity) showEntityHistory(row.dataset.entity, row.dataset.module);
          return;
        }
        var row = ev.target.closest('.sup-act-row');
        if (row && row.dataset.aid) toggleDetail(row, c);
      });
    });

    var quickMap = { supQuickAll: null, supQuickDeletes: 'delete', supQuickPrices: 'price', supQuickSensitive: 'sensitive', supQuickErrors: 'errors' };
    Object.keys(quickMap).forEach(function(id) {
      var chip = $(id);
      if (!chip) return;
      chip.addEventListener('click', function() {
        var kind = quickMap[id];
        _quickFilter = kind ? { kind: kind } : null;
        Object.keys(quickMap).forEach(function(otherId) {
          var other = $(otherId);
          if (other) {
            other.classList.toggle('is-active', otherId === id && kind !== null);
            other.classList.toggle('danger', (kind === 'errors' || kind === 'delete') && otherId === id);
          }
        });
        _feedPage = 0;
        loadFeed();
      });
    });

    var autoToggle = $('supAutoRefreshToggle');
    if (autoToggle) autoToggle.addEventListener('click', function() {
      var on = this.classList.toggle('on');
      this.setAttribute('aria-checked', on ? 'true' : 'false');
      if (_autoRefreshTimer) { clearInterval(_autoRefreshTimer); _autoRefreshTimer = null; }
      if (on) {
        _autoRefreshTimer = setInterval(function() {
          if (_view === 'team') loadBoard();
          else if (_view === 'feed') loadFeed();
          else if (_view === 'errors') loadErrors();
        }, 60000);
      }
    });

    var humansToggle = $('supFeedHumansOnly');
    if (humansToggle) humansToggle.addEventListener('click', function() {
      var on = this.classList.toggle('is-active');
      _humansOnly = on;
      _feedPage = 0;
      loadFeed();
    });

    var tabAlerts = $('supTabAlerts');
    if (tabAlerts) tabAlerts.addEventListener('click', function() {
      showView('alerts');
      loadAlerts();
    });

    var tabErrors = $('supTabErrors');
    if (tabErrors) tabErrors.addEventListener('click', function() {
      showView('errors');
      loadErrors();
    });

    var tabEnvios = $('supTabEnvios');
    if (tabEnvios) tabEnvios.addEventListener('click', function() {
      showView('envios');
      loadEnvios();
    });

    var enviosRefresh = $('supEnviosRefreshBtn');
    if (enviosRefresh) enviosRefresh.addEventListener('click', loadEnvios);

    var enviosEstado = $('supEnviosEstadoFilter');
    if (enviosEstado) enviosEstado.addEventListener('change', loadEnvios);

    var enviosOrigen = $('supEnviosOrigenFilter');
    if (enviosOrigen) enviosOrigen.addEventListener('change', loadEnvios);

    var errorsRefresh = $('supErrorsRefreshBtn');
    if (errorsRefresh) errorsRefresh.addEventListener('click', loadErrors);

    var alertStatus = $('supAlertStatusFilter');
    if (alertStatus) alertStatus.addEventListener('change', loadAlerts);

    var alertSeverity = $('supAlertSeverityFilter');
    if (alertSeverity) alertSeverity.addEventListener('change', loadAlerts);

    document.addEventListener('click', function(ev) {
      var abtn = ev.target.closest('.sup-anomaly-act');
      if (abtn) {
        var aid2 = abtn.getAttribute('data-aid');
        var act2 = abtn.getAttribute('data-act');
        abtn.disabled = true;
        abtn.style.opacity = '0.5';
        updateAnomalyStatus(aid2, act2).then(function() {
          loadAnomalies();
          refreshAnomaliesBadge();
        }).catch(function(err) {
          console.error('[sup] updateAnomaly:', err);
          abtn.disabled = false;
          abtn.style.opacity = '1';
        });
        return;
      }
      var taskBtn = ev.target.closest('.sup-alert-task');
      if (taskBtn) {
        var alerta = _alertsCache.filter(function(a) { return a.id === taskBtn.getAttribute('data-aid'); })[0];
        if (!alerta) return;
        taskBtn.disabled = true;
        taskBtn.style.opacity = '0.5';
        alertToTask(alerta).then(function(res) {
          /* 16/12/2026 — Si el lead ya tenía una gestión viva, NO se crea una
             segunda: la alerta se apoya en la tarea real (una sola gestión).
             17/12/2026 — Si la tarea original ya no está vigente, tampoco se
             crea nada (se resuelve la alerta y se avisa). */
          var yaCubierta = !!(res && res.yaCubierta);
          var msg = (res && res.mensaje) ? res.mensaje
            : yaCubierta
              ? 'El lead ya tiene una tarea pendiente: «' + String((res && res.titulo) || '').substring(0, 80) + '». No se creó otra.'
              : 'Tarea creada en el CRM desde la alerta.';
          if (window.__BH && window.__BH.showToast) window.__BH.showToast(msg, yaCubierta ? 'info' : 'success');
          loadAlerts();
          refreshAlertsBadge();
          if (window.BH_CRM && window.BH_CRM.refresh) window.BH_CRM.refresh();
        }).catch(function(err) {
          console.error('[sup] alertToTask:', err);
          if (window.__BH && window.__BH.showToast) window.__BH.showToast('No se pudo crear la tarea: ' + err.message, 'error');
          taskBtn.disabled = false;
          taskBtn.style.opacity = '1';
        });
        return;
      }
      var btn = ev.target.closest('.sup-alert-act');
      if (!btn) return;
      var aid = btn.getAttribute('data-aid');
      var act = btn.getAttribute('data-act');
      btn.disabled = true;
      btn.style.opacity = '0.5';
      updateAlertStatus(aid, act).then(function() {
        if (window.__BH && window.__BH.showToast) window.__BH.showToast('Alerta actualizada.', 'success');
        loadAlerts();
        refreshAlertsBadge();
      }).catch(function(err) {
        console.error('[sup] updateAlert:', err);
        if (window.__BH && window.__BH.showToast) window.__BH.showToast('No se pudo actualizar la alerta: ' + err.message, 'error');
        btn.disabled = false;
        btn.style.opacity = '1';
      });
    });
  }

  window.adminSupervision = {
    load: async function() {
      if (!db()) {
        var grid = $('supTeamGrid');
        if (grid) grid.innerHTML = '<div style="text-align:center;padding:40px;grid-column:1/-1;color:var(--danger);"><i class="fas fa-wifi" style="font-size:24px;margin-bottom:8px;"></i><div>Sin conexión con Supabase</div></div>';
        return;
      }
      bind();
      refreshAlertsBadge();
      refreshErrorsBadge();
      refreshAnomaliesBadge();
      refreshEnviosBadge();
      if (_view === 'feed') {
        loadFeed();
      } else if (_view === 'alerts') {
        loadAlerts();
      } else if (_view === 'errors') {
        loadErrors();
      } else if (_view === 'anomalies') {
        loadAnomalies();
      } else if (_view === 'envios') {
        loadEnvios();
      } else if (_view === 'detail' && _currentUserId) {
        loadDetailActivity().catch(console.error);
      } else {
        showView('team');
        await loadBoard();
      }
    },
    loadAnomalies: loadAnomalies
  };

  function initBadge(retries) {
    if (!db()) {
      /* Tope de reintentos: si supabase-client.js nunca carga (CDN caído), el
         bucle de 400 ms sería infinito; se abandona a los ~30 s con trazo. */
      var n = (retries || 0) + 1;
      if (n > 75) { console.warn('[sup] badges: supabaseClient no apareció; refresco abandonado.'); return; }
      setTimeout(function () { initBadge(n); }, 400);
      return;
    }
    refreshAlertsBadge();
    refreshErrorsBadge();
    refreshEnviosBadge();
    setInterval(function () {
      if (document.hidden) return; /* con la pestaña oculta no se gasta IO */
      refreshAlertsBadge(); refreshErrorsBadge(); refreshEnviosBadge();
    }, 120000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initBadge);
  else setTimeout(initBadge, 1200);

})();
