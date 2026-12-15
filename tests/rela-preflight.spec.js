// RELA / ZonaProp — preflight y separación "bloqueado" vs "no publicable"
// (2026-11-07).
// Guards ESTÁTICOS: edge function + mapper + panel + RPC. No tocan la BD ni
// la red.
//
// POR QUÉ: el panel decía "18 bloqueados" cuando el problema real eran 5
// avisos (3 zonas sin mapear). Las otras 13 filas BLOCKED eran de propiedades
// YA VENDIDAS: no son bloqueos (nunca se publican), son propiedades fuera de
// la cola. Además, un dry-run sobre una propiedad vendida pisaba a BLOCKED
// una fila que podía estar PUBLISHED (se perdía el estado de un aviso vivo).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'supabase', 'functions', 'rela-proxy', 'index.ts');
const MAPPER = path.join(ROOT, 'supabase', 'functions', '_shared', 'rela.mapper.ts');
const SHARED = path.join(ROOT, 'supabase', 'functions', '_shared', 'rela.ts');
const SYNC = path.join(ROOT, 'supabase', 'functions', 'rela-sync', 'index.ts');
const MIG = path.join(ROOT, 'supabase', 'migrations', '20261107000001_rela_preflight_no_publicables.sql');
const MIG_PREVIEW = path.join(ROOT, 'supabase', 'migrations', '20261130000002_rela_sync_preview_no_import.sql');
const MIG_IMPORT = path.join(ROOT, 'supabase', 'migrations', '20261201000001_rela_cron_importa_leads.sql');
const MIG_AUTOPUSH = path.join(ROOT, 'supabase', 'migrations', '20261201000002_rela_autopush.sql');
const NOTIFY = path.join(ROOT, 'supabase', 'functions', 'notify-new-lead', 'index.ts');
const PORTALES = path.join(ROOT, 'assets', 'js', 'admin-portales.js');

const fnSrc = fs.readFileSync(FN, 'utf8');
const mapperSrc = fs.readFileSync(MAPPER, 'utf8');
const sharedSrc = fs.readFileSync(SHARED, 'utf8');
const syncSrc = fs.readFileSync(SYNC, 'utf8');
const migSrc = fs.readFileSync(MIG, 'utf8');
const migPreviewSrc = fs.readFileSync(MIG_PREVIEW, 'utf8');
const migImportSrc = fs.readFileSync(MIG_IMPORT, 'utf8');
const migAutopushSrc = fs.readFileSync(MIG_AUTOPUSH, 'utf8');
const notifySrc = fs.readFileSync(NOTIFY, 'utf8');
const portalesSrc = fs.readFileSync(PORTALES, 'utf8');

test.describe('RELA — preflight de avisos', () => {
  test('la edge function tiene la acción preflight (sólo lectura)', () => {
    expect(fnSrc).toContain("action === 'preflight'");
    // Clasifica en los 3 grupos honestos.
    expect(fnSrc).toContain('no_publicables');
    expect(fnSrc).toContain('zonas_sin_mapeo');
    // NO debe publicar ni llamar a RELA en el preflight.
    const bloque = fnSrc.slice(fnSrc.indexOf("action === 'preflight'"), fnSrc.indexOf("action === 'config_get'"));
    expect(bloque).not.toContain("client.request(");
    expect(bloque).not.toContain("from('rela_listings').upsert");
  });

  test('una propiedad vendida NO genera fila BLOCKED', () => {
    expect(fnSrc).toContain('function esPublicable');
    expect(fnSrc).toContain('no_publicable: true');
    // El guard de publicable va ANTES del upsert a BLOCKED.
    const iGuard = fnSrc.indexOf('if (!esPublicable(property))');
    const iUpsert = fnSrc.indexOf("status: 'BLOCKED', last_error:");
    expect(iGuard).toBeGreaterThan(-1);
    expect(iUpsert).toBeGreaterThan(-1);
    expect(iGuard).toBeLessThan(iUpsert);
  });

  test('un aviso PUBLISHED nunca se pisa a BLOCKED', () => {
    expect(fnSrc).toContain("actual?.status === 'PUBLISHED'");
    // Y se avisa explícitamente en vez de tocar el estado.
    expect(fnSrc).toContain('published: true');
  });

  test('el mapper canónico tiene la misma regla (drift guard)', () => {
    expect(mapperSrc).toContain('export function esPublicable');
    expect(mapperSrc).toContain('export function preflightRela');
    // Las dos copias (inline en la fn + _shared) usan el MISMO criterio.
    expect(fnSrc).toContain("return p.status === 'venta' || p.status === 'alquiler';");
    expect(mapperSrc).toContain("return p.status === 'venta' || p.status === 'alquiler';");
  });

  test('la RPC separa bloqueados de no publicables', () => {
    expect(migSrc).toContain('CREATE OR REPLACE FUNCTION public.rela_portal_status()');
    expect(migSrc).toContain('not_publishable');
    expect(migSrc).toContain("p.status IN ('venta', 'alquiler')");
    // Idempotente y sin permisos cambiados.
    expect(migSrc).not.toMatch(/DELETE\s+FROM/i);
    expect(migSrc).not.toMatch(/DROP\s+FUNCTION/i);
    expect(migSrc).toContain('GRANT EXECUTE ON FUNCTION public.rela_portal_status() TO authenticated;');
  });

  test('el panel tiene el botón "Validar todos" y muestra el reporte', () => {
    expect(portalesSrc).toContain('data-action="relaPreflight"');
    expect(portalesSrc).toContain('window.adminApp.relaPreflight');
    expect(portalesSrc).toContain("relaApiCall('preflight')");
    // Muestra el desglose y las zonas pendientes.
    expect(portalesSrc).toContain('zonas_sin_mapeo');
    expect(portalesSrc).toContain('listos');
    expect(portalesSrc).toContain('bloqueados');
    // Y el tile de propiedades vendidas (fuera de cola).
    expect(portalesSrc).toContain('not_publishable');
  });

  test('el panel muestra los avisos PENDIENTES (en cola, sin crédito)', () => {
    // P2.3 (2026-12-01): el dueño leía "30 publicados / 0 errores" y no había
    // forma de ver que 3 propiedades estaban listas esperando crédito. El
    // conteo sale de rela_listings (preciso) y cae a listings.pending si la
    // query falla.
    expect(portalesSrc).toContain('Pendientes de publicar');
    expect(portalesSrc).toContain(".eq('status', 'PENDING')");
    expect(portalesSrc).toContain('L.pending');
  });
});

// ---------------------------------------------------------------------------
// Payload y resolución del aviso remoto (30/11/2026).
//
// El rechazo en producción (ERR-0500 "aviso_invalido / entity: posting") NO
// era del mapper: era que en la cuenta real hay avisos que entraron por el
// panel/import XML de RELA, con `codigoAviso` numérico o null, y nuestro
// código de propiedad vive en `claveInterna`. Un PUT a `/avisos/{nuestro
// codigo}` no actualiza nada: RELA no lo encuentra y trata de crear otro.
//
// Además el mapper mandaba `muestraMapa: 'NO_MOSTRAR'`, que NO está en el
// catálogo /v1/mapa/visibilidad (NO | EXACTO | APROXIMADO) y hacía fallar
// TODA alta. Estos guards son el contrato con la API real.
// ---------------------------------------------------------------------------
test.describe('RELA — payload y resolución del aviso remoto', () => {
  test('las DOS copias del mapper mandan muestraMapa EXACTO', () => {
    expect(mapperSrc).toContain("muestraMapa: 'EXACTO'");
    expect(fnSrc).toContain("muestraMapa: 'EXACTO'");
    // El valor inválido no puede volver (ni como valor de código).
    expect(mapperSrc).not.toContain("muestraMapa: 'NO_MOSTRAR'");
    expect(fnSrc).not.toContain("muestraMapa: 'NO_MOSTRAR'");
  });

  test('las DOS copias del mapper mandan codigoPostal y emailAsesor', () => {
    for (const src of [mapperSrc, fnSrc]) {
      expect(src).toContain("codigoPostal: ''");
      expect(src).toContain('emailAsesor: cfg.contactoEmail');
    }
  });

  test('el mapper NO manda latitud/longitud (RELA las calcula)', () => {
    for (const src of [mapperSrc, fnSrc]) {
      expect(src).not.toContain('latitud:');
      expect(src).not.toContain('longitud:');
    }
  });

  test('la fn resuelve el aviso real (claveInterna) antes de escribir', () => {
    expect(fnSrc).toContain('async function resolveAvisoRemoto');
    // El resumen online es la fuente para encontrar avisos importados.
    expect(fnSrc).toContain('/avisos/online/resumen');
    expect(fnSrc).toContain('claveInterna');
    // Y el endpoint oficial de asociación (§9) para adoptarlos al CRM.
    expect(fnSrc).toContain('/asociar/');
    // El PUT tiene que ir contra el código RESUELTO, no contra el nuestro
    // a ciegas (era lo que creaba avisos paralelos y moría con ERR-0500).
    expect(fnSrc).toContain('avisos/${enc(remoto.codigo)}');
    expect(fnSrc).toContain('resolveAvisoRemoto(client, cfgRow.codigo_inmobiliaria, payload.codigoAviso');
  });

  test('el PUT no pisa el codigoAviso de un aviso que ya tiene otro código', () => {
    expect(fnSrc).toContain("remoto.origen === 'codigo_remoto'");
    expect(fnSrc).toContain('{ ...payload, codigoAviso: remoto.codigo }');
  });

  test('el probe temporal de diagnóstico ya no está en la función', () => {
    expect(fnSrc).not.toContain('__probe_get');
    expect(fnSrc).not.toContain('PROBE TEMPORAL');
  });
});

test.describe('RELA — resolución del aviso real (resolver)', () => {
  // Las DOS copias del resolver (inline en la fn + _shared/rela.ts) tienen que
  // decidir IGUAL. Si diverge, la fn y el cron cuentan avisos distintos y el
  // panel muestra estados que no existen.
  const inline = fnSrc.slice(fnSrc.indexOf('async function resolveAvisoRemoto'));
  const canon = sharedSrc.slice(sharedSrc.indexOf('export async function resolveAviso'));

  test('las DOS copias existen', () => {
    expect(inline.length).toBeGreaterThan(200);
    expect(canon.length).toBeGreaterThan(200);
  });

  test('el resumen online se consulta ANTES del GET por nuestro código', () => {
    // Si el GET va primero, el `online` se pierde: el aviso se marca OFFLINE
    // aunque esté publicado (y el panel lo muestra como caído).
    for (const src of [inline, canon]) {
      const iResumen = src.indexOf('listOnlineAvisos');
      const iGet = src.indexOf('avisos/${enc(codigoPropiedad)}');
      expect(iResumen).toBeGreaterThan(-1);
      expect(iGet).toBeGreaterThan(-1);
      expect(iResumen).toBeLessThan(iGet);
    }
  });

  test('el resumen se trae UNA vez por corrida (opts.online)', () => {
    // 13 avisos × 1 GET pesado = rate-limit de RELA: la última llamada
    // moría y abortaba la cobertura (los avisos online quedaban "pendientes").
    for (const src of [inline, canon]) {
      expect(src).toContain('opts.online ?? await listOnlineAvisos');
    }
    expect(syncSrc).toContain('online = await listOnlineAvisos');
    expect(syncSrc).toContain('{ asociar: false, online }');
  });

  test('un aviso que existe pero NO está online NO se reporta como nuevo', () => {
    // Si se reportara 'nuevo', el panel publicaría un aviso paralelo sobre el
    // mismo código (duplicado + créditos gastados).
    // La copia inline usa `estado` y la canónica `online`: misma semántica.
    expect(inline).toMatch(/estado: 'OFFLINE'[\s\S]{0,60}origen: 'asociado'/);
    expect(canon).toMatch(/online: false[\s\S]{0,60}origen: 'asociado'/);
  });

  test('el AVISO FANTASMA (ERR-0301) se detecta y NO se confunde con uno nuevo', () => {
    // Medido el 1/12: HS-P0003 tenía un posting con GET 200 pero
    // `publicacion: null` + ERR-0301 ("no esta online"). Nunca se publicó,
    // pero un PUT lo REVIVE consumiendo 1 crédito (DA-P0001/DA-P0009) y a
    // veces RELA lo rechaza con un ERR-0500 engañoso. El resolver tiene que
    // marcarlo `zombie` y mantenerlo 'asociado' (nunca 'nuevo': eso crearía
    // un aviso paralelo).
    for (const src of [inline, canon]) {
      expect(src).toContain("=== 'ERR-0301'");
      expect(src).toContain('zombie');
      expect(src).not.toMatch(/zombie[\s\S]{0,80}origen: 'nuevo'/);
    }
  });

  test('un aviso que existe pero cuyo GET no trae idAviso NO se toma por nuevo', () => {
    // El cuerpo del aviso de RELA NO trae `idAviso` (trae `codigoAviso`).
    // Mirar sólo `av.idAviso` daba "no existe" → el sync volvía a PENDING un
    // aviso que YA estaba ONLINE (medido el 1/12 con los 8 avisos recién
    // publicados) y el proxy pedía un crédito de más.
    // El id y la publicación real están en `/avisos/{codigo}/status`
    // (`idAvisoNavplat` + `publicacion`: SIMPLE/DESTACADO/HOME = online).
    for (const src of [inline, canon]) {
      expect(src).toContain('/status');
      expect(src).toContain('idAvisoNavplat');
      expect(src).toContain("pub !== 'OFFLINE'");
      expect(src).not.toContain('if (av && av.idAviso)');
    }
  });

  test('un 500 de RELA NO habilita la creación de un aviso paralelo', () => {
    // Sólo un 404 (no existe) o 403 (existe pero no se puede leer) son
    // concluyentes. Con un 500 transitorio no se puede afirmar que sea
    // nuevo → se propaga el error en vez de publicar un duplicado.
    for (const src of [inline, canon]) {
      expect(src).toContain("if (status != null && status !== 404) throw err;");
      expect(src).toContain("if (status === 403)");
    }
  });

  test('el crédito sólo se pide cuando el aviso NO existe (no por una fila local vieja)', () => {
    // Con 0 créditos, el botón "Actualizar" se negaba a tocar un aviso vivo
    // porque la fila local había quedado en PENDING. La condición es la
    // RESOLUCIÓN del aviso, no el estado de la fila.
    // OJO: el aviso fantasma TAMBIÉN consume crédito al revivirlo (medido el
    // 1/12 con DA-P0001/DA-P0009) → entra al pre-check por `remoto.zombie`.
    expect(fnSrc).toContain("if (remoto.origen === 'nuevo' || remoto.zombie) {");
    expect(fnSrc).not.toContain("existing.status === 'PENDING') {");
    // El motivo del rechazo tiene que distinguir un fantasma de un alta.
    expect(fnSrc).toContain('revivirlo consume 1 crédito');
  });

  test('el online/offline sale del resumen, no del `estado` de RELA', () => {
    // `aviso.estado` devuelve 'PROCESADO' tanto para un aviso online como
    // para uno sin publicación → con eso el panel nunca ve ONLINE.
    expect(syncSrc).toContain('remoto.online');
    expect(syncSrc).toContain("'ONLINE'");
    expect(syncSrc).toContain("'OFFLINE'");
    expect(fnSrc).toContain("remoto.estado === 'ONLINE'");
    expect(fnSrc).toContain("'PUBLISHED'");
  });

  test('un aviso ONLINE limpia su last_error viejo', () => {
    // El panel mostraba "ERR-0500..." en avisos que estaban publicados (el
    // error venía del GET por nuestro código, que RELA responde 500).
    // OJO: se limpia con `remoto.online`, NO con `status === 'PUBLISHED'`:
    // un aviso online con el payload desactualizado queda UPDATE_PENDING.
    // PERO con drift NO se limpia: el error de una republicación fallida es
    // justo lo que hay que ver en el panel (el aviso sigue online, su
    // contenido NO es el del CRM → hay que reintentar).
    // 2026-12-01 (auditoría): y si la propiedad dejó de validar, ese motivo
    // es el que queda (validacionFallida) — la fila no vuelve a PUBLISHED
    // escondiendo el problema.
    expect(syncSrc).toContain('if (remoto.online && !pendiente) {');
    expect(syncSrc).toContain("setIfChanged('last_error', validacionFallida, l.last_error);");
    expect(fnSrc).toContain("remoto.estado === 'ONLINE' && l.status !== 'UPDATE_PENDING' && l.status !== 'ERROR'");
  });

  test('un aviso IMPORTADO por RELA no se marca como pendiente', () => {
    // Los 7 avisos importados (código propio numérico tipo 2460042) se
    // publican con el contenido de RELA/GVAmax y el CRM es sólo un espejo:
    // marcarlos UPDATE_PENDING invitaría a republicarlos y a reemplazar
    // fotos que el CRM no tiene (DA-P0017 tiene 19 en RELA y 10 en el CRM).
    // Sólo se marca pendiente si el código remoto es NUESTRO código.
    expect(syncSrc).toContain('const codigoRemotoEsNuestro = prop.property_code');
    expect(syncSrc).toContain('pendiente = drift && codigoRemotoEsNuestro;');
    expect(syncSrc).toContain('if (pendiente) newStatus = ' + "'UPDATE_PENDING';");
  });

  test('el resolver encuentra el aviso por codigoAviso (importados de RELA)', () => {
    // BUG REAL (2026-11-30): el resolver buscaba el aviso online SÓLO por
    // `claveInterna` (= nuestro property_code). Las filas locales de los
    // avisos importados guardan el código numérico de RELA (2460042) → no
    // aparecían en el resumen → el sync los daba por OFFLINE, los pasaba a
    // UNPUBLISHED y NUNCA les detectaba el drift (la cobertura los tapaba
    // volviendo a PUBLISHED).
    for (const src of [inline, canon]) {
      expect(src).toContain("x.codigoAviso != null && String(x.codigoAviso).trim() === codigoPropiedad");
    }
  });

  test('un UPDATE_PENDING no se pisa a PUBLISHED', () => {
    // El aviso está online pero el payload local cambió: hay que re-publicar.
    // Si el reconcile/cobertura lo pasan a PUBLISHED, ese trabajo pendiente
    // desaparece del panel.
    expect(syncSrc).toContain("(existing.status === 'UPDATE_PENDING' || existing.status === 'ERROR')");
    expect(fnSrc).toContain("l.status === 'UPDATE_PENDING' || l.status === 'ERROR' ? l.status : 'PUBLISHED'");
  });

  test('el sync NO degrada un UPDATE_PENDING a PUBLISHED (flip-flop)', () => {
    // BUG REAL (2026-11-30): la condición de drift exigía
    // `status === 'PUBLISHED'`, así que un UPDATE_PENDING caía a PUBLISHED en
    // la corrida siguiente y volvía a UPDATE_PENDING en la otra: los 20
    // avisos online alternaban de estado cada 10 minutos y el panel nunca se
    // estabilizaba. Ahora el DRIFT manda, venga el estado que venga.
    expect(syncSrc).toContain('pendiente = drift && codigoRemotoEsNuestro;');
    expect(syncSrc).toContain("if (pendiente) newStatus = 'UPDATE_PENDING';");
    expect(syncSrc).not.toMatch(/hash !== l\.payload_hash && l\.status === 'PUBLISHED'/);
    expect(syncSrc).not.toMatch(/l\.status === 'PUBLISHED' && hash !== l\.payload_hash/);
  });

  test('payload_hash NULL = el aviso nunca se publicó con nuestro mapper', () => {
    // Sin baseline no hay comparación posible: el aviso está online pero su
    // contenido NO es el que mandaría el CRM → también hay que republicar.
    // (Antes el NULL se trataba como "sin cambios" y esos avisos nunca se
    // marcaban pendientes.)
    expect(syncSrc).toContain("l.payload_hash == null ? 'nunca_publicado' : 'hash_guardado'");
    expect(syncSrc).toContain('entry.payload_origen');
  });

  test('el payload_hash se graba SÓLO si RELA aceptó el aviso', () => {
    // Si el hash se guardaba ANTES del PUT, una republicación fallada
    // dejaba la fila "al día" con un contenido que nunca llegó a RELA y el
    // sync nunca volvía a marcar drift.
    const iUpsert = fnSrc.indexOf(
      "await supabase.from('rela_listings').upsert({",
      fnSrc.indexOf('const payload = mapPropertyToRela'),
    );
    const iTry = fnSrc.indexOf('try {', iUpsert);
    expect(iUpsert).toBeGreaterThan(-1);
    expect(iTry).toBeGreaterThan(iUpsert);
    expect(fnSrc.slice(iUpsert, iTry)).not.toContain('payload_hash');
    // 2026-12-01 (auto-push): el éxito también rearma auto_push_attempts.
    expect(fnSrc).toContain('if (!failed) { update.payload_hash = payloadHash; update.auto_push_attempts = 0; }');
  });

  test('una actualización NO puede borrar fotos que el CRM no tiene', () => {
    // Un PUT reemplaza la lista COMPLETA de `multimedia.imagenes`: con 19
    // fotos en RELA y 10 en el CRM se perdían 9 fotos de un aviso vivo
    // (DA-P0017). El guard lee el aviso remoto y corta con 409 antes de
    // escribir.
    expect(fnSrc).toContain('RELA_FOTOS_PERDIDAS');
    expect(fnSrc).toContain('if (fotosRemotas > fotosCrm)');
    expect(fnSrc).toContain('rela_update_blocked_fotos');
  });

  test('una actualización NO degrada el plan del aviso', () => {
    // 9 avisos viven en DESTACADO y 1 en HOME, pero el mapper manda
    // siempre `plan_default` (SIMPLE): republicarlos así los bajaba de
    // plan (y con 0 créditos DESTACADO/HOME el aviso se caía). Se conserva
    // el plan que ya tiene el aviso remoto.
    expect(fnSrc).toContain('const planRemoto = (remotoAviso?.publicacion');
    expect(fnSrc).toContain('payload.publicacion.tipoDePublicacion = planRemoto;');
  });

  test('una actualización NO borra las características que el CRM no modela', () => {
    // El PUT reemplaza la lista COMPLETA de características. Los avisos
    // importados tienen features que el CRM no modela ("Luminoso",
    // "Descubierta", amenities, CFT*/CON1): mandando sólo las nuestras se
    // perdían (medido: DA-P0015 pasó de 9 a 6). Se MERGEAN.
    // El `payload_hash` sigue siendo el del payload CANÓNICO (el que
    // calcula el sync): si se recalculara con el merge, el sync vería
    // drift eterno y el aviso quedaría UPDATE_PENDING para siempre.
    expect(fnSrc).toContain('const caracRemotas = Array.isArray(remotoAviso?.caracteristicas)');
    expect(fnSrc).toContain('const extra = caracRemotas.filter((c) => !idsNuestras.has(String(c.id)));');
    expect(fnSrc).toContain('payload.caracteristicas = [...(payload.caracteristicas || []), ...extra];');
    const iMerge = fnSrc.indexOf('const caracRemotas =');
    const iHash = fnSrc.indexOf('payloadHash = hashPayload(payload)', iMerge);
    expect(iHash).toBe(-1); // el hash NO se recalcula después del merge
  });

  test('el plan que se guarda es el REAL del aviso (DESTACADO/HOME no figuran como SIMPLE)', () => {
    // El panel muestra la columna `plan` de `rela_listings`. Con
    // `plan: cfg.plan` (SIMPLE por default) los 10 avisos DESTACADO y el
    // HOME se mostraban como "SIMPLE" → información incorrecta.
    // El proxy guarda el plan efectivo y el sync lo refresca desde el
    // aviso remoto (así las filas viejas se corrigen solas).
    expect(fnSrc).toContain('plan: payload.publicacion.tipoDePublicacion,');
    expect(syncSrc).toContain('const planRemoto = (aviso?.publicacion');
    /* 15/12/2026: el plan se escribe sólo si cambió (UPDATE condicional). */
    expect(syncSrc).toContain("if (planRemoto) setIfChanged('plan', planRemoto, l.plan);");
  });

  test('un aviso ONLINE nunca se pisa a BLOCKED (ni siquiera un UPDATE_PENDING)', () => {
    // Una fila UPDATE_PENDING que además está online NO puede caer a
    // BLOCKED por un error de validación: se perdía el trabajo pendiente.
    expect(fnSrc).toContain("actual?.status === 'PUBLISHED' || actual?.status === 'UPDATE_PENDING'");
  });

  test('la cobertura alinea los avisos online que no tienen fila local', () => {
    // Sin esto, un aviso publicado por el panel/import XML queda PENDING en
    // el CRM → el dueño puede publicar un duplicado.
    expect(syncSrc).toContain('COBERTURA');
    expect(syncSrc).toContain("'creada'");
    expect(syncSrc).toContain("'alineada'");
  });
});

test.describe('RELA — el polling de contactos importa leads SIN emails (1/12/2026)', () => {
  // Antes: el cron iba en preview:true para no disparar el email de lead
  // nuevo (decisión del dueño). Ahora el dueño autorizó la importación
  // automática y el EMAIL es lo que se apagó (no la importación): el lead
  // entra al CRM y el trigger `notify_new_lead` no notifica a los leads de
  // ZonaProp.

  test('la migración más reciente del cron pone preview:false', () => {
    expect(migImportSrc).toContain('"preview": false');
    expect(migImportSrc).toContain('rela-contacts-poll');
    // El timestamp de la migración va en el NOMBRE del archivo (convención
    // del repo), no en el cuerpo.
    expect(path.basename(MIG_IMPORT)).toContain('20261201000001');
    expect(path.basename(MIG_IMPORT)).toContain('rela_cron_importa_leads');
  });

  test('el cron importa leads (preview:false) y es la última migración del cron', () => {
    // Si alguien vuelve a aplicar la de preview:true sin revisar, la
    // captación se_frena sin que nadie lo note.
    const migs = fs.readdirSync(path.join(ROOT, 'supabase', 'migrations'))
      .filter((f) => f.endsWith('.sql') && fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', f), 'utf8').includes('rela-contacts-poll'))
      .sort();
    expect(migs.length).toBeGreaterThan(1);
    expect(migs[migs.length - 1]).toContain('20261201000001');
    expect(migs[migs.length - 1]).toContain('rela_cron_importa_leads');
  });

  test('notify-new-lead NO manda email a los leads de ZonaProp', () => {
    // El silencio tiene que dejar TRAZA (estado 'omitido') para que se vea
    // que fue una decisión y no una caída del envío.
    expect(notifySrc).toContain('SIN_EMAIL_SOURCES');
    expect(notifySrc).toContain("'rela_zonaprop'");
    expect(notifySrc).toContain("estado: 'omitido'");
    expect(notifySrc).toContain('sin email por origen');
  });

  test('el filtro de email va ANTES de buscar destinatarios y de enviar', () => {
    // Si el filtro quedara después del envío, el email sale igual.
    const iFiltro = notifySrc.indexOf('SIN_EMAIL_SOURCES');
    const iDestinatarios = notifySrc.indexOf("from('profiles')");
    const iEnvio = notifySrc.indexOf('sendRes');
    expect(iFiltro).toBeGreaterThan(-1);
    expect(iFiltro).toBeLessThan(iDestinatarios);
    expect(iFiltro).toBeLessThan(iEnvio);
  });

  test('los leads de ZonaProp NO se excluyen del resto (sólo del email)', () => {
    // El filtro es de EMAIL, no de captación: el lead se crea igual.
    expect(notifySrc).not.toContain("from('leads').delete");
    expect(notifySrc).not.toContain("from('leads').update");
  });

  test('el polling usa el formato de fecha que acepta RELA (yyyyMMdd)', () => {
    // La API de RELA responde 400 con ISO: "La fecha ingresada
    // 2026-11-29T08:58:38 no es valida. Formato esperado: yyyyMMdd HH:mm:ss
    // ó yyyyMMdd". Con ese 400 el polling no veía NINGÚN contacto (el cron
    // "corría" y no detectaba nada).
    const leads = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rela-leads.ts'), 'utf8');
    // La función de formato vive en el módulo PURO de fechas (08/12/2026):
    // `relaDateParam` se movió a _shared/rela-dates.ts para poder testearla
    // sin I/O y para que el motor no duplique la lógica.
    const dates = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rela-dates.ts'), 'utf8');
    const fn = dates.slice(dates.indexOf('export function relaDateParam'), dates.indexOf('export function clampDays'));
    expect(fn).toContain('${y}${m}${d}');
    expect(fn).not.toContain('T${');
    expect(fn).not.toContain('toISOString');
    // Y el rango se manda en los nombres de parámetro que RELA acepta.
    expect(leads).toContain('fromDate=${fromDate}');
    expect(leads).toContain('toDate=${toDate}');
  });

  test('la función relay preview no escribe leads (el preview sigue siendo sólo lectura)', () => {
    // Con preview el polling clasifica pero no inserta en `leads` → no
    // dispara el trigger `notify_new_lead` → no llega ningún email.
    const leads = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rela-leads.ts'), 'utf8');
    expect(leads).toContain('if (preview) {');
    expect(leads).toContain('continue;');
  });
});

// ---------------------------------------------------------------------------
// AUTO-PUSH (2026-12-01): el cron rela-sync (cada 10 min) reenvía solo los
// UPDATE_PENDING cuyo aviso sigue ONLINE. El dueño edita la propiedad en el
// CRM y el cambio llega a ZonaProp sin tocar el panel.
//
// Frenos duros (cada uno tiene su guard): nunca un fantasma (revivirlo
// consume 1 crédito), nunca OFFLINE, dry_run/preview no tocan nada, tope por
// corrida + presupuesto de tiempo, 3 fallos seguidos → ERROR (manual), y las
// protecciones del PUT manual (plan real, características, guard de fotos).
// ---------------------------------------------------------------------------
test.describe('RELA — auto-push de UPDATE_PENDING en el cron', () => {
  test('sólo empuja lo ya pendiente y ONLINE: la condición exige pendiente + online + no-zombie', () => {
    expect(syncSrc).toContain('AUTO-PUSH');
    // `pendiente` ya implica online + gestionado por el CRM (codigoRemotoEsNuestro)
    // + validación OK. El push no puede saltarse esa compuerta.
    expect(syncSrc).toMatch(/pendiente && remoto\.online && !remoto\.zombie/);
    // El contador del intento anterior puede bloquear el push (3 fallos).
    expect(syncSrc).toContain('(l.auto_push_attempts ?? 0) < AUTO_PUSH_MAX_ATTEMPTS');
  });

  test('el PUT del auto-push replica las protecciones del botón manual', () => {
    // El PUT existe en el sync.
    expect(syncSrc).toContain("client.request('PUT'");
    // Guard de fotos: si RELA tiene MÁS fotos que el CRM, no se toca nada.
    expect(syncSrc).toContain('fotosRemotas > fotosCrm');
    // El plan REAL del aviso manda (no degradar DESTACADO/HOME a SIMPLE).
    expect(syncSrc).toContain('payload.publicacion.tipoDePublicacion = planRemoto;');
    // Las características sólo-RELA se conservan (el PUT reemplaza la lista).
    expect(syncSrc).toContain('caracRemotas');
    // Sin cambios de código: el PUT va al código real del aviso remoto.
    expect(syncSrc).toContain('/avisos/${enc(remoto.codigo)}`');
  });

  test('el hash se graba sólo si RELA aceptó, igual que en el botón manual', () => {
    // Éxito → hash + contador en 0. Fallo → intentos, jamás el hash.
    expect(syncSrc).toContain('payload_hash: hashCanonico,');
    expect(syncSrc).toContain('auto_push_attempts: 0,');
    expect(syncSrc).toContain('auto_push_attempts: intentos,');
    // El hash del drift sale del MISMO payload canónico que manda el PUT.
    expect(syncSrc).toContain('drift = hashCanonico !== l.payload_hash;');
  });

  test('3 fallos seguidos degradan a ERROR y el éxito rearma el contador', () => {
    expect(syncSrc).toMatch(/status: intentos >= AUTO_PUSH_MAX_ATTEMPTS \? 'ERROR' : 'UPDATE_PENDING'/);
    // Al día (online y sin drift) → contador en 0 (UPDATE condicional:
    // 15/12/2026 la fila ya no se escribe si nada cambió).
    expect(syncSrc).toContain('if (remoto.online && !pendiente) {');
    expect(syncSrc).toContain("setIfChanged('auto_push_attempts', 0, l.auto_push_attempts);");
    // El botón manual del panel también rearma (un arreglo a mano vuelve a
    // habilitar el auto-push).
    expect(fnSrc).toContain('update.auto_push_attempts = 0;');
  });

  test('tope por corrida y presupuesto de tiempo (wall clock del plan free)', () => {
    expect(syncSrc).toMatch(/AUTO_PUSH_MAX_PER_RUN = \d+/);
    expect(syncSrc).toMatch(/AUTO_PUSH_BUDGET_MS = \d+/);
    expect(syncSrc).toContain('autoPushEnviados < AUTO_PUSH_MAX_PER_RUN');
    expect(syncSrc).toContain('Date.now() < pushDeadline');
  });

  test('dry_run y preview no empujan nada', () => {
    // El select de listings ya está dentro del guard de dry_run; el push,
    // además, no corre en corridas preview (import histórico del dueño).
    const iSelect = syncSrc.indexOf(".in('status', ['PUBLISHED', 'UPDATE_PENDING', 'ERROR'])");
    const iDry = syncSrc.indexOf('if (!cfgRow.dry_run)');
    expect(iDry).toBeGreaterThan(-1);
    expect(iDry).toBeLessThan(iSelect);
    expect(syncSrc).toContain('body.preview !== true');
  });

  test('la corrida deja traza en el audit_log y en la respuesta', () => {
    expect(syncSrc).toContain("'rela_autopush'");
    expect(syncSrc).toContain("'rela_autopush_error'");
    expect(syncSrc).toContain('autopush_resumen');
    // La fila resumida del push en la respuesta de la corrida.
    expect(syncSrc).toContain("entry.autopush");
  });

  test('la migración agrega el contador y es aditiva', () => {
    expect(migAutopushSrc).toContain('ADD COLUMN IF NOT EXISTS auto_push_attempts');
    expect(migAutopushSrc).not.toMatch(/DELETE\s+FROM/i);
    expect(migAutopushSrc).not.toMatch(/DROP\s+(TABLE|COLUMN|FUNCTION)/i);
    expect(migAutopushSrc).not.toMatch(/TRUNCATE/i);
  });

  test('el auto-push NUNCA toca filas PENDING (nuevo aviso = créditos)', () => {
    // El push sólo existe colgado del flag `pendiente` (drift de un aviso ya
    // online). Un PENDING requiere crear aviso nuevo: eso queda para el
    // panel, con el pre-check de créditos de rela-proxy.
    const iPendiente = syncSrc.indexOf('let pendiente = false;');
    const iPush = syncSrc.indexOf('AUTO-PUSH (2026-12-01): el aviso online con drift');
    const iPushCond = syncSrc.indexOf('pendiente && remoto.online', iPush);
    expect(iPendiente).toBeGreaterThan(-1);
    expect(iPushCond).toBeGreaterThan(iPendiente);
  });
});

// ---------------------------------------------------------------------------
// AUDITORÍA COMPLETA 1/12 (pedido del dueño: "quiero que sea de calidad y
// segura"). Fixes aplicados el mismo día. Cada guard ancla el fix a su razón.
// ---------------------------------------------------------------------------
test.describe('RELA — auditoría de seguridad y calidad (1/12)', () => {
  test('callbacks_config_get exige rol de escritura (no filtra el secreto del callback)', () => {
    // La respuesta de RELA incluye authorizationHeaderValue (el Bearer
    // secreto): sin gate, cualquier agente del panel lo leía.
    const iAction = fnSrc.indexOf("action === 'callbacks_config_get'");
    const iGate = fnSrc.indexOf('WRITE_ROLES.includes(profile.role)', iAction);
    const iRequest = fnSrc.indexOf("client.request('GET', '/v1/configuracion/callbacks')", iAction);
    expect(iGate).toBeGreaterThan(-1);
    expect(iRequest).toBeGreaterThan(iGate);
  });

  test('el x-sync-secret de rela-sync se compara en tiempo constante', () => {
    expect(syncSrc).toContain('function timingSafeEqual');
    expect(syncSrc).toContain('timingSafeEqual(req.headers.get(\'x-sync-secret\') ?? \'\', secret)');
    // Y no queda la comparación directa vulnerable.
    expect(syncSrc).not.toContain("x-sync-secret') !== secret");
  });

  test('una propiedad que dejó de validar NO degrada el UPDATE_PENDING a PUBLISHED', () => {
    expect(syncSrc).toContain('let validacionFallida: string | null = null;');
    // El estado pendiente se conserva y el motivo queda visible.
    expect(syncSrc).toContain("if (l.status === 'UPDATE_PENDING') newStatus = 'UPDATE_PENDING';");
    expect(syncSrc).toContain("setIfChanged('last_error', validacionFallida, l.last_error);");
    // El motivo también sale en la respuesta de la corrida.
    expect(syncSrc).toContain('entry.validacion');
  });

  test('un contacto cuyo ingest falla NO queda trabado para siempre (poll)', () => {
    // Copia del payload a audit_log ANTES de borrar el claim: el próximo poll
    // (10 min) lo vuelve a reclamar desde /mensajes y reintenta.
    const leads = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'rela-leads.ts'), 'utf8');
    const iCatch = leads.indexOf('[rela-leads] ingest contacto poll');
    const iAudit = leads.indexOf("'rela_poll_ingest_error'");
    const iDelete = leads.indexOf("from('rela_webhook_events').delete()");
    expect(iAudit).toBeGreaterThan(iCatch);
    expect(iDelete).toBeGreaterThan(iAudit);
    expect(leads).toContain('payload: m');
  });

  test('la importación manual de contactos audita QUIÉN la ejecutó', () => {
    const contacts = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', 'rela-contacts', 'index.ts'), 'utf8');
    expect(contacts).toContain('p_user_id: userData.user.id');
  });

  test('el cliente compartido no tiene el bloque de manejo de errores duplicado', () => {
    // El bloque muerto (inalcanzable tras el throw) se confundía con lógica
    // viva en auditorías. Debe existir UNA sola copia del retry 401.
    expect((sharedSrc.match(/res\.status === 401/g) || []).length).toBe(1);
    expect(sharedSrc).toContain('bloque equivalente que estaba acá era inalcanzable');
  });

  test('el comentario de rela-callbacks no promete un reproceso que no existe', () => {
    const callbacks = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', 'rela-callbacks', 'index.ts'), 'utf8');
    // La red real: el poll de rela-sync re-trae el contacto desde /mensajes.
    expect(callbacks).toContain('lo vuelve a traer desde /mensajes');
    expect(callbacks).not.toContain('reprocesa desde el panel');
  });
});
