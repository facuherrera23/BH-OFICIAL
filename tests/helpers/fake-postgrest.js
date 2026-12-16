/* ============================================================
   Fake PostgREST builder para los tests del CRM (harness local).
   NO toca la base real: sirve datos en memoria y filtra como
   lo haría PostgREST (eq/is/in/not/or/lt/lte/gte).
   ============================================================ */
(function () {
  'use strict';

  function parseInList(raw) {
    if (Array.isArray(raw)) return raw;
    return String(raw || '')
      .replace(/^\(/, '').replace(/\)$/, '')
      .split(',')
      .map(function (s) { return s.trim().replace(/^"|"$/g, ''); })
      .filter(Boolean);
  }

  function cmp(a, b) {
    if (a === null || a === undefined) return -1;
    if (b === null || b === undefined) return 1;
    var da = Date.parse(a), db = Date.parse(b);
    if (!isNaN(da) && !isNaN(db)) return da < db ? -1 : da > db ? 1 : 0;
    var na = Number(a), nb = Number(b);
    if (!isNaN(na) && !isNaN(nb)) return na < nb ? -1 : na > nb ? 1 : 0;
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  }

  function matchCond(row, cond) {
    cond = String(cond || '').trim();
    if (!cond) return false;
    var m = cond.match(/^([a-zA-Z0-9_]+)\.([a-z]+)\.(.*)$/);
    if (!m) return false;
    var col = m[1], op = m[2], val = m[3];
    var cell = row[col];
    if (op === 'ilike' || op === 'like') {
      var needle = String(val).replace(/^%|%$/g, '').toLowerCase();
      return String(cell === null || cell === undefined ? '' : cell).toLowerCase().indexOf(needle) !== -1;
    }
    if (op === 'is') {
      var isVal = val === 'null' ? null : val.replace(/^"|"$/g, '');
      return (cell === null || cell === undefined ? null : cell) === isVal;
    }
    if (op === 'in') {
      var vals = parseInList(val.replace(/^\(/, '').replace(/\)$/, ''));
      return vals.indexOf(cell) !== -1;
    }
    if (op === 'eq') return cell === val.replace(/^"|"$/g, '');
    if (op === 'neq') return cell !== val.replace(/^"|"$/g, '');
    if (op === 'lt') return cmp(cell, val) < 0;
    if (op === 'lte') return cmp(cell, val) <= 0;
    if (op === 'gt') return cmp(cell, val) > 0;
    if (op === 'gte') return cmp(cell, val) >= 0;
    return false;
  }

  function applyFilter(rows, f) {
    switch (f.t) {
      case 'ilike': {
        var needleLike = String(f.val === null || f.val === undefined ? '' : f.val).replace(/^%|%$/g, '').toLowerCase();
        return rows.filter(function (r) {
          var v = r[f.col];
          return String(v === null || v === undefined ? '' : v).toLowerCase().indexOf(needleLike) !== -1;
        });
      }
      case 'is': {
        var want = f.val === undefined ? null : f.val;
        return rows.filter(function (r) {
          var v = r[f.col];
          return (v === null || v === undefined ? null : v) === want;
        });
      }
      case 'not': {
        if (f.op === 'is') {
          var notWant = f.val === undefined ? null : f.val;
          return rows.filter(function (r) {
            var v = r[f.col];
            return (v === null || v === undefined ? null : v) !== notWant;
          });
        }
        if (f.op === 'in') {
          var vals = parseInList(f.val);
          return rows.filter(function (r) { return vals.indexOf(r[f.col]) === -1; });
        }
        return rows;
      }
      case 'eq': return rows.filter(function (r) { return r[f.col] === f.val; });
      case 'neq': return rows.filter(function (r) { return r[f.col] !== f.val; });
      case 'in': return rows.filter(function (r) { return (f.vals || []).indexOf(r[f.col]) !== -1; });
      case 'lt': return rows.filter(function (r) { return cmp(r[f.col], f.val) < 0; });
      case 'lte': return rows.filter(function (r) { return cmp(r[f.col], f.val) <= 0; });
      case 'gt': return rows.filter(function (r) { return cmp(r[f.col], f.val) > 0; });
      case 'gte': return rows.filter(function (r) { return cmp(r[f.col], f.val) >= 0; });
      case 'or': {
        var conds = String(f.cond || '').split(',');
        return rows.filter(function (r) {
          return conds.some(function (c) { return matchCond(r, c); });
        });
      }
      default: return rows;
    }
  }

  function makeQuery(table, rows, log, opts, store) {
    var filters = [];
    var head = false, countMode = false, singleMode = false, maybeMode = false;
    var orderCol = null, orderAsc = true, limitN = null, rangeFrom = null, rangeTo = null;
    var op = null, payload = null;
    /* select() DESPUES de una mutacion (.update(...).select('id')) pide las
       filas afectadas: es lo que usa el modulo de Propiedades para contar
       cuantas filas se actualizaron de verdad (la RLS filtra en silencio). */
    var wantRows = false;
    var q = {
      select: function (cols, selOpts) {
        if (selOpts && selOpts.count) countMode = true;
        if (selOpts && selOpts.head) head = true;
        if (op) wantRows = true;
        return q;
      },
      update: function (p) { op = 'update'; payload = p; return q; },
      insert: function (p) { op = 'insert'; payload = p; return q; },
      delete: function () { op = 'delete'; return q; },
      upsert: function (p) { op = 'upsert'; payload = p; return q; },
      is: function (col, val) { filters.push({ t: 'is', col: col, val: val }); return q; },
      not: function (col, op, val) { filters.push({ t: 'not', col: col, op: op, val: val }); return q; },
      ilike: function (col, val) { filters.push({ t: 'ilike', col: col, val: val }); return q; },
      like: function (col, val) { filters.push({ t: 'ilike', col: col, val: val }); return q; },
      eq: function (col, val) { filters.push({ t: 'eq', col: col, val: val }); return q; },
      neq: function (col, val) { filters.push({ t: 'neq', col: col, val: val }); return q; },
      or: function (cond) { filters.push({ t: 'or', cond: cond }); return q; },
      in: function (col, vals) { filters.push({ t: 'in', col: col, vals: vals || [] }); return q; },
      lt: function (col, val) { filters.push({ t: 'lt', col: col, val: val }); return q; },
      lte: function (col, val) { filters.push({ t: 'lte', col: col, val: val }); return q; },
      gt: function (col, val) { filters.push({ t: 'gt', col: col, val: val }); return q; },
      gte: function (col, val) { filters.push({ t: 'gte', col: col, val: val }); return q; },
      order: function (col, o) { orderCol = col; orderAsc = !o || o.ascending !== false; return q; },
      range: function (from, to) { rangeFrom = from; rangeTo = to; return q; },
      limit: function (n) { limitN = n; return q; },
      maybeSingle: function () { singleMode = true; maybeMode = true; return q; },
      single: function () { singleMode = true; maybeMode = false; return q; },
      then: function (resolve, reject) {
        if (op) {
          if (log) log.push({ op: op, table: table, payload: payload, filters: filters.slice() });
          /* Modo lectura (default): las mutaciones no tocan nada y devuelven null.
             Modo mutacion (opts.mutate): el store en memoria se actualiza de verdad. */
          if (!opts || !opts.mutate) {
            return Promise.resolve({ data: null, error: null, count: null }).then(resolve, reject);
          }
          var list = store[table] || (store[table] = []);
          var matched = list.filter(function (r) {
            return filters.every(function (f) { return applyFilter([r], f).length === 1; });
          });
          /* RLS simulada: opts.rls(table, row) === false -> la fila NO se
             modifica (como la policy properties_admin_update). */
          if (opts.rls) matched = matched.filter(function (r) { return opts.rls(table, r); });
          var affected = [];
          if (op === 'update') {
            matched.forEach(function (r) {
              Object.keys(payload || {}).forEach(function (k) { r[k] = payload[k]; });
              affected.push(r);
            });
          } else if (op === 'insert') {
            var incoming = Array.isArray(payload) ? payload : [payload];
            incoming.forEach(function (row) {
              var copy = Object.assign({}, row);
              if (!copy.id) copy.id = 'gen-' + Math.random().toString(16).slice(2, 10);
              list.push(copy);
              affected.push(copy);
            });
          } else if (op === 'delete') {
            var keep = list.filter(function (r) { return matched.indexOf(r) === -1; });
            store[table] = keep;
            affected = matched;
          } else if (op === 'upsert') {
            var ups = Array.isArray(payload) ? payload : [payload];
            ups.forEach(function (row) {
              var existing = list.filter(function (r) { return row.id && r.id === row.id; })[0];
              if (existing) { Object.keys(row).forEach(function (k) { existing[k] = row[k]; }); affected.push(existing); }
              else { var copy2 = Object.assign({}, row); if (!copy2.id) copy2.id = 'gen-' + Math.random().toString(16).slice(2, 10); list.push(copy2); affected.push(copy2); }
            });
          }
          if (log && log.length) log[log.length - 1].affected = affected.length;
          var outData = wantRows ? affected : null;
          if (wantRows && singleMode && affected.length === 1) outData = affected[0];
          return Promise.resolve({ data: outData, error: null, count: affected.length }).then(resolve, reject);
        }
        var out = (rows || []).slice();
        filters.forEach(function (f) { out = applyFilter(out, f); });
        if (log) log.push({ table: table, filters: filters.slice(), count: out.length });
        var totalFiltrado = out.length;
        // order/limit/range: se aplican DESPUÉS de filtrar (como PostgREST).
        if (orderCol) {
          out.sort(function (a, b) {
            var va = a[orderCol], vb = b[orderCol];
            if (va == null && vb == null) return 0;
            if (va == null) return orderAsc ? 1 : -1;
            if (vb == null) return orderAsc ? -1 : 1;
            if (va < vb) return orderAsc ? -1 : 1;
            if (va > vb) return orderAsc ? 1 : -1;
            return 0;
          });
        }
        if (rangeFrom != null) out = out.slice(rangeFrom, rangeTo != null ? rangeTo + 1 : undefined);
        else if (limitN != null) out = out.slice(0, limitN);
        var total = out.length;
        var data = head ? [] : out;
        if (singleMode) {
          if (!total) {
            /* PostgREST: .single() con 0 filas es ERROR; .maybeSingle() NO
               (devuelve data:null, error:null). El fake las distingue desde
               el 16/12/2026 (lo que rompía el flujo de encuesta en el
               harness: ensureSurveyToken usa maybeSingle para "no hay
               encuesta todavía"). */
            if (maybeMode) {
              return Promise.resolve({ data: null, error: null, count: 0 }).then(resolve, reject);
            }
            return Promise.resolve({ data: null, error: { message: 'No rows found' }, count: 0 }).then(resolve, reject);
          }
          data = data[0];
        }
        return Promise.resolve({ data: data, error: null, count: countMode ? totalFiltrado : null })
          .then(resolve, reject);
      }
    };
    return q;
  }

  window.__FAKE_PG = {
    /* opts (opcional):
         mutate: true  -> update/insert/delete modifican el store en memoria
         rls: fn       -> (table, row) => boolean; false = la RLS filtra la fila */
    install: function (data, log, opts) {
      var store = data || {};
      var client = {
        from: function (table) {
          return makeQuery(table, store[table] || [], log, opts, store);
        },
        /* RPCs del harness: store.__rpc[nombre](params) → {data, error}.
           No existe en producción (es sólo el fake): permite correr las
           vistas que hoy usan mi_dia()/cierre_de_dia() sin tocar la base. */
        rpc: function (name, params) {
          var fn = store.__rpc && store.__rpc[name];
          if (typeof fn !== 'function') return Promise.resolve({ data: {}, error: null });
          return Promise.resolve(fn(params || {}));
        },
        auth: {
          getSession: function () { return Promise.resolve({ data: { session: null }, error: null }); },
          onAuthStateChange: function () { return { data: { subscription: { unsubscribe: function () {} } } }; }
        },
        channel: function () {
          return { on: function () { return this; }, subscribe: function () { return this; } };
        }
      };
      window.supabaseClient = client;
      /* Sólo para los behavioral: permite leer el estado en memoria después
         de una mutación (no existe en producción). */
      window.__FAKE_PG.store = function () { return store; };
      return client;
    }
  };
})();
