import { createClient } from 'npm:@supabase/supabase-js@2';
import {
    ML_API,
    fetchWithTimeout,
    getAccessToken,
    setMlCooldown,
    toMlPlainText,
    type MlConnectionRow,
    type MlItem,
} from '../_shared/ml.ts';
import { jsonResponse, optionsResponse } from '../_shared/http.ts';
import { requireAdmin } from '../_shared/auth.ts';
import { rateLimitMiddleware } from '../_shared/rate-limit.ts';
import {
    MlItemSchema,
    type MlItemPayload,
    parseMlResponse,
} from '../_shared/ml.schemas.ts';

const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SERVICE_ROLE_KEY') ?? '',
    { auth: { persistSession: false } },
);

interface PropertyRow {
    id: string;
    title: string;
    description: string | null;
    status: string | null;
    listing_type: string;
    price: number | null;
    currency: string;
    address: string | null;
    area_total: number | null;
    area_covered: number | null;
    bedrooms: number | null;
    bathrooms: number | null;
    garages: number | null;
    property_type: string | null;
    rooms: number | null;
    full_bathrooms: number | null;
    pets_allowed: boolean | null;
    has_storage: boolean | null;
    furnished: boolean | null;
    maintenance_fee: number | null;
    inscription_number: string | null;
    images: { url: string; storage_path?: string }[];
}

interface MlDefaults {
    category_id: string;
    listing_type_id: string;
    condition: string;
}

async function fetchProperty(id: string): Promise<PropertyRow | null> {
    const { data: property } = await supabase
        .from('properties')
        .select(
            'id, title, description, status, listing_type, price, price_usd, price_currency, currency, address, area_total, area_covered, surface_total, surface_covered, bedrooms, bathrooms, garages, garage_spaces, property_type, rooms, full_bathrooms, pets_allowed, has_storage, furnished, maintenance_fee, inscription_number, image_urls',
        )
        .eq('id', id)
        .maybeSingle();

    if (!property) return null;

    const { data: relImages } = await supabase
        .from('property_images')
        .select('url, storage_path, position')
        .eq('property_id', id)
        .order('position', { ascending: true });

    const images: { url: string; storage_path?: string }[] =
        relImages && relImages.length > 0
            ? relImages.map((img) => ({ url: img.url, storage_path: img.storage_path ?? undefined }))
            : ((property.image_urls ?? []) as string[]).map((url) => ({ url }));

    return {
        id: property.id,
        title: property.title,
        description: property.description,
        status: property.status ?? null,
        // El admin edita `status` (venta/alquiler); `listing_type` es legacy y suele ser NULL.
        listing_type: property.status === 'alquiler'
            ? 'alquiler'
            : (property.status === 'venta' ? 'venta' : (property.listing_type ?? 'venta')),
        // `price_usd`/`price_currency` son los campos que edita el admin; price/currency son legacy.
        price: property.price_usd ?? property.price ?? null,
        currency: property.price_currency ?? property.currency ?? 'USD',
        address: property.address,
        area_total: property.surface_total ?? property.area_total ?? null,
        area_covered: property.surface_covered ?? property.area_covered ?? null,
        /* FIX 2026-11-01: prioridad surface_* sobre area_* (el form del panel
           edita surface_*; area_* y garages son legacy sólo de los import ML).
           Sin esto, el import pisaba el dato fresco del panel — y las cocheras
           reales (garage_spaces 45/45 lleno vs garages 0/45) jamás llegaban a
           ML. Mismo patrón de _shared/rela.mapper.ts y ml-sync. */
        garages: property.garages ?? property.garage_spaces ?? null,
        bedrooms: property.bedrooms,
        bathrooms: property.bathrooms,
        property_type: property.property_type,
        rooms: property.rooms,
        full_bathrooms: property.full_bathrooms,
        pets_allowed: property.pets_allowed,
        has_storage: property.has_storage,
        furnished: property.furnished,
        maintenance_fee: property.maintenance_fee,
        inscription_number: property.inscription_number,
        images,
    };
}

async function fetchDefaults(): Promise<MlDefaults> {
    const { data } = await supabase
        .from('site_settings')
        .select('value')
        .eq('key', 'ml_defaults')
        .maybeSingle();
    const value = data?.value ?? {};
    return {
        category_id: String(value.category_id ?? ''),
        listing_type_id: String(value.listing_type_id ?? 'silver'),
        condition: String(value.condition ?? 'not_specified'),
    };
}

async function prepareImagesForML(
    accessToken: string,
    images: { url: string; storage_path?: string }[],
): Promise<string[]> {
    const withStorage = images
        .slice(0, 12)
        .filter((i): i is { url: string; storage_path: string } => !!i.storage_path);
    const directUrls = images
        .slice(0, 12)
        .filter((i) => !i.storage_path)
        .map((i) => i.url);

    if (withStorage.length === 0 && directUrls.length === 0) return [];

    const downloadUpload = async (img: { storage_path: string }) => {
        try {
            const { data: fileData, error } = await supabase.storage
                .from('property-images')
                .download(img.storage_path);
            if (error || !fileData) return null;

            const uint8Array = new Uint8Array(await fileData.arrayBuffer());
            const ext = img.storage_path.split('.').pop()?.toLowerCase();
            const contentType =
                ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';

            const formData = new FormData();
            const blob = new Blob([uint8Array], { type: contentType });
            const safeName = `image_${crypto.randomUUID()}.${ext || 'jpg'}`;
            formData.append('file', blob, safeName);

            const uploadRes = await fetchWithTimeout(`${ML_API}/pictures`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${accessToken}` },
                body: formData,
            });

            if (!uploadRes.ok) return null;
            const uploadData = await uploadRes.json();
            const variations = (uploadData as { variations?: Array<{ id?: string; url?: string }> })
                .variations ?? [];
            const mainVariation = variations.find((v) => v.id === 'original') ?? variations[0];
            return mainVariation?.url ?? null;
        } catch {
            return null;
        }
    };

    const results = await Promise.allSettled(withStorage.map(downloadUpload));
    const urls: string[] = [];
    results.forEach((r) => {
        if (r.status === 'fulfilled' && r.value) urls.push(r.value);
    });
    urls.push(...directUrls);
    return urls.slice(0, 12);
}

function buildItemPayload(property: PropertyRow, defaults: MlDefaults): MlItemPayload {
    const operationLabel = property.listing_type === 'venta' ? 'Venta' : 'Alquiler';
    const propertyType = property.property_type ?? 'Departamento';
    const roomsLabel = property.rooms ?? property.bedrooms ?? 1;
    const location = property.address?.split(',')[0]?.trim() ?? '';
    // Título idéntico al del sistema (límite estricto de ML: 60 caracteres)
    const mlTitle = (property.title || `${operationLabel} ${propertyType} ${roomsLabel} amb. ${location || 'Córdoba'}`)
        .trim()
        .slice(0, 60);

    // ML solo acepta publicar en categorías HOJA (la raíz "Inmuebles" MLA1459 no acepta atributos).
    const ML_CATEGORY_MAP: Record<string, { venta: string; alquiler: string }> = {
        departamento: { venta: 'MLA401686', alquiler: 'MLA1473' },
        casa: { venta: 'MLA401685', alquiler: 'MLA1467' },
        ph: { venta: 'MLA105182', alquiler: 'MLA105181' },
        terreno: { venta: 'MLA401687', alquiler: 'MLA1494' },
        local: { venta: 'MLA79244', alquiler: 'MLA79243' },
        galpon: { venta: 'MLA1477', alquiler: 'MLA1476' },
        oficina: { venta: 'MLA50540', alquiler: 'MLA50539' },
        quinta: { venta: 'MLA50551', alquiler: 'MLA50549' },
        campo: { venta: 'MLA6413', alquiler: 'MLA6414' },
    };
    const normalizedType = propertyType.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const operationKey = property.listing_type === 'alquiler' ? 'alquiler' : 'venta';
    const categoryId =
        ML_CATEGORY_MAP[normalizedType]?.[operationKey] ??
        defaults.category_id;

    // En inmuebles, ROOMS/BEDROOMS/FULL_BATHROOMS son obligatorios en la
    // mayoría de categorías: siempre se envían con defaults razonables.
    // PROPERTY_TYPE/OPERATION se omiten: la categoría hoja ya fija ambos y ML valida
    // value_id rígido, no texto libre.
    /* FIX 2026-11-01: antes la falta de superficie mandaba literal "1 m²" a ML
       (default ficticio) y PARKING_LOTS "0" aunque garage_spaces tuviera el
       dato real (garages es legacy sólo de los import ML). Ahora: si un campo
       falta cae a la otra superficie; si NO hay ninguna real, se OMITE el
       atributo (como ml-sync en publish) — preferible al "1 m²" mentiroso. */
    const fullBathrooms = property.full_bathrooms ?? property.bathrooms ?? 1;
    const coveredArea = property.area_covered ?? property.area_total ?? null;
    const totalArea = property.area_total ?? property.area_covered ?? null;
    const attributes: Array<{ id: string; value_name: string }> = [
        { id: 'ROOMS', value_name: String(property.rooms ?? property.bedrooms ?? 1) },
        { id: 'BEDROOMS', value_name: String(property.bedrooms ?? 1) },
        { id: 'FULL_BATHROOMS', value_name: String(fullBathrooms) },
    ];
    if (coveredArea !== null)
        attributes.push({ id: 'COVERED_AREA', value_name: `${coveredArea} m²` });
    if (totalArea !== null)
        attributes.push({ id: 'TOTAL_AREA', value_name: `${totalArea} m²` });
    // property.garages ya viene unificado con garage_spaces en fetchProperty.
    if (property.garages !== null)
        attributes.push({ id: 'PARKING_LOTS', value_name: String(property.garages) });

    if (property.pets_allowed !== null) {
        attributes.push({ id: 'PETS', value_name: property.pets_allowed ? 'Si' : 'No' });
        attributes.push({ id: 'IS_SUITABLE_FOR_PETS', value_name: property.pets_allowed ? 'Si' : 'No' });
    }
    if (property.has_storage !== null)
        attributes.push({ id: 'STORAGE', value_name: property.has_storage ? 'Si' : 'No' });
    if (property.furnished !== null)
        attributes.push({ id: 'FURNISHED', value_name: property.furnished ? 'Si' : 'No' });
    if (property.maintenance_fee !== null) {
        attributes.push({ id: 'MAINTENANCE_FEE', value_name: String(property.maintenance_fee) });
        attributes.push({ id: 'COMMON_EXPENSES', value_name: String(property.maintenance_fee) });
    }
    if (property.inscription_number)
        attributes.push({ id: 'INSCRIPTION_NUMBER', value_name: property.inscription_number });

    // LAND_ACCESS es obligatorio solo en Terrenos
    if (normalizedType === 'terreno') {
        attributes.push({ id: 'LAND_ACCESS', value_name: 'Tierra' });
    }

    const payload: MlItemPayload = {
        title: mlTitle,
        price: Number(property.price),
        currency_id: property.currency,
        available_quantity: 1,
        buying_mode: 'classified',
        condition: ['new', 'used'].includes(defaults.condition)
            ? (defaults.condition as 'new' | 'used')
            : 'not_specified',
        channels: ['marketplace'],
        attributes,
        location: {
            address_line: property.address || undefined,
            country: { name: 'Argentina' },
            state: { name: 'Córdoba' },
            city: { name: 'Córdoba' },
        },
    };
    if (categoryId) payload.category_id = categoryId;
    if (defaults.listing_type_id) payload.listing_type_id = defaults.listing_type_id;
    return payload;
}

// Resumen legible de errores de la API de ML: del JSON de validacion extrae
// SOLO las causas fatales (type error/invalid, con codigo y mensaje) porque
// las respuestas de ML combinan warnings benignos que ahogan el dato real en
// el toast del panel (max ~260 chars). Fallback: message/error del JSON o el
// texto crudo truncado.
interface MlErrorCause {
    type?: string;
    message?: string;
    codes?: string[];
    cause?: MlErrorCause[];
}

function collectFatalCauses(cause: unknown, out: string[]): void {
    if (!Array.isArray(cause)) return;
    for (const raw of cause) {
        const c = raw as MlErrorCause;
        if (c && (c.type === 'error' || c.type === 'invalid')) {
            const label = [...(c.codes ?? []), ...(c.message ? [c.message] : [])].join(', ');
            if (label && !out.includes(label)) out.push(label);
        }
        if (c && Array.isArray(c.cause)) collectFatalCauses(c.cause, out);
    }
}

function summarizeMlError(prefix: string, status: number, text: string): string {
    let detail = text;
    try {
        const parsed = JSON.parse(text) as {
            message?: string;
            error?: string;
            cause?: MlErrorCause[];
        };
        const fatal: string[] = [];
        collectFatalCauses(parsed.cause, fatal);
        detail = fatal.length ? fatal.join('; ') : parsed.message || parsed.error || text;
    } catch {
        // texto no JSON (gateway o proxy): se usa tal cual
    }
    return `${prefix} (${status}): ${String(detail).slice(0, 260)}`;
}

// GET best-effort del estado REAL del item para errores accionables: la
// leccion 2026-10-24 (DA-P0008) es que el estado guardado puede ser mentira.
async function fetchItemStatus(accessToken: string, itemId: string): Promise<string> {
    try {
        const res = await fetchWithTimeout(`${ML_API}/items/${itemId}`, {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                Accept: 'application/json',
            },
        });
        if (res.ok) {
            const json = (await res.json()) as { status?: string };
            if (json?.status) return String(json.status);
        }
    } catch {
        // best-effort: sin internet o token vencido devolvemos desconocido
    }
    return 'desconocido';
}

async function createMlItem(
    accessToken: string,
    payload: MlItemPayload,
): Promise<MlItem> {
    const res = await fetchWithTimeout(`${ML_API}/items`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
        },
        body: JSON.stringify(payload),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(summarizeMlError('ML createItem failed', res.status, text));
    return parseMlResponse(MlItemSchema, JSON.parse(text), 'mlCreateItem');
}

async function updateMlItem(
    accessToken: string,
    itemId: string,
    payload: Record<string, unknown>,
): Promise<MlItem> {
    const res = await fetchWithTimeout(`${ML_API}/items/${itemId}`, {
        method: 'PUT',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
        },
        body: JSON.stringify(payload),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(summarizeMlError('ML updateItem failed', res.status, text));
    return parseMlResponse(MlItemSchema, JSON.parse(text), 'mlUpdateItem');
}

async function setDescription(
    accessToken: string,
    itemId: string,
    plainText: string,
): Promise<void> {
    /* FIX 2026-10-21: los emojis en la descripción mataban el update con 400
       DESCRIPTION_PLAIN_TEXT_NOT_ALLOWED (incidente DA-P0026 📲).
       toMlPlainText remueve emojis/pictogramas ANTES de enviar a ML. */
    const safeText = toMlPlainText(plainText);
    if (!safeText) return; /* texto que era solo emoji → nada que enviar */
    const res = await fetchWithTimeout(`${ML_API}/items/${itemId}/description`, {
        method: 'PUT',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
        },
        body: JSON.stringify({ plain_text: safeText.slice(0, 20000) }),
    });
    if (!res.ok) {
        const text = await res.text();
        throw new Error(summarizeMlError('ML setDescription failed', res.status, text));
    }
}

async function closeMlItem(accessToken: string, itemId: string): Promise<MlItem> {
    const putRes = await fetchWithTimeout(`${ML_API}/items/${itemId}`, {
        method: 'PUT',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
        },
        body: JSON.stringify({ status: 'closed' }),
    });
    const putText = await putRes.text();
    if (putRes.ok) {
        return parseMlResponse(MlItemSchema, JSON.parse(putText), 'mlCloseItem');
    }

    // Items recién creados quedan not_yet_active (activación pendiente) y ML no
    // permite PUT closed desde ese estado: la vía de eliminación es DELETE.
    if (putText.includes('item.status.invalid') && putText.includes('not_yet_active')) {
        const delRes = await fetchWithTimeout(`${ML_API}/items/${itemId}`, {
            method: 'DELETE',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                Accept: 'application/json',
            },
        });
        const delText = await delRes.text();
        if (delRes.ok) {
            return parseMlResponse(MlItemSchema, JSON.parse(delText), 'mlDeleteItem');
        }
        // Nunca existio en ML o ya la borraron a mano: se conserva el status en
        // el mensaje para que el remove path lo detecte (regex 404/not found) y
        // cierre limpio en la DB como hasta hoy.
        if (delRes.status === 404) {
            throw new Error(summarizeMlError('ML deleteItem failed', delRes.status, delText));
        }
        // FIX 2026-11-01: un item not_yet_active rechaza PUT closed y el DELETE
        // termina en 405 method_not_allowed -> antes salia 500 con el JSON crudo
        // de ML que hasta mentia 'closed'. Se consulta el estado real y se
        // entrega un mensaje accionable; el remove path reconoce el prefijo
        // close_blocked_unactivated y responde 409 legible con ese estado.
        const realStatus = await fetchItemStatus(accessToken, itemId);
        const friendly =
            `ML no permite cerrar la publicacion (estado en ML ${realStatus}). Cerrala manualmente desde tu cuenta de Mercado Libre.`;
        throw new Error(`close_blocked_unactivated:${realStatus}:${friendly}`);
    }

    throw new Error(summarizeMlError('ML closeItem failed', putRes.status, putText));
}

/* FIX 2026-12-09 (corte del eco): registra el instante del push a ML ANTES de
   llamar a la API. La notificación 'items' que ML manda como consecuencia
   llega con ese timestamp y ml-webhook la reconoce como eco → no reencola un
   update de lo que nosotros acabamos de publicar (el loop
   sync→ML→webhook→sync era la causa raíz del 80 % de la ingesta de logs).

   ⚠️ POR QUÉ UPDATE/INSERT Y NO UPSERT: `supabase-js` manda
   `Prefer: missing=default` en los upserts (defaultToNull) ⇒ las columnas
   OMITIDAS se pisan con NULL. Un upsert parcial de `last_push_at` borraría
   `status`, `permalink`, `price`, `last_sync_at` y `last_sync_status` (el
   estado real de la publicación) ⇒ el badge volvería a mentir. */
async function markLastPush(
    propertyId: string,
    mlItemId: string | null,
): Promise<string> {
    const lastPushAt = new Date().toISOString();
    try {
        const { data: existing } = await supabase
            .from('property_ml_meta')
            .select('property_id')
            .eq('property_id', propertyId)
            .maybeSingle();
        if (existing) {
            const { error } = await supabase
                .from('property_ml_meta')
                .update({ last_push_at: lastPushAt })
                .eq('property_id', propertyId);
            if (error) console.warn('[ml-publish] markLastPush:', error.message);
            return lastPushAt;
        }
        const { error } = await supabase
            .from('property_ml_meta')
            .insert({ property_id: propertyId, ml_item_id: mlItemId, last_push_at: lastPushAt });
        if (error) console.warn('[ml-publish] markLastPush:', error.message);
    } catch (err) {
        console.warn('[ml-publish] markLastPush falló:', (err as Error).message);
    }
    return lastPushAt;
}

async function getActiveConnection(): Promise<MlConnectionRow | null> {
    const { data } = await supabase
        .from('ml_connection')
        .select(
            'id, access_token_encrypted, access_token_iv, refresh_token_encrypted, refresh_token_iv, token_expires_at',
        )
        .eq('is_active', true)
        .order('updated_at', { ascending: false })
        .limit(1);
    return (data?.[0] ?? null) as MlConnectionRow | null;
}

async function upsertListing(args: {
    propertyId: string;
    mlItemId: string;
    mlStatus: string;
    permalink: string | null;
    price: number | null;
    title: string;
    listingType: string;
    /* FIX 2026-12-09: la marca del push se devuelve tal cual — un upsert con
       missing=default pisa con NULL las columnas omitidas. */
    lastPushAt?: string | null;
}): Promise<void> {
    const { data: existing } = await supabase
        .from('ml_listings')
        .select('id')
        .eq('property_id', args.propertyId)
        .maybeSingle();

    if (existing?.id) {
        await supabase
            .from('ml_listings')
            .update({
                ml_item_id: args.mlItemId,
                ml_status: args.mlStatus,
                last_sync: new Date().toISOString(),
            })
            .eq('id', existing.id);
    } else {
        const ins = await supabase.from('ml_listings').insert({
            property_id: args.propertyId,
            ml_item_id: args.mlItemId,
            ml_status: args.mlStatus,
            last_sync: new Date().toISOString(),
        });
        if (ins.error) throw new Error('ml_listings insert: ' + ins.error.message);
    }

    // FIX 2026-11-01: el update path dejaba property_ml_meta minima (solo
    // propiedad + item) — status, price y permalink solo los refrescaba el eco
    // de ml-sync/webhook, que en silencio puede no llegar jamas (7 zombies del
    // caso DA-P0008). Al terminar OK, ml-publish escribe el mismo set completo
    // que el upsert de ml-sync.
    const nowIso = new Date().toISOString();
    await supabase.from('property_ml_meta').upsert(
        {
            property_id: args.propertyId,
            ml_item_id: args.mlItemId,
            status: args.mlStatus,
            permalink: args.permalink,
            price: args.price,
            last_sync_at: nowIso,
            last_sync_status: 'success',
            updated_at: nowIso,
            /* Se preserva la marca del último push (upsert con missing=default
               ⇒ lo omitido se pisa con NULL y se perdería la señal del eco). */
            last_push_at: args.lastPushAt ?? null,
        },
        { onConflict: 'property_id' },
    );
}

async function auditLog(entry: {
    userId: string;
    action: string;
    propertyId?: string;
    mlItemId?: string;
    metadata?: Record<string, unknown>;
}): Promise<void> {
    await supabase.from('audit_log').insert({
        action: entry.action,
        module: 'portales',
        entity_type: 'ml_listing',
        entity_id: entry.propertyId ?? null,
        entity_label: entry.mlItemId ?? null,
        user_id: entry.userId, /* FIX 2026-10-20: actor_id no existe en audit_log -> insert silenciosamente fallido */
        metadata: entry.metadata ?? {},
    });
}

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return optionsResponse(req);

    const respond = (status: number, body: Record<string, unknown>): Response =>
        jsonResponse(status, body, req);

    const rl = await rateLimitMiddleware('ml-publish', req);
    if (rl) return rl;

    const token = await requireAdmin(req, supabase);
    if (!token) return respond(401, { error: 'No autorizado' });

    const { data: userData } = await supabase.auth.getUser(token);
    const adminId = userData?.user?.id;
    if (!adminId) return respond(401, { error: 'No autorizado' });

    let body: { action?: unknown; property_id?: unknown; listing_id?: unknown };
    try {
        body = await req.json();
    } catch {
        return respond(400, { error: 'JSON inválido' });
    }

    const action = typeof body.action === 'string' ? body.action : '';
    const propertyId = typeof body.property_id === 'string' ? body.property_id : '';
    const listingIdHint = typeof body.listing_id === 'string' ? body.listing_id : '';

    if (!['create', 'update', 'remove'].includes(action)) {
        return respond(400, { error: 'action debe ser create, update o remove' });
    }
    if (!propertyId) {
        return respond(400, { error: 'property_id requerido' });
    }

    const conn = await getActiveConnection();
    if (!conn) return respond(400, { error: 'No hay cuenta de Mercado Libre conectada' });

    let accessToken: string;
    try {
        accessToken = await getAccessToken(supabase, conn);
    } catch (err) {
        return respond(429, {
            error: 'No se pudo refrescar el token de Mercado Libre',
            detail: (err as Error).message,
        });
    }

    const property = await fetchProperty(propertyId);
    if (!property) return respond(404, { error: 'Propiedad no encontrada' });

    if (property.status === 'vendido' || property.status === 'alquilado') {
        return respond(400, {
            error: `La propiedad está marcada como ${property.status}; no se publica en Mercado Libre.`,
        });
    }

    try {
        if (action === 'create') {
            if (property.price === null || property.price <= 0) {
                return respond(400, { error: 'La propiedad debe tener un precio válido' });
            }
            const defaults = await fetchDefaults();
            if (!defaults.category_id || !defaults.listing_type_id) {
                return respond(400, {
                    error: 'Falta configurar ml_defaults (category_id, listing_type_id)',
                });
            }

            const mlImageUrls = await prepareImagesForML(accessToken, property.images);
            if (mlImageUrls.length === 0) {
                return respond(400, {
                    error: 'Mercado Libre requiere al menos una imagen válida. Subí fotos a la propiedad.',
                });
            }

            const payload = buildItemPayload(property, defaults);
            payload.pictures = mlImageUrls.map((url) => ({ source: url }));

            /* FIX 2026-12-09 (corte del eco): se marca el push ANTES de llamar a
               ML para que la notificación 'items' que ML manda como
               consecuencia sea reconocida como eco por ml-webhook — y no
               reencole un update de la publicación que acabamos de crear. */
            const lastPushAt = await markLastPush(propertyId, null);

            const item = await createMlItem(accessToken, payload);
            // ML puede rechazar la descripción (p.ej. DESCRIPTION_PLAIN_TEXT_NOT_ALLOWED en
            // inmuebles). El ítem YA está creado: si esto lanza, quedaría una publicación
            // huérfana en ML sin fila en ml_listings. Se tolera el error y se reporta.
            let descriptionWarning: string | null = null;
            try {
                await setDescription(accessToken, item.id, property.description ?? property.title);
            } catch (descErr) {
                descriptionWarning = (descErr as Error).message;
                console.warn('[ml-publish] setDescription falló, el ítem se crea igual:', descriptionWarning);
            }

            await upsertListing({
                propertyId,
                mlItemId: item.id,
                mlStatus: item.status,
                permalink: item.permalink ?? null,
                price: item.price ?? null,
                title: item.title ?? property.title,
                listingType: property.listing_type,
                lastPushAt,
            });

            await auditLog({
                userId: adminId,
                action: 'ml_publish',
                propertyId,
                mlItemId: item.id,
                metadata: {
                    event: 'publish_create',
                    permalink: item.permalink,
                    description_warning: descriptionWarning,
                },
            });

            return respond(200, {
                ok: true,
                action: 'create',
                listing_id: item.id,
                permalink: item.permalink,
                status: item.status,
                description_warning: descriptionWarning,
            });
        }

        if (action === 'update' || action === 'remove') {
            let mlItemId = listingIdHint;
            if (!mlItemId) {
                const { data: row } = await supabase
                    .from('ml_listings')
                    .select('ml_item_id')
                    .eq('property_id', propertyId)
                    .maybeSingle();
                mlItemId = row?.ml_item_id ?? '';
            }
            if (!mlItemId) {
                return respond(400, {
                    error: 'La propiedad no tiene publicación en Mercado Libre',
                });
            }

            if (action === 'remove') {
                let closedStatus = 'closed';
                /* FIX 2026-12-09 (corte del eco): el cierre también dispara una
                   notificación 'items' en ML → se marca el push para que el
                   webhook no reencole un update de un item ya cerrado. */
                await markLastPush(propertyId, mlItemId);
                try {
                    const item = await closeMlItem(accessToken, mlItemId);
                    closedStatus = item.status || 'closed';
                } catch (err) {
                    const msg = (err as Error).message;
                    if (msg.startsWith('close_blocked_unactivated:')) {
                        // FIX 2026-11-01: item sin activar (o cerrado a mano en ML)
                        // que rechaza PUT y DELETE. El estado aca es REAL: se
                        // registra en ml_listings + property_ml_meta (antes solo
                        // se mentia 'closed') y el panel recibe 409 accionable,
                        // no un 500 con el JSON crudo de ML.
                        const parts = msg.split(':');
                        const realStatus = parts[1] || 'desconocido';
                        const friendly = parts.slice(2).join(':') ||
                            'No se pudo cerrar la publicación en Mercado Libre.';
                        await supabase
                            .from('ml_listings')
                            .update({ ml_status: realStatus, last_sync: new Date().toISOString() })
                            .eq('ml_item_id', mlItemId);
                        await supabase
                            .from('property_ml_meta')
                            .update({
                                status: realStatus,
                                last_sync_status: 'error',
                                last_sync_at: new Date().toISOString(),
                            })
                            .eq('ml_item_id', mlItemId);
                        await auditLog({
                            userId: adminId,
                            action: 'ml_publish',
                            propertyId,
                            mlItemId,
                            metadata: { event: 'publish_close_blocked', ml_status: realStatus },
                        });
                        return respond(409, {
                            ok: false,
                            code: 'ML_ITEM_NOT_ACTIVATED',
                            error: friendly,
                            ml_status: realStatus,
                        });
                    }
                    // Ya fue borrada en ML directamente o nunca existió: limpiar igual.
                    if (!/404|not found/i.test(msg)) throw err;
                }
                await supabase
                    .from('ml_listings')
                    .update({ ml_status: closedStatus, last_sync: new Date().toISOString() })
                    .eq('ml_item_id', mlItemId);
                /* FIX 2026-10-24: meta.status quedaba congelado en 'active' de un
                   sync viejo aunque el item ya estaba cerrado (caso DA-P0001) —
                   las dos tablas deben contar la misma historia. */
                await supabase
                    .from('property_ml_meta')
                    .update({
                        status: closedStatus,
                        last_sync_status: 'success',
                        last_sync_at: new Date().toISOString(),
                    })
                    .eq('ml_item_id', mlItemId);

                await auditLog({
                    userId: adminId,
                    action: 'ml_publish',
                    propertyId,
                    mlItemId,
                    metadata: { event: 'publish_close' },
                });

                return respond(200, {
                    ok: true,
                    action: 'remove',
                    listing_id: mlItemId,
                    status: closedStatus,
                });
            }

            // update
            const defaults = await fetchDefaults();
            const payload = buildItemPayload(property, defaults);
            // ML no acepta redefinir listing_type_id/category_id en un ítem ya publicado.
            const updatePayload = { ...(payload as Record<string, unknown>) };
            delete updatePayload.listing_type_id;
            delete updatePayload.category_id;
            const mlImageUrls = await prepareImagesForML(accessToken, property.images);
            if (mlImageUrls.length > 0) {
                updatePayload.pictures = mlImageUrls.map((url) => ({ source: url }));
            }

            /* FIX 2026-12-09 (corte del eco): ver el comentario en el path
               'create' — la notificación 'items' de este push no debe
               reencolar otro update. */
            const lastPushAt = await markLastPush(propertyId, mlItemId);

            const item = await updateMlItem(accessToken, mlItemId, updatePayload);
            let descriptionWarning: string | null = null;
            if (property.description) {
                try {
                    await setDescription(accessToken, item.id, property.description);
                } catch (descErr) {
                    descriptionWarning = (descErr as Error).message;
                    console.warn('[ml-publish] setDescription falló en update, se continúa igual:', descriptionWarning);
                }
            }

            await upsertListing({
                propertyId,
                mlItemId: item.id,
                mlStatus: item.status,
                permalink: item.permalink ?? null,
                price: item.price ?? null,
                title: item.title ?? property.title,
                listingType: property.listing_type,
                lastPushAt,
            });

            await auditLog({
                userId: adminId,
                action: 'ml_publish',
                propertyId,
                mlItemId,
                metadata: { event: 'publish_update', description_warning: descriptionWarning },
            });

            return respond(200, {
                ok: true,
                action: 'update',
                listing_id: mlItemId,
                permalink: item.permalink,
                status: item.status,
                description_warning: descriptionWarning,
            });
        }

        return respond(400, { error: 'Acción inválida' });
    } catch (err) {
        const message = (err as Error).message;
        const is429 = message.includes('429') || message.toLowerCase().includes('rate limit');
        if (is429) {
            await setMlCooldown(supabase, conn.id, 'publish_429', 60_000);
        }
        await auditLog({
            userId: adminId,
            action: 'ml_publish_failed',
            propertyId,
            mlItemId: '',
            metadata: { event: action, error: message },
        });
        return respond(is429 ? 429 : 500, { error: message });
    }
});
