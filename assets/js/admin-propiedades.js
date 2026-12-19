/* ============================================================
   BIENENHAUS PROPIEDADES - Admin - Modulo: Propiedades CRUD
   Extraido de admin-app.js (modularizacion). Helpers via window.__BH.
   ============================================================ */
(function () {
  'use strict';
  const { logError, logWarn, on, PropertySchema, validateForm, getAuthedClient, loadAgentSelect, openModal, closeModal, showConfirmDialog, showToast, invalidateSearchCache, updateSidebarBadges, formatPrice, esc, mutate } = window.__BH || {};

  /* ------------------------------------------------
     5. PROPERTIES CRUD
     ------------------------------------------------ */
  /* Un solo dato en el alta (tipo_cliente) y la operación se deriva.
     Igual mapa en admin-app.js / admin-crm.js (guard en tests). */
  const TIPO_CLIENTE_OPERATION = { propietario: 'venta', comprador: 'compra', inversor: 'compra', inquilino: 'alquiler' };

  const PROP_STATUS_META = {
    venta: { label: 'Venta', bg: 'rgba(31,200,195,0.15)', color: 'var(--accent)' },
    alquiler: { label: 'Alquiler', bg: 'rgba(245,158,11,0.15)', color: 'var(--warning)' },
    vendido: { label: 'Vendido', bg: 'rgba(148,163,184,0.16)', color: '#94a3b8' },
    alquilado: { label: 'Alquilada', bg: 'rgba(59,130,246,0.15)', color: 'var(--info)' },
    pausado: { label: 'Pausado', bg: 'rgba(255,255,255,0.06)', color: 'var(--text-dim)' }
  };

  function propStatusBadge(status) {
    const meta = PROP_STATUS_META[status] || PROP_STATUS_META.venta;
    return `<span class="props-badge" style="background:${meta.bg}; color:${meta.color};">${esc(meta.label)}</span>`;
  }

  /* Columnas que el formulario puede dejar vacias y que hay que mandar como
     null explicito al editar (si no viajan, el UPDATE conserva el valor
     viejo y no se pueden limpiar). Todas son nullable en la DB. */
  const PROP_CLEARABLE_FIELDS = [
    'description', 'address', 'locality', 'video_url', 'facebook_url',
    'tiktok_url', 'inscription_number', 'year_built', 'maintenance_fee',
    'agent_id', 'owner_id', 'full_bathrooms',
  ];

  /* Tour en video por propiedad (social_posts published + platform youtube).
     El map vive a nivel del módulo: el listener delegado se registra UNA vez
     y consulta el map del último load. */
  let _propVideoMap = {};

  /* Copropietarios (acceso al portal). Se gestionan en el form de propiedad.
     properties.owner_id sigue siendo el titular; los copropietarios viven en
     property_co_owners y entran al portal con su propio token. */
  let _propCoOwners = []; // [{owner_id, full_name, status}]
  /* M1 (2026-12-19): la carga de copropietarios al abrir la ficha puede fallar
     (red/500) y dejar _propCoOwners=[] SIN ser la realidad. El flag marca ese
     estado para que savePropCoOwners se niegue a sincronizar: el diff contra lo
     existente borraría todos los copropietarios en silencio (pérdida de datos). */
  let _propCoOwnersLoadFailed = false;

  function propCoOwnerName(ownerId) {
    const sel = $('#propOwnerSelect');
    if (sel) {
      const opt = Array.from(sel.options || []).find(o => o.value === ownerId);
      if (opt) return String(opt.textContent || '').replace(/\s*\(inactivo\)\s*$/i, '').trim();
    }
    return 'Propietario';
  }

  function renderPropCoOwners() {
    const box = $('#propCoOwnersList');
    if (!box) return;
    if (!_propCoOwners.length) {
      box.innerHTML = '<span style="color:var(--text-dim); font-size:12px;">Sin copropietarios.</span>';
      syncCoOwnerSelect();
      return;
    }
    box.innerHTML = _propCoOwners.map(co => {
      const inactive = co.status && co.status !== 'activo';
      const label = esc(co.full_name || propCoOwnerName(co.owner_id)) + (inactive ? ' (inactivo)' : '');
      return '<span class="owner-chip" style="display:inline-flex; align-items:center; gap:8px; padding:6px 10px; border-radius:999px; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.1); font-size:12px;">'
        + '<i class="fas fa-user-group" style="opacity:.7;"></i>'
        + '<span>' + label + '</span>'
        + '<button type="button" class="btn-action" data-remove-coowner="' + esc(co.owner_id) + '" title="Quitar copropietario" aria-label="Quitar copropietario" style="padding:2px 6px; line-height:1; min-width:auto;"><i class="fas fa-xmark"></i></button>'
        + '</span>';
    }).join('');
    syncCoOwnerSelect();
  }

  function syncCoOwnerSelect() {
    const sel = $('#propCoOwnerSelect');
    const ownerSel = $('#propOwnerSelect');
    if (!sel) return;
    const titularId = ownerSel ? String(ownerSel.value || '') : '';
    const taken = new Set(_propCoOwners.map(c => String(c.owner_id)));
    if (titularId) taken.add(titularId);
    /* I1 (2026-12-19): un owner INACTIVO no puede entrar al portal
       (portal_validate_token devuelve null) → agregarlo es un callejón sin
       salida: la option se deshabilita y la selección cae si queda inválida. */
    const isInactive = (opt) => /\(inactivo\)\s*$/i.test(String((opt && opt.textContent) || ''));
    Array.from(sel.options || []).forEach(opt => {
      if (!opt.value) { opt.disabled = false; return; }
      opt.disabled = taken.has(String(opt.value)) || isInactive(opt);
    });
    if (sel.value) {
      const cur = sel.options[sel.selectedIndex];
      if (cur && cur.disabled) sel.value = '';
    }
  }

  function resetPropCoOwners() {
    _propCoOwners = [];
    _propCoOwnersLoadFailed = false;
    renderPropCoOwners();
  }

  async function loadPropCoOwners(propertyId) {
    _propCoOwners = [];
    _propCoOwnersLoadFailed = false;
    if (!propertyId) { renderPropCoOwners(); return; }
    try {
      const { data, error } = await window.supabaseClient
        .from('property_co_owners')
        .select('owner_id, role, owners:owner_id(id, full_name, status)')
        .eq('property_id', propertyId)
        .order('created_at', { ascending: true });
      if (error) throw error;
      _propCoOwners = (data || []).map(r => {
        const o = r.owners || {};
        return { owner_id: r.owner_id, role: r.role || 'copropietario', full_name: o.full_name || '', status: o.status || 'activo' };
      }).filter(r => r.owner_id);
    } catch (err) {
      // fail-soft: no romper la edición de la propiedad si la migración no está aplicada
      console.warn('[propiedades] co-owners no disponibles:', err?.message || err);
      _propCoOwners = [];
      // M1 (2026-12-19): la carga falló → _propCoOwners=[] NO es la realidad.
      // savePropCoOwners se niega a sincronizar en este estado (ver arriba).
      _propCoOwnersLoadFailed = true;
    }
    /* B2 (2026-12-19): si un copropietario cargado coincide con el titular actual
       (fila redundante histórica — el titular no puede ser copropietario a la
       vez), no se muestra: al guardar, el diff la elimina (self-healing). */
    const ownerSelEl = $('#propOwnerSelect');
    const titId = ownerSelEl ? String(ownerSelEl.value || '') : '';
    if (titId) _propCoOwners = _propCoOwners.filter(c => String(c.owner_id) !== titId);
    renderPropCoOwners();
  }

  async function savePropCoOwners(propertyId) {
    if (!propertyId) return { ok: true };
    /* M1 (2026-12-19): con la carga fallida, _propCoOwners=[] es un estado
       desconocido — sincronizar igual borraría los copropietarios existentes
       (diff desired vs existing). Nos negamos a tocar y la UI avisa con
       loadFailed para recargar y reintentar. */
    if (_propCoOwnersLoadFailed) return { ok: false, loadFailed: true };
    const desired = Array.from(new Set(_propCoOwners.map(c => String(c.owner_id)).filter(Boolean)));
    let existing = [];
    try {
      const { data, error } = await window.supabaseClient
        .from('property_co_owners')
        .select('owner_id')
        .eq('property_id', propertyId);
      if (error) throw error;
      existing = (data || []).map(r => String(r.owner_id));
    } catch (err) {
      console.warn('[propiedades] no se pudo leer copropietarios:', err?.message || err);
      return { ok: false, error: err };
    }
    const existingSet = new Set(existing);
    const desiredSet = new Set(desired);
    const toAdd = desired.filter(id => !existingSet.has(id));
    const toRemove = existing.filter(id => !desiredSet.has(id));
    /* P1 (2026-12-19): INSERT primero, DELETE después. Si el insert falla no se
       pierde NADA (estado = anterior); si el delete falla después de un insert
       exitoso, el estado queda en SUPERCONJUNTO (sin pérdida) y el siguiente
       guardado lo completa de forma idempotente. El orden viejo (delete
       primero) podía perder copropietarios si el insert fallaba. */
    if (toAdd.length) {
      /* T1: created_by registra quién agregó la fila (la traza de
       agregados/quits va al audit_log vía RPC, más abajo). */
      const rows = toAdd.map(owner_id => ({ property_id: propertyId, owner_id, role: 'copropietario', created_by: currentUser?.id || null }));
      const { error } = await window.supabaseClient
        .from('property_co_owners')
        .insert(rows);
      if (error) return { ok: false, error };
    }
    if (toRemove.length) {
      const { error } = await window.supabaseClient
        .from('property_co_owners')
        .delete()
        .eq('property_id', propertyId)
        .in('owner_id', toRemove);
      if (error) return { ok: false, error };
    }
    /* T1 (2026-12-19): traza en audit_log vía RPC dedicada
       (log_property_co_owners_change, SECURITY DEFINER gateada a
       super_admin/broker — el cliente NO puede insertar en audit_log por RLS
       y insert_audit_log es solo service_role). Best-effort: un fallo NUNCA
       bloquea el guardado ni lo convierte en error. */
    if (toAdd.length || toRemove.length) {
      try {
        const { error: auditError } = await window.supabaseClient.rpc('log_property_co_owners_change', {
          p_property_id: propertyId,
          p_added: toAdd.length ? toAdd : null,
          p_removed: toRemove.length ? toRemove : null
        });
        if (auditError) console.warn('[propiedades] traza de copropietarios no registrada:', auditError.message || auditError);
      } catch (err) {
        console.warn('[propiedades] traza de copropietarios no registrada:', err?.message || err);
      }
    }
    return { ok: true };
  }

  /* Datos de fotos por propiedad para la descarga en ZIP (pedido del
     empleador). Se arma en cada loadProperties con los datos que YA
     trae la tabla (image_urls + metadatos de la fila): no suma queries. */
  let _propZipMap = {};
  let _zipDownloading = false;

  /* P9 (2026-11-29) — Salud del inventario (SOLO LECTURA).
     Tres señales medidas contra producción, no inventadas:
       · publicadas SIN video de tour público,
       · publicadas SIN coordenadas (lat/lng),
       · divergencia entre ml_listings.ml_status y property_ml_meta.status.
     Todo se calcula con los datos que ya trae el listado + 2 queries chicas
     en paralelo; NUNCA escribe ni toca la publicación. */
  let _propHealth = null;

  function propHealthSig(v) {
    return String(v == null ? '' : v).trim().toLowerCase();
  }

  async function loadPropHealth(client) {
    var out = { publicadas: 0, sin_video: [], sin_coords: [], ml_divergentes: [], error: null };
    try {
      /* El inventario publicado es la fuente: se lee con select explícito y
         sin recorte de filas (los KPIs no pueden truncarse en silencio). */
      var res = await client.from('properties')
        .select('id, property_code, latitude, longitude, video_url')
        .eq('is_published', true).is('deleted_at', null);
      if (res.error) throw res.error;
      var publicadas = res.data || [];
      out.publicadas = publicadas.length;
      var ids = publicadas.map(function (p) { return p.id; });
      var byId = {};
      publicadas.forEach(function (p) { byId[p.id] = p; });

      /* Video REAL: la privacidad publicada vive en metrics.youtube_privacy
         (o en content.privacy para filas viejas). Sin dato = NO público. */
      var resultados = await Promise.all([
        client.from('ml_listings').select('property_id, ml_status')
          .in('property_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']),
        client.from('property_ml_meta').select('property_id, status')
          .in('property_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']),
      ]);
      resultados.forEach(function (r) { if (r && r.error) throw r.error; });

      /* El mapa de tours ya lo cargó loadPropVideoMap; si no hay propiedad con
         video en ese map, no hace falta mirar la privacy. Para las que sí,
         confirmamos que el video sea público (fail closed). */
      var conVideo = Object.keys(_propVideoMap || {});
      var privadas = {};
      if (conVideo.length) {
        var pv = await client.from('social_posts')
          .select('property_id, content, metrics')
          .eq('platform', 'youtube').eq('status', 'published')
          .in('property_id', conVideo);
        if (pv.error) throw pv.error;
        (pv.data || []).forEach(function (v) {
          var m = v.metrics || {};
          var c = v.content || {};
          var priv = propHealthSig(m.youtube_privacy || c.privacy);
          if (priv === 'public') privadas[v.property_id] = true;
        });
      }
      publicadas.forEach(function (p) {
        /* Con tour = video público vinculado desde el Studio (social_posts)
           O video_url en la propia propiedad: la landing y el portal del
           propietario lo muestran (pedido del dueño 04/12/2026 — el criterio
           anterior ignoraba video_url y decía "sin tour" a propiedades con
           video visible al público). */
        var tieneTour = !!privadas[p.id]
          || /youtube\.com|youtu\.be|vimeo\.com/i.test(String(p.video_url || ''));
        if (!tieneTour) out.sin_video.push(p.property_code || p.id);
        if (p.latitude == null || p.longitude == null || p.latitude === '' || p.longitude === '') {
          out.sin_coords.push(p.property_code || p.id);
        }
      });

      var mlStatus = {};
      var metaStatus = {};
      (resultados[0].data || []).forEach(function (l) { if (l.property_id) mlStatus[l.property_id] = propHealthSig(l.ml_status); });
      (resultados[1].data || []).forEach(function (l) { if (l.property_id) metaStatus[l.property_id] = propHealthSig(l.status); });
      Object.keys(mlStatus).forEach(function (id) {
        if (!byId[id]) return;
        var a = mlStatus[id], b = metaStatus[id] || '';
        if (a && b && a !== b) {
          out.ml_divergentes.push({
            code: byId[id].property_code || id,
            listing: a,
            meta: b,
          });
        }
      });
      _propHealth = out;
      return out;
    } catch (err) {
      logWarn('Propiedades: no se pudo calcular la salud del inventario', err);
      out.error = err && err.message ? err.message : String(err);
      _propHealth = out;
      return out;
    }
  }

  function renderPropHealth(h) {
    var body = $('#propHealthBody');
    if (!body) return;
    if (!h || h.error) { body.textContent = 'No disponible'; return; }
    body.textContent = h.publicadas + ' publicadas · ' + h.sin_video.length + ' sin tour · '
      + h.sin_coords.length + ' sin coordenadas · ' + h.ml_divergentes.length + ' divergencias ML';
  }

  async function loadPropVideoMap(client) {
    const map = {};
    try {
      const { data, error } = await client
        .from('social_posts')
        .select('property_id, external_post_id')
        .eq('platform', 'youtube')
        .eq('status', 'published')
        .not('property_id', 'is', null);
      if (error) throw error;
      (data || []).forEach(function (v) {
        if (v && v.property_id && v.external_post_id && !map[v.property_id]) map[v.property_id] = v.external_post_id;
      });
    } catch (err) {
      /* Sin videos visibles (permisos o tabla vacía) → sin botón de video.
         El módulo de Propiedades NO se rompe por esto. */
      logWarn('Propiedades: no se pudo cargar el mapa de videos', err);
    }
    _propVideoMap = map;
    return map;
  }

  /* Estado del aviso de La Voz por propiedad (2026-11-26, pedido del
     empleador): el ícono de La Voz cambia de color según el estado REAL:
       · rojo  → todavía NO se publicó (falta subirlo y marcarlo publicado)
       · verde → publicado (verde = "ya fue publicado"; si no se pudo
                 capturar el link, el tooltip lo avisa)
       · ámbar → publicado pero vence en ≤7 días
       · gris  → vencido (hay que renovarlo)
     La fuente es la tabla lavoz_listings (la misma que usa el panel de
     Portales). Un aviso cuenta como publicado si está 'published' O si
     tiene link + fecha de publicación: un 'prepare' viejo degradaba el
     estado a 'ready'/'failed' pero conservaba la prueba de publicación. */
  function lavozEstadoDe(row) {
    if (!row) return { color: '#E4002B', title: 'Preparar aviso para Clasificados La Voz' };
    const exp = row.expires_at ? new Date(row.expires_at) : null;
    /* Vencido = el server lo marcó 'expired' O la fecha ya pasó (sobre un
       aviso publicado o con link: uno 'ready' sin link y con fecha vieja
       sigue siendo "listo para subir", como en el server). La MISMA regla
       que lavozStatusEfectivo del panel de Portales: si difieren, los dos
       paneles se contradicen (gris acá vs "Publicado" allá). */
    const vencido = row.status === 'expired'
      || (!!exp && !isNaN(exp.getTime()) && exp.getTime() < Date.now()
          && (row.status === 'published' || !!row.ad_url));
    const publicado = row.status === 'published' || (!!row.ad_url && !!row.published_at);
    const dias = exp ? Math.ceil((exp.getTime() - Date.now()) / 86400000) : null;
    const fecha = exp ? exp.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
    /* Vencido PRIMERO (aunque no haya link): el server es el que decide
       "expired" y el panel de Portales lo muestra como "Vencido" (gris).
       Si el ícono lo pintara rojo ("sin publicar"), los dos paneles se
       contradirían. Un 'ready' SIN link y con fecha vieja NO está vencido
       (el server tampoco lo vence): sigue rojo. */
    if (vencido) return { color: '#94a3b8', title: 'Aviso de La Voz VENCIDO el ' + fecha + ': hay que renovarlo' };
    if (!publicado) {
      return {
        color: '#E4002B',
        title: row.status === 'failed'
          ? 'Aviso de La Voz con datos faltantes: revisá y volvé a preparar'
          : (row.status === 'ready'
            ? 'Aviso preparado en La Voz: falta marcarlo publicado'
            : 'Preparar aviso para Clasificados La Voz')
      };
    }
    if (dias !== null && dias <= 7) return { color: '#FFB800', title: 'Publicado en La Voz · vence en ' + dias + ' día(s) (' + fecha + ')' };
    return { color: '#4ade80', title: 'Publicado en La Voz' + (row.ad_url ? '' : ' (sin link guardado)') + ' · vence el ' + fecha };
  }

  /* La Voz cambia de estado desde el panel de Portales (confirmar o
     despublicar). El ícono de la fila tiene que reflejarlo al toque: sin
     esto el agente ve el ícono viejo hasta recargar la pestaña. */
  window.adminApp = window.adminApp || {};
  window.adminApp.refreshLavozIcons = function () {
    try { loadProperties(); } catch (err) { logWarn('Propiedades: no se pudo refrescar el ícono de La Voz', err); }
  };

  async function loadProperties() {
    invalidateSearchCache();
    const tbody = $('#propertiesTableBody');
    const pageInfo = $('#propPageInfo');
    const pagePrev = $('#propPagePrev');
    const pageNext = $('#propPageNext');
    const pageSize = $('#propPageSize');
    if (!tbody) return;
    const client = await getAuthedClient();
    if (!client) return;

    try {
      const applyPropFilters = (q) => {
        let query = q;
        if (_propViewTrash) query = query.not('deleted_at', 'is', null);
        else query = query.is('deleted_at', null);
        /* Pedido del dueño (03/12/2026): las propiedades VENDIDAS/ALQUILADAS se
           OCULTAN del listado por defecto (ej. DA-0014 vendida seguía visible).
           Solo aparecen cuando el usuario BUSCA (por nombre, código o zona) o
           elige el filtro de estado explícito "vendido"/"alquilado". */
        if (!_propSearchQuery && !_propStatusFilter && !_propViewTrash) {
          query = query.not('status', 'in', '("vendido","alquilado")');
        }
        if (_propStatusFilter) query = query.eq('status', _propStatusFilter);
        if (_propTypeFilter) query = query.eq('property_type', _propTypeFilter);
        if (_propPubFilter === 'published') query = query.eq('is_published', true);
        else if (_propPubFilter === 'draft') query = query.eq('is_published', false);
        if (_propAgentFilter) query = query.eq('agent_id', _propAgentFilter);
        if (_propSearchQuery) {
          const safe = _propSearchQuery.replace(/[%_,()]/g, ' ');
          query = query.or(`title.ilike.%${safe}%,zone.ilike.%${safe}%,address.ilike.%${safe}%,property_code.ilike.%${safe}%,locality.ilike.%${safe}%`);
        }
        return query;
      };

      /* PERF (04/12/2026): count + papelera + página + enriquecimientos +
         mapa de videos iban en 4 cascadas (count → trash → 5 queries →
         videoMap): 4 latencias de ida y vuelta antes de pintar la tabla.
         Ahora TODAS salen en UNA tanda paralela y la tabla pinta en cuanto
         llega. La salud sigue no-bloqueante después del render. */
      const from = (_propPage - 1) * _propPageSize;
      const to = from + _propPageSize - 1;

      const [countRes, trashRes, propsRes, listingsRes, ownersRes, relaRes, lavozRes] = await Promise.all([
        applyPropFilters(client.from('properties').select('*', { count: 'exact', head: true })),
        client.from('properties').select('id', { count: 'exact', head: true }).not('deleted_at', 'is', null),
        applyPropFilters(client.from('properties').select('*')).order('created_at', { ascending: false }).range(from, to),
        ml_connected
          ? client.from('ml_listings').select('property_id, ml_listing_id:ml_item_id, status:ml_status')
          : Promise.resolve({ data: [] }),
        client.from('owners').select('id, full_name, status').is('deleted_at', null).order('full_name'),
        client.from('rela_listings').select('property_id, codigo_aviso, status, remote_status, last_error'),
        /* Estado de La Voz por propiedad (para pintar el ícono). Si la tabla
           no se puede leer, la lista de propiedades NO se rompe: el ícono
           queda en rojo (estado "sin publicar"). */
        client.from('lavoz_listings')
          .select('property_id, status, ad_url, published_at, expires_at')
          .then((r) => (r && r.error ? { data: [] } : r))
          .catch((err) => { logWarn('Propiedades: no se pudo leer el estado de La Voz', err); return { data: [] }; }),
        /* Videos de YouTube publicados por propiedad (botón "ver tour"):
           viaja en la MISMA tanda — el render lo necesita para los botones. */
        loadPropVideoMap(client),
      ]);
      if (countRes && countRes.error) throw countRes.error;
      _propTotalCount = countRes.count || 0;
      _propTrashCount = (trashRes && trashRes.count) || 0;
      const trashBtn = $('#propTrashToggle');
      if (trashBtn) {
        trashBtn.innerHTML = '<i class="fas fa-trash-can"></i> Papelera' + (_propTrashCount ? ' (' + _propTrashCount + ')' : '');
        trashBtn.classList.toggle('is-active', _propViewTrash);
      }

      /* P9: se calcula sobre TODAS las publicadas (independiente de la página
         y filtros visibles) y en paralelo al render, sin bloquear la tabla. */
      loadPropHealth(client).then(renderPropHealth).catch(function (err) {
        logWarn('Propiedades: no se pudo renderizar la salud', err);
      });

      const data = propsRes.data;
      const error = propsRes.error;
      if (error) throw error;

      const mlMap = {};
      (listingsRes.data || []).forEach(l => { if (l.property_id) mlMap[l.property_id] = l; });

      const relaMap = {};
      (relaRes.data || []).forEach(l => { if (l.property_id) relaMap[l.property_id] = l; });

      /* Mapa de La Voz (estado real de cada aviso publicado). */
      const lavozMap = {};
      (lavozRes && lavozRes.data ? lavozRes.data : []).forEach(l => { if (l && l.property_id) lavozMap[l.property_id] = l; });

      const ownerMap = {};
      (ownersRes.data || []).forEach(o => { ownerMap[o.id] = o.full_name; });

      /* Mapa de fotos + metadatos para la descarga en ZIP.
         Sin query extra: la tabla ya trae image_urls y los datos de la fila. */
      const zipMap = {};
      (data || []).forEach(p => {
        if (!p || !p.id) return;
        const urls = Array.isArray(p.image_urls) ? p.image_urls.filter(Boolean) : [];
        if (!urls.length) return;
        zipMap[p.id] = {
          urls: urls,
          title: p.title || '',
          code: p.property_code || '',
          zone: p.zone || '',
          address: p.address || '',
          status: p.status || '',
          price_usd: p.price_usd,
          price_currency: p.price_currency || ''
        };
      });
      _propZipMap = zipMap;

      const ownerSelect = $('#propOwnerSelect');
      if (ownerSelect) {
        const currentVal = ownerSelect.value;
        /* Un propietario desactivado (vendió y no hay contacto) sigue siendo
           dueño de sus propiedades: se muestra, pero marcado para no
           asignarle una ficha nueva por error. */
        ownerSelect.innerHTML = '<option value="">Sin propietario asignado</option>' +
          (ownersRes.data || []).map(o => {
            const inactivo = o.status && o.status !== 'activo';
            return `<option value="${esc(o.id)}">${esc(o.full_name)}${inactivo ? ' (inactivo)' : ''}</option>`;
          }).join('');
        if (currentVal) ownerSelect.value = currentVal;
      }
      const coOwnerSelect = $('#propCoOwnerSelect');
      if (coOwnerSelect) {
        const currentCo = coOwnerSelect.value;
        coOwnerSelect.innerHTML = '<option value="">Agregar copropietario...</option>' +
          (ownersRes.data || []).map(o => {
            const inactivo = o.status && o.status !== 'activo';
            return `<option value="${esc(o.id)}">${esc(o.full_name)}${inactivo ? ' (inactivo)' : ''}</option>`;
          }).join('');
        if (currentCo) coOwnerSelect.value = currentCo;
        syncCoOwnerSelect();
      }

      // Update pagination UI
      const totalPages = Math.ceil(_propTotalCount / _propPageSize);
      if (pageInfo) pageInfo.textContent = `Página ${_propPage} de ${totalPages || 1}`;
      if (pagePrev) pagePrev.disabled = _propPage <= 1;
      if (pageNext) pageNext.disabled = _propPage >= totalPages;

      if (!data?.length) {
        const emptyMsg = _propViewTrash
          ? 'La papelera está vacía'
          : (_propSearchQuery || _propStatusFilter || _propPubFilter || _propAgentFilter || _propTypeFilter)
            ? 'No hay propiedades que coincidan con los filtros'
            : 'No hay propiedades cargadas';
        tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; padding:40px; color:var(--text-dim);">' + emptyMsg + '</td></tr>';
        const selectAll = $('#propSelectAll');
        if (selectAll) { selectAll.checked = false; selectAll.indeterminate = false; }
        updatePropBulkBar();
        return;
      }

      tbody.innerHTML = data.map(p => {
        // Placeholder neutro: una foto de stock ajena haría creer que la ficha tiene imágenes reales
        const NO_PHOTO = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'><rect width='200' height='200' fill='%23141820'/><text x='100' y='112' text-anchor='middle' fill='%234a5568' font-family='sans-serif' font-size='18'>Sin foto</text></svg>";
        const rawThumb = p.image_urls?.[0] || NO_PHOTO;
        const thumb = rawThumb.includes('res.cloudinary.com') && rawThumb.includes('/upload/')
          ? rawThumb.replace('/upload/', '/upload/w_200,h_200,c_fill,')
          : rawThumb;
        const loc = [p.zone, p.address].filter(Boolean).join(', ');
        const mlInfo = mlMap[p.id];
        let mlBadge = '';
        let mlButtons = '';

        if (mlInfo && mlInfo.status !== 'closed') {
          const mlStatusColor = mlInfo.status === 'active' ? 'var(--success)' : mlInfo.status === 'paused' ? 'var(--warning)' : 'var(--text-dim)';
          const mlStatusLabels = { active: 'En ML', paused: 'Pausado', not_yet_active: 'Pendiente ML', under_review: 'En revisión', payment_required: 'Pago pendiente', inactive: 'Inactivo' };
          const mlStatusText = esc(mlStatusLabels[mlInfo.status] || mlInfo.status || 'ML');
          mlBadge = `<span class="nav-badge status-pill ${mlInfo.status === 'active' ? 'active' : 'paused'}" style="font-size:10px; margin-left:4px;">${mlStatusText}</span>`;
          /* Security: ml_listing_id es texto externo (API de ML): viaja en data-* + delegacion, NUNCA dentro de onclick */
          mlButtons = `
              <button class="btn-action" style="font-size:11px; color:#FFE600;" title="Actualizar en ML" data-ml-update-prop="${esc(p.id)}" data-ml-listing="${esc(mlInfo.ml_listing_id)}"><i class="fas fa-arrows-rotate"></i></button>
              <button class="btn-action danger" style="font-size:11px;" title="Quitar de ML" data-ml-remove data-ml-prop="${esc(p.id)}" data-ml-listing="${esc(mlInfo.ml_listing_id)}"><i class="fas fa-link-slash"></i></button>`;
        } else if (ml_connected) {
          mlButtons = `<button class="btn-action" style="font-size:11px; color:#FFE600;" title="Publicar en ML" data-ml-publish="${esc(p.id)}"><i class="fas fa-shopping-cart"></i></button>`;
        }

        const relaInfo = relaMap[p.id];
        let relaBadge = '';
        let relaButtons = '';
        if (relaInfo) {
          const relaColor = relaInfo.status === 'PUBLISHED' ? 'var(--success)' : relaInfo.status === 'ERROR' || relaInfo.status === 'BLOCKED' ? 'var(--danger)' : 'var(--warning)';
          const relaText = relaInfo.status === 'PUBLISHED' ? 'RELA' : relaInfo.status === 'ERROR' ? 'RELA Error' : relaInfo.status === 'BLOCKED' ? 'RELA Bloqueado' : 'RELA ' + relaInfo.status;
          relaBadge = `<span class="nav-badge" style="background:rgba(59,130,246,0.15); color:${relaColor}; font-size:10px; margin-left:4px;" title="${esc(relaInfo.last_error || relaInfo.remote_status || '')}">${esc(relaText)}</span>`;
          relaButtons = `
              <button class="btn-action" style="font-size:11px; color:#3B82F6;" title="Sincronizar RELA" data-rela-action="update" data-rela-prop="${esc(p.id)}"><i class="fas fa-arrows-rotate"></i></button>
              <button class="btn-action danger" style="font-size:11px;" title="Despublicar de RELA" data-rela-action="unpublish" data-rela-prop="${esc(p.id)}"><i class="fas fa-cloud-arrow-down"></i></button>`;
        } else {
          relaButtons = `<button class="btn-action" style="font-size:11px; color:#3B82F6;" title="Publicar en RELA (ZonaProp)" data-rela-action="publish" data-rela-prop="${esc(p.id)}"><i class="fas fa-cloud-arrow-up"></i></button>`;
        }

        /* Botón de La Voz: el color depende del estado real del aviso
           (publicado = verde, sin publicar = rojo, por vencer = ámbar,
           vencido = gris). Ver la función lavozEstadoDe. */
        const lvEstado = lavozEstadoDe(lavozMap[p.id]);
        const lavozBtn = p.is_published
          ? `<button class="btn-action" style="color:${lvEstado.color};" title="${esc(lvEstado.title)}" data-lavoz-action="prepare" data-lavoz-prop="${esc(p.id)}"><i class="fas fa-newspaper"></i></button>`
          : '';

        const codeBadge = p.property_code
          ? (p.is_published
            ? `<a class="props-code props-code--link" href="fichas/${encodeURIComponent(p.property_code)}.html" target="_blank" rel="noopener" title="Ver ficha pública">${esc(p.property_code)}</a>`
            : `<span class="props-code">${esc(p.property_code)}</span>`)
          : '<span style="color:var(--text-dim); font-size:11px;">—</span>';

        const stateBadges = [
          `<span class="props-badge" style="background:${p.is_published ? 'rgba(0,200,120,0.15)' : 'rgba(255,255,255,0.06)'}; color:${p.is_published ? 'var(--success)' : 'var(--text-dim)'};">${p.is_published ? 'Publicada' : 'Borrador'}</span>`,
          p.featured ? '<span class="props-badge" style="background:rgba(255,184,0,0.15); color:var(--warning);"><i class="fas fa-star"></i>Destacada</span>' : '',
          p.is_retasada ? '<span class="props-badge" style="background:rgba(139,92,246,0.15); color:#8b5cf6;"><i class="fas fa-tag"></i>Retasada</span>' : '',
          p.is_oportunidad ? '<span class="props-badge" style="background:rgba(239,68,68,0.15); color:#ef4444;"><i class="fas fa-bolt"></i>Oportunidad</span>' : '',
          p.is_shared ? '<span class="props-badge" style="background:rgba(6,182,212,0.15); color:#06b6d4;"><i class="fas fa-share-nodes"></i>Compartido</span>' : '',
          p.is_vendida ? '<span class="props-badge" style="background:rgba(75,85,99,0.18); color:#9ca3af;"><i class="fas fa-check-circle"></i>Vendida</span>' : '',
          p.is_reservada ? '<span class="props-badge" style="background:rgba(234,179,8,0.18); color:#ca8a04;"><i class="fas fa-lock"></i>Reservada</span>' : ''
        ].filter(Boolean).join('');

        /* Botón de descarga ZIP: solo si la propiedad tiene fotos. */
        const zipBtn = _propZipMap[p.id]
          ? `<button class="btn-action" style="color:#38bdf8;" title="Descargar todas las fotos en un ZIP" data-prop-act="download-zip" data-prop-id="${esc(p.id)}"><i class="fas fa-file-zipper"></i></button>`
          : '';

        return `
        <tr>
          <td><input type="checkbox" class="prop-row-check props-check" data-prop-id="${esc(p.id)}" ${_propSelected.has(p.id) ? 'checked' : ''} /></td>
          <td>${codeBadge}</td>
          <td>
            <div class="props-prop">
              <img class="props-thumb" src="${esc(thumb)}" alt="${esc(p.title || '')}" loading="lazy" />
              <div class="props-prop-body">
                ${p.is_published && p.property_code
                  ? `<a class="props-title props-title--link" title="${esc(p.title || '')} — Ver ficha pública" href="fichas/${encodeURIComponent(p.property_code)}.html" target="_blank" rel="noopener">${esc(p.title || 'Sin título')}</a>`
                  : `<span class="props-title" title="${esc(p.title || '')}">${esc(p.title || 'Sin título')}</span>`}${mlBadge}${relaBadge}
                <span class="props-loc" title="${esc(loc)}"><i class="fas fa-location-dot"></i>${esc(loc || 'Sin ubicación')}</span>
              </div>
            </div>
          </td>
          <td class="props-num">${p.area_m2 ? p.area_m2 + ' m²' : '—'}</td>
          <td class="props-num">${p.rooms || '—'}</td>
          <td class="props-price">${formatPrice(p.price_usd, p.price_currency)}</td>
          <td>${propStatusBadge(p.status)}</td>
          <td><span class="props-owner${p.owner_id ? '' : ' is-empty'}" title="${esc(ownerMap[p.owner_id] || '')}">${esc(ownerMap[p.owner_id] || '—')}</span></td>
          <td><div class="props-state">${stateBadges}</div></td>
            <td data-col-actions>
            ${_propViewTrash ? `
            <div class="props-actions">
              ${zipBtn}
              <button class="btn-action" style="color:var(--success);" title="Restaurar propiedad" data-prop-act="restore" data-prop-id="${esc(p.id)}"><i class="fas fa-trash-arrow-up"></i></button>
              <button class="btn-action danger" title="Eliminar definitivamente (solo Super Admin; no se puede recuperar)" data-prop-act="destroy" data-prop-id="${esc(p.id)}"><i class="fas fa-ban"></i></button>
            </div>` : `
            <div class="props-actions props-actions--split">
              <div class="props-actions-row">
                ${mlButtons}
                ${relaButtons}
                ${lavozBtn}
                ${_propVideoMap[p.id] ? `<button class="btn-action" style="color:#FF0000;" title="Ver el tour en video (YouTube)" data-prop-video="${esc(p.id)}"><i class="fab fa-youtube"></i></button>` : ''}
                ${p.is_published ? `<button class="btn-action" style="color:#FFB800;" title="Campaña WhatsApp a leads que encajan" data-prop-act="campaign" data-prop-id="${esc(p.id)}" data-prop-code="${esc(p.property_code || '')}" data-prop-title="${esc(p.title || '')}"><i class="fas fa-bullhorn"></i></button>` : ''}
                <button class="btn-action" style="color:#8b5cf6;" title="Ver encuestas de visitas" data-prop-act="surveys" data-prop-id="${esc(p.id)}" data-prop-title="${esc(p.title || '')}"><i class="fas fa-clipboard-list"></i></button>
              </div>
              <div class="props-actions-row">
                ${p.is_published ? `<button class="btn-action" style="color:#25D366;" title="Compartir ficha por WhatsApp" data-wa-share="${esc(p.id)}" data-wa-code="${esc(p.property_code || '')}"><i class="fab fa-whatsapp"></i></button>` : ''}
                ${p.property_code ? `<button class="btn-action" style="color:#1fc8c3;" title="Cartel imprimible: pedí tu tasación (QR con atribución del código)" data-qr-tasacion="${esc(p.property_code)}"><i class="fas fa-sign-hanging"></i></button>` : ''}
                ${p.property_code ? `<button class="btn-action" style="color:#0a6ebd;" title="Cartel imprimible: ficha de la propiedad (QR con UTMs y contacto del agente)" data-qr-propiedad="${esc(p.property_code)}"><i class="fas fa-house-circle-check"></i></button>` : ''}
                <button class="btn-action" title="Duplicar propiedad" data-prop-act="duplicate" data-prop-id="${esc(p.id)}"><i class="fas fa-copy"></i></button>
                ${zipBtn}
                <button class="btn-action" title="Editar" data-prop-act="edit" data-prop-id="${esc(p.id)}"><i class="fas fa-pen"></i></button>
                <button class="btn-action danger" title="Eliminar (va a la papelera)" data-prop-act="delete" data-prop-id="${esc(p.id)}"><i class="fas fa-trash"></i></button>
              </div>
            </div>`}
          </td>
        </tr>`;
      }).join('');
} catch (err) {
      logError('Error loading properties:', err);
      tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; padding:40px; color:var(--danger);">Error al cargar propiedades</td></tr>';
    }

      bindPropertyToolbar();
      loadPropAgentFilter();
      syncPropSelectAll();
      updatePropBulkBar();

    // Pagination controls — se registran una sola vez (fix: antes se duplicaban en cada carga)
    if (!_propPaginationBound) {
      _propPaginationBound = true;
      on(pagePrev, 'click', () => { if (_propPage > 1) { _propPage--; loadProperties(); } });
      on(pageNext, 'click', () => { const totalPages = Math.ceil(_propTotalCount / _propPageSize); if (_propPage < totalPages) { _propPage++; loadProperties(); } });
      on(pageSize, 'change', () => { _propPageSize = parseInt(pageSize.value); _propPage = 1; loadProperties(); });
    }

  } // end loadProperties

  /* Copropietarios: agregar / quitar / bloquear titular */
  on($('#btnAddCoOwner'), 'click', () => {
    const sel = $('#propCoOwnerSelect');
    const ownerSel = $('#propOwnerSelect');
    const id = sel ? String(sel.value || '') : '';
    if (!id) { showToast('Elegí un copropietario para agregar.', 'warning'); return; }
    const titularId = ownerSel ? String(ownerSel.value || '') : '';
    if (titularId && id === titularId) { showToast('El titular ya es el dueño principal de esta propiedad.', 'warning'); return; }
    if (_propCoOwners.some(c => String(c.owner_id) === id)) { showToast('Ese propietario ya está agregado.', 'info'); return; }
    const opt = sel ? sel.options[sel.selectedIndex] : null;
    /* I1 (2026-12-19): la option ya viene deshabilitada (syncCoOwnerSelect),
       pero defensa en profundidad por si el estado cambió después de cargar
       la lista (un inactivo colado no debería poder agregarse). */
    if (opt && /\(inactivo\)\s*$/i.test(String(opt.textContent || ''))) {
      const nom = String(opt.textContent || '').replace(/\s*\(inactivo\)\s*$/i, '').trim();
      showToast('El propietario ' + (nom || 'seleccionado') + ' está INACTIVO: reactivarlo primero (CRM → Propietarios) para que pueda entrar al portal.', 'warning');
      return;
    }
    const full_name = opt ? String(opt.textContent || '').replace(/\s*\(inactivo\)\s*$/i, '').trim() : propCoOwnerName(id);
    _propCoOwners.push({ owner_id: id, full_name, status: (opt && /\(inactivo\)/i.test(opt.textContent || '')) ? 'inactivo' : 'activo', role: 'copropietario' });
    if (sel) sel.value = '';
    renderPropCoOwners();
  });
  on($('#propCoOwnersList'), 'click', (e) => {
    const btn = e.target.closest('[data-remove-coowner]');
    if (!btn) return;
    const id = String(btn.getAttribute('data-remove-coowner') || '');
    _propCoOwners = _propCoOwners.filter(c => String(c.owner_id) !== id);
    renderPropCoOwners();
  });
  on($('#propOwnerSelect'), 'change', () => {
    /* B2 (2026-12-19): si el nuevo titular ya era copropietario, su chip queda
       redundante (el titular es el dueño principal) → se quita para que el
       guardado no lo escriba como fila duplicada en property_co_owners. */
    const ownerSel = $('#propOwnerSelect');
    const titularId = ownerSel ? String(ownerSel.value || '') : '';
    if (titularId && _propCoOwners.some(c => String(c.owner_id) === titularId)) {
      _propCoOwners = _propCoOwners.filter(c => String(c.owner_id) !== titularId);
      renderPropCoOwners();
      showToast('El nuevo titular ya estaba en la lista de copropietarios: se quitó de ahí (el titular es el dueño principal).', 'info');
    }
    syncCoOwnerSelect();
  });

  /* Create button */
  on($('#btnNewProp'), 'click', () => {
    editingPropertyId = null;
    resetPropertyForm();
    loadAgentSelect($('#propAgentSelect'));
    resetPropCoOwners();
    openModal('propertyModal');
    openPropMapRefresh();
  });

  /* Topbar create button */
  on($('#topbarNewProp'), 'click', () => {
    editingPropertyId = null;
    resetPropertyForm();
    loadAgentSelect($('#propAgentSelect'));
    resetPropCoOwners();
    openModal('propertyModal');
    openPropMapRefresh();
  });

  function resetPropertyForm() {
    const form = $('#propertyForm');
    if (form) form.reset();
    const previews = $('#imagePreviewGrid');
    if (previews) previews.innerHTML = '';
    const codeInput = $('#propCode');
    if (codeInput) { codeInput.value = ''; codeInput.removeAttribute('readonly'); }
    const title = $('#propModalTitle');
    if (title) title.textContent = 'Nueva Propiedad';

    const docsSection = $('#propertyDocsSection');

    if (docsSection) docsSection.style.display = 'none';
    const notesSection = $('#propertyNotesSection');
    if (notesSection) notesSection.style.display = 'block';
    const notesList = $('#propertyNotesList');
    if (notesList) notesList.innerHTML = '<p style="color:var(--text-dim); font-size:12px; text-align:center; padding:16px;">Todavía no hay notas</p>';
    const noteInput = $('#propertyNoteInput');
    if (noteInput) noteInput.value = '';
    _pendingPropertyNotes = [];
    _newImageFiles = [];
    _propMapPendingCoords = null;
    clearPropLocation();
    resetPropMapView();
    const mapSearch = document.getElementById('propMapSearch');
    if (mapSearch) mapSearch.value = '';
    resetPropCoOwners();
  }

  /* Vista previa inmediata de las imágenes nuevas seleccionadas (antes de guardar) */
  let _newImageFiles = [];

  const PREVIEW_STAR_BASE = 'position:absolute; bottom:4px; right:4px; width:20px; height:20px; border-radius:50%; border:1px solid rgba(255,255,255,0.25); cursor:pointer; font-size:10px; display:flex; align-items:center; justify-content:center; color:#fff;';
  const PREVIEW_STAR_IDLE = 'rgba(0,0,0,0.55)';
  const PREVIEW_STAR_ACTIVE = 'rgba(250,204,21,0.92)';

  function refreshPreviewBadges() {
    const previews = $('#imagePreviewGrid');
    if (!previews) return;
    const items = previews.querySelectorAll('.image-preview-item');
    items.forEach((item, idx) => {
      let badge = item.querySelector('.preview-portada-badge');
      const star = item.querySelector('.preview-portada-btn');
      if (idx === 0) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'preview-portada-badge';
          badge.style.cssText = 'position:absolute; top:4px; left:4px; background:rgba(250,204,21,0.92); color:#1a1a1a; font-size:9px; font-weight:700; padding:1px 6px; border-radius:4px; pointer-events:none;';
          badge.textContent = 'PORTADA';
          item.appendChild(badge);
        }
        if (star) { star.style.background = PREVIEW_STAR_ACTIVE; star.style.color = '#1a1a1a'; }
      } else {
        if (badge) badge.remove();
        if (star) { star.style.background = PREVIEW_STAR_IDLE; star.style.color = '#fff'; }
      }
    });
  }

  function setPreviewAsPortada(item) {
    const previews = $('#imagePreviewGrid');
    if (!previews || !item || item.parentNode !== previews) return;
    if (previews.firstElementChild !== item) previews.insertBefore(item, previews.firstElementChild);
    refreshPreviewBadges();
  }

  function previewPortadaBtnHtml() {
    return '<button type="button" class="preview-portada-btn" title="Usar como foto de portada" style="' + PREVIEW_STAR_BASE + PREVIEW_STAR_IDLE + '"><i class="fas fa-star"></i></button>';
  }

  function initPreviewDnD() {
    const previews = $('#imagePreviewGrid');
    if (!previews || previews.dataset.dndBound) return;
    previews.dataset.dndBound = '1';
    let dragging = null;
    previews.addEventListener('dragstart', (e) => {
      const item = e.target.closest('.image-preview-item');
      if (!item) return;
      dragging = item;
      e.dataTransfer.effectAllowed = 'move';
      item.style.opacity = '0.4';
    });
    previews.addEventListener('dragend', () => {
      if (dragging) dragging.style.opacity = '';
      dragging = null;
      refreshPreviewBadges();
    });
    previews.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (!dragging) return;
      const target = e.target.closest('.image-preview-item');
      if (!target || target === dragging) return;
      const rect = target.getBoundingClientRect();
      const after = (e.clientX - rect.left) > rect.width / 2;
      target.parentNode.insertBefore(dragging, after ? target.nextSibling : target);
    });
    previews.addEventListener('drop', (e) => { e.preventDefault(); refreshPreviewBadges(); });
  }
  initPreviewDnD();

  on($('#propImageFilesInput'), 'change', (e) => {
    const previews = $('#imagePreviewGrid');
    if (!previews) return;

    previews.querySelectorAll('.image-preview-item[data-new-file]').forEach(el => el.remove());
    _newImageFiles = [];

    const files = Array.from(e.target.files || []).filter(f => f.type.startsWith('image/'));
    files.forEach(file => {
      const objectUrl = URL.createObjectURL(file);
      _newImageFiles.push({ url: objectUrl, file });
      const item = document.createElement('div');
      item.className = 'image-preview-item';
      item.dataset.newFile = 'true';
      item.dataset.objUrl = objectUrl;
      item.draggable = true;
      item.style.cssText = 'position:relative; width:80px; height:80px; border-radius:8px; overflow:hidden; border:1px solid var(--accent); cursor:grab;';
      item.innerHTML = `
        <img src="${objectUrl}" alt="" style="width:100%; height:100%; object-fit:cover;" />
        <span style="position:absolute; bottom:0; left:0; right:0; background:rgba(31,200,195,0.85); color:#04121a; font-size:8px; font-weight:700; text-align:center; padding:1px 0; text-transform:uppercase; letter-spacing:0.5px;">Nueva</span>
        ${previewPortadaBtnHtml()}
        <button type="button" class="preview-remove" title="Quitar" style="position:absolute; top:4px; right:4px; width:20px; height:20px; border-radius:50%; background:rgba(0,0,0,0.7); color:#fff; border:none; cursor:pointer; font-size:10px; display:flex; align-items:center; justify-content:center;"><i class="fas fa-times"></i></button>
      `;
      previews.appendChild(item);
    });
    refreshPreviewBadges();
  });

  /* Toggle USD/ARS del campo precio (el label vive en cada field, se alterna display + required) */
  function togglePriceFields() {
    const currency = $('#priceCurrencySelect')?.value || 'USD';
    const usdField = document.getElementById('priceUsdField');
    const arsField = document.getElementById('priceArsField');
    if (!usdField || !arsField) return;
    const isArs = currency === 'ARS';
    usdField.style.display = isArs ? 'none' : '';
    arsField.style.display = isArs ? '' : 'none';
    const usdInput = usdField.querySelector('input');
    const arsInput = arsField.querySelector('input');
    if (usdInput) { usdInput.required = !isArs; usdInput.disabled = isArs; }
    if (arsInput) { arsInput.required = isArs; arsInput.disabled = !isArs; }
  }
  const currencySelBind = document.getElementById('priceCurrencySelect');
  if (currencySelBind) {
    currencySelBind.addEventListener('change', togglePriceFields);
    togglePriceFields();
  }

  /* ------------------------------------------------
     Validación de precio en vivo: rojo solo si valor inválido (≤0 o no numérico).
     No pinta en foco ni en vacío — solo tras blur con dato inválido.
     ------------------------------------------------ */
  function validatePriceField(input) {
    if (!input) return true;
    const val = input.value.trim();
    const field = input.closest('.form-field');
    const isArs = input.name === 'price_ars';
    const currency = document.getElementById('priceCurrencySelect')?.value || 'USD';
    const shouldValidate = (currency === 'ARS' && isArs) || (currency === 'USD' && !isArs);
    if (!shouldValidate) {
      clearFieldError(input);
      return true;
    }
    if (val === '') {
      clearFieldError(input);
      return true; // vacío no es error (required lo maneja el submit)
    }
    const num = parseFloat(val.replace(/[.,]/g, ''));
    if (isNaN(num) || num <= 0) {
      showFieldError(input, 'El precio debe ser un número mayor a 0');
      return false;
    }
    clearFieldError(input);
    return true;
  }

  function showFieldError(input, msg) {
    const field = input.closest('.form-field');
    if (!field) return;
    input.classList.add('has-error');
    let errEl = field.querySelector('.field-error');
    if (!errEl) {
      errEl = document.createElement('span');
      errEl.className = 'field-error';
      field.appendChild(errEl);
    }
    errEl.textContent = msg;
  }

  function clearFieldError(input) {
    const field = input.closest('.form-field');
    if (!field) return;
    input.classList.remove('has-error');
    const errEl = field.querySelector('.field-error');
    if (errEl) errEl.remove();
  }

  // Bind validación en blur para ambos inputs de precio
  const usdInput = document.querySelector('#priceUsdField input[name="price_usd"]');
  const arsInput = document.querySelector('#priceArsField input[name="price_ars"]');
  [usdInput, arsInput].forEach(inp => {
    if (inp) {
      inp.addEventListener('blur', () => validatePriceField(inp));
      inp.addEventListener('input', () => {
        // Limpiar error mientras escribe si ya era inválido
        if (inp.classList.contains('has-error')) validatePriceField(inp);
      });
    }
  });

  // Re-validar al cambiar moneda
  if (currencySelBind) {
    currencySelBind.addEventListener('change', () => {
      [usdInput, arsInput].forEach(inp => inp && validatePriceField(inp));
    });
  }

  /* ------------------------------------------------
     Mapa de ubicación exacta (Leaflet) del form de propiedades
     ------------------------------------------------ */
  const PROP_MAP_HOME = { lat: -34.6037, lng: -58.3816, zoom: 12 };
  const PROP_MAP_MARKER_HTML = '<svg width="28" height="28" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" fill="#1FC8C3"/><circle cx="12" cy="9" r="2.6" fill="#020305"/></svg>';
  let _propMap = null;
  let _propMapIcon = null;
  let _propMapMarker = null;
  let _propLat = null;
  let _propLng = null;
  let _propMapPendingCoords = null;

  /* PERF 2026-10-23: Leaflet ya no se carga en el <head> de admin.html —
     se carga on-demand la primera vez que se abre el mapa. Ahorra 155KB
     en el boot inicial. Cache de la promise para no cargarlo dos veces. */
  let _leafletLoadPromise = null;
  function loadLeafletOnDemand() {
    if (window.L) return Promise.resolve();
    if (_leafletLoadPromise) return _leafletLoadPromise;
    _leafletLoadPromise = new Promise((resolve) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = '/assets/vendor/leaflet/leaflet.min.css';
      document.head.appendChild(css);
      const js = document.createElement('script');
      js.src = '/assets/vendor/leaflet/leaflet.min.js';
      js.onload = () => resolve();
      js.onerror = () => { _leafletLoadPromise = null; resolve(); };
      document.head.appendChild(js);
    });
    return _leafletLoadPromise;
  }

  async function ensurePropMap() {
    if (_propMap) return _propMap;
    if (!window.L) {
      await loadLeafletOnDemand();
      if (!window.L) { logWarn('Leaflet no cargó — mapa de ubicación deshabilitado'); return null; }
    }
    const mapEl = document.getElementById('propMap');
    if (!mapEl) return null;
    _propMap = window.L.map(mapEl, { scrollWheelZoom: false, zoomControl: true }).setView([PROP_MAP_HOME.lat, PROP_MAP_HOME.lng], PROP_MAP_HOME.zoom);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      subdomains: ['a', 'b', 'c'],
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(_propMap);
    _propMapIcon = window.L.divIcon({ className: 'pf-map-pin', html: PROP_MAP_MARKER_HTML, iconSize: [28, 28], iconAnchor: [14, 28] });
    _propMap.on('click', (e) => setPropLocation(e.latlng.lat, e.latlng.lng));
    return _propMap;
  }

  function setPropLocation(lat, lng) {
    if (!_propMap || !_propMapIcon) return;
    _propLat = lat;
    _propLng = lng;
    if (_propMapMarker) _propMapMarker.setLatLng([lat, lng]);
    else _propMapMarker = window.L.marker([lat, lng], { icon: _propMapIcon }).addTo(_propMap);
    _propMap.panTo([lat, lng]);
    const coordsEl = document.getElementById('propMapCoords');
    if (coordsEl) coordsEl.textContent = lat.toFixed(6) + ', ' + lng.toFixed(6);
    const clearBtn = document.getElementById('propMapClear');
    if (clearBtn) clearBtn.style.display = '';
  }

  function clearPropLocation() {
    _propLat = null;
    _propLng = null;
    if (_propMap && _propMapMarker) { _propMap.removeLayer(_propMapMarker); _propMapMarker = null; }
    const coordsEl = document.getElementById('propMapCoords');
    if (coordsEl) coordsEl.textContent = 'Sin ubicación marcada — hacé clic en el mapa o buscá una dirección';
    const clearBtn = document.getElementById('propMapClear');
    if (clearBtn) clearBtn.style.display = 'none';
  }

  function resetPropMapView() {
    if (_propMap) _propMap.setView([PROP_MAP_HOME.lat, PROP_MAP_HOME.lng], PROP_MAP_HOME.zoom);
  }

  function openPropMapRefresh() {
    // Leaflet mide 0px dentro de un modal cerrado: al abrir hay que invalidar el tamaño
    // PERF: ensurePropMap ahora es async (carga Leaflet on-demand)
    setTimeout(async () => {
      const map = await ensurePropMap();
      if (!map) return;
      map.invalidateSize();
      if (_propMapPendingCoords) {
        setPropLocation(_propMapPendingCoords.lat, _propMapPendingCoords.lng);
        map.setZoom(16);
        _propMapPendingCoords = null;
      }
    }, 80);
  }

  async function propMapGeocode() {
    /* PERF: Leaflet se carga on-demand — no fallar si aún no cargó */
    if (!window.L) {
      await loadLeafletOnDemand();
      if (!window.L) { showToast('Mapa no disponible (Leaflet no cargó)', 'error'); return; }
    }
    const input = document.getElementById('propMapSearch');
    const query = input ? input.value.trim() : '';
    if (!query) { showToast('Escribí una dirección o zona para buscar', 'warning'); return; }
    const btn = document.getElementById('propMapSearchBtn');
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Buscando...'; }
    try {
      const res = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ar&q=' + encodeURIComponent(query), { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('Nominatim HTTP ' + res.status);
      const hits = await res.json();
      if (!hits || !hits.length) { showToast('No se encontró esa dirección', 'warning'); return; }
      await ensurePropMap();
      setPropLocation(parseFloat(hits[0].lat), parseFloat(hits[0].lon));
      if (_propMap) _propMap.setZoom(16);
    } catch (err) {
      logError('Geocoding error:', err);
      showToast('Error al buscar la dirección', 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-magnifying-glass"></i> Buscar'; }
    }
  }

  const propMapSearchBtnEl = document.getElementById('propMapSearchBtn');
  if (propMapSearchBtnEl) on(propMapSearchBtnEl, 'click', propMapGeocode);
  const propMapSearchEl = document.getElementById('propMapSearch');
  if (propMapSearchEl) propMapSearchEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); propMapGeocode(); } });
  const propMapClearEl = document.getElementById('propMapClear');
  if (propMapClearEl) propMapClearEl.addEventListener('click', clearPropLocation);

  /* Preview grande al pasar el puntero sobre una miniatura de la galería */
  (function initImgHoverPreview() {
    const grid = document.getElementById('imagePreviewGrid');
    if (!grid) return;
    let hoverEl = null;
    let hoverImg = null;
    let captionEl = null;

    function build() {
      hoverEl = document.createElement('div');
      hoverEl.className = 'img-hover-preview';
      hoverImg = document.createElement('img');
      hoverImg.alt = '';
      captionEl = document.createElement('div');
      captionEl.className = 'img-hover-caption';
      hoverEl.appendChild(hoverImg);
      hoverEl.appendChild(captionEl);
      document.body.appendChild(hoverEl);
    }

    function place(e) {
      if (!hoverEl) return;
      const margin = 14;
      let x = e.clientX + 18;
      let y = e.clientY + 18;
      if (x + hoverEl.offsetWidth + margin > window.innerWidth) x = Math.max(margin, e.clientX - hoverEl.offsetWidth - 18);
      if (y + hoverEl.offsetHeight + margin > window.innerHeight) y = Math.max(margin, window.innerHeight - hoverEl.offsetHeight - margin);
      hoverEl.style.left = x + 'px';
      hoverEl.style.top = y + 'px';
    }

    function hide() { if (hoverEl) hoverEl.classList.remove('is-visible'); }

    grid.addEventListener('mouseover', (e) => {
      const item = e.target.closest('.image-preview-item');
      if (!item) return;
      const thumb = item.querySelector('img');
      if (!thumb) return;
      const src = thumb.getAttribute('src');
      if (!src) return;
      if (!hoverEl) build();
      // Cloudinary: pedir versión grande; los archivos nuevos usan su objectURL tal cual
      const big = src.includes('res.cloudinary.com') && src.includes('/upload/')
        ? src.replace('/upload/', '/upload/w_840,h_600,c_fit,q_auto/')
        : src;
      if (hoverImg.getAttribute('src') !== big) hoverImg.setAttribute('src', big);
      const items = Array.from(grid.querySelectorAll('.image-preview-item'));
      const idx = items.indexOf(item);
      captionEl.textContent = 'Foto ' + (idx + 1) + ' de ' + items.length + (idx === 0 ? ' · Portada' : '');
      hoverEl.classList.add('is-visible');
      place(e);
    });

    grid.addEventListener('mousemove', (e) => {
      if (!hoverEl || !hoverEl.classList.contains('is-visible')) return;
      const modal = document.getElementById('propertyModal');
      if (!modal || !modal.classList.contains('is-open')) { hide(); return; }
      place(e);
    });
    grid.addEventListener('mouseleave', hide);
  })();

  /* Save property */
  on($('#propertyForm'), 'submit', async (e) => {
    e.preventDefault();
    if (_submittingProperty) return;
    _submittingProperty = true;
    const btn = $('#propertySaveBtn');
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Guardando...'; }

    try {
      const formData = new FormData(e.target);

      /* Superficie cubierta > terreno es válido en edificios de más de una
         planta (ej. HS-P0002: galpón + departamento). Antes esto bloqueaba el
         guardado con Zod y impedía editar propiedades existentes correctas;
         ahora se advierte y se deja guardar si confirman. */
      const cubiertaIn = parseFloat(formData.get('surface_covered')) || 0;
      const terrenoIn = parseFloat(formData.get('surface_total')) || 0;
      if (terrenoIn > 0 && cubiertaIn > 0 && cubiertaIn > terrenoIn) {
        const continuar = await showConfirmDialog({
          title: 'Superficie cubierta mayor al terreno',
          message: `La superficie cubierta (${cubiertaIn} m²) supera la del terreno (${terrenoIn} m²). ¿Es un edificio de más de una planta?`,
          icon: 'fas fa-ruler-combined',
          confirmText: 'Guardar igualmente',
        });
        if (!continuar) return;
      }

      // Zod validation
      const validated = validateForm(PropertySchema, formData);
      /* price_ars NO es una columna de properties: es el campo del form para el
         precio en pesos. El valor viaja en price_usd con price_currency='ARS'
         (price/currency son el espejo que dispara el trigger de precios). */
      const { price_currency, price_ars: _priceArsDropped, ...rest } = validated;
      
      let priceUsd;
      if (price_currency === 'ARS' && validated.price_ars > 0) {
        priceUsd = validated.price_ars;
      } else {
        priceUsd = validated.price_usd;
      }
      
      if (!priceUsd || priceUsd <= 0) {
        throw new Error('El precio de la propiedad debe ser mayor a 0');
      }
      
      const data = {
        ...rest,
        price_usd: priceUsd,
        price_currency,
        area_m2: validated.surface_covered,
        owner_id: validated.owner_id || null,
      };
      if (!data.property_code) delete data.property_code;
      if (editingPropertyId) delete data.property_code;

      /* Campos que el usuario puede vaciar. validateForm descarta los valores
         vacios, asi que sin esto el UPDATE no los tocaba y el dato viejo
         sobrevivia: no habia forma de limpiar la descripcion ni la direccion.
         Se mandan como null explicito (todas son columnas nullable). */
      if (editingPropertyId) {
        PROP_CLEARABLE_FIELDS.forEach((f) => {
          const raw = formData.get(f);
          if (raw === null || raw === '') data[f] = null;
        });
      }

      if (validated.is_vendida || validated.is_reservada) {
        data.is_published = false;
      }

      // null explícito: al editar, limpia coordenadas si el usuario quitó el pin
      data.latitude = _propLat;
      data.longitude = _propLng;

      const previewItems = Array.from(document.querySelectorAll('#imagePreviewGrid .image-preview-item'));
      const orderedExistingUrls = [];
      const orderedNewFiles = [];
      previewItems.forEach(item => {
        if (item.dataset.newFile) {
          const entry = _newImageFiles.find(x => x.url === item.dataset.objUrl);
          if (entry) orderedNewFiles.push(entry.file);
        } else {
          const hidden = item.querySelector('input[name="existing_image_urls"]');
          if (hidden && hidden.value) orderedExistingUrls.push(hidden.value);
        }
      });
      const uploadPromises = orderedNewFiles.map(f => uploadToCloudinary(f));
      const newUrls = await Promise.all(uploadPromises);
      data.image_urls = [...orderedExistingUrls, ...newUrls];

      let savedPropertyId = editingPropertyId || null;
      if (editingPropertyId) {
        await mutate('properties', async () => {
          const { error } = await window.supabaseClient
            .from('properties')
            .update(data)
            .eq('id', editingPropertyId);
          if (error) throw error;
        });
        savedPropertyId = editingPropertyId;

      } else {
        /* created_by solo en el ALTA: mandarlo en el UPDATE pisaba la autoria
           original de la ficha (y no lo lee nadie, pero ensuciaba el dato). */
        const insertData = { ...data, created_by: currentUser?.id || null };
        const newPropId = await mutate('properties', async () => {
          const { data: inserted, error } = await window.supabaseClient
            .from('properties')
            .insert([insertData])
            .select('id');
          if (error) throw error;
          return inserted?.[0]?.id || null;
        });
        savedPropertyId = newPropId;

        /* P6: guard igual que en editProperty (la función vive en admin-propietarios.js). */
        if (_pendingPropertyNotes.length && newPropId && typeof window.flushPendingPropertyNotes === 'function') await window.flushPendingPropertyNotes(newPropId);
      }

      let coOwnerWarn = false;
      let coOwnerLoadWarn = false;
      if (savedPropertyId) {
        const coRes = await savePropCoOwners(savedPropertyId);
        coOwnerWarn = !coRes.ok;
        coOwnerLoadWarn = !!coRes.loadFailed;
      }
      if (coOwnerLoadWarn) {
        /* M1: la carga al abrir falló → NO se tocaron los copropietarios existentes
           (mejor no tocar que borrar por un diff contra un estado desconocido). */
        showToast('Propiedad guardada, pero los copropietarios NO se tocaron: no se pudieron leer al abrir la ficha. Recargá (F5) y volvé a guardar; si persiste, verificá que la migración esté aplicada.', 'warning');
      } else if (coOwnerWarn) {
        showToast('Propiedad guardada, pero no se pudieron guardar los copropietarios (verificá que la migración esté aplicada).', 'warning');
      } else {
        showToast(editingPropertyId ? 'Propiedad actualizada correctamente' : 'Propiedad creada correctamente', 'success');
      }

      closeModal('propertyModal');
      loadProperties();
      updateSidebarBadges();
    } catch (err) {
      logError('Error saving property:', err);
      showToast('Error al guardar: ' + err.message, 'error');
    } finally {
      _submittingProperty = false;
      if (btn) { btn.disabled = false; btn.innerHTML = 'Guardar Inmueble'; }
    }
  });


    /* Edit property */
  window.adminApp = window.adminApp || {};
  window.adminApp.editProperty = async function (id) {
    try {
      const { data, error } = await window.supabaseClient
        .from('properties')
        .select('*')
        .eq('id', id)
        .single();
      if (error) throw error;

        editingPropertyId = id;
      const form = $('#propertyForm');
      if (form) {
        form.reset();
        const codeInput = $('#propCode');
        if (codeInput) codeInput.value = data.property_code || '';
        form.elements.title.value = data.title || '';
        form.elements.description.value = data.description || '';
        form.elements.price_currency.value = data.price_currency || 'USD';
        if (data.price_currency === 'ARS') {
          form.elements.price_usd.value = '';
          form.elements.price_ars.value = data.price_usd || '';
        } else {
          form.elements.price_usd.value = data.price_usd || '';
          form.elements.price_ars.value = '';
        }
        form.elements.property_type.value = data.property_type || '';
        form.elements.status.value = data.status || 'venta';
        form.elements.zone.value = data.zone || '';
        form.elements.locality.value = data.locality || '';
        form.elements.address.value = data.address || '';
        form.elements.bedrooms.value = data.bedrooms || '';
        form.elements.bathrooms.value = data.bathrooms || '';
        form.elements.surface_covered.value = data.surface_covered || data.area_m2 || '';
        form.elements.surface_total.value = data.surface_total || '';
        form.elements.garage_spaces.value = data.garage_spaces || '';
        form.elements.rooms.value = data.rooms || '';
        form.elements.is_published.checked = data.is_published || false;
        form.elements.featured.checked = data.featured || false;
        form.elements.is_retasada.checked = data.is_retasada || false;
        form.elements.is_oportunidad.checked = data.is_oportunidad || false;
        form.elements.is_shared.checked = data.is_shared || false;
        form.elements.is_vendida.checked = data.is_vendida || false;
        form.elements.is_reservada.checked = data.is_reservada || false;
        form.elements.video_url.value = data.video_url || '';
        form.elements.facebook_url.value = data.facebook_url || '';
        form.elements.tiktok_url.value = data.tiktok_url || '';
        if (form.elements.year_built) form.elements.year_built.value = data.year_built || '';
        if (form.elements.inscription_number) form.elements.inscription_number.value = data.inscription_number || '';
        if (form.elements.maintenance_fee) form.elements.maintenance_fee.value = data.maintenance_fee || '';
        if (form.elements.pets_allowed) form.elements.pets_allowed.checked = data.pets_allowed || false;
        if (form.elements.furnished) form.elements.furnished.checked = data.furnished || false;
        if (form.elements.full_bathrooms) form.elements.full_bathrooms.value = data.full_bathrooms ?? '';
        if (form.elements.has_storage) form.elements.has_storage.checked = data.has_storage || false;

        const ownerSel = $('#propOwnerSelect');
        if (ownerSel) ownerSel.value = data.owner_id || '';
        await loadPropCoOwners(id);

        const agentSel = $('#propAgentSelect');
        if (agentSel) {
          await loadAgentSelect(agentSel, data.agent_id);
        }

        // Trigger currency field toggle
        const currencySelect = document.getElementById('priceCurrencySelect');
        if (currencySelect) {
          currencySelect.dispatchEvent(new Event('change'));
        }

        const previews = $('#imagePreviewGrid');
        if (previews) {
          previews.innerHTML = data.image_urls?.length
            ? data.image_urls.map(url => `
              <div class="image-preview-item" draggable="true" style="position:relative; width:80px; height:80px; border-radius:8px; overflow:hidden; border:1px solid var(--border-subtle); cursor:grab;">
              <img src="${esc(url)}" alt="" style="width:100%; height:100%; object-fit:cover;" />
              <input type="hidden" name="existing_image_urls" value="${esc(url)}" />
              ${previewPortadaBtnHtml()}
              <button type="button" class="preview-remove" style="position:absolute; top:4px; right:4px; width:20px; height:20px; border-radius:50%; background:rgba(0,0,0,0.7); color:#fff; border:none; cursor:pointer; font-size:10px; display:flex; align-items:center; justify-content:center;"><i class="fas fa-times"></i></button>
            </div>
          `).join('')
            : '';
          refreshPreviewBadges();
        }
      }

      const title = $('#propModalTitle');
      if (title) title.textContent = 'Editar Propiedad';

      const docsSection = $('#propertyDocsSection');

      if (docsSection) docsSection.style.display = 'block';

      /* P6 (2026-12-19): las secciones de documentos/notas viven en
         admin-propietarios.js (razón histórica) y se resuelven por window.*
         (defineProperty). Guard defensivo: si ESE módulo no cargara, el modal
         de propiedad degrada (esconde las secciones) en vez de reventar con
         ReferenceError — el resto del modal sigue funcionando. */
      if (typeof window.loadPropertyDocs === 'function') loadPropertyDocs(editingPropertyId);
      else { const ds = $('#propertyDocsSection'); if (ds) ds.style.display = 'none'; }
      _pendingPropertyNotes = [];
      if (typeof window.loadPropertyNotes === 'function') loadPropertyNotes(editingPropertyId);
      else { const ns = $('#propertyNotesSection'); if (ns) ns.style.display = 'none'; }
      clearPropLocation();
      _propMapPendingCoords = (data.latitude != null && data.longitude != null)
        ? { lat: Number(data.latitude), lng: Number(data.longitude) }
        : null;
      if (_propMapPendingCoords) { _propLat = _propMapPendingCoords.lat; _propLng = _propMapPendingCoords.lng; }
      openModal('propertyModal');
      openPropMapRefresh();
    } catch (err) {
      /* P3 (2026-12-19): el error también se loguea — un toast solo no deja
         rastro en producción (auditoría del módulo Propiedades). */
      logError('Error loading property:', err);
      showToast('Error al cargar propiedad: ' + (err && err.message ? err.message : 'error desconocido'), 'error');
    }
  };

  /* Delete property → soft-delete (va a la papelera, recuperable) */
  window.adminApp.deleteProperty = async function (id) {
    /* Dialogo del panel: el confirm nativo rompe la identidad visual y
       queda atado al hilo del navegador. */
    const ok = await showConfirmDialog({
      title: 'Mover a la papelera',
      message: '¿Enviar esta propiedad a la papelera?\nSe puede restaurar después desde la vista Papelera.',
      icon: 'fas fa-trash-can',
      confirmText: 'Mover a la papelera',
      danger: true,
    });
    if (!ok) return;
    try {
      const { error } = await window.supabaseClient
        .from('properties')
        .update({ deleted_at: new Date().toISOString(), is_published: false })
        .eq('id', id)
        .is('deleted_at', null);
      if (error) throw error;
      showToast('Propiedad movida a la papelera', 'success');
      _propSelected.delete(id);
      loadProperties();
      updateSidebarBadges();
    } catch (err) {
      logError('Error moving property to trash:', err); /* P3 */
      showToast('Error al eliminar: ' + err.message, 'error');
    }
  };

  window.adminApp.restoreProperty = async function (id) {
    try {
      const { error } = await window.supabaseClient
        .from('properties')
        .update({ deleted_at: null })
        .eq('id', id)
        .not('deleted_at', 'is', null);
      if (error) throw error;
      showToast('Propiedad restaurada como borrador', 'success');
      loadProperties();
      updateSidebarBadges();
    } catch (err) {
      logError('Error restoring property:', err); /* P3 */
      showToast('Error al restaurar: ' + err.message, 'error');
    }
  };

  window.adminApp.destroyProperty = async function (id) {
    if (currentProfile?.role !== 'super_admin') {
      showToast('Solo un Super Admin puede eliminar definitivamente', 'error');
      return;
    }
    /* Doble confirmacion (siempre con el dialogo del panel). */
    const ok1 = await showConfirmDialog({
      title: 'Eliminación definitiva',
      /* P1 (2026-12-19): la FK tasaciones→properties ahora es SET NULL
         (migración 20261219000002) — el borrado ya NO falla con tasaciones
         vinculadas: estas (y los leads) sobreviven "sin vincular". El mensaje
         lo dice explícitamente para que el super_admin sepa qué pasa. */
      message: '⚠️ ELIMINACIÓN DEFINITIVA\n\nSe borra la propiedad, sus documentos y sus registros vinculados (notas, fotos, historial de precios, visitas, avisos de portales), y NO se puede recuperar.\n\nLas tasaciones y los leads vinculados SOBREVIVEN (quedan "sin vincular").\n\n¿Confirmás?',
      icon: 'fas fa-triangle-exclamation',
      confirmText: 'Eliminar definitivamente',
      danger: true,
    });
    if (!ok1) return;
    const ok2 = await showConfirmDialog({
      title: 'Última confirmación',
      message: 'Última confirmación: ¿eliminar permanentemente esta propiedad?',
      icon: 'fas fa-triangle-exclamation',
      confirmText: 'Sí, eliminar',
      danger: true,
    });
    if (!ok2) return;
    try {
      /* P5 (2026-12-19, limitación conocida): se limpian los documentos del
         bucket property-documents, pero las FOTOS subidas a Cloudinary quedan
         huérfanas (el borrado vía API de Cloudinary exige firma con el
         api_secret → requeriría una Edge Function dedicated; decisión de la
         auditoría: no justifica el alcance por ahora). El texto del botón ya
         no promete "borra fotos". */
      const { data: propDocs } = await window.supabaseClient
        .from('property_documents')
        .select('storage_path')
        .eq('property_id', id);
      if (propDocs?.length) {
        await window.supabaseClient.storage.from('property-documents').remove(propDocs.map(d => d.storage_path));
      }
      const { error } = await window.supabaseClient.from('properties').delete().eq('id', id);
      if (error) throw error;
      showToast('Propiedad eliminada definitivamente', 'success');
      loadProperties();
      updateSidebarBadges();
    } catch (err) {
      logError('Error destroying property:', err); /* P3 */
      showToast('Error al eliminar definitivamente: ' + err.message, 'error');
    }
  };

  window.adminApp.duplicateProperty = async function (id) {
    try {
      const { data, error } = await window.supabaseClient
        .from('properties')
        .select('*')
        .eq('id', id)
        .is('deleted_at', null)
        .single();
      if (error || !data) throw error || new Error('No se encontró la propiedad');

      editingPropertyId = null;
      resetPropertyForm();
      const form = $('#propertyForm');
      if (form) {
        form.elements.title.value = 'Copia de ' + (data.title || '');
        form.elements.description.value = data.description || '';
        form.elements.price_currency.value = data.price_currency || 'USD';
        if (data.price_currency === 'ARS') {
          form.elements.price_usd.value = '';
          form.elements.price_ars.value = data.price_usd || '';
        } else {
          form.elements.price_usd.value = data.price_usd || '';
          form.elements.price_ars.value = '';
        }
        form.elements.property_type.value = data.property_type || '';
        form.elements.status.value = data.status || 'venta';
        form.elements.zone.value = data.zone || '';
        form.elements.locality.value = data.locality || '';
        form.elements.address.value = data.address || '';
        form.elements.bedrooms.value = data.bedrooms || '';
        form.elements.bathrooms.value = data.bathrooms || '';
        form.elements.surface_covered.value = data.surface_covered || data.area_m2 || '';
        form.elements.surface_total.value = data.surface_total || '';
        form.elements.garage_spaces.value = data.garage_spaces || '';
        form.elements.rooms.value = data.rooms || '';
        form.elements.is_published.checked = false;
        form.elements.featured.checked = false;
        form.elements.is_retasada.checked = data.is_retasada || false;
        form.elements.is_oportunidad.checked = data.is_oportunidad || false;
        form.elements.is_shared.checked = data.is_shared || false;
        form.elements.is_vendida.checked = false;
        form.elements.is_reservada.checked = false;
        form.elements.video_url.value = data.video_url || '';
        form.elements.facebook_url.value = data.facebook_url || '';
        form.elements.tiktok_url.value = data.tiktok_url || '';
        if (form.elements.year_built) form.elements.year_built.value = data.year_built || '';
        if (form.elements.inscription_number) form.elements.inscription_number.value = data.inscription_number || '';
        if (form.elements.maintenance_fee) form.elements.maintenance_fee.value = data.maintenance_fee || '';
        if (form.elements.pets_allowed) form.elements.pets_allowed.checked = data.pets_allowed || false;
        if (form.elements.furnished) form.elements.furnished.checked = data.furnished || false;
        if (form.elements.full_bathrooms) form.elements.full_bathrooms.value = data.full_bathrooms ?? '';
        if (form.elements.has_storage) form.elements.has_storage.checked = data.has_storage || false;

        const ownerSel = $('#propOwnerSelect');
        if (ownerSel) ownerSel.value = data.owner_id || '';
        /* D1 (2026-12-19): los copropietarios SE ARRASTRAN al duplicar — la nueva
           ficha representa la misma propiedad física con los mismos dueños. Se
           cargan los de la propiedad ORIGINAL (el filtro B2 usa el titular ya
           seteado arriba). */
        await loadPropCoOwners(id);
        const agentSel = $('#propAgentSelect');
        if (agentSel) await loadAgentSelect(agentSel, data.agent_id);
        const previews = $('#imagePreviewGrid');
        if (previews) {
          previews.innerHTML = (data.image_urls || []).map(url => `
            <div class="image-preview-item" draggable="true" style="position:relative; width:80px; height:80px; border-radius:8px; overflow:hidden; border:1px solid var(--border-subtle); cursor:grab;">
              <img src="${esc(url)}" alt="" style="width:100%; height:100%; object-fit:cover;" />
              <input type="hidden" name="existing_image_urls" value="${esc(url)}" />
              ${previewPortadaBtnHtml()}
              <button type="button" class="preview-remove" title="Quitar" style="position:absolute; top:4px; right:4px; width:20px; height:20px; border-radius:50%; background:rgba(0,0,0,0.7); color:#fff; border:none; cursor:pointer; font-size:10px; display:flex; align-items:center; justify-content:center;"><i class="fas fa-times"></i></button>
            </div>
          `).join('');
          refreshPreviewBadges();
        }
        const currencySelect = $('#priceCurrencySelect');
        if (currencySelect) currencySelect.dispatchEvent(new Event('change'));
      }
      const title = $('#propModalTitle');
      if (title) title.textContent = 'Duplicar propiedad (nueva ficha, sin publicar)';
      const notesSection = $('#propertyNotesSection');
      if (notesSection) notesSection.style.display = 'block';
      clearPropLocation();
      _propMapPendingCoords = (data.latitude != null && data.longitude != null)
        ? { lat: Number(data.latitude), lng: Number(data.longitude) }
        : null;
      if (_propMapPendingCoords) { _propLat = _propMapPendingCoords.lat; _propLng = _propMapPendingCoords.lng; }
      openModal('propertyModal');
      openPropMapRefresh();
      showToast('Completá y guardá — se crea como borrador con código nuevo', 'info');
    } catch (err) {
      logError('Error duplicating property:', err); /* P3 */
      showToast('Error al duplicar: ' + err.message, 'error');
    }
  };

  function updatePropBulkBar() {
    const bar = $('#propBulkBar');
    if (!bar) return;
    const n = _propSelected.size;
    if (n === 0 || _propViewTrash) { bar.classList.remove('is-visible'); return; }
    bar.classList.add('is-visible');
    const lbl = $('#propBulkCount');
    if (lbl) lbl.textContent = n + ' seleccionada' + (n !== 1 ? 's' : '');
    const mlBtn = $('#propBulkPublishMl');
    if (mlBtn) mlBtn.style.display = ml_connected ? '' : 'none';
  }

  function resetPropSelection() {
    _propSelected.clear();
    const selectAll = $('#propSelectAll');
    if (selectAll) { selectAll.checked = false; selectAll.indeterminate = false; }
    updatePropBulkBar();
  }

  /* Toast del bulk con el conteo REAL de filas afectadas.
     La RLS filtra en silencio (un update devuelve 0 filas y ningun error):
     con el conteo de ids el panel decia "3 publicadas" sin publicar nada. */
  function showBulkResult(accion, updated, total, omitidas) {
    const ok = Array.isArray(updated) ? updated.length : 0;
    const omit = omitidas || 0;
    const sinCambio = Math.max(0, total - ok - omit);
    if (!ok) {
      showToast(`No se actualizó ninguna propiedad (0 de ${total + omit}). Revisá permisos o filtros.`, 'error');
      return;
    }
    const extras = [];
    if (omit) extras.push(`${omit} vendidas/reservadas`);
    if (sinCambio) extras.push(`${sinCambio} sin cambios`);
    const detalle = extras.length ? ' · ' + extras.join(' · ') : '';
    showToast(`${ok} ${accion}${detalle}`, extras.length ? 'warning' : 'success');
  }

  async function propBulkAction(action) {
    const ids = [..._propSelected];
    if (!ids.length) return;
    /* P4 (2026-12-19): la barra bulk ya se oculta en la papelera
       (updatePropBulkBar), pero esto evita que UNA acción bulk llegue a
       propiedades en trash por cualquier otro camino (defensa en profundidad). */
    if (_propViewTrash) {
      showToast('Las acciones masivas no aplican a la papelera: restaurá las propiedades primero.', 'warning');
      return;
    }
    if (action === 'assign_agent') {
      const sel = $('#propBulkAgentSelect');
      const agentId = sel ? sel.value : '';
      if (!agentId) { showToast('Elegí un broker en el selector', 'error'); return; }
      const { data: updated, error } = await window.supabaseClient
        .from('properties')
        .update({ agent_id: agentId })
        .in('id', ids)
        .select('id');
      if (error) { showToast('Error: ' + error.message, 'error'); return; }
      showBulkResult('propiedades con broker asignado', updated, ids.length, '');
    } else if (action === 'publish_ml') {
      if (!ml_connected) { showToast('Conectá tu cuenta de Mercado Libre primero', 'warning'); return; }
      const bar = $('#propBulkPublishMl');
      if (bar) { bar.disabled = true; bar.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Publicando en ML…'; }
      let ok = 0; const fails = [];
      const results = await Promise.allSettled(ids.map(id => mlApiCall('publish', { property_id: id })));
      results.forEach(r => { if (r.status === 'fulfilled') ok++; else fails.push(r.reason?.message || String(r.reason)); });
      if (bar) { bar.disabled = false; bar.innerHTML = '<i class="fas fa-shopping-cart"></i> Publicar en ML'; }
      showToast(`ML: ${ok} publicadas${fails.length ? ', ' + fails.length + ' con error' : ''}`, fails.length ? 'warning' : 'success');
      await mlCheckStatus(true);
    } else {
      const publish = action === 'publish';
      /* Publicar en lote NO puede re-publicar una propiedad vendida o
         reservada: "Vendida" es incompatible con "Publicada" y la venta
         volveria a aparecer en el catalogo publico. */
      let targets = ids;
      let omitidas = 0;
      if (publish) {
        const { data: sel, error: selErr } = await window.supabaseClient
          .from('properties')
          .select('id, is_vendida, is_reservada')
          .in('id', ids);
        if (selErr) { showToast('Error: ' + selErr.message, 'error'); return; }
        const bloqueadas = new Set((sel || []).filter((p) => p.is_vendida || p.is_reservada).map((p) => p.id));
        if (bloqueadas.size) {
          targets = targets.filter((x) => !bloqueadas.has(x));
          omitidas = bloqueadas.size;
        }
      }
      if (!targets.length) {
        showToast('No se actualizó ninguna propiedad: todas están vendidas o reservadas', 'warning');
        resetPropSelection();
        loadProperties();
        updateSidebarBadges();
        return;
      }
      const { data: updated, error } = await window.supabaseClient
        .from('properties')
        .update({ is_published: publish })
        .in('id', targets)
        .select('id');
      if (error) { showToast('Error: ' + error.message, 'error'); return; }
      showBulkResult(publish ? 'publicadas' : 'pasadas a borrador', updated, targets.length, omitidas);
    }
    resetPropSelection();
    loadProperties();
    updateSidebarBadges();
  }

  let _propSearchTimer = null;
  function bindPropertyToolbar() {
    const search = $('#propSearchInput');
    if (search && !search.dataset.boundServer) {
      search.dataset.boundServer = '1';
      search.addEventListener('input', () => {
        clearTimeout(_propSearchTimer);
        _propSearchTimer = setTimeout(() => {
          _propSearchQuery = search.value.trim();
          _propPage = 1;
          loadProperties();
        }, 350);
      });
    }
    const status = $('#propStatusFilter');
    if (status && !status.dataset.bound) {
      status.dataset.bound = '1';
      status.addEventListener('change', () => { _propStatusFilter = status.value; _propPage = 1; loadProperties(); });
    }
    const pub = $('#propPubFilter');
    if (pub && !pub.dataset.bound) {
      pub.dataset.bound = '1';
      pub.addEventListener('change', () => { _propPubFilter = pub.value; _propPage = 1; loadProperties(); });
    }
    const agent = $('#propAgentFilter');
    if (agent && !agent.dataset.bound) {
      agent.dataset.bound = '1';
      agent.addEventListener('change', () => { _propAgentFilter = agent.value; _propPage = 1; loadProperties(); });
    }
    const typeFilter = $('#propTypeFilter');
    if (typeFilter && !typeFilter.dataset.bound) {
      typeFilter.dataset.bound = '1';
      typeFilter.addEventListener('change', () => { _propTypeFilter = typeFilter.value; _propPage = 1; loadProperties(); });
    }
    const trashToggle = $('#propTrashToggle');
    if (trashToggle && !trashToggle.dataset.bound) {
      trashToggle.dataset.bound = '1';
      trashToggle.addEventListener('click', () => {
        _propViewTrash = !_propViewTrash;
        _propPage = 1;
        resetPropSelection();
        loadProperties();
      });
    }

    const tbodyEl = $('#propertiesTableBody');
    if (tbodyEl && !tbodyEl.dataset.propDelegation) {
      tbodyEl.dataset.propDelegation = '1';
      tbodyEl.addEventListener('click', (e) => {
        /* Los handlers viven ACÁ, en el modulo que renderiza estos botones:
           antes los de ML/RELA/WhatsApp estaban en admin-tasaciones.js y el
           de WhatsApp ademas estaba duplicado aca (abriaba 2 chats). */
        const waBtn = e.target.closest('[data-wa-share]');
        if (waBtn) { window.adminApp.sharePropertyWhatsApp(waBtn.dataset.waShare, waBtn.dataset.waCode || ''); return; }
        /* Cartel imprimible de captación de tasaciones: qr-tasacion.html arma
           el QR hacia tasacion.html con utm_campaign = código de la propiedad
           — cada cartel físico queda atribuido. */
        const qrCartel = e.target.closest('[data-qr-tasacion]');
        if (qrCartel) { window.open('qr-tasacion.html?code=' + encodeURIComponent(qrCartel.dataset.qrTasacion), '_blank', 'noopener'); return; }
        /* Cartel de la propiedad (compradores): QR a la ficha pública con
           UTMs + contacto del agente (?de=&tel= — helper agentAttribution). */
        const qrProp = e.target.closest('[data-qr-propiedad]');
        if (qrProp) { window.adminApp.openPropertyQrCartel(qrProp.dataset.qrPropiedad); return; }
        const mlUpd = e.target.closest('[data-ml-update-prop]');
        if (mlUpd) { window.adminApp.mlUpdateProperty(mlUpd.dataset.mlUpdateProp, mlUpd.dataset.mlListing || ''); return; }
        const mlRem = e.target.closest('[data-ml-remove]');
        if (mlRem) { window.adminApp.mlRemoveProperty(mlRem.dataset.mlListing || '', mlRem.dataset.mlProp || ''); return; }
        const mlPub = e.target.closest('[data-ml-publish]');
        if (mlPub) { window.adminApp.mlPublishProperty(mlPub.dataset.mlPublish); return; }
        const relaBtn = e.target.closest('[data-rela-action]');
        if (relaBtn) { window.adminApp.relaPropertyAction(relaBtn.dataset.relaProp, relaBtn.dataset.relaAction); return; }
        /* Clasificados La Voz: arma el aviso (texto + fotos) para publicarlo
           a mano en el panel de La Voz (no hay API: publicación asistida). */
        const lavozBtn = e.target.closest('[data-lavoz-action]');
        if (lavozBtn) {
          if (typeof window.adminApp.lavozPrepare === 'function') window.adminApp.lavozPrepare(lavozBtn.dataset.lavozProp);
          else showToast('El módulo de La Voz no está disponible.', 'error');
          return;
        }
        /* Tour en video: abre el video de YouTube de la propiedad */
        const vidBtn = e.target.closest('[data-prop-video]');
        if (vidBtn) {
          const vid = _propVideoMap[vidBtn.dataset.propVideo];
          if (vid) window.open('https://www.youtube.com/watch?v=' + encodeURIComponent(vid), '_blank', 'noopener');
          return;
        }
        const btn = e.target.closest('[data-prop-act]');
        if (!btn) return;
        const id = btn.dataset.propId;
        const act = btn.dataset.propAct;
        if (!id) return;
        if (act === 'edit') window.adminApp.editProperty(id);
        else if (act === 'delete') window.adminApp.deleteProperty(id);
        else if (act === 'restore') window.adminApp.restoreProperty(id);
        else if (act === 'destroy') window.adminApp.destroyProperty(id);
        else if (act === 'duplicate') window.adminApp.duplicateProperty(id);
        else if (act === 'surveys') showPropertySurveys(id, btn.dataset.propTitle || '');
        else if (act === 'campaign') showWhatsAppCampaign(id, btn.dataset.propCode || '', btn.dataset.propTitle || '');
        else if (act === 'download-zip') downloadPropertyZip(id);
      });
      tbodyEl.addEventListener('change', (e) => {
        const chk = e.target.closest('.prop-row-check');
        if (!chk) return;
        const id = chk.dataset.propId;
        if (chk.checked) _propSelected.add(id); else _propSelected.delete(id);
        syncPropSelectAll();
        updatePropBulkBar();
      });
    }

    const selectAll = $('#propSelectAll');
    if (selectAll && !selectAll.dataset.bound) {
      selectAll.dataset.bound = '1';
      selectAll.addEventListener('change', () => {
        const checks = $$('#propertiesTableBody .prop-row-check');
        checks.forEach(c => {
          c.checked = selectAll.checked;
          const id = c.dataset.propId;
          if (selectAll.checked) _propSelected.add(id); else _propSelected.delete(id);
        });
        updatePropBulkBar();
      });
    }

    [['propBulkPublish', 'publish'], ['propBulkUnpublish', 'unpublish'], ['propBulkAssign', 'assign_agent'], ['propBulkPublishMl', 'publish_ml']].forEach(([id, act]) => {
      const b = $(`#${id}`);
      if (b && !b.dataset.bound) {
        b.dataset.bound = '1';
        b.addEventListener('click', () => propBulkAction(act));
      }
    });
    const clearBtn = $('#propBulkClear');
    if (clearBtn && !clearBtn.dataset.bound) {
      clearBtn.dataset.bound = '1';
      clearBtn.addEventListener('click', resetPropSelection);
    }
  }

  function syncPropSelectAll() {
    const selectAll = $('#propSelectAll');
    if (!selectAll) return;
    const checks = $$('#propertiesTableBody .prop-row-check');
    const checked = checks.filter(c => c.checked);
    selectAll.checked = checks.length > 0 && checked.length === checks.length;
    selectAll.indeterminate = checked.length > 0 && checked.length < checks.length;
  }

  async function loadPropAgentFilter() {
    const sel = $('#propAgentFilter');
    if (!sel || sel.dataset.filled) return;
    try {
      const { data, error } = await window.supabaseClient
        .from('agents')
        .select('id, full_name')
        .eq('status', 'activo')
        .order('full_name');
      if (error) throw error;
      sel.dataset.filled = '1';
      (data || []).forEach(a => {
        const opt = document.createElement('option');
        opt.value = a.id;
        opt.textContent = a.full_name;
        sel.appendChild(opt);
      });
      const bulkSel = $('#propBulkAgentSelect');
      if (bulkSel && !bulkSel.dataset.filled) {
        bulkSel.dataset.filled = '1';
        (data || []).forEach(a => {
          const opt = document.createElement('option');
          opt.value = a.id;
          opt.textContent = a.full_name;
          bulkSel.appendChild(opt);
        });
      }
    } catch (_) { logError('Propiedades: falló cargar select masivo de agentes:', _); }
  }

  /* ------------------------------------------------
     5-bis. DESCARGA DE TODAS LAS FOTOS EN UN ZIP
     ------------------------------------------------
     Feature pedida por el empleador (2026-10-31): descargar el
     ZIP con el nombre de la propiedad y TODAS sus imagenes.

     Decisiones:
     - Se arma en el navegador (sin Edge Function): las fotos viven
       en Cloudinary, que sirve Access-Control-Allow-Origin: * y
       convierte a JPG real con f_jpg,q_auto — mismo peso que el
       WebP que ya usa el panel, pero universal (portales, WhatsApp,
       impresion).
     - ZIP en modo STORE: JPEG/PNG no se comprimen, asi que no hace
       falta meter una libreria de compresion (assets/js/zip.js).
     - Si una foto falla, se avisa y el ZIP sale con el resto.
     - Es 100% lectura: no escribe en properties ni dispara triggers.
     ------------------------------------------------ */
  const ZIP_FETCH_CONCURRENCY = 4;

  function zipFolderName(info) {
    const zipApi = window.BHZip;
    const base = [info.code, info.title].filter(Boolean).join(' - ');
    return zipApi ? zipApi.sanitizeFilename(base, 'propiedad') : (base || 'propiedad');
  }

  function zipEntryExt(mime) {
    const m = String(mime || '').toLowerCase();
    if (m.indexOf('png') !== -1) return '.png';
    if (m.indexOf('webp') !== -1) return '.webp';
    if (m.indexOf('gif') !== -1) return '.gif';
    if (m.indexOf('avif') !== -1) return '.avif';
    return '.jpg';
  }

  /* Baja las fotos con concurrencia limitada (no 27 pedidos de una vez). */
  async function fetchImagesForZip(urls, onProgress) {
    const zipApi = window.BHZip;
    const files = [];
    const failed = [];
    let cursor = 0;
    let done = 0;

    async function worker() {
      while (cursor < urls.length) {
        const i = cursor++;
        const original = urls[i];
        try {
          const url = zipApi.toJpgUrl(original);
          const res = await fetch(url, { credentials: 'omit' });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const blob = await res.blob();
          if (!blob.size) throw new Error('respuesta vacía');
          files.push({
            index: i,
            ext: zipEntryExt(blob.type),
            data: new Uint8Array(await blob.arrayBuffer())
          });
        } catch (err) {
          failed.push({ url: original, error: err });
          logWarn('Propiedades: no se pudo descargar la foto ' + original, err);
        }
        done++;
        if (onProgress) onProgress(done, urls.length);
      }
    }

    const n = Math.min(ZIP_FETCH_CONCURRENCY, urls.length);
    const workers = [];
    for (let i = 0; i < n; i++) workers.push(worker());
    await Promise.all(workers);

    /* Se restaura el orden original (la portada primero) y se renumera
       correlativo para que no queden huecos si faltó alguna foto. */
    files.sort(function (a, b) { return a.index - b.index; });
    return { files: files, failed: failed };
  }

  /* Ficha de texto que acompaña al ZIP (datos de la propiedad). */
  function buildPropertyFichaTxt(info) {
    const precio = (info.price_usd !== null && info.price_usd !== undefined && info.price_usd !== '')
      ? formatPrice(info.price_usd, info.price_currency)
      : '-';
    return [
      'BIENENHAUS PROPIEDADES',
      '=======================',
      '',
      'Codigo: ' + (info.code || '-'),
      'Titulo: ' + (info.title || '-'),
      'Ubicacion: ' + ([info.zone, info.address].filter(Boolean).join(', ') || '-'),
      'Estado: ' + (info.status || '-'),
      'Precio: ' + precio,
      'Fotos: ' + ((info.urls || []).length),
      '',
      'Generado: ' + new Date().toLocaleString('es-AR'),
      ''
    ].join('\n');
  }

  async function downloadPropertyZip(propertyId) {
    const zipApi = window.BHZip;
    if (!zipApi) {
      showToast('El generador de ZIP no está disponible. Recargá la página.', 'error');
      return;
    }
    if (_zipDownloading) {
      showToast('Ya hay una descarga en curso. Esperá a que termine.', 'info');
      return;
    }

    const info = _propZipMap[propertyId];
    const urls = (info && info.urls) || [];
    if (!urls.length) {
      showToast('Esta propiedad no tiene fotos para descargar.', 'error');
      return;
    }

    _zipDownloading = true;
    const folder = zipFolderName(info);
    try {
      showToast('Descargando ' + urls.length + ' foto(s) de "' + (info.title || 'la propiedad') + '"...', 'info');
      const result = await fetchImagesForZip(urls, function (hechas, total) {
        showToast('Descargando fotos ' + hechas + '/' + total + '...', 'info');
      });

      if (!result.files.length) {
        showToast('No se pudo descargar ninguna foto de esta propiedad.', 'error');
        return;
      }

      const entries = result.files.map(function (f, i) {
        return {
          name: folder + '/' + String(i + 1).padStart(2, '0') + '-foto' + f.ext,
          data: f.data
        };
      });
      entries.push({ name: folder + '/_ficha.txt', data: buildPropertyFichaTxt(info) });

      const blob = zipApi.buildZipBlob(entries);
      zipApi.downloadBlob(blob, folder + '.zip');

      if (result.failed.length) {
        showToast('ZIP descargado con ' + result.files.length + ' foto(s). ' + result.failed.length + ' no se pudieron bajar.', 'warning');
      } else {
        showToast('ZIP descargado: ' + result.files.length + ' foto(s).', 'success');
      }
    } catch (err) {
      logError('Propiedades: falló la descarga de fotos en ZIP:', err);
      showToast('Error al generar el ZIP: ' + (err && err.message ? err.message : 'error desconocido'), 'error');
    } finally {
      _zipDownloading = false;
    }
  }

  /* Paquete de publicación para Clasificados La Voz.
     La Voz NO tiene API (verificado 2026-11-04): la carga en su panel es
     manual. Este ZIP le ahorra el trabajo real — los DATOS (que la edge
     function ya resolvió) y las FOTOS reescaladas, con la PORTADA (la
     primera del sistema) como 01-portada. La persona solo sube y pega. */
  window.adminApp.downloadLavozPackage = async function (payload, ficha) {
    const zipApi = window.BHZip;
    if (!zipApi) {
      showToast('El generador de ZIP no está disponible. Recargá la página.', 'error');
      return;
    }
    const fotos = (payload && payload.fotos) || [];
    if (!fotos.length) {
      showToast('Esta propiedad no tiene fotos para La Voz.', 'error');
      return;
    }
    if (_zipDownloading) {
      showToast('Ya hay una descarga en curso. Esperá a que termine.', 'info');
      return;
    }
    _zipDownloading = true;
    const folder = 'LaVoz-' + ((payload && payload.property_code) || 'propiedad');
    try {
      showToast('Descargando ' + fotos.length + ' foto(s) para La Voz...', 'info');
      const result = await fetchImagesForZip(fotos, function (hechas, total) {
        showToast('Descargando fotos ' + hechas + '/' + total + '...', 'info');
      });
      if (!result.files.length) {
        showToast('No se pudo descargar ninguna foto de esta propiedad.', 'error');
        return;
      }
      const entries = result.files.map(function (f, i) {
        return {
          name: folder + '/' + String(i + 1).padStart(2, '0') + (i === 0 ? '-portada' : '-foto') + f.ext,
          data: f.data,
        };
      });
      if (ficha) entries.push({ name: folder + '/aviso-lavoz.txt', data: ficha });
      const blob = zipApi.buildZipBlob(entries);
      zipApi.downloadBlob(blob, folder + '.zip');
      showToast('Paquete de La Voz listo: ' + result.files.length + ' foto(s).', 'success');
    } catch (err) {
      logError('La Voz: falló el paquete de publicación:', err);
      showToast('Error al generar el paquete: ' + (err && err.message ? err.message : 'error desconocido'), 'error');
    } finally {
      _zipDownloading = false;
    }
  };

  /* ------------------------------------------------
     6. CLOUDINARY UPLOAD
     ------------------------------------------------ */
  async function uploadToCloudinary(file) {
    if (!window.BH_Cloudinary) throw new Error('BH_Cloudinary no disponible');
    return window.BH_Cloudinary.uploadImage(file, 'bienenhaus/properties');
  }

  /* P2 (2026-12-19): computeLeadScore fue ELIMINADO — era código muerto
     (cero llamadores en todo el repo) y su mapa usaba labels de etapa que NO
     existen en el enum real lead_stage ('visita'/'oferta'/'cerrado'/'perdido')
     y le faltaban orígenes (rela_zonaprop, lavoz, gvamax, youtube, whatsapp,
     landing_page): si alguien lo conectara, cada lead puntuaría con fallback
     EN SILENCIO. El scoring real vive en la DB (trigger compute_lead_score)
     y en el CRM. NO re-agregar una copia JS del scoring. */


  /* ============================================================
     ENCUESTAS DE VISITAS — historial por propiedad
     Botón 📋 en cada fila → modal con todas las encuestas
     que recibió esa propiedad (visitante, puntuaciones, textos).
     ============================================================ */

  function surveyScoreBadge(label, value) {
    if (value == null) return '';
    const n = parseInt(value, 10);
    const color = n >= 8 ? 'var(--success)' : n >= 5 ? 'var(--warning)' : 'var(--danger)';
    const bg = n >= 8 ? 'rgba(16,185,129,0.12)' : n >= 5 ? 'rgba(255,184,0,0.12)' : 'rgba(239,68,68,0.12)';
    return '<span class="survey-score" style="color:' + color + '; background:' + bg + ';">' +
      '<span class="survey-score-num">' + n + '</span>' +
      '<span class="survey-score-label">' + label + '</span></span>';
  }

  function surveyItemHtml(s) {
    const a = s.answers || {};
    const date = s.submitted_at || s.updated_at || s.created_at;
    const dateStr = date ? new Date(date).toLocaleDateString('es-AR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
    const nAnswers = Object.keys(a).length;
    const statusBadge = s.archived_at
      ? '<span class="survey-status survey-status--archived">Archivada</span>'
      : s.finalized
        ? '<span class="survey-status survey-status--done">✓ Respondida</span>'
        : nAnswers
          ? '<span class="survey-status survey-status--partial">Parcial (' + nAnswers + ')</span>'
          : '<span class="survey-status survey-status--pending">Enviada</span>';
    const compraria = a.compraria
      ? '<span class="survey-compraria ' + (a.compraria === 'si' ? 'survey-compraria--si' : a.compraria === 'no' ? 'survey-compraria--no' : '') + '">' +
        (a.compraria === 'si' ? '✓ Compraría' : a.compraria === 'no' ? '✗ No compraría' : 'Quizás') + '</span>'
      : '';
    const textBlock = (key, label) => {
      if (!a[key]) return '';
      return '<div class="survey-text"><span class="survey-text-label">' + label + '</span><span class="survey-text-body">' + esc(String(a[key])) + '</span></div>';
    };
    const scores = [
      surveyScoreBadge('Ubicación', a.ubicacion),
      surveyScoreBadge('Superficie', a.superficie),
      surveyScoreBadge('Distribución', a.distribucion),
      surveyScoreBadge('Conservación', a.conservacion),
      surveyScoreBadge('General', a.general),
      surveyScoreBadge('Tamaño', a.tamano),
      surveyScoreBadge('Calidad', a.calidad),
      surveyScoreBadge('Precio', a.precio)
    ].filter(Boolean).join('');

    return '<div class="survey-card' + (s.archived_at ? ' survey-card--archived' : '') + '">' +
      '<div class="survey-card-head">' +
        '<div class="survey-visitor">' +
          '<span class="survey-visitor-avatar">' + esc((s.lead_name || '?').split(' ').map(w => w[0]).join('').substring(0, 2).toUpperCase()) + '</span>' +
          '<div class="survey-visitor-info">' +
            '<strong>' + esc(s.lead_name || 'Visitante') + '</strong>' +
            '<span>' + [s.lead_phone, s.lead_email].filter(Boolean).map(esc).join(' · ') + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="survey-card-meta">' + statusBadge + '<span class="survey-date">' + dateStr + '</span></div>' +
      '</div>' +
      (scores ? '<div class="survey-scores">' + scores + '</div>' : '') +
      compraria +
      textBlock('mas_gusto', 'Le gustó') +
      textBlock('menos_gusto', 'No le gustó') +
      textBlock('por_que', 'Por qué') +
      (!a || !Object.keys(a).length && !s.finalized ? '<div class="survey-empty">Sin respuestas registradas todavía.</div>' : '') +
    '</div>';
  }

  async function showPropertySurveys(propertyId, propTitle) {
    if (!propertyId) return;
    /* Overlay */
    const overlay = document.createElement('div');
    overlay.className = 'survey-history-overlay';
    const box = document.createElement('div');
    box.className = 'survey-history-box';
    box.innerHTML =
      '<div class="survey-history-header">' +
        '<span class="survey-history-icon"><i class="fas fa-clipboard-list"></i></span>' +
        '<div><h3 class="survey-history-title">Encuestas de visitas</h3>' +
        '<p class="survey-history-subtitle">' + esc(propTitle || '') + '</p></div>' +
      '</div>' +
      '<div class="survey-history-body"><div class="survey-loading">Cargando encuestas...</div></div>' +
      '<div class="survey-history-footer"><button type="button" class="btn-ghost survey-history-close">Cerrar</button></div>';
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    function close() {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
    box.querySelector('.survey-history-close').addEventListener('click', close);

    /* Fetch: surveys + visitor data (leads) */
    const body = box.querySelector('.survey-history-body');
    try {
      const { data, error } = await window.supabaseClient
        .from('visit_surveys')
        .select(`
          id, answers, finalized, submitted_at, created_at, updated_at, archived_at,
          lead:leads!inner(full_name, phone, email)
        `)
        .eq('property_id', propertyId)
        .order('created_at', { ascending: false });
      if (error) throw error;

      const rows = (data || []).map(s => {
        const lead = Array.isArray(s.lead) ? s.lead[0] : s.lead;
        return {
          ...s,
          lead_name: lead?.full_name || 'Visitante',
          lead_phone: lead?.phone || null,
          lead_email: lead?.email || null
        };
      });

      if (!rows.length) {
        body.innerHTML = '<div class="survey-history-empty"><i class="fas fa-clipboard-list"></i><span>Esta propiedad todavía no recibió encuestas.</span></div>';
        return;
      }
      const activeCount = rows.filter(s => !s.archived_at).length;
      const archivedCount = rows.length - activeCount;
      body.innerHTML =
        '<div class="survey-history-stats">' +
          '<span>' + rows.length + ' encuesta' + (rows.length === 1 ? '' : 's') + '</span>' +
          (activeCount ? ' · <span style="color:var(--success);">' + activeCount + ' activa' + (activeCount === 1 ? '' : 's') + '</span>' : '') +
          (archivedCount ? ' · <span style="color:var(--text-dim);">' + archivedCount + ' archivada' + (archivedCount === 1 ? '' : 's') + '</span>' : '') +
        '</div>' +
        rows.map(surveyItemHtml).join('');
    } catch (err) {
      logError('survey history load failed:', err);
      body.innerHTML = '<div class="survey-history-empty"><i class="fas fa-triangle-exclamation"></i><span>Error al cargar: ' + esc(err.message) + '</span></div>';
    }
  }

  /* ============================================================
     CAMPAÑA WHATSAPP — enviar una propiedad a todos los leads que encajan
     Modal con matching reverso (propiedad → leads) y links wa.me
     ============================================================ */
  async function showWhatsAppCampaign(propertyId, propertyCode, propTitle) {
    if (!propertyId) return;
    const client = await getAuthedClient();
    if (!client) return;

    /* Overlay */
    const overlay = document.createElement('div');
    overlay.className = 'wa-campaign-overlay';
    const box = document.createElement('div');
    box.className = 'wa-campaign-box';
    box.innerHTML =
      '<div class="wa-campaign-header">' +
        '<span class="wa-campaign-icon"><i class="fas fa-bullhorn"></i></span>' +
        '<div><h3 class="wa-campaign-title">Campaña WhatsApp</h3>' +
        '<p class="wa-campaign-subtitle">' + esc(propTitle || '') + (propertyCode ? ' · ' + esc(propertyCode) : '') + '</p></div>' +
      '</div>' +
      '<div class="wa-campaign-body"><div style="padding:20px; text-align:center; color:var(--text-dim); font-size:12px;">Buscando leads que encajan...</div></div>' +
      '<div class="wa-campaign-footer"><button type="button" class="btn-ghost wa-campaign-close">Cerrar</button></div>';
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    function close() { document.removeEventListener('keydown', onKey); overlay.remove(); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
    box.querySelector('.wa-campaign-close').addEventListener('click', close);

    const body = box.querySelector('.wa-campaign-body');
    try {
      /* Fetch propiedad + leads activos */
      const [propRes, leadsRes] = await Promise.all([
        client.from('properties').select('id, title, property_code, zone, property_type, rooms, price_usd, price_currency, status, address').eq('id', propertyId).single(),
        client.from('leads').select('id, full_name, phone, whatsapp, email, preferred_zone, preferred_type, preferred_rooms, budget_usd, tipo_cliente, operation_type, stage, lead_score').is('deleted_at', null).not('stage', 'in', '("cerrado_ganado","cerrado_perdido")').limit(100)
      ]);
      if (propRes.error) throw propRes.error;
      const prop = propRes.data;
      const leads = leadsRes.data || [];
      if (!prop) throw new Error('Propiedad no encontrada');
      if (!leads.length) { body.innerHTML = '<div class="wa-campaign-empty"><i class="fas fa-users-slash"></i><span>No hay leads activos para enviar esta propiedad.</span></div>'; return; }

      /* Matching reverso: property → leads */
      const matches = leads.map(l => {
        let score = 0;
        const reasons = [];
        const leadZone = (l.preferred_zone || '').toLowerCase().trim();
        const propZone = (prop.zone || '').toLowerCase().trim();
        if (leadZone && propZone) {
          if (propZone === leadZone) { score += 30; reasons.push('Zona exacta'); }
          else if (propZone.includes(leadZone) || leadZone.includes(propZone)) { score += 20; reasons.push('Zona cercana'); }
        }
        const leadBudget = Number(l.budget_usd) || 0;
        const propPrice = Number(prop.price_usd) || 0;
        if (leadBudget > 0 && propPrice > 0) {
          if (propPrice <= leadBudget) { score += 30; reasons.push('En presupuesto'); }
          else if (propPrice <= leadBudget * 1.2) { score += 15; reasons.push('Cerca del presupuesto'); }
        }
        if (l.preferred_type && prop.property_type && l.preferred_type === prop.property_type) { score += 20; reasons.push('Tipo correcto'); }
        if (l.preferred_rooms && prop.rooms && Math.abs(prop.rooms - l.preferred_rooms) <= 1) { score += 20; reasons.push('Ambientes'); }
        const op = l.operation_type || TIPO_CLIENTE_OPERATION[l.tipo_cliente] || '';
        if (op === 'compra' && prop.status !== 'venta') return null;
        if (op === 'alquiler' && prop.status !== 'alquiler') return null;
        if (score < 20) return null;
        const wa = l.whatsapp || l.phone || '';
        if (!wa || wa.replace(/\D/g, '').length < 8) return null;
        return { ...l, score, reasons, wa_digits: wa.replace(/\D/g, '') };
      }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 12);

      if (!matches.length) {
        body.innerHTML = '<div class="wa-campaign-empty"><i class="fas fa-user-slash"></i><span>No hay leads activos que encajen con esta propiedad.</span></div>';
        return;
      }

      /* Template del mensaje (texto plano, sin decoración) */
      const TYPE = { casa: 'Casa', departamento: 'Departamento', terreno: 'Terreno', local: 'Local', oficina: 'Oficina', galpon: 'Galpón', quinta: 'Quinta', otro: 'Propiedad' };
      const priceStr = prop.price_usd ? (prop.price_currency === 'ARS' ? '$' : 'USD') + ' ' + Number(prop.price_usd).toLocaleString('es-AR') : '';
      const feats = [];
      if (priceStr) feats.push(priceStr);
      if (prop.rooms) feats.push(prop.rooms + ' ambientes');
      if (prop.zone) feats.push(prop.zone);
      const fichaUrl = propertyCode ? 'https://bienenhaus.com.ar/fichas/' + encodeURIComponent(propertyCode) + '.html' : '';

      function buildMessage(leadName) {
        const lines = [];
        lines.push('Hola ' + (leadName || '').split(' ')[0] + ', te contacto de Bienenhaus Propiedades.');
        lines.push('');
        lines.push((TYPE[prop.property_type] || 'Propiedad') + ' en ' + (prop.status === 'alquiler' ? 'alquiler' : 'venta'));
        lines.push(prop.title || '');
        if (feats.length) lines.push(feats.join(' · '));
        if (fichaUrl) { lines.push(''); lines.push('Ficha completa con fotos:'); lines.push(fichaUrl); }
        lines.push('');
        lines.push('¿Te interesa? Respondé y coordinamos una visita.');
        return lines.join('\n');
      }

      /* Render */
      const sent = new Set();
      body.innerHTML =
        '<div class="wa-campaign-stats">' + matches.length + ' lead' + (matches.length === 1 ? '' : 's') + ' encajan con esta propiedad</div>' +
        matches.map((l, i) => {
          const msg = buildMessage(l.full_name);
          const waLink = 'https://wa.me/' + l.wa_digits + '?text=' + encodeURIComponent(msg);
          return `
          <div class="wa-campaign-item" data-lead-id="${esc(l.id)}" data-index="${i}">
            <div class="wa-campaign-item-info">
              <span class="wa-campaign-item-name">${esc(l.full_name)}</span>
              <span class="wa-campaign-item-meta">${esc(l.phone || l.whatsapp || '')}${l.reasons.length ? ' · ' + esc(l.reasons.join(' · ')) : ''}</span>
            </div>
            <span class="wa-campaign-item-score">${l.score}%</span>
            <a href="${waLink}" target="_blank" rel="noopener" class="wa-campaign-item-btn" data-lead-id="${esc(l.id)}" data-index="${i}"><i class="fab fa-whatsapp"></i> Enviar</a>
          </div>`;
        }).join('');

      /* Track sends: al hacer click en "Enviar", registrar en lead_activities */
      body.querySelectorAll('.wa-campaign-item-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          const leadId = btn.dataset.leadId;
          if (!leadId || sent.has(leadId)) return;
          sent.add(leadId);
          btn.style.opacity = '.4';
          btn.innerHTML = '<i class="fas fa-check"></i> Enviado';
          btn.style.color = 'var(--success)';
          btn.style.borderColor = 'var(--success)';
          try {
            await client.from('lead_activities').insert([{
              lead_id: leadId,
              activity_type: 'note',
              title: 'Propiedad enviada por WhatsApp',
              description: (propTitle || propertyCode || 'Propiedad') + (fichaUrl ? ' — ' + fichaUrl : '')
            }]);
          } catch (e) { logError('campaign activity log failed:', e); }
        });
      });
    } catch (err) {
      logError('showWhatsAppCampaign:', err);
      body.innerHTML = '<div class="wa-campaign-empty"><i class="fas fa-triangle-exclamation"></i><span>Error: ' + esc(err.message) + '</span></div>';
    }
  }

  /* P9: el panel es solo lectura. Los listeners se registran una vez y el
     detalle se arma con esc() antes de innerHTML. */
  function propHealthDetailHtml(h) {
    if (!h || h.error) {
      return '<div style="display:flex; align-items:flex-start; gap:10px; padding:12px 14px; border:1px solid rgba(248,113,113,0.35); background:rgba(248,113,113,0.08); border-radius:10px;">'
        + '<i class="fas fa-triangle-exclamation" style="color:#f87171; margin-top:2px;"></i>'
        + '<div style="font-size:12.5px; color:var(--text-secondary);"><strong style="color:#f87171;">No se pudo calcular</strong>'
        + '<div style="margin-top:3px;">' + esc(h && h.error ? h.error : 'sin datos') + '</div></div></div>';
    }
    function seccion(titulo, icono, items, fmt) {
      if (!items || !items.length) return '';
      var chips = items.slice(0, 40).map(function (x) {
        return '<span style="display:inline-block; padding:3px 9px; margin:5px 4px 0 0; border-radius:999px; background:rgba(255,255,255,0.05); border:1px solid var(--border-subtle); font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:11px; color:var(--text-secondary);">' + esc(fmt(x)) + '</span>';
      }).join('');
      return '<div data-health-section="salud" style="border:1px solid var(--border-subtle); background:rgba(255,255,255,0.02); border-radius:10px; padding:12px 14px; margin-bottom:10px;">'
        + '<div style="display:flex; align-items:center; gap:8px;">'
        + '<i class="fas ' + icono + '" style="color:var(--warning); font-size:12px;"></i>'
        + '<span style="font-size:12.5px; font-weight:600; color:#fff;">' + esc(titulo) + '</span>'
        + '<span style="margin-left:auto; padding:1px 8px; border-radius:999px; background:rgba(245,158,11,0.15); color:var(--warning); font-size:11px; font-weight:700;">' + items.length + '</span>'
        + '</div>'
        + '<div>' + chips + '</div>'
        + (items.length > 40 ? '<div class="prop-health-muted" style="margin-top:6px; font-size:11px;">…y ' + (items.length - 40) + ' más</div>' : '')
        + '</div>';
    }
    var conTour = Math.max(0, (h.publicadas || 0) - (h.sin_video || []).length);
    var header = '<div style="display:flex; align-items:center; gap:12px; padding:12px 14px; border-radius:10px; background:rgba(31,200,195,0.08); border:1px solid rgba(31,200,195,0.25); margin-bottom:12px;">'
      + '<i class="fas fa-building-circle-check" style="color:var(--accent); font-size:18px;"></i>'
      + '<div><div style="font-size:15px; font-weight:700; color:#fff;">' + esc(String(h.publicadas)) + ' propiedades publicadas</div>'
      + '<div style="font-size:11.5px; color:var(--text-secondary);">' + conTour + ' de ' + esc(String(h.publicadas)) + ' con tour de video</div></div></div>';
    var vacio = (!h.sin_video.length && !h.sin_coords.length && !h.ml_divergentes.length)
      ? '<div style="display:flex; align-items:center; gap:10px; padding:12px 14px; border-radius:10px; background:rgba(16,185,129,0.08); border:1px solid rgba(16,185,129,0.3);"><i class="fas fa-circle-check" style="color:#34d399;"></i><span style="font-size:12.5px; color:var(--text-secondary);">Sin señales abiertas: todas las publicadas tienen tour, coordenadas y ML sincronizado.</span></div>'
      : '';
    return header
      + seccion('Sin video de tour', 'fa-film', h.sin_video, function (x) { return x; })
      + seccion('Sin coordenadas en la ficha', 'fa-location-dot', h.sin_coords, function (x) { return x; })
      + seccion('Estados ML divergentes', 'fa-right-left', h.ml_divergentes, function (x) {
        return x.code + ': ml_listings=' + x.listing + ' · meta=' + x.meta;
      })
      + vacio;
  }
  on($('#propHealthDetailBtn'), 'click', function () {
    var body = $('#propHealthDetail');
    if (!body) return;
    openModal('propHealthModal');
    /* Mostrar ya lo que haya: si el cálculo del arranque todavía no resolvió
       (loadPropHealth corre al FINAL de loadProperties), placeholder en vez
       de "sin datos" — el botón es visible antes de que la salud exista. */
    body.innerHTML = _propHealth ? propHealthDetailHtml(_propHealth) : '<p style="display:flex; align-items:center; gap:9px; padding:12px 14px; margin:0; border:1px solid var(--border-subtle); border-radius:10px; background:rgba(255,255,255,0.02); color:var(--text-secondary); font-size:12.5px;"><i class="fas fa-spinner fa-spin" style="color:var(--accent);"></i> Calculando la salud del inventario…</p>';
    /* Recalcular SIEMPRE al abrir: el clic nunca depende de la carrera del
       arranque y el dato queda fresco (3 lecturas chicas, sólo lectura). */
    getAuthedClient().then(function (client) { return loadPropHealth(client); }).then(function (h) {
      renderPropHealth(h);
      body.innerHTML = propHealthDetailHtml(h);
    }).catch(function (err) {
      logWarn('Propiedades: salud del inventario bajo demanda falló', err);
      body.innerHTML = propHealthDetailHtml({ error: err && err.message ? err.message : String(err) });
    });
  });
  on($('#propHealthModal'), 'click', function (e) {
    if (e.target === $('#propHealthModal') || (e.target && e.target.closest && e.target.closest('[data-close-modal]'))) {
      closeModal('propHealthModal');
    }
  });

  window.__BH.loadProperties = loadProperties;
  if (!Object.prototype.hasOwnProperty.call(window, 'loadProperties')) Object.defineProperty(window, 'loadProperties', { get: () => loadProperties, set: (v) => { loadProperties = v; }, configurable: true });
  window.__BH.updatePropBulkBar = updatePropBulkBar;
  if (!Object.prototype.hasOwnProperty.call(window, 'updatePropBulkBar')) Object.defineProperty(window, 'updatePropBulkBar', { get: () => updatePropBulkBar, set: (v) => { updatePropBulkBar = v; }, configurable: true });
  window.__BH.refreshPreviewBadges = refreshPreviewBadges;
  if (!Object.prototype.hasOwnProperty.call(window, 'refreshPreviewBadges')) Object.defineProperty(window, 'refreshPreviewBadges', { get: () => refreshPreviewBadges, set: (v) => { refreshPreviewBadges = v; }, configurable: true });
  window.__BH.setPreviewAsPortada = setPreviewAsPortada;
  if (!Object.prototype.hasOwnProperty.call(window, 'setPreviewAsPortada')) Object.defineProperty(window, 'setPreviewAsPortada', { get: () => setPreviewAsPortada, set: (v) => { setPreviewAsPortada = v; }, configurable: true });
  window.__BH._newImageFiles = _newImageFiles;
  if (!Object.prototype.hasOwnProperty.call(window, '_newImageFiles')) Object.defineProperty(window, '_newImageFiles', { get: () => _newImageFiles, set: (v) => { _newImageFiles = v; }, configurable: true });
  window.__BH.uploadToCloudinary = uploadToCloudinary;
  if (!Object.prototype.hasOwnProperty.call(window, 'uploadToCloudinary')) Object.defineProperty(window, 'uploadToCloudinary', { get: () => uploadToCloudinary, set: (v) => { uploadToCloudinary = v; }, configurable: true });

  /* G1 (2026-12-19): la sincronización de copropietarios se expone para el
     test conductual (tests/helpers/prop-coowners-harness.html). */
  window.__BH.loadPropCoOwners = loadPropCoOwners;
  window.__BH.savePropCoOwners = savePropCoOwners;
  window.__BH.resetPropertyForm = resetPropertyForm;
  if (!Object.prototype.hasOwnProperty.call(window, 'resetPropertyForm')) Object.defineProperty(window, 'resetPropertyForm', { get: () => resetPropertyForm, set: (v) => { resetPropertyForm = v; }, configurable: true });
})();
