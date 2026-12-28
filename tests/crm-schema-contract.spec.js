// ============================================================
// Contrato de columnas del CRM — guard estático (25/12/2026)
// ------------------------------------------------------------
// Nació del incidente del detector lead↔propietario (Idea 1, 22/12):
// `_loadOwnerPhoneIndex` seleccionaba `owners.whatsapp`, columna que NO
// existe en producción. PostgREST responde error de columna, el loader
// ignoraba `r.error`, `data` quedaba null y el detector moría EN SILENCIO
// (persona_links con 0 filas y ninguna propuesta nunca). La clase de bug es
// la misma de 2026-10-20 ("código vs schema real"), pero en un SELECT: los
// falsos PostgREST de esa época eran INSERT/UPDATE; aquí el SELECT falla y
// el catch silencioso lo convierte en "la feature no hace nada".
//
// Qué hace: extrae de todos los admin-*.js cada `.from('T')` con su encadenado
// (select con embeds balanceados + claves de insert/update/upsert literales)
// y exige que TODA columna usada por `owners`, `crm_personas` y
// `persona_links` exista en las listas congeladas abajo (verificadas contra
// information_schema de producción el 25/12/2026). Si se agrega una columna
// nueva a esas tablas, actualizar la lista en el MISMO commit (doctrina del
// guard: mejor fallar que degradar en silencio).
// ============================================================
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/* information_schema.columns de producción, verificado 25/12/2026. */
const ALLOW = {
  owners: [
    'id', 'full_name', 'email', 'phone', 'dni_cuit', 'address', 'preferred_contact',
    'bank_name', 'cbu_cvu', 'alias_cbu', 'exclusive', 'notes', 'created_by',
    'created_at', 'updated_at', 'deleted_at', 'documents', 'exclusive_start',
    'exclusive_end', 'commission_sale', 'commission_rent', 'commission_split',
    'contract_notes', 'dni_expiry', 'cuit_expiry', 'agent_id', 'status',
    'status_reason', 'status_changed_at',
  ],
  crm_personas: [
    'id', 'tipo', 'full_name', 'phone', 'email', 'whatsapp', 'notes',
    'preferred_zone', 'dni_cuit', 'address', 'stage', 'source', 'operation_type',
    'owner_status', 'exclusive', 'exclusive_start', 'exclusive_end', 'agent_id',
    'next_followup_at', 'last_contacted_at', 'created_at', 'updated_at',
  ],
  persona_links: [
    'id', 'lead_id', 'owner_id', 'status', 'note', 'created_by', 'created_at', 'updated_at',
  ],
  /* Idea 2 (tabla + vista): verificado contra information_schema el 28/12/2026.
     La vista expone conteos/etapas/ids de dedup (lead_id/owner_id) que el
     contrato de búsqueda usa — si se agrega una columna, actualizar acá. */
  personas: [
    'id', 'full_name', 'email', 'phone', 'whatsapp', 'dni_cuit', 'preferred_contact',
    'notes', 'origin_ref', 'created_at', 'updated_at', 'deleted_at',
  ],
  personas_resumen: [
    'id', 'full_name', 'email', 'phone', 'whatsapp', 'dni_cuit', 'preferred_contact',
    'notes', 'origin_ref', 'created_at', 'updated_at', 'n_leads', 'n_owners',
    'lead_stages', 'lead_id', 'owner_id',
  ],
};

/* Parser del select: remueve los embeds balanceados INCLUDING el alias que
   precede a '(' (mismo parser que la auditoría de 25/12; los embeds no son
   columnas de la tabla padre). */
function selectCols(str) {
  let sel = '';
  let depth = 0;
  for (const ch of str) {
    if (ch === '(' && depth === 0) {
      sel = sel.replace(/[a-z_][a-z0-9_]*\s*$/, '').replace(/,\s*$/, '');
      depth++;
    } else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0) sel += ch;
  }
  return sel.split(',').map((c) => c.trim())
    .filter((c) => c && c !== '*' && !c.includes('!') && !c.includes('->') && /^[a-z_][a-z0-9_]*$/.test(c));
}

/* Ventana de un encadenado: hasta el próximo .from( (si no, un select de la
   consulta siguiente se atribuía a la tabla anterior — el falso positivo que
   costó la auditoría de 25/12). */
function windows(src, table) {
  const out = [];
  const re = new RegExp("\\.from\\('" + table + "'\\)", 'g');
  let m;
  while ((m = re.exec(src))) {
    /* La ventana termina en el próximo .from( O en el próximo .rpc( (un select
       de una llamada RPC no pertenece a la tabla anterior). */
    const nextFrom = src.indexOf('.from(', m.index + 10);
    const nextRpc = src.indexOf('.rpc(', m.index + 10);
    const cands = [nextFrom, nextRpc].filter((i) => i !== -1);
    const end = cands.length ? Math.min.apply(null, cands) : -1;
    out.push(src.slice(m.index, end === -1 ? m.index + 1600 : Math.min(end, m.index + 1600)));
  }
  return out;
}

test.describe('Contrato de columnas CRM (owners / crm_personas / persona_links)', () => {
  const files = fs.readdirSync(path.join(ROOT, 'assets/js')).filter((f) => f.startsWith('admin-') && f.endsWith('.js'));

  test('ningún admin-*.js usa columnas inexistentes en owners, crm_personas o persona_links', () => {
    const offenders = [];
    for (const f of files) {
      const src = read('assets/js/' + f);
      for (const [table, allowed] of Object.entries(ALLOW)) {
        for (const w of windows(src, table)) {
          const sel = w.match(/\.select\(\s*'([^']{0,600})'/);
          if (sel) {
            for (const c of selectCols(sel[1])) {
              if (!allowed.includes(c)) offenders.push(f + ' [' + table + ' select] ' + c);
            }
          }
          const wr = w.match(/\.(insert|upsert|update)\(\s*\{([\s\S]{0,600}?)\}\s*[,)]/);
          if (wr) {
            for (const km of wr[2].matchAll(/(^|[,{\s])([a-z_][a-z0-9_]*)\s*:/g)) {
              if (!allowed.includes(km[2])) offenders.push(f + ' [' + table + ' ' + wr[1] + '] ' + km[2]);
            }
          }
        }
      }
    }
    expect(offenders, 'columnas inexistentes en el contrato: ' + offenders.join(', ')).toEqual([]);
  });

  test('regresión del incidente: el índice de teléfonos del detector no selecciona owners.whatsapp', () => {
    const js = read('assets/js/admin-crm.js');
    let fn = js.slice(js.indexOf('async function _loadOwnerPhoneIndex'), js.indexOf('async function _findOwnerMatch'));
    /* Sin comentarios: el comentario del fix NOMBRA la columna prohibida y un
       guard que matchee texto crudo lo castiga a él (trampa documentada el
       13/12 en los guards del portal). */
    fn = fn.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(fn).not.toMatch(/whatsapp/);
    expect(fn).toMatch(/r\.error/); /* el error se lee: ya no muere en silencio */
  });

  test('getInitials escapa: las iniciales van a innerHTML en 7 avatares', () => {
    const js = read('assets/js/admin-crm.js');
    const fn = js.slice(js.indexOf('function getInitials('), js.indexOf('function getAvatarColor('));
    expect(fn).toMatch(/return esc\(out\)/);
  });

  test('las listas del contrato coinciden con las migraciones que crearon los objetos', () => {
    const m1 = read('supabase/migrations/20261222000001_crm_personas_unificadas.sql');
    expect(m1).toContain('CREATE OR REPLACE VIEW public.crm_personas');
    expect(m1).toMatch(/l\.whatsapp/); /* la vista SÍ expone whatsapp del lado lead */
    const m2 = read('supabase/migrations/20261222000001_crm_personas_unificadas.sql');
    expect(m2).toContain('status text NOT NULL DEFAULT');
    expect(ALLOW.owners).toContain('status_reason');
    expect(ALLOW.owners).not.toContain('whatsapp'); /* owners no tiene ese dato */
  });
});