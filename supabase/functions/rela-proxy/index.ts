// ============================================================
// rela-proxy — Edge Function autenticada (verify_jwt ON)
// Acciones de la integración Open RELA Argentina para el panel.
//  - Lectura: cualquier rol de panel activo.
//  - Escritura (publish/unpublish/config): rol super_admin.
//  - DRY_RUN: cfg.dry_run=TRUE o body.dry_run → valida y devuelve el
//    payload SIN tocar la API de RELA.
// Autocontenida (sin imports ../_shared): el deploy se hace por MCP.
// Doc: https://open-classifieds.notion.site/arg/rela/
// ============================================================

import { createClient } from 'npm:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SERVICE_ROLE_KEY') ?? '';
const WRITE_ROLES = ['super_admin'];
const RETRY_DELAYS_MS = [1000, 3000, 9000];
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

type Json = Record<string, unknown>;

const CORS_ALLOWED_ORIGINS = [
  'https://bienenhaus.com.ar',
  'https://www.bienenhaus.com.ar',
  'https://facuherrera23.github.io',
  'http://localhost:3000',
  'http://localhost:8788',
  'http://127.0.0.1:8788',
];

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const base: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Vary': 'Origin',
  };
  if (origin && CORS_ALLOWED_ORIGINS.includes(origin)) base['Access-Control-Allow-Origin'] = origin;
  return base;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }
function enc(s: string): string { return encodeURIComponent(s); }

// ---------------- Auth / roles ----------------

async function getProfile(supabase: ReturnType<typeof createClient>, req: Request) {
  const auth = req.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return null;
  const { data } = await supabase.auth.getUser(auth.slice(7));
  if (!data.user) return null;
  const { data: profile } = await supabase.from('profiles').select('role, is_active').eq('id', data.user.id).maybeSingle();
  if (!profile || !profile.is_active) return null;
  return profile as { role: string };
}

async function audit(supabase: ReturnType<typeof createClient>, action: string, metadata: Json, status: 'success' | 'error' = 'success') {
  await supabase.rpc('insert_audit_log', {
    p_user_id: null, p_role_snapshot: null, p_broker_id: null,
    p_action: action, p_module: 'rela',
    p_table_name: null, p_record_id: null,
    p_entity_type: null, p_entity_id: null, p_entity_label: null,
    p_old_data: null, p_new_data: null, p_changed_fields: null,
    p_metadata: metadata, p_status: status, p_error_code: null,
    p_ip: null, p_user_agent: null, p_session_id: null, p_request_id: crypto.randomUUID(),
  }).then(({ error }: { error: unknown }) => { if (error) console.error('[audit]', error); });
}

// ---------------- RELA client ----------------

class RelaError extends Error {
  status: number; body: unknown; retryable: boolean;
  constructor(message: string, status: number, body: unknown, retryable: boolean) {
    super(message); this.status = status; this.body = body; this.retryable = retryable;
  }
}

class RelaClient {
  supabase: ReturnType<typeof createClient>;
  baseUrl: string; clientId: string; clientSecret: string;
  constructor(supabase: ReturnType<typeof createClient>, baseUrl: string, clientId: string, clientSecret: string) {
    this.supabase = supabase; this.baseUrl = baseUrl; this.clientId = clientId; this.clientSecret = clientSecret;
  }
  async getToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh) {
      const { data } = await this.supabase.from('rela_tokens').select('access_token, expires_at').eq('id', true).maybeSingle();
      if (data && new Date(data.expires_at).getTime() - 5 * 60_000 > Date.now()) return data.access_token as string;
    }
    const q = new URLSearchParams({ grant_type: 'client_credentials', client_id: this.clientId, client_secret: this.clientSecret });
    const res = await fetch(`${this.baseUrl}/v1/application/login?${q.toString()}`, {
      method: 'POST', headers: { 'User-Agent': 'BienenhausCRM/1.0 (contacto@bienenhaus.com.ar)' },
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => null);
      throw new RelaError(`RELA login falló (${res.status})`, res.status, errBody, RETRYABLE_STATUSES.has(res.status));
    }
    const body = await res.json().catch(() => null);
    if (!body?.access_token) {
      throw new RelaError(`RELA login falló (${res.status})`, res.status, body, RETRYABLE_STATUSES.has(res.status));
    }
    const expiresAt = new Date(Date.now() + (Number(body.expires_in) > 0 ? Number(body.expires_in) : 86400) * 1000);
    await this.supabase.from('rela_tokens').upsert({ id: true, access_token: body.access_token, expires_at: expiresAt.toISOString(), obtained_at: new Date().toISOString() });
    await this.supabase.from('rela_config').update({ last_auth_at: new Date().toISOString(), last_error: null }).eq('id', true);
    return body.access_token as string;
  }
  async request<T = unknown>(method: string, path: string, body?: unknown, attempt = 0, refreshed = false): Promise<T> {
    const token = await this.getToken(refreshed);
    const startedAt = Date.now();

    // Sandbox AR: los endpoints bajo /v1/inmobiliarias/{codigo}/… rechazan el
    // Bearer header (invalid_token); hay que enviar también ?access_token=.
    const sep = path.includes('?') ? '&' : '?';
    const url = path.startsWith('/v1/inmobiliarias/')
      ? `${this.baseUrl}${path}${sep}access_token=${encodeURIComponent(token)}`
      : `${this.baseUrl}${path}`;

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'BienenhausCRM/1.0 (contacto@bienenhaus.com.ar)' },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
      });
    } catch (err) {
      if (attempt < RETRY_DELAYS_MS.length) { await sleep(RETRY_DELAYS_MS[attempt]); return this.request(method, path, body, attempt + 1, refreshed); }
      throw new RelaError(`RELA red: ${(err as Error).message}`, 0, null, true);
    }
    if (!res.ok) {
      const errText = await res.text();
      let errParsed: unknown = null;
      try { errParsed = errText ? JSON.parse(errText) : null; } catch { errParsed = { raw: errText }; }
      console.log(JSON.stringify({ module: 'rela', action: 'api_call', method, path, status: res.status, durationMs: Date.now() - startedAt, attempt }));
      if (res.status === 401 && !refreshed) return this.request(method, path, body, attempt, true);
      const retryable = RETRYABLE_STATUSES.has(res.status);
      if (retryable && attempt < RETRY_DELAYS_MS.length) { await sleep(RETRY_DELAYS_MS[attempt]); return this.request(method, path, body, attempt + 1, refreshed); }
      throw new RelaError(`RELA ${method} ${path} → ${res.status}`, res.status, errParsed, retryable);
    }
    const text = await res.text();
    let parsed: unknown = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { raw: text }; }
    console.log(JSON.stringify({ module: 'rela', action: 'api_call', method, path, status: res.status, durationMs: Date.now() - startedAt, attempt }));
    return parsed as T;
  }
}

// ---------------- Mapper BH → RELA (copia de _shared/rela.mapper.ts) ----------------

interface BhProperty {
  id: string; property_code: string | null; title: string | null; description: string | null;
  property_type: string | null; status: string | null; zone: string | null; address: string | null;
  price_usd: number | null; price_currency: string | null; area_m2: number | null;
  surface_covered: number | null; surface_total: number | null; rooms: number | null;
  bedrooms: number | null; bathrooms: number | null; garage_spaces: number | null;
  year_built: number | null; image_urls: string[] | null; video_url: string | null;
}
interface RelaCfg {
  codigoInmobiliaria?: string; plan?: string; contactoNombre?: string; contactoEmail?: string; contactoTelefono?: string;
  catalogMapping?: Record<string, string>;
  tipoPropiedadMap?: Record<string, { idTipo: string; idSubtipo?: string; idSubTipo?: string }>;
  ubicacionMap?: Record<string, string>;
}

function normalizeZone(zone: string): string {
  return zone.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
}
function isHttpUrl(u: string): boolean { return /^https?:\/\//i.test(u); }

/**
 * ¿La propiedad es publicable en RELA? Sólo 'venta' y 'alquiler'.
 * Una propiedad vendida NO es un bloqueo: queda fuera de la cola.
 * (Espejo de _shared/rela.mapper.ts — mantener los dos en paralelo.)
 */
function esPublicable(p: BhProperty): boolean {
  return p.status === 'venta' || p.status === 'alquiler';
}

function makeCodigoAviso(p: BhProperty): string {
  const base = (p.property_code && p.property_code.trim()) || `BH-${p.id.slice(0, 8)}`;
  return base.replace(/\s+/g, '-').slice(0, 60);
}

function validateForRela(p: BhProperty, cfg: RelaCfg): string[] {
  const errors: string[] = [];
  if (!cfg.codigoInmobiliaria) errors.push('Falta configurar el código de inmobiliaria de RELA (Portales → RELA).');
  if (!cfg.plan) errors.push('Falta configurar el plan de publicación RELA (tipoDePublicacion).');
  if (!p.title || !p.title.trim()) errors.push('No se puede publicar en RELA: falta el título de la propiedad.');
  else if (p.title.length > 80) errors.push('El título supera los 80 caracteres que acepta RELA (se truncaría).');
  if (!p.description || p.description.trim().length < 50) errors.push('No se puede publicar en RELA: la descripción debe tener al menos 50 caracteres.');
  const typeEntry = p.property_type ? cfg.tipoPropiedadMap?.[p.property_type] : undefined;
  if (!typeEntry?.idTipo) errors.push(`No hay mapeo RELA para el tipo de propiedad "${p.property_type || 'sin definir'}". Cargá el mapeo en Portales → RELA (catálogos).`);
  const ubId = p.zone ? cfg.ubicacionMap?.[normalizeZone(p.zone)] : undefined;
  if (!ubId) errors.push(`No hay idUbicacion RELA para la zona "${p.zone || 'sin definir'}". Sincronizá el catálogo de ubicaciones y mapeala en Portales → RELA.`);
  if (p.status !== 'venta' && p.status !== 'alquiler') errors.push(`La propiedad está en estado "${p.status || 'sin estado'}"; sólo se publican 'venta' o 'alquiler'.`);
  if (!p.price_usd || p.price_usd <= 0) errors.push('No se puede publicar en RELA: falta el precio o es 0 (WARN-0210 prohíbe precio 0).');
  if (!p.price_currency || !['USD', 'ARS'].includes(p.price_currency)) errors.push('Moneda no soportada: debe ser USD o ARS.');
  if (!p.surface_covered && !p.surface_total && !p.area_m2) errors.push('No se puede publicar en RELA: falta superficie (cubierta o total).');
  if ((p.image_urls || []).filter(isHttpUrl).length === 0) errors.push('No se puede publicar en RELA: no hay fotos con URL pública (http/https).');
  return errors;
}

function mapPropertyToRela(p: BhProperty, cfg: RelaCfg) {
  const typeEntry = cfg.tipoPropiedadMap![p.property_type as string];
  const ubId = cfg.ubicacionMap![normalizeZone(p.zone as string)];
  const cm = cfg.catalogMapping || {};
  const caracteristicas: Array<{ id: string; valor: string }> = [];
  const covered = p.surface_covered ?? p.area_m2 ?? null;
  const total = (p.surface_total && p.surface_total > 0) ? p.surface_total : covered;
  const addChar = (key: string, value: number | null) => {
    const id = cm[key];
    if (id && value !== null && value !== undefined && value > 0) caracteristicas.push({ id, valor: String(value) });
  };
  addChar('SUPERFICIE_TOTAL', total);
  addChar('SUPERFICIE_CUBIERTA', covered);
  addChar('AMBIENTES', p.rooms);
  addChar('DORMITORIOS', p.bedrooms);
  addChar('BANOS', p.bathrooms);
  addChar('GARAGE', p.garage_spaces);
  const imagenes = (p.image_urls || []).filter(isHttpUrl).slice(0, 50).map((url) => ({ urlImagenOriginal: url }));
  return {
    codigoAviso: makeCodigoAviso(p),
    publicador: {
      codigoInmobiliaria: cfg.codigoInmobiliaria as string,
      nombreDeContacto: cfg.contactoNombre || undefined,
      emailDeContacto: cfg.contactoEmail || undefined,
      telefonoDeContacto: cfg.contactoTelefono || undefined,
      emailAsesor: cfg.contactoEmail || undefined,
    },
    publicacion: { tipoDePublicacion: cfg.plan as string },
    titulo: (p.title as string).slice(0, 80),
    descripcion: p.description as string,
    tipoDePropiedad: (typeEntry.idSubTipo || typeEntry.idSubtipo)
      ? { idTipo: typeEntry.idTipo, idSubTipo: (typeEntry.idSubTipo ?? typeEntry.idSubtipo) as string }
      : { idTipo: typeEntry.idTipo },
    localizacion: { idUbicacion: ubId, direccion: p.address || undefined, codigoPostal: '', muestraMapa: 'EXACTO' },
    precios: [{ operacion: p.status === 'alquiler' ? 'ALQUILER' : 'VENTA', monto: String(p.price_usd), moneda: p.price_currency as string }],
    caracteristicas,
    multimedia: imagenes.length ? { imagenes } : {},
    claveReferencia: p.property_code || undefined,
  };
}

function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  const obj = v as Record<string, unknown>;
  return '{' + Object.keys(obj).sort().filter((k) => obj[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}
function hashPayload(payload: unknown): string {
  const str = stableStringify(payload);
  let h1 = 5381; let h2 = 52711;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = (h1 * 33) ^ c; h2 = (h2 * 31) ^ c; }
  return ((h1 >>> 0).toString(16) + (h2 >>> 0).toString(16)).padStart(16, '0');
}

// ---------------- Resolución del aviso REAL en RELA ----------------
// En producción los avisos de Bienenhaus pueden haber entrado por el panel o
// por el import XML de RELA: entonces su `codigoAviso` es NUMÉRICO (2460006…)
// o viene null, y nuestro código de propiedad vive en `claveInterna`.
// Un PUT a `/avisos/{nuestro_codigo}` en ese caso NO actualiza nada: RELA no
// encuentra ese código, intenta crear uno nuevo y el alta del posting falla
// con ERR-0500 "aviso_invalido" (entity: posting). Por eso el alta daba error
// y el update clavaba ERR-0400.
//
// Antes de escribir resolvemos contra qué aviso real hablamos:
//   1) GET /avisos/{nuestro_codigo}            → ya está asociado a nuestro CRM
//   2) /avisos/online/resumen por claveInterna → existe con OTRO código:
//        · codigoAviso propio  → se usa ese código (no se toca nada del aviso)
//        · codigoAviso null    → se ASOCIA (endpoint oficial §9 "Asociar
//          inmobiliarias") y pasa a llevar nuestro código
//   3) no aparece            → es un alta nueva.
type AvisoRemoto = {
  codigo: string;          // código con el que hay que pegarle a RELA
  idAviso: number | null;  // idAvisoNavplat (si lo conocemos)
  estado: string | null;   // 'ONLINE' | 'OFFLINE' | null
  origen: 'asociado' | 'codigo_remoto' | 'sin_asociar' | 'nuevo';
  /* AVISO FANTASMA (2026-12-01): GET 200 pero `publicacion` vacía y el aviso
     arrastra `ERR-0301` ("no esta online"). Son postings que NUNCA llegaron a
     publicarse y quedaron a medio crear: un PUT sobre ellos REVIVE el posting
     pero consume 1 crédito (medido: DA-P0001/DA-P0009) y a veces RELA lo
     rechaza con un ERR-0500 engañoso ("Elige el tipo de transaccion") aunque
     el payload sea correcto (HS-P0003). Por eso se marca: el alta/update lo
     trata como creación para el pre-check de créditos y el panel muestra el
     motivo real en vez de "Error 422". */
  zombie?: boolean;
};

async function listOnlineAvisos(client: RelaClient, codigoInmobiliaria: string): Promise<Array<Record<string, unknown>>> {
  const data = await client.request('GET', `/v1/inmobiliarias/${enc(codigoInmobiliaria)}/avisos/online/resumen`);
  if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
  const content = (data as { content?: unknown } | null)?.content;
  return Array.isArray(content) ? content as Array<Record<string, unknown>> : [];
}

async function resolveAvisoRemoto(
  client: RelaClient,
  codigoInmobiliaria: string,
  codigoPropiedad: string,
  opts: { asociar: boolean; online?: Array<Record<string, unknown>> },
): Promise<AvisoRemoto> {
  /* Espejo de `_shared/rela.ts` → resolveAviso (guard de drift en
     tests/rela-preflight.spec.js). El resumen de avisos ONLINE es la fuente
     de verdad y se trae UNA vez por corrida (`opts.online`). */
  const online = opts.online ?? await listOnlineAvisos(client, codigoInmobiliaria);

  /* 1) ¿está online? El código puede ser NUESTRO property_code (claveInterna)
     o el código propio de RELA (codigoAviso): los avisos importados por RELA
     traen un numérico (2460042) y la fila local guarda ese numérico. Con la
     búsqueda de antes (sólo claveInterna) esos avisos NO aparecían en el
     resumen → el sync los daba por OFFLINE, los pasaba a UNPUBLISHED y nunca
     les detectaba el drift (la cobertura los volvía a PUBLISHED y tapaba el
     problema). */
  const hit = online.find((x) =>
    String(x.claveInterna ?? '').trim() === codigoPropiedad
    || (x.codigoAviso != null && String(x.codigoAviso).trim() === codigoPropiedad));
  if (hit) {
    const codigoRemoto = hit.codigoAviso ? String(hit.codigoAviso) : null;
    const idAviso = hit.idAvisoNavplat != null ? Number(hit.idAvisoNavplat) : null;
    if (codigoRemoto && codigoRemoto !== codigoPropiedad) {
      // Aviso importado con código propio de RELA: se actualiza por ESE
      // código y no se toca su identidad.
      return { codigo: codigoRemoto, idAviso, estado: 'ONLINE', origen: 'codigo_remoto' };
    }
    if (codigoRemoto) {
      // El aviso YA tiene código propio (es el que nos pasaron, o es el
      // nuestro): no hay nada que asociar y su identidad no se toca.
      return { codigo: codigoRemoto, idAviso, estado: 'ONLINE', origen: 'codigo_remoto' };
    }
    if (idAviso && opts.asociar) {
      await client.request('PUT', `/v1/inmobiliarias/${enc(codigoInmobiliaria)}/avisos/${enc(codigoPropiedad)}/asociar/${enc(String(idAviso))}`);
      return { codigo: codigoPropiedad, idAviso, estado: 'ONLINE', origen: 'asociado' };
    }
    return { codigo: codigoPropiedad, idAviso, estado: 'ONLINE', origen: 'sin_asociar' };
  }

  /* 2) no está en el resumen: puede existir igual (publicación recién hecha
     que todavía no propagó al resumen, publicación caída o dada de baja)
     → NO es 'nuevo'.
     OJO: el cuerpo del aviso de RELA NO trae `idAviso` (trae `codigoAviso`),
     así que mirar sólo `av.idAviso` daba "no existe" → el sync volvía a
     PENDING un aviso que YA estaba ONLINE (medido el 1/12: los 8 avisos
     recién publicados) y el proxy pedía un crédito de más.
     El id real y la publicación están en `/avisos/{codigo}/status`
     (`idAvisoNavplat` + `publicacion`: 'SIMPLE'/'DESTACADO'/'HOME' = online,
     'OFFLINE' = dado de baja). */
  try {
    const av = await client.request('GET', `/v1/inmobiliarias/${enc(codigoInmobiliaria)}/avisos/${enc(codigoPropiedad)}`) as Record<string, unknown>;
    if (av && typeof av === 'object') {
      let idAviso = av.idAviso != null ? Number(av.idAviso) : null;
      let online = false;
      /* Un aviso con GET 200 pero `publicacion` vacía puede ser:
         a) una publicación recién creada que todavía no propagó al resumen, o
         b) un AVISO FANTASMA (nunca se publicó; arrastra ERR-0301).
         El discriminante es el error del status: sólo (b) lo trae. */
      let zombie = false;
      try {
        const st = await client.request('GET', `/v1/inmobiliarias/${enc(codigoInmobiliaria)}/avisos/${enc(codigoPropiedad)}/status`) as Record<string, unknown>;
        if (st?.idAvisoNavplat != null) idAviso = Number(st.idAvisoNavplat);
        const pub = String((st?.publicacion as string) || '').toUpperCase();
        online = !!pub && pub !== 'OFFLINE' && pub !== 'NULL' && pub !== 'UNDEFINED';
        const errores = Array.isArray(st?.errores) ? st.errores as Array<Record<string, unknown>> : [];
        zombie = !online && errores.some((e) => String(e?.messageCode || '').toUpperCase() === 'ERR-0301');
      } catch { /* sin status: se asume que no está online */ }
      return { codigo: codigoPropiedad, idAviso, estado: online ? 'ONLINE' : 'OFFLINE', origen: 'asociado', zombie };
    }
  } catch (err) {
    /* Sólo un 404 (no existe con nuestro código) o un 403 (existe pero no se
       puede leer con este código) son concluyentes. Con un 500 transitorio NO
       se puede afirmar que sea nuevo: si se tratara como 'nuevo', el panel
       publicaría un aviso paralelo sobre el mismo código. */
    const status = (err as { status?: number }).status;
    if (status === 403) return { codigo: codigoPropiedad, idAviso: null, estado: 'OFFLINE', origen: 'asociado' };
    if (status != null && status !== 404) throw err;
  }

  return { codigo: codigoPropiedad, idAviso: null, estado: null, origen: 'nuevo' };
}

// ---------------- Config / data loaders ----------------

async function loadConfig(supabase: ReturnType<typeof createClient>) {
  const { data, error } = await supabase.from('rela_config').select('*').eq('id', true).single();
  if (error) throw new Error('rela_config no disponible: ' + error.message);
  const mapped: RelaCfg = {
    codigoInmobiliaria: data.codigo_inmobiliaria || undefined,
    plan: data.plan_default || undefined,
    contactoNombre: data.contacto_nombre || undefined,
    contactoEmail: data.contacto_email || undefined,
    contactoTelefono: data.contacto_telefono || undefined,
    catalogMapping: data.catalog_mapping || {},
    tipoPropiedadMap: data.tipo_propiedad_map || {},
    ubicacionMap: data.ubicacion_map || {},
  };
  return { row: data, mapped };
}

async function loadProperty(supabase: ReturnType<typeof createClient>, propertyId: string): Promise<BhProperty> {
  const { data, error } = await supabase
    .from('properties')
    .select('id, property_code, title, description, property_type, status, zone, address, price_usd, price_currency, area_m2, surface_covered, surface_total, rooms, bedrooms, bathrooms, garage_spaces, year_built, image_urls, video_url')
    .eq('id', propertyId)
    .is('deleted_at', null)
    .single();
  if (error || !data) throw new Error('Propiedad no encontrada');
  return data as BhProperty;
}

/* P0-5 (2026-11-27): el fallback SILENCIOSO a sandbox era el bug.
   Diagnóstico: `base_url` vacío en la config ⇒ la función caía a
   `api-zp-sandbox-open.navent.com` sin avisar. El panel mostraba "RELA
   caído" cuando en realidad estaba pegado al ambiente equivocado, y nadie
   sabía en qué ambiente estaba publicando.
   Ahora el ambiente es EXPLÍCITO: sin `base_url` no hay cliente, y si el
   host no corresponde al `environment` configurado, se corta con un error
   claro en vez de publicar (o fallar) en el ambiente equivocado. */
const RELA_HOST_PROD = 'api-zp-open.navent.com';
const RELA_HOST_SANDBOX = 'api-zp-sandbox-open.navent.com';

function makeClient(supabase: ReturnType<typeof createClient>, cfgRow: Record<string, unknown>): RelaClient {
  const clientId = Deno.env.get('RELA_CLIENT_ID');
  const clientSecret = Deno.env.get('RELA_CLIENT_SECRET');
  if (!clientId || !clientSecret) throw new RelaError('Faltan credenciales RELA (RELA_CLIENT_ID / RELA_CLIENT_SECRET)', 500, null, false);
  const baseUrl = String((cfgRow.base_url as string) || Deno.env.get('RELA_BASE_URL') || '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    throw new RelaError(
      'RELA sin URL base: configurá la URL en Portales → Open RELA (sandbox: ' + RELA_HOST_SANDBOX + ', producción: ' + RELA_HOST_PROD + ')',
      500, null, false,
    );
  }
  const environment = String((cfgRow.environment as string) || '').trim().toLowerCase();
  const isProdHost = baseUrl.includes(RELA_HOST_PROD);
  const isSandboxHost = baseUrl.includes(RELA_HOST_SANDBOX);
  if (environment === 'production' && !isProdHost) {
    throw new RelaError('RELA: el ambiente configurado es "production" pero la URL apunta a otro host (' + baseUrl + ')', 500, null, false);
  }
  if (environment === 'sandbox' && !isSandboxHost) {
    throw new RelaError('RELA: el ambiente configurado es "sandbox" pero la URL apunta a otro host (' + baseUrl + ')', 500, null, false);
  }
  if (!environment && !isProdHost && !isSandboxHost) {
    throw new RelaError('RELA: la URL base no es un host conocido de RELA (' + baseUrl + ')', 500, null, false);
  }
  return new RelaClient(supabase, baseUrl, clientId, clientSecret);
}

// ---------------- Handler ----------------

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req) });

  let res: Response;
  try {
    res = await handleRequest(req);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error interno';
    res = json({ ok: false, error: message }, 500);
  }
  const headers = { ...Object.fromEntries(res.headers), ...corsHeaders(req) };
  return new Response(res.body, { status: res.status, headers });
});

async function handleRequest(req: Request): Promise<Response> {

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const correlationId = crypto.randomUUID();

  try {
    const profile = await getProfile(supabase, req);
    if (!profile) return json({ error: 'No autorizado' }, 401);

    let body: Json = {};
    if (req.method === 'POST') body = (await req.json().catch(() => ({}))) as Json;
    else body = Object.fromEntries(new URL(req.url).searchParams.entries());
    const action = String(body.action || '');
    const { row: cfgRow, mapped: cfg } = await loadConfig(supabase);

    if (action === 'status') {
      const { data } = await supabase.rpc('rela_portal_status');
      return json({ ok: true, status: data, credentials_configured: !!(Deno.env.get('RELA_CLIENT_ID') && Deno.env.get('RELA_CLIENT_SECRET')) });
    }
    /* PREFLIGHT: "¿qué avisos quedan listos para publicar?"
       Sólo lectura: NO llama a RELA y NO escribe listings. Clasifica todas
       las propiedades en 3 grupos honestos:
         · listo          → publicable y sin errores
         · bloqueado     → publicable pero le falta algo (con el motivo)
         · no publicable → vendida/alquilada/pausada (no es un bloqueo)
       También lista las ZONAS que falta mapear y qué avisos dependen de
       cada una (para resolverlas de una sola vez). */
    if (action === 'preflight') {
      const { data: props, error: pErr } = await supabase
        .from('properties')
        .select('id, property_code, title, description, property_type, status, zone, address, price_usd, price_currency, area_m2, surface_covered, surface_total, rooms, bedrooms, bathrooms, garage_spaces, year_built, image_urls, video_url')
        .is('deleted_at', null)
        .limit(1000);
      if (pErr) return json({ ok: false, error: pErr.message }, 500);
      const lista = (props || []) as BhProperty[];
      const detalle: Array<Record<string, unknown>> = [];
      const zonasSinMapeo = new Map<string, string[]>();
      let publicables = 0;
      let listos = 0;
      let bloqueados = 0;
      let noPublicables = 0;
      for (const p of lista) {
        const codigo = p.property_code || p.id.slice(0, 8);
        if (!esPublicable(p)) {
          noPublicables++;
          detalle.push({ codigo, estado: p.status, zona: p.zone, publicable: false, errores: [] });
          continue;
        }
        publicables++;
        const errores = validateForRela(p, cfg);
        if (errores.length) {
          bloqueados++;
          detalle.push({ codigo, estado: p.status, zona: p.zone, publicable: true, errores });
          const z = p.zone ? normalizeZone(p.zone) : '';
          if (z && !cfg.ubicacionMap?.[z]) {
            const listaZona = zonasSinMapeo.get(z) || [];
            listaZona.push(codigo);
            zonasSinMapeo.set(z, listaZona);
          }
        } else {
          listos++;
          detalle.push({ codigo, estado: p.status, zona: p.zone, publicable: true, errores: [] });
        }
      }
      return json({
        ok: true,
        total: lista.length,
        publicables,
        listos,
        bloqueados,
        no_publicables: noPublicables,
        detalle,
        zonas_sin_mapeo: [...zonasSinMapeo.entries()].map(([zona, codigos]) => ({ zona, codigos })),
      });
    }
    if (action === 'config_get') return json({ ok: true, config: cfgRow });
    if (action === 'catalogs_list') {
      const { data } = await supabase.from('rela_catalog_cache').select('catalog, fetched_at');
      return json({ ok: true, catalogs: data || [] });
    }
    if (action === 'catalogs_get') {
      const name = String(body.catalog || '');
      if (!name) return json({ error: 'Falta catalog' }, 400);
      const { data } = await supabase.from('rela_catalog_cache').select('payload, fetched_at').eq('catalog', name).maybeSingle();
      return json({ ok: true, catalog: name, data: data?.payload ?? null, fetched_at: data?.fetched_at ?? null });
    }
    if (action === 'listing_get') {
      const propertyId = String(body.property_id || '');
      const { data } = await supabase.from('rela_listings').select('*').eq('property_id', propertyId).maybeSingle();
      return json({ ok: true, listing: data });
    }
    if (action === 'events_list') {
      const { data } = await supabase.from('rela_webhook_events')
        .select('id, event_id, tipo_evento, referencia, processed, process_error, lead_id, received_at')
        .order('received_at', { ascending: false }).limit(50);
      return json({ ok: true, events: data || [] });
    }

    if (action === 'dry_run' || action === 'publish' || action === 'update') {
      if (action !== 'dry_run' && !WRITE_ROLES.includes(profile.role)) return json({ error: 'Tu rol no permite publicar en RELA' }, 403);
      const propertyId = String(body.property_id || '');
      if (!propertyId) return json({ error: 'Falta property_id' }, 400);

      const property = await loadProperty(supabase, propertyId);
      const errors = validateForRela(property, cfg);
      if (errors.length) {
        /* 2026-11-07: antes, CUALQUIER error pisaba la fila a BLOCKED. Eso:
             a) creaba 13 filas basura por propiedades ya vendidas (no son
                bloqueos: nunca se publican), y
             b) si el aviso estaba PUBLISHED, un dry-run lo tapaba y se
                perdía el estado real de una publicación viva.
           Ahora: no se crea fila para lo que no es publicable, y una fila
           publicada nunca se pisa a BLOCKED. */
        const { data: actual } = await supabase
          .from('rela_listings')
          .select('id, status')
          .eq('property_id', propertyId)
          .maybeSingle();
        if (!esPublicable(property)) {
          return json({
            ok: false,
            no_publicable: true,
            estado_propiedad: property.status,
            aviso: (actual?.status === 'PUBLISHED' || actual?.status === 'UPDATE_PENDING')
              ? 'La propiedad ya no es publicable: despublicá el aviso de RELA con el botón "Despublicar".'
              : 'La propiedad no es publicable (no está en venta ni en alquiler): no se genera aviso.',
            errors: [],
          }, 200);
        }
        if (actual?.status === 'PUBLISHED' || actual?.status === 'UPDATE_PENDING') {
          // También un UPDATE_PENDING: el aviso está ONLINE (lo que está
          // pendiente es el contenido, no la publicación) → no se pisa a
          // BLOCKED, se avisa que hay que actualizar.
          return json({
            ok: false,
            blocked: true,
            published: true,
            aviso: 'El aviso ya está publicado en RELA: no se pisa el estado. Corregí los datos y usá "Actualizar".',
            errors,
          }, 200);
        }
        await supabase.from('rela_listings').upsert({
          property_id: propertyId, codigo_aviso: makeCodigoAviso(property),
          status: 'BLOCKED', last_error: errors.join(' | '), last_sync_at: new Date().toISOString(),
        }, { onConflict: 'property_id' });
        return json({ ok: false, blocked: true, errors }, 200);
      }

      const payload = mapPropertyToRela(property, cfg);
      const payloadHash = hashPayload(payload);
      const { data: existing } = await supabase.from('rela_listings').select('*').eq('property_id', propertyId).maybeSingle();

      if (action === 'dry_run' || body.dry_run === true || cfgRow.dry_run) {
        return json({ ok: true, dry_run: true, codigo_aviso: payload.codigoAviso, payload, payload_hash: payloadHash, would_be: existing ? 'update' : 'create', note: 'DRY_RUN activo: no se envió nada a RELA.' });
      }

      if (action === 'update' && existing?.status === 'PUBLISHED' && existing?.payload_hash === payloadHash) {
        return json({ ok: true, skipped: true, reason: 'Sin cambios (payload hash idéntico)' });
      }

      const client = makeClient(supabase, cfgRow);

      // Resolver contra qué aviso REAL de RELA escribimos (ver
      // resolveAvisoRemoto). Si el aviso existe con otro código (importado
      // por RELA) o todavía no está asociado a nuestro CRM, el PUT tiene que
      // ir contra ese aviso: mandar nuestro código a ciegas creaba un aviso
      // paralelo y el posting moría con ERR-0500.
      const remoto = await resolveAvisoRemoto(client, cfgRow.codigo_inmobiliaria, payload.codigoAviso, { asociar: true });

      /* GUARD DE FOTOS (2026-11-30): un PUT reemplaza la lista COMPLETA de
         `multimedia.imagenes`. Si el aviso tiene más fotos en RELA de las que
         tiene el CRM, la actualización las borra (caso real: DA-P0017 tiene
         19 fotos en RELA y 10 en el CRM). Antes el botón "Actualizar" lo
         hacía en silencio y se perdían fotos de un aviso vivo.
         Ahora se lee el aviso remoto y, si nuestro payload tiene menos fotos,
         se corta con un error claro en vez de perder fotos. */
      const fotosCrm = Array.isArray((payload.multimedia as { imagenes?: unknown[] } | undefined)?.imagenes)
        ? (payload.multimedia as { imagenes: unknown[] }).imagenes.length
        : 0;
      let remotoAviso: Record<string, unknown> | null = null;
      const codigoInm = String((cfgRow as Record<string, unknown>).codigo_inmobiliaria || '');
      try {
        remotoAviso = await client.request(
          'GET',
          `/v1/inmobiliarias/${enc(codigoInm)}/avisos/${enc(remoto.codigo)}`,
        ) as Record<string, unknown>;
      } catch { /* sin detalle: no se puede comparar, se sigue */ }
      const fotosRemotasRaw = (remotoAviso?.multimedia as { imagenes?: Array<{ urlImagenOriginal?: string | null }> } | undefined)?.imagenes;
      const fotosRemotas = Array.isArray(fotosRemotasRaw)
        ? fotosRemotasRaw.filter((f) => String(f?.urlImagenOriginal || '').trim() !== '').length
        : 0;

      /* PLAN: una actualización NO degrada el aviso. Los avisos importados
         por RELA pueden estar en DESTACADO/HOME y nuestro mapper manda
         siempre `plan_default` (SIMPLE): mandar eso los bajaba de plan (y
         con 0 créditos DESTACADO/HOME, el aviso se caía). Se conserva el
         plan que ya tiene el aviso. */
      const planRemoto = (remotoAviso?.publicacion as { tipoDePublicacion?: string } | undefined)?.tipoDePublicacion;
      if (planRemoto && planRemoto !== payload.publicacion.tipoDePublicacion) {
        payload.publicacion.tipoDePublicacion = planRemoto;
      }

      /* CARACTERÍSTICAS: el PUT reemplaza la lista COMPLETA. Los avisos
         importados por RELA tienen características que el CRM no modela
         ("Luminoso", "Descubierta", amenities, CFT y CON1): mandando sólo las
         nuestras se perdían (medido: DA-P0015 pasó de 9 a 6 al actualizarlo).
         Se MERGEAN: las del CRM mandan (es la fuente de verdad) y las que
         sólo tiene RELA se conservan.
         OJO: el `payload_hash` NO se recalcula acá a propósito: es el hash
         del payload CANÓNICO (el que calcula el sync) y tiene que seguir
         siendo comparable. Los ajustes "preservar lo remoto" (plan y
         características) no cambian lo que el CRM quiere publicar. */
      const caracRemotas = Array.isArray(remotoAviso?.caracteristicas)
        ? (remotoAviso!.caracteristicas as Array<{ id: string | number; valor: string }>)
          .map((c) => ({ id: String(c.id), valor: String(c.valor ?? '') }))
        : [];
      if (caracRemotas.length) {
        const idsNuestras = new Set((payload.caracteristicas || []).map((c) => String(c.id)));
        const extra = caracRemotas.filter((c) => !idsNuestras.has(String(c.id)));
        if (extra.length) payload.caracteristicas = [...(payload.caracteristicas || []), ...extra];
      }

      if (fotosRemotas > fotosCrm) {
        const mensaje = `El aviso en RELA tiene ${fotosRemotas} fotos y la propiedad sólo ${fotosCrm}: actualizarlo eliminaría ${fotosRemotas - fotosCrm} foto(s). Cargá las fotos faltantes en la propiedad y volvé a intentarlo.`;
        await supabase.from('rela_listings').update({
          status: 'ERROR', last_error: mensaje, last_sync_at: new Date().toISOString(),
        }).eq('property_id', propertyId);
        await audit(supabase as never, 'rela_update_blocked_fotos', {
          property_id: propertyId, codigo_aviso: remoto.codigo,
          fotos_remotas: fotosRemotas, fotos_crm: fotosCrm, correlationId,
        }, 'error');
        return json({
          ok: false, blocked: true, code: 'RELA_FOTOS_PERDIDAS',
          error: mensaje, fotos_remotas: fotosRemotas, fotos_crm: fotosCrm,
        }, 409);
      }

      /* Sólo hace falta crédito cuando el aviso NO existe todavía. La
         condición es la RESOLUCIÓN, no el estado de la fila local: si el
         aviso existe (origen 'asociado'/'codigo_remoto') y la fila local
         quedó vieja (PENDING), el update es una publicación en firme y no
         debe depender de que queden créditos (con 0 créditos, el botón
         "Actualizar" se negaba a tocar un aviso vivo).
         OJO con el AVISO FANTASMA (`remoto.zombie`): un PUT sobre él REVIVE
         el posting y consume 1 crédito igual que un alta (medido el 1/12 con
         DA-P0001/DA-P0009) → también tiene que pasar por el pre-check. Antes
         no lo hacía (era 'asociado') y con 0 créditos RELA contestaba un
         ERR-0500 engañoso ("Elige el tipo de transaccion") que parecía un
         problema de payload. */
      if (remoto.origen === 'nuevo' || remoto.zombie) {
        const disp = (await client.request('GET', `/v1/inmobiliarias/${enc(cfgRow.codigo_inmobiliaria)}/disponibilidad`)) as { disponibles?: Array<{ planDePublicacion: string; cantidadDisponible: number }> } | null;
        const plan = (disp?.disponibles || []).find((d) => d.planDePublicacion === cfg.plan);
        if (plan && Number(plan.cantidadDisponible) <= 0) {
          const motivo = remoto.zombie
            ? `Sin créditos RELA para el plan ${cfg.plan} (ERR-0502). Este aviso está en RELA como "fantasma" (ERR-0301, nunca se publicó): revivirlo consume 1 crédito.`
            : `Sin créditos RELA para el plan ${cfg.plan} (ERR-0502)`;
          throw new RelaError(motivo, 422, disp, false);
        }
      }

      /* OJO: el `payload_hash` NO se escribe acá (antes sí). Es el hash de
         lo que RELA aceptó, no de lo que le mandamos: si el PUT falla, el
         hash viejo tiene que sobrevivir para que el sync siga viendo el
         drift y el aviso quede UPDATE_PENDING en vez de "al día" con un
         contenido que nunca llegó a publicarse. */
      await supabase.from('rela_listings').upsert({
        property_id: propertyId, codigo_aviso: remoto.codigo,
        status: action === 'publish' ? 'SYNCING' : 'UPDATING',
        // El plan EFECTIVO (el del aviso remoto si se preservó, si no el de
        // la config): el panel muestra esta columna y con `cfg.plan` los
        // avisos DESTACADO/HOME figuraban como SIMPLE.
        plan: payload.publicacion.tipoDePublicacion,
        last_sync_at: new Date().toISOString(),
      }, { onConflict: 'property_id' });

      try {
        // Si el aviso tiene un código propio de RELA, ese código manda: el
        // `codigoAviso` del body tiene que coincidir con el de la URL.
        const remotePayload = remoto.origen === 'codigo_remoto'
          ? { ...payload, codigoAviso: remoto.codigo }
          : payload;
        const resp = (await client.request('PUT', `/v1/inmobiliarias/${enc(cfgRow.codigo_inmobiliaria)}/avisos/${enc(remoto.codigo)}`, remotePayload)) as Record<string, unknown> | Array<Record<string, unknown>>;
        const arr = (Array.isArray(resp) ? resp[0] : resp) as Record<string, unknown> | undefined;
        const relaErrors = (arr?.errors as unknown[]) || [];
        const warnings = (arr?.warnings as unknown[]) || [];
        const remoteStatus = (arr?.estado as string) || null;
        const idAviso = (arr?.idAviso as number) ?? remoto.idAviso;
        const failed = relaErrors.length > 0 || arr?.error === true;
        const published = !failed && remoteStatus === 'ONLINE';

        /* El motivo REAL del rechazo tiene que llegar al panel. Antes el 422
           sólo traía `errors` (sin `error`), así que `relaApiCall` mostraba
           "Error 422" y el ERR-0500 de RELA quedaba escondido en la tabla. */
        const errorText = (relaErrors as Array<{ messageCode?: string; messageText?: string }>)
          .map((e) => `${e.messageCode}: ${e.messageText}`)
          .join(' | ');
        const errorDetalle = failed && remoto.zombie
          ? `Aviso fantasma en RELA (ERR-0301: nunca estuvo online): RELA rechazó la publicación. Si vuelve a fallar, hay que borrarlo desde el panel de ZonaProp.${errorText ? ' ' + errorText : ''}`
          : errorText;

        const update: Json = {
          status: failed ? 'ERROR' : published ? 'PUBLISHED' : 'UPDATE_PENDING',
          remote_status: remoteStatus, id_aviso_navplat: idAviso, last_warnings: warnings,
          last_error: failed ? errorDetalle : null,
          last_sync_at: new Date().toISOString(), remote_snapshot: arr,
        };
        if (published && !existing?.published_at) update.published_at = new Date().toISOString();
        // El hash se graba SOLO si RELA aceptó el aviso (ver nota del
        // upsert). El contador del auto-push se rearma acá también: un aviso
        // que el dueño arregla a mano vuelve a participar del auto-push.
        if (!failed) { update.payload_hash = payloadHash; update.auto_push_attempts = 0; }
        await supabase.from('rela_listings').update(update).eq('property_id', propertyId);

        await audit(supabase, action === 'publish' ? 'rela_publish' : 'rela_update', {
          property_id: propertyId, codigo_aviso: remoto.codigo, aviso_origen: remoto.origen,
          aviso_zombie: !!remoto.zombie,
          outcome: failed ? 'error' : remoteStatus, warnings: warnings.length, correlationId,
        }, failed ? 'error' : 'success');

        return json({ ok: !failed, error: failed ? errorDetalle : undefined, codigo_aviso: remoto.codigo, codigo_propiedad: payload.codigoAviso, aviso_origen: remoto.origen, aviso_zombie: !!remoto.zombie, remote_status: remoteStatus, id_aviso: idAviso, errors: relaErrors, warnings }, failed ? 422 : 200);
      } catch (err) {
        const base = err instanceof RelaError ? err.message : (err as Error).message;
        /* Si el aviso es un FANTASMA (ERR-0301), el error crudo de RELA
           (p. ej. ERR-0500 "Elige el tipo de transaccion") no dice nada útil:
           se anexa la causa real y la salida (borrarlo desde ZonaProp). */
        const message = remoto.zombie
          ? `${base} · Aviso fantasma en RELA (ERR-0301: nunca estuvo online): si el error persiste, borralo desde el panel de ZonaProp.`
          : base;
        await supabase.from('rela_listings').update({ status: 'ERROR', last_error: message, last_sync_at: new Date().toISOString() }).eq('property_id', propertyId);
        await audit(supabase, `rela_${action}_error`, { property_id: propertyId, error: message, aviso_zombie: !!remoto.zombie, correlationId }, 'error');
        return json({ ok: false, error: message, aviso_zombie: !!remoto.zombie }, err instanceof RelaError && err.status ? err.status : 502);
      }
    }

    if (action === 'unpublish') {
      if (!WRITE_ROLES.includes(profile.role)) return json({ error: 'Tu rol no permite despublicar en RELA' }, 403);
      const propertyId = String(body.property_id || '');
      const { data: listing } = await supabase.from('rela_listings').select('*').eq('property_id', propertyId).maybeSingle();
      if (!listing) return json({ ok: true, skipped: true, reason: 'La propiedad no tiene aviso en RELA' });

      if (cfgRow.dry_run || body.dry_run === true) {
        return json({ ok: true, dry_run: true, note: 'DRY_RUN: no se dio de baja el aviso', codigo_aviso: listing.codigo_aviso });
      }

      const client = makeClient(supabase, cfgRow);
      try {
        // El aviso puede estar con el código de RELA (numérico) y no con el
        // nuestro: se resuelve por claveInterna antes de dar de baja.
        const remoto = await resolveAvisoRemoto(client, cfgRow.codigo_inmobiliaria, String(listing.codigo_aviso), { asociar: true });
        const resp = (await client.request('DELETE', `/v1/inmobiliarias/${enc(cfgRow.codigo_inmobiliaria)}/avisos/${enc(remoto.codigo)}`)) as Record<string, unknown>[] | Record<string, unknown>;
        const arr = (Array.isArray(resp) ? resp[0] : resp) as Record<string, unknown> | undefined;
        const relaErrors = (arr?.errors as unknown[]) || [];
        const failed = relaErrors.length > 0 || arr?.error === true;
        const remoteStatus = (arr?.estado as string) || null;

        await supabase.from('rela_listings').update({
          status: failed ? 'ERROR' : 'UNPUBLISHED',
          remote_status: remoteStatus,
          unpublished_at: failed ? null : new Date().toISOString(),
          last_error: failed ? (relaErrors as Array<{ messageCode?: string; messageText?: string }>).map((e) => `${e.messageCode}: ${e.messageText}`).join(' | ') : null,
          last_sync_at: new Date().toISOString(),
        }).eq('property_id', propertyId);

        await audit(supabase, 'rela_unpublish', { property_id: propertyId, codigo_aviso: remoto.codigo, outcome: failed ? 'error' : remoteStatus, correlationId }, failed ? 'error' : 'success');
        return json({ ok: !failed, codigo_aviso: remoto.codigo, remote_status: remoteStatus, errors: relaErrors }, failed ? 422 : 200);
      } catch (err) {
        const message = err instanceof RelaError ? err.message : (err as Error).message;
        await supabase.from('rela_listings').update({ status: 'ERROR', last_error: message }).eq('property_id', propertyId);
        await audit(supabase, 'rela_unpublish_error', { property_id: propertyId, error: message, correlationId }, 'error');
        return json({ ok: false, error: message }, err instanceof RelaError && err.status ? err.status : 502);
      }
    }

    if (action === 'reconcile' || action === 'sync_state') {
      if (!WRITE_ROLES.includes(profile.role)) return json({ error: 'Sin permiso' }, 403);
      const client = makeClient(supabase, cfgRow);
      const { data: listings } = await supabase.from('rela_listings').select('id, property_id, codigo_aviso, status').in('status', ['PUBLISHED', 'UPDATE_PENDING', 'ERROR', 'SYNCING']);
      /* El resumen de avisos online se trae UNA vez para toda la corrida:
         antes cada aviso repetía el GET (mismo payload) y RELA terminaba
         rechazando las últimas llamadas por rate-limit. */
      let online: Array<Record<string, unknown>> = [];
      let onlineError: string | null = null;
      try {
        online = await listOnlineAvisos(client, cfgRow.codigo_inmobiliaria);
      } catch (err) {
        onlineError = (err as Error).message;
      }
      const jobs = (listings || []).map(async (l) => {
        try {
          // reconcile NO toca RELA: resuelve por claveInterna sin asociar.
          const remoto = await resolveAvisoRemoto(client, cfgRow.codigo_inmobiliaria, String(l.codigo_aviso), { asociar: false, online });
          if (remoto.origen === 'nuevo' || remoto.origen === 'sin_asociar') {
            await supabase.from('rela_listings').update({
              remote_status: remoto.estado, id_aviso_navplat: remoto.idAviso,
              last_sync_at: new Date().toISOString(),
              last_error: remoto.origen === 'nuevo' ? 'El aviso no existe en RELA (código ' + l.codigo_aviso + ')' : null,
              status: remoto.origen === 'nuevo' ? 'PENDING' : l.status,
            }).eq('id', l.id);
            return { codigo_aviso: l.codigo_aviso, origen: remoto.origen, remote_status: remoto.estado } as Json;
          }
          const aviso = (await client.request('GET', `/v1/inmobiliarias/${enc(cfgRow.codigo_inmobiliaria)}/avisos/${enc(remoto.codigo)}`)) as Record<string, unknown>;
          /* OJO: `aviso.estado` devuelve 'PROCESADO' (el estado del aviso en
             el backend), NO 'ONLINE'/'OFFLINE'. El online/offline real sale
             del resumen (`remoto.estado`). */
          await supabase.from('rela_listings').update({
            codigo_aviso: remoto.codigo,
            remote_status: remoto.estado,
            id_aviso_navplat: remoto.idAviso ?? (aviso?.idAviso as number) ?? null,
            remote_snapshot: aviso,
            last_sync_at: new Date().toISOString(),
            // Aviso ONLINE y sin error → se borra el `last_error` viejo (el
            // panel mostraba "ERR-0500..." en avisos que están publicados).
            // Con UPDATE_PENDING/ERROR NO se borra: ahí el error es el
            // motivo por el que hay que volver a publicar.
            ...(remoto.estado === 'ONLINE' && l.status !== 'UPDATE_PENDING' && l.status !== 'ERROR' ? { last_error: null } : {}),
            // Un UPDATE_PENDING/ERROR no se pisa a PUBLISHED: el aviso está
            // online pero el payload local cambió (falta re-publicar) o la
            // última republicación falló.
            status: remoto.estado === 'ONLINE'
              ? (l.status === 'UPDATE_PENDING' || l.status === 'ERROR' ? l.status : 'PUBLISHED')
              : remoto.estado === 'OFFLINE' ? 'UNPUBLISHED' : l.status,
          }).eq('id', l.id);
          return { codigo_aviso: remoto.codigo, origen: remoto.origen, remote_status: remoto.estado } as Json;
        } catch (err) {
          return { codigo_aviso: l.codigo_aviso, error: (err as Error).message } as Json;
        }
      });
      const results: Json[] = await Promise.all(jobs);
      await supabase.from('rela_config').update({ last_sync_at: new Date().toISOString() }).eq('id', true);
      return json({ ok: true, reconciled: results, online_avisos: online.length, ...(onlineError ? { online_error: onlineError } : {}) });
    }

    if (action === 'stock') {
      const client = makeClient(supabase, cfgRow);
      const data = await client.request('GET', `/v1/inmobiliarias/${enc(cfgRow.codigo_inmobiliaria)}/disponibilidad`);
      return json({ ok: true, stock: data });
    }

    if (action === 'catalogs_sync') {
      if (!WRITE_ROLES.includes(profile.role)) return json({ error: 'Sin permiso' }, 403);
      const client = makeClient(supabase, cfgRow);
      const endpoints: Array<[string, string]> = [
        ['ubicaciones_root', '/v1/ubicaciones'],
        ['tipopropiedades', '/v1/tipopropiedades'],
        ['planes', '/v1/publicacion/planes'],
        ['operaciones', '/v1/operaciones'],
        ['monedas', '/v1/monedas'],
      ];
      const synced: string[] = [];
      const failed: Record<string, string> = {};
      const jobs = endpoints.map(async ([name, path]) => {
        try {
          const payload = await client.request('GET', path);
          await supabase.from('rela_catalog_cache').upsert({ catalog: name, payload, fetched_at: new Date().toISOString() });
          return { name, ok: true as const };
        } catch (err) { return { name, ok: false as const, error: (err as Error).message }; }
      });
      for (const r of await Promise.all(jobs)) {
        if (r.ok) synced.push(r.name); else failed[r.name] = r.error || 'unknown';
      }
      await audit(supabase, 'rela_catalogs_sync', { synced, failedCount: Object.keys(failed).length, correlationId }, Object.keys(failed).length ? 'error' : 'success');
      return json({ ok: Object.keys(failed).length === 0, synced, failed });
    }

    if (action === 'catalog_ubication_children') {
      const parentId = String(body.parent_id || '');
      const client = makeClient(supabase, cfgRow);
      const key = parentId ? `ubicaciones:${parentId}` : 'ubicaciones_root';
      const { data: cached } = await supabase.from('rela_catalog_cache').select('payload, fetched_at').eq('catalog', key).maybeSingle();
      if (cached && Date.now() - new Date(cached.fetched_at as string).getTime() < 24 * 3600_000) {
        return json({ ok: true, cached: true, data: cached.payload });
      }
      const payload = await client.request('GET', parentId ? `/v1/ubicaciones/${enc(parentId)}` : '/v1/ubicaciones');
      await supabase.from('rela_catalog_cache').upsert({ catalog: key, payload, fetched_at: new Date().toISOString() });
      return json({ ok: true, cached: false, data: payload });
    }

    if (action === 'callbacks_config_get') {
      /* AUDITORÍA 1/12 (P1): la respuesta de RELA incluye
         `authorizationHeaderValue` (el Bearer secreto del callback). Sin
         gate, cualquier usuario del panel (agente incluido) lo leía vía la
         propia API de RELA. La lectura de la config es de escritura-familia:
         mismo rol que callbacks_config_set. */
      if (!WRITE_ROLES.includes(profile.role)) return json({ error: 'Sin permiso' }, 403);
      const client = makeClient(supabase, cfgRow);
      return json({ ok: true, callbacks: await client.request('GET', '/v1/configuracion/callbacks') });
    }

    if (action === 'callbacks_config_set') {
      if (!WRITE_ROLES.includes(profile.role)) return json({ error: 'Sin permiso' }, 403);
      const url = String(body.url || `${SUPABASE_URL}/functions/v1/rela-callbacks`);
      if (!/^https:\/\//.test(url)) return json({ error: 'La URL del callback debe ser https' }, 400);
      const client = makeClient(supabase, cfgRow);
      await client.request('PUT', '/v1/configuracion/callbacks', {
        url,
        authorizationHeaderKey: 'Authorization',
        authorizationHeaderValue: `Bearer ${Deno.env.get('RELA_CALLBACK_SECRET') ?? ''}`,
        lenguajeCallbackBody: 'ES',
      });
      await supabase.from('rela_config').update({ callbacks_enabled: true }).eq('id', true);
      return json({ ok: true, url });
    }

    if (action === 'asociar_aviso') {
      if (!WRITE_ROLES.includes(profile.role)) return json({ error: 'Sin permiso' }, 403);
      const codigoAviso = String(body.codigo_aviso || '');
      const idAviso = String(body.id_aviso || '');
      if (!codigoAviso || !idAviso) return json({ error: 'Faltan codigo_aviso e id_aviso' }, 400);
      const client = makeClient(supabase, cfgRow);
      const resp = await client.request('PUT', `/v1/inmobiliarias/${enc(cfgRow.codigo_inmobiliaria)}/avisos/${enc(codigoAviso)}/asociar/${enc(idAviso)}`);
      await audit(supabase, 'rela_asociar_aviso', { codigo_aviso: codigoAviso, id_aviso: idAviso, correlationId });
      return json({ ok: true, respuesta: resp });
    }

    return json({ error: `Acción desconocida: ${action}` }, 400);
  } catch (err) {
    console.error('[rela-proxy]', correlationId, err);
    const status = err instanceof RelaError && err.status ? err.status : 500;
    return json({ ok: false, error: (err as Error).message, correlationId }, status >= 400 && status < 600 ? status : 500);
  }
}

