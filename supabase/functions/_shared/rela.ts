/* ============================================================
   RELA API Client (Deno / Edge Functions)
   API: Open RELA — Grupo QuintoAndar
   Documentado en https://open-classifieds.notion.site/arg/rela/

   Endpoints usados (documentados):
   - POST /v1/application/login?grant_type=client_credentials&client_id&client_secret
   - GET  /v1/inmobiliarias
   - GET  /v1/inmobiliarias/{codigo}/disponibilidad
   - PUT  /v1/inmobiliarias/{codigo}/avisos/{codigoAviso}   (upsert)
   - GET  /v1/inmobiliarias/{codigo}/avisos/{codigoAviso}   (*la doc lista "PUT" en
         la sección 2.5 ítem 2 pero es claramente consulta; se usa GET.
         REQUIRES_CONFIRMATION: la doc lo tipó ambiguo)
   - DELETE /v1/inmobiliarias/{codigo}/avisos/{codigoAviso} (offline)
   - PUT  /v1/inmobiliarias/{codigo}/avisos/{codigoAviso}/asociar/{idAviso}
   - GET  /v1/ubicaciones | /v1/ubicaciones/{id}
   - GET  /v1/tipopropiedades | /v1/tipopropiedades/{id}/subtipos | /{id}/caracteristicas
   - GET  /v1/publicacion/planes | /v1/operaciones | /v1/monedas
   - PUT  /v1/configuracion/callbacks | GET /v1/configuracion/callbacks

   REQUIRES_CONFIRMATION (no documentados explícitamente, quedan como
   constantes configurables y marcados en docs/integrations/RELA.md):
   - Resumen de avisos online (análogo al GET /v1/inmobiliarias/{c}/desarrollos/online/resumen)
   - Endpoints de suscripción/baja de eventos de callback
   - Endpoint de calidad de aviso / inmobiliaria
   - Endpoint de contactos (polling de leads)
   ============================================================ */

import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';

export interface RelaEnvConfig {
  baseUrl: string;
  role: string; // 'zp' para Argentina
  clientId: string;
  clientSecret: string;
}

const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000; // re-obtener 5 min antes de expirar

/* CACHE DE TOKEN EN MEMORIA (15/12/2026 — ingesta de logs).
   `getToken()` re-leía la tabla `rela_tokens` de la DB en CADA llamada a la
   API de RELA (~50 por corrida × 144 corridas/día = 5.859 GET/24 h, cada uno
   con su OPTIONS/preflight). Ahora el token vive en memoria:
     · `_sharedToken` = cache a nivel de módulo (la instancia del isolate de
       Deno se reutiliza entre invocaciones).
     · `cachedToken`  = cache a nivel de instancia (dura toda la corrida).
   La DB sólo se consulta cuando no hay token válido en memoria (arranque,
   expiración o un 401 que fuerza refresh). El token sigue siendo el MISMO
   que se guarda en `rela_tokens` (misma fila, mismo origen). */
type CachedToken = { token: string; expiresAt: number };
let _sharedToken: CachedToken | null = null;
const RETRY_DELAYS_MS = [1000, 3000, 9000];
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export class RelaError extends Error {
  status: number;
  body: unknown;
  retryable: boolean;
  constructor(message: string, status: number, body: unknown, retryable: boolean) {
    super(message);
    this.status = status;
    this.body = body;
    this.retryable = retryable;
  }
}

export class RelaClient {
  private supabase: SupabaseClient;
  private cfg: RelaEnvConfig;
  private correlationId: string;
  /* Token cacheado en memoria durante toda la corrida (ver `_sharedToken`). */
  private cachedToken: CachedToken | null = null;

  constructor(supabase: SupabaseClient, cfg: RelaEnvConfig, correlationId?: string) {
    this.supabase = supabase;
    this.cfg = cfg;
    this.correlationId = correlationId ?? crypto.randomUUID();
  }

  private get tokenUrl(): string {
    const q = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.cfg.clientId,
      client_secret: this.cfg.clientSecret,
    });
    return `${this.cfg.baseUrl}/v1/application/login?${q.toString()}`;
  }

  async getToken(forceRefresh = false): Promise<string> {
    const now = Date.now();
    if (!forceRefresh) {
      /* 1) Cache de instancia → 2) cache del isolate. Sin tocar la DB. */
      const inst = this.cachedToken;
      if (inst && inst.expiresAt - TOKEN_REFRESH_MARGIN_MS > now) return inst.token;
      const shared = _sharedToken;
      if (shared && shared.expiresAt - TOKEN_REFRESH_MARGIN_MS > now) {
        this.cachedToken = shared;
        return shared.token;
      }
      /* 3) La DB: una sola lectura por corrida (antes: una por llamada). */
      const { data } = await this.supabase
        .from('rela_tokens')
        .select('access_token, expires_at')
        .eq('id', true)
        .maybeSingle();
      if (data && new Date(data.expires_at).getTime() - TOKEN_REFRESH_MARGIN_MS > Date.now()) {
        /* Token válido que ya estaba en la DB ⇒ se cachea en memoria y se
           devuelve. La próxima llamada de la corrida NO vuelve a la DB. */
        const cached: CachedToken = {
          token: data.access_token as string,
          expiresAt: new Date(data.expires_at).getTime(),
        };
        this.cachedToken = cached;
        _sharedToken = cached;
        return cached.token;
      }
    }

    const startedAt = Date.now();
    const res = await fetch(this.tokenUrl, {
      method: 'POST',
      headers: { 'User-Agent': this.userAgent() },
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => null);
      throw new RelaError(
        `RELA login falló (${res.status})`,
        res.status,
        errBody,
        RETRYABLE_STATUSES.has(res.status),
      );
    }
    const body = await res.json().catch(() => null);
    if (!body?.access_token) {
      throw new RelaError(
        `RELA login falló (${res.status})`,
        res.status,
        body,
        RETRYABLE_STATUSES.has(res.status),
      );
    }
    const expiresInSec = Number(body.expires_in ?? 0);
    const expiresAt = expiresInSec > 0
      ? new Date(Date.now() + expiresInSec * 1000)
      : new Date(Date.now() + 24 * 3600 * 1000); // fallback 24h si no informa

    await this.supabase.from('rela_tokens').upsert({
      id: true,
      access_token: body.access_token,
      expires_at: expiresAt.toISOString(),
      obtained_at: new Date().toISOString(),
    });
    await this.supabase
      .from('rela_config')
      .update({ last_auth_at: new Date().toISOString(), last_error: null })
      .eq('id', true);

    console.log(JSON.stringify({
      module: 'rela', action: 'token_obtained', correlationId: this.correlationId,
      durationMs: Date.now() - startedAt, expiresAt,
    }));
    /* Se cachea el token nuevo (instancia + isolate): las ~50 llamadas
       siguientes de la corrida no vuelven a la DB ni al login. */
    const cached: CachedToken = { token: body.access_token as string, expiresAt: expiresAt.getTime() };
    this.cachedToken = cached;
    _sharedToken = cached;
    return body.access_token as string;
  }

  private userAgent(): string {
    return 'BienenhausCRM/1.0 (contacto@bienenhaus.com.ar)';
  }

  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    opts?: { attempt?: number; retryOnAuth?: boolean },
  ): Promise<T> {
    const attempt = opts?.attempt ?? 0;
    const token = await this.getToken(opts?.retryOnAuth === true);
    const startedAt = Date.now();

    // Sandbox AR (api-zp-…): los endpoints bajo /v1/inmobiliarias/{codigo}/…
    // rechazan el Bearer header con invalid_token; funciona el query param
    // documentado en la doc vieja (?access_token=). Se envían ambos.
    const sep = path.includes('?') ? '&' : '?';
    const url = path.startsWith('/v1/inmobiliarias/')
      ? `${this.cfg.baseUrl}${path}${sep}access_token=${encodeURIComponent(token)}`
      : `${this.cfg.baseUrl}${path}`;

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'User-Agent': this.userAgent(),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        return this.request(method, path, body, { attempt: attempt + 1 });
      }
      throw new RelaError(`RELA red: ${(err as Error).message}`, 0, null, true);
    }

    if (!res.ok) {
      const errText = await res.text();
      let errParsed: unknown = null;
      try { errParsed = errText ? JSON.parse(errText) : null; } catch { errParsed = { raw: errText }; }
      console.log(JSON.stringify({
        module: 'rela', action: 'api_call', correlationId: this.correlationId,
        method, path, status: res.status, durationMs: Date.now() - startedAt, attempt,
      }));
      if (res.status === 401 && attempt === 0 && !opts?.retryOnAuth) {
        return this.request(method, path, body, { attempt: 1, retryOnAuth: true });
      }
      throw new RelaError(`RELA ${method} ${path} → ${res.status}`, res.status, errParsed, RETRYABLE_STATUSES.has(res.status));
    }

    const text = await res.text();
    let parsed: unknown = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { raw: text }; }

    console.log(JSON.stringify({
      module: 'rela', action: 'api_call', correlationId: this.correlationId,
      method, path, status: res.status, durationMs: Date.now() - startedAt, attempt,
    }));

    /* Nota (auditoría 1/12): todo el manejo de `!res.ok` y del retry 401 vive
       en el bloque de arriba (líneas 173-185). Lo que sigue sólo corre para
       respuestas ok — el bloque equivalente que estaba acá era inalcanzable y
       se removió. */
    return parsed as T;
  }

  // ---------- Wrapper semánticos (endpoints documentados) ----------

  listInmobiliarias<T = unknown>() { return this.request<T>('GET', '/v1/inmobiliarias'); }

  getDisponibilidad<T = unknown>(codigoInmobiliaria: string) {
    return this.request<T>('GET', `/v1/inmobiliarias/${enc(codigoInmobiliaria)}/disponibilidad`);
  }

  upsertAviso<T = unknown>(codigoInmobiliaria: string, codigoAviso: string, payload: unknown) {
    return this.request<T>(
      'PUT',
      `/v1/inmobiliarias/${enc(codigoInmobiliaria)}/avisos/${enc(codigoAviso)}`,
      payload,
    );
  }

  getAviso<T = unknown>(codigoInmobiliaria: string, codigoAviso: string) {
    return this.request<T>('GET', `/v1/inmobiliarias/${enc(codigoInmobiliaria)}/avisos/${enc(codigoAviso)}`);
  }

  deleteAviso<T = unknown>(codigoInmobiliaria: string, codigoAviso: string) {
    return this.request<T>('DELETE', `/v1/inmobiliarias/${enc(codigoInmobiliaria)}/avisos/${enc(codigoAviso)}`);
  }

  asociarAviso<T = unknown>(codigoInmobiliaria: string, codigoAviso: string, idAviso: number | string) {
    return this.request<T>(
      'PUT',
      `/v1/inmobiliarias/${enc(codigoInmobiliaria)}/avisos/${enc(codigoAviso)}/asociar/${enc(String(idAviso))}`,
    );
  }

  getUbicaciones<T = unknown>(parentId?: string) {
    return this.request<T>('GET', parentId ? `/v1/ubicaciones/${enc(parentId)}` : '/v1/ubicaciones');
  }

  getTipoPropiedades<T = unknown>() { return this.request<T>('GET', '/v1/tipopropiedades'); }
  getTipoPropiedadSubtipos<T = unknown>(id: string) {
    return this.request<T>('GET', `/v1/tipopropiedades/${enc(id)}/subtipos`);
  }
  getTipoPropiedadCaracteristicas<T = unknown>(id: string) {
    return this.request<T>('GET', `/v1/tipopropiedades/${enc(id)}/caracteristicas`);
  }

  getPlanes<T = unknown>() { return this.request<T>('GET', '/v1/publicacion/planes'); }
  getOperaciones<T = unknown>() { return this.request<T>('GET', '/v1/operaciones'); }
  getMonedas<T = unknown>() { return this.request<T>('GET', '/v1/monedas'); }

  getCallbacksConfig<T = unknown>() { return this.request<T>('GET', '/v1/configuracion/callbacks'); }
  setCallbacksConfig<T = unknown>(config: {
    url: string;
    authorizationHeaderKey?: string;
    authorizationHeaderValue?: string;
    lenguajeCallbackBody?: 'ES' | 'EN' | 'PT';
  }) {
    return this.request<T>('PUT', '/v1/configuracion/callbacks', config);
  }
}

export function makeRelaClient(
  supabaseUrl: string,
  serviceRoleKey: string,
  env: RelaEnvConfig,
  correlationId?: string,
): RelaClient {
  const supabase = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  return new RelaClient(supabase, env, correlationId);
}

// ---------------- Resolución del aviso REAL ----------------
// En producción los avisos de Bienenhaus pueden haber entrado por el panel o
// por el import XML de RELA: entonces su `codigoAviso` es NUMÉRICO (2460006…)
// o viene null, y nuestro código de propiedad vive en `claveInterna`.
// Un PUT a `/avisos/{nuestro_codigo}` en ese caso NO actualiza nada: RELA no
// encuentra ese código, intenta crear uno nuevo y el alta del posting falla
// con ERR-0500 "aviso_invalido" (entity: posting).
//
// (Espejo de la copia inline en rela-proxy/index.ts — mantener en paralelo.)
export type AvisoRemoto = {
  codigo: string;          // código con el que hay que pegarle a RELA
  idAviso: number | null;  // idAvisoNavplat (si lo conocemos)
  online: boolean;         // ¿está en el resumen de avisos online?
  origen: 'asociado' | 'codigo_remoto' | 'sin_asociar' | 'nuevo';
  /* AVISO FANTASMA (2026-12-01): GET 200 pero `publicacion` vacía + ERR-0301
     ("no esta online"). Son postings que nunca llegaron a publicarse: un PUT
     los revive pero consume 1 crédito y a veces RELA lo rechaza con un
     ERR-0500 engañoso. Ver notas en rela-proxy/index.ts. */
  zombie?: boolean;
};

export async function listOnlineAvisos(
  client: RelaClient,
  codigoInmobiliaria: string,
): Promise<Array<Record<string, unknown>>> {
  const data = await client.request<unknown>('GET', `/v1/inmobiliarias/${enc(codigoInmobiliaria)}/avisos/online/resumen`);
  if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
  const content = (data as { content?: unknown } | null)?.content;
  return Array.isArray(content) ? content as Array<Record<string, unknown>> : [];
}

export async function resolveAviso(
  client: RelaClient,
  codigoInmobiliaria: string,
  codigoPropiedad: string,
  opts: { asociar: boolean; online?: Array<Record<string, unknown>> },
): Promise<AvisoRemoto> {
  /* El resumen de avisos ONLINE es la fuente de verdad: trae `claveInterna`
     (= nuestro código de propiedad), `codigoAviso` (el código REAL con el que
     hay que escribir en RELA) e `idAvisoNavplat`. Se consulta UNA vez por
     corrida y se pasa en `opts.online`: antes cada aviso repetía el GET del
     resumen (13 avisos = 13 GET pesados) y la última llamada moría por
     rate-limit, abortando la cobertura de avisos. */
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
      return { codigo: codigoRemoto, idAviso, online: true, origen: 'codigo_remoto' };
    }
    if (codigoRemoto) {
      // El aviso YA tiene código propio (es el que nos pasaron, o es el
      // nuestro): no hay nada que asociar y su identidad no se toca.
      return { codigo: codigoRemoto, idAviso, online: true, origen: 'codigo_remoto' };
    }
    if (idAviso && opts.asociar) {
      await client.asociarAviso(codigoInmobiliaria, codigoPropiedad, idAviso);
      return { codigo: codigoPropiedad, idAviso, online: true, origen: 'asociado' };
    }
    return { codigo: codigoPropiedad, idAviso, online: true, origen: 'sin_asociar' };
  }

  /* 2) no está en el resumen: puede existir igual (publicación recién hecha
     que todavía no propagó al resumen, publicación caída o dada de baja). El
     GET directo lo confirma → NO es 'nuevo' (si lo fuera, el panel publicaría
     un aviso paralelo sobre el mismo código).
     OJO: el cuerpo del aviso de RELA NO trae `idAviso` (trae `codigoAviso`),
     así que mirar sólo `av.idAviso` daba "no existe" → el sync volvía a
     PENDING un aviso que YA estaba ONLINE (medido el 1/12: los 8 avisos
     recién publicados) y el proxy pedía un crédito de más.
     El id real y la publicación están en `/avisos/{codigo}/status`
     (`idAvisoNavplat` + `publicacion`: 'SIMPLE'/'DESTACADO'/'HOME' = online,
     'OFFLINE' = dado de baja). */
  try {
    const av = await client.request<Record<string, unknown>>('GET', `/v1/inmobiliarias/${enc(codigoInmobiliaria)}/avisos/${enc(codigoPropiedad)}`);
    if (av && typeof av === 'object') {
      let idAviso = av.idAviso != null ? Number(av.idAviso) : null;
      let online = false;
      /* `publicacion` vacía + ERR-0301 = aviso fantasma (nunca se publicó).
         Sólo `publicacion` vacía NO alcanza: puede ser una publicación recién
         creada que todavía no propagó al resumen. */
      let zombie = false;
      try {
        const st = await client.request<Record<string, unknown>>('GET', `/v1/inmobiliarias/${enc(codigoInmobiliaria)}/avisos/${enc(codigoPropiedad)}/status`);
        if (st?.idAvisoNavplat != null) idAviso = Number(st.idAvisoNavplat);
        const pub = String((st?.publicacion as string) || '').toUpperCase();
        online = !!pub && pub !== 'OFFLINE' && pub !== 'NULL' && pub !== 'UNDEFINED';
        const errores = Array.isArray(st?.errores) ? st.errores as Array<Record<string, unknown>> : [];
        zombie = !online && errores.some((e) => String(e?.messageCode || '').toUpperCase() === 'ERR-0301');
      } catch { /* sin status: se asume que no está online */ }
      return { codigo: codigoPropiedad, idAviso, online, origen: 'asociado', zombie };
    }
  } catch (err) {
    /* Sólo un 404 (no existe con nuestro código) o un 403 (existe pero no se
       puede leer con este código) son concluyentes. Con un 500 transitorio NO
       se puede afirmar que sea nuevo: si se tratara como 'nuevo', el panel
       publicaría un aviso paralelo sobre el mismo código. */
    const status = (err as { status?: number }).status;
    if (status === 403) return { codigo: codigoPropiedad, idAviso: null, online: false, origen: 'asociado' };
    if (status != null && status !== 404) throw err;
  }

  return { codigo: codigoPropiedad, idAviso: null, online: false, origen: 'nuevo' };
}

function enc(s: string): string { return encodeURIComponent(s); }
function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }

/* P0-5 (2026-11-27): sin fallback silencioso a sandbox.
   `loadRelaEnv` se usa en rela-sync y rela-contacts. Si no hay
   `RELA_BASE_URL`, devuelve null y cada función muestra su propio error
   (antes caía al sandbox sin avisar → el panel decía "RELA caído" cuando
   el problema real era el ambiente equivocado). */
export function loadRelaEnv(): RelaEnvConfig | null {
  const clientId = Deno.env.get('RELA_CLIENT_ID');
  const clientSecret = Deno.env.get('RELA_CLIENT_SECRET');
  if (!clientId || !clientSecret) return null;
  const baseUrl = String(Deno.env.get('RELA_BASE_URL') || '').trim().replace(/\/+$/, '');
  if (!baseUrl) return null;
  return {
    baseUrl,
    role: Deno.env.get('RELA_ROLE') || 'zp',
    clientId,
    clientSecret,
  };
}
