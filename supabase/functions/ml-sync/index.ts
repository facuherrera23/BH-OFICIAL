import { createClient } from 'npm:@supabase/supabase-js@2';
import {
    ML_API,
    fetchWithTimeout,
    getAccessToken,
    getMlCooldown,
    mlCloseItem,
    mlCreateItem,
    mlGetItem,
    mlSetDescription,
    mlUpdateItem,
    mlUploadPictures,
    setMlCooldown,
    toMlPlainText,
    type MlConnectionRow,
    type MlItem,
} from '../_shared/ml.ts';
import { jsonResponse, optionsResponse } from '../_shared/http.ts';
import { requireAdmin } from '../_shared/auth.ts';
import { checkRateLimit } from '../_shared/rate-limit.ts';
import { MlItemSchema, type MlItemPayload, parseMlResponse } from '../_shared/ml.schemas.ts';
import {
    auditEvent,
    auditSensitiveAction,
    trackToolUsage,
    auditError,
    auditBulkOperation,
    getClientIp,
    getUserAgent,
} from '../_shared/audit.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SERVICE_ROLE_KEY') ?? '';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
});

// ============================================================
// Structured Logging
// ============================================================

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

interface LogEntry {
    timestamp: string;
    level: LogLevel;
    function: string;
    job_id?: number;
    property_id?: string;
    ml_item_id?: string | null;
    operation?: string;
    duration_ms?: number;
    ml_api_latency_ms?: number;
    status?:
        | 'success'
        | 'failed'
        | 'rate_limited'
        | 'retry'
        | 'dead_letter'
        | 'cooldown_active'
        | 'claim_failed'
        | 'requeue_failed'
        | 'requeued_stuck_jobs'
        | 'batch_aborted_rate_limited'
        | 'skipped';
    error?: string;
    metadata?: Record<string, unknown>;
    property_image?: string;
    retry_after?: number;
    question_id?: string;
    order_id?: string;
    trigger?: string;
}

function log(level: LogLevel, entry: Omit<LogEntry, 'timestamp' | 'level'>): void {
    const out: LogEntry = { timestamp: new Date().toISOString(), level, ...entry };
    console.log(JSON.stringify(out));
}

const logger = {
    debug: (e: Omit<LogEntry, 'timestamp' | 'level'>) => log('debug', e),
    info: (e: Omit<LogEntry, 'timestamp' | 'level'>) => log('info', e),
    warn: (e: Omit<LogEntry, 'timestamp' | 'level'>) => log('warn', e),
    error: (e: Omit<LogEntry, 'timestamp' | 'level'>) => log('error', e),
};

// ============================================================
// Auth
// ============================================================

function timingSafeEqual(a: string, b: string): boolean {
    const ba = new TextEncoder().encode(a);
    const bb = new TextEncoder().encode(b);
    if (ba.length !== bb.length) return false;
    let diff = 0;
    for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
    return diff === 0;
}

async function isAuthorized(req: Request): Promise<boolean> {
    // x-sync-secret bypasses JWT for server-to-server sync triggers.
    const secret = Deno.env.get('ML_SYNC_SECRET');
    if (secret) {
        const headerSecret = req.headers.get('x-sync-secret');
        if (headerSecret && timingSafeEqual(headerSecret, secret)) return true;
    }

    return (await requireAdmin(req, supabase)) !== null;
}

// ============================================================
// Types
// ============================================================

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
    updated_at: string | null;
}

interface QueueJob {
    id: number;
    property_id: string;
    operation: string;
    ml_item_id: string | null;
    attempts: number;
    max_attempts: number;
}

// ============================================================
// Config (from env)
// ============================================================

const BATCH_SIZE = Number(Deno.env.get('ML_SYNC_BATCH_SIZE') ?? '10');
const MAX_CONCURRENT_JOBS = Number(Deno.env.get('ML_SYNC_MAX_CONCURRENT') ?? '3');
const RATE_LIMIT_FN = 'ml-sync';
const ML_COOLDOWN_MS = Number(Deno.env.get('ML_SYNC_COOLDOWN_MS') ?? '60000');

// Categorías HOJA por tipo+operación (la raíz "Inmuebles" no acepta atributos).
// Debe mantenerse en sync con ml-publish/index.ts.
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

// ============================================================
// Helpers
// ============================================================

/* FIX 2026-12-09 (corte del eco): registra el instante del push a ML ANTES de
   llamar a la API, para que la notificación 'items' que ML manda como
   consecuencia la reconozca `ml-webhook` como ECO y no reencole un update
   (el loop sync→ML→webhook→sync era la causa raíz del 80 % de la ingesta de
   logs del proyecto).

   ⚠️ POR QUÉ UPDATE/INSERT Y NO UPSERT: `supabase-js` manda
   `Prefer: missing=default` en los upserts (defaultToNull) ⇒ las columnas
   OMITIDAS se pisan con NULL. Un upsert parcial de `last_push_at` borraría
   `status`, `permalink`, `price`, `last_sync_at` y `last_sync_status` (el
   estado real de la publicación y la señal de convergencia) ⇒ el badge
   volvería a mentir y el sync volvería a empujar siempre. Por eso: UPDATE si
   la fila existe, INSERT si no. */
async function markLastPush(
    propertyId: string,
    mlItemId: string | null,
    lastPushAt: string,
): Promise<void> {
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
            if (error)
                logger.warn({
                    function: 'ml-sync',
                    status: 'mark_last_push_failed',
                    error: error.message,
                });
            return;
        }
        const { error } = await supabase
            .from('property_ml_meta')
            .insert({ property_id: propertyId, ml_item_id: mlItemId, last_push_at: lastPushAt });
        if (error)
            logger.warn({
                function: 'ml-sync',
                status: 'mark_last_push_failed',
                error: error.message,
            });
    } catch (err) {
        logger.warn({
            function: 'ml-sync',
            status: 'mark_last_push_failed',
            error: (err as Error).message,
        });
    }
}

async function fetchProperty(id: string): Promise<PropertyRow | null> {
    const { data } = await supabase
        .from('properties')
        .select(
            'id, title, description, status, listing_type, price, price_usd, price_currency, currency, address, area_total, area_covered, surface_total, surface_covered, bedrooms, bathrooms, garages, garage_spaces, property_type, rooms, full_bathrooms, pets_allowed, has_storage, furnished, maintenance_fee, inscription_number, updated_at, images:property_images(url, storage_path)',
        )
        .eq('id', id)
        .maybeSingle();
    if (!data) return null;
    return {
        ...data,
        // El admin edita `status`; `listing_type` es legacy. price_usd/price_currency son los vivos.
        listing_type: data.status === 'alquiler'
            ? 'alquiler'
            : (data.status === 'venta' ? 'venta' : (data.listing_type ?? 'venta')),
        price: data.price_usd ?? data.price ?? null,
        currency: data.price_currency ?? data.currency ?? 'USD',
        /* FIX 2026-11-01: el dato viviente es surface_* y garage_spaces (lo edita
           el form del panel); area_* y garages son legacy que sólo rellenan los
           import de ML, y `surface_covered` estaba NULL en las editadas a mano.
           Prioridad surface_* con fallback al legacy — mismo patrón ya vigente
           de _shared/rela.mapper.ts. Sin esto, el publish de la cola dejaba la
           superficie fuera (22 props sin area_* llena) y PARKING_LOTS jamás
           viajaba (garages 0/45 vs garage_spaces 45/45). */
        area_total: data.surface_total ?? data.area_total ?? null,
        area_covered: data.surface_covered ?? data.area_covered ?? null,
        garages: data.garages ?? data.garage_spaces ?? null,
    };
}

async function fetchDefaults(): Promise<{
    category_id: string;
    listing_type_id: string;
    condition: string;
}> {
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

// ============================================================
// Parallel Image Upload
// ============================================================

async function prepareImagesForML(
    accessToken: string,
    images: { url: string; storage_path?: string }[],
): Promise<string[]> {
    const validImages = images
        .slice(0, 12)
        .filter((i): i is { url: string; storage_path: string } => !!i.storage_path);
    if (validImages.length === 0) return [];

    const downloadUpload = async (img: { storage_path: string }) => {
        try {
            const { data: fileData, error } = await supabase.storage
                .from('property-images')
                .download(img.storage_path);

            if (error || !fileData) {
                logger.warn({
                    function: 'ml-sync',
                    property_image: img.storage_path,
                    error: error?.message,
                });
                return null;
            }

            const arrayBuffer = await fileData.arrayBuffer();
            const uint8Array = new Uint8Array(arrayBuffer);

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

            if (!uploadRes.ok) {
                const errText = await uploadRes.text();
                logger.warn({
                    function: 'ml-sync',
                    property_image: img.storage_path,
                    error: errText,
                });
                return null;
            }

            const uploadData = await uploadRes.json();
            const variations = (uploadData as { variations?: Array<{ id?: string; url?: string }> }).variations ?? [];
            const mainVariation =
                variations.find((v) => v.id === 'original') ?? variations[0];
            return mainVariation?.url ?? null;
        } catch (err) {
            logger.error({
                function: 'ml-sync',
                property_image: img.storage_path,
                error: (err as Error).message,
            });
            return null;
        }
    };

    const results = await Promise.allSettled(validImages.map(downloadUpload));

    const urls: string[] = [];
    results.forEach((r, i) => {
        if (r.status === 'fulfilled' && r.value) urls.push(r.value);
        else
            logger.warn({
                function: 'ml-sync',
                property_image: validImages[i].storage_path,
                error: r.status === 'rejected' ? r.reason : 'no url',
            });
    });
    return urls;
}

// ============================================================
// ML API Calls with Zod Validation
// ============================================================

async function mlCreateItemValidated(
    accessToken: string,
    payload: MlItemPayload,
    idempotencyKey?: string,
): Promise<MlItem> {
    const start = Date.now();
    const res = await fetchWithTimeout(`${ML_API}/items`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
        },
        body: JSON.stringify(payload),
    });
    const latency = Date.now() - start;
    const text = await res.text();
    if (!res.ok) throw new Error(`ML createItem failed (${res.status}): ${text.slice(0, 300)}`);
    const parsed = parseMlResponse(MlItemSchema, JSON.parse(text), 'mlCreateItem');
    logger.debug({ function: 'ml-sync', ml_api_latency_ms: latency });
    return parsed;
}

async function mlUpdateItemValidated(
    accessToken: string,
    itemId: string,
    payload: Record<string, unknown>,
    idempotencyKey?: string,
): Promise<MlItem> {
    const start = Date.now();
    const res = await fetchWithTimeout(`${ML_API}/items/${itemId}`, {
        method: 'PUT',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
        },
        body: JSON.stringify(payload),
    });
    const latency = Date.now() - start;
    const text = await res.text();
    if (!res.ok) throw new Error(`ML updateItem failed (${res.status}): ${text.slice(0, 300)}`);
    const parsed = parseMlResponse(MlItemSchema, JSON.parse(text), 'mlUpdateItem');
    logger.debug({ function: 'ml-sync', ml_api_latency_ms: latency });
    return parsed;
}

async function mlCloseItemValidated(
    accessToken: string,
    itemId: string,
    idempotencyKey?: string,
): Promise<MlItem> {
    const start = Date.now();
    const res = await fetchWithTimeout(`${ML_API}/items/${itemId}`, {
        method: 'PUT',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
        },
        body: JSON.stringify({ status: 'closed' }),
    });
    const latency = Date.now() - start;
    const text = await res.text();
    if (res.ok) {
        const parsed = parseMlResponse(MlItemSchema, JSON.parse(text), 'mlCloseItem');
        logger.debug({ function: 'ml-sync', ml_api_latency_ms: latency });
        return parsed;
    }

    // Items recién creados quedan not_yet_active y ML no permite PUT closed:
    // la vía de eliminación para ese estado es DELETE.
    if (text.includes('item.status.invalid') && text.includes('not_yet_active')) {
        const delStart = Date.now();
        const delRes = await fetchWithTimeout(`${ML_API}/items/${itemId}`, {
            method: 'DELETE',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                Accept: 'application/json',
            },
        });
        const delText = await delRes.text();
        logger.debug({ function: 'ml-sync', ml_api_latency_ms: Date.now() - delStart });
        if (delRes.ok) {
            return parseMlResponse(MlItemSchema, JSON.parse(delText), 'mlDeleteItem');
        }
        throw new Error(`ML deleteItem failed (${delRes.status}): ${delText.slice(0, 300)}`);
    }

    throw new Error(`ML closeItem failed (${res.status}): ${text.slice(0, 300)}`);
}

async function mlSetDescriptionValidated(
    accessToken: string,
    itemId: string,
    plainText: string,
    idempotencyKey?: string,
): Promise<void> {
    /* FIX 2026-10-21: los emojis en la descripción mataban TODA la actualización
       con 400 DESCRIPTION_PLAIN_TEXT_NOT_ALLOWED (incidente DA-P0026 📲).
       toMlPlainText los remueve ANTES de enviar a ML. */
    const safeText = toMlPlainText(plainText);
    if (!safeText) return; /* texto que era solo emoji → nada que enviar */
    const start = Date.now();
    const res = await fetchWithTimeout(`${ML_API}/items/${itemId}/description`, {
        method: 'PUT',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
        },
        body: JSON.stringify({ plain_text: safeText.slice(0, 20000) }),
    });
    const latency = Date.now() - start;
    const text = await res.text();
    if (!res.ok) throw new Error(`ML setDescription failed (${res.status}): ${text.slice(0, 300)}`);
    logger.debug({ function: 'ml-sync', ml_api_latency_ms: latency });
}

// ============================================================
// Retry Logic with Rate Limit Handling
// ============================================================

async function runWithRetry<T>(
    accessToken: string,
    fn: () => Promise<T>,
    operationName: string,
    jobId: number,
    propertyId: string,
): Promise<{ ok: true; data: T } | { ok: false; error: string; rateLimited?: boolean }> {
    const start = Date.now();

    try {
        const data = await fn();
        const duration = Date.now() - start;
        logger.info({
            function: 'ml-sync',
            job_id: jobId,
            property_id: propertyId,
            operation: operationName,
            duration_ms: duration,
            status: 'success',
        });
        return { ok: true, data };
    } catch (err) {
        const duration = Date.now() - start;
        const error = (err as Error).message;
        const isRateLimit =
            error.includes('rate limit') ||
            error.includes('429') ||
            error.includes('too many requests');

        logger.warn({
            function: 'ml-sync',
            job_id: jobId,
            property_id: propertyId,
            operation: operationName,
            duration_ms: duration,
            status: isRateLimit ? 'rate_limited' : 'failed',
            error,
        });

        if (isRateLimit) {
            // Try to extract Retry-After
            const retryAfterMatch = error.match(/retry[-\s]?after[:\s]+(\d+)/i);
            const retryAfter = retryAfterMatch ? parseInt(retryAfterMatch[1], 10) : 60;
            logger.info({
                function: 'ml-sync',
                job_id: jobId,
                property_id: propertyId,
                operation: operationName,
                retry_after: retryAfter,
                status: 'retry',
            });
            await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
            return { ok: false, error, rateLimited: true };
        }

        return { ok: false, error };
    }
}

// ============================================================
// Dead Letter Queue
// ============================================================

async function moveToDeadLetter(
    job: QueueJob,
    attempts: number,
    maxAttempts: number,
    error: string,
    payload: Record<string, unknown>,
): Promise<void> {
    await supabase.from('ml_sync_dead_letter').insert({
        original_queue_id: job.id,
        property_id: job.property_id,
        operation: job.operation as any,
        attempts,
        max_attempts: maxAttempts,
        last_error: error,
        payload: payload as any,
        ml_item_id: job.ml_item_id ?? null,
    });

    await supabase
        .from('ml_sync_queue')
        .update({ status: 'failed', locked_by: null, locked_at: null, last_error: error })
        .eq('id', job.id);

    await supabase.from('ml_sync_history').insert({
        queue_id: job.id,
        operation: job.operation,
        status: 'dead_letter',
        attempt: attempts,
        error,
    });

    logger.warn({
        function: 'ml-sync',
        job_id: job.id,
        property_id: job.property_id,
        operation: job.operation,
        status: 'dead_letter',
        error,
    });
}

// ============================================================
// Job Processing
// ============================================================

async function runJob(
    queueId: number,
    operation: string,
    propertyId: string,
    mlItemId: string | null,
    accessToken: string,
): Promise<{
    ok: boolean;
    itemId?: string | null;
    permalink?: string;
    mlStatus?: string;
    price?: number | null;
    error?: string;
    rateLimited?: boolean;
    skipped?: string;
    /* FIX 2026-12-09: la marca del último push a ML se devuelve para que el
       upsert de éxito la PRESERVE (un upsert con defaultToNull pisa con NULL
       las columnas omitidas ⇒ la señal del eco se perdería justo después de
       escribirla). */
    lastPushAt?: string | null;
}> {
    const property = await fetchProperty(propertyId);
    if (!property) return { ok: false, error: 'Propiedad no encontrada' };

    const defaults = await fetchDefaults();
    if (operation === 'publish' && !defaults.category_id)
        return { ok: false, error: 'Falta configurar la categoría de Mercado Libre.' };
    if (operation === 'publish' && !defaults.listing_type_id)
        return { ok: false, error: 'Falta configurar el tipo de publicación de Mercado Libre.' };
    /* FIX 2026-12-09: prepareImagesForML (descarga de Storage + upload a ML)
       ya NO se ejecuta para todas las operaciones: en 'update' sólo se llama
       cuando de verdad hay que empujar (subir fotos en un no-op es trabajo
       waste y además cada upload es un request contra la API de ML). */

    try {
        if (operation === 'publish') {
            const mlImageUrls = await prepareImagesForML(accessToken, property.images);
            if (property.price === null || property.price <= 0) {
                return { ok: false, error: 'La propiedad debe tener precio para publicarse' };
            }
            if (property.status === 'vendido' || property.status === 'alquilado') {
                return { ok: false, error: `La propiedad está marcada como ${property.status}; no se publica en Mercado Libre.` };
            }

            const operationLabel = property.listing_type === 'venta' ? 'Venta' : 'Alquiler';
            const propertyType = property.property_type ?? 'Departamento';
            const roomsLabel = property.rooms ?? property.bedrooms ?? 1;
            const location = property.address?.split(',')[0]?.trim() ?? '';
            // Título idéntico al del sistema (límite estricto de ML: 60 caracteres)
            const mlTitle = (property.title || `${operationLabel} ${propertyType} ${roomsLabel} amb. ${location || 'Córdoba'}`)
                .trim()
                .slice(0, 60);

            const attributes: Array<{ id: string; value_name: string }> = [
                {
                    id: 'OPERATION',
                    value_name: property.listing_type === 'venta' ? 'Venta' : 'Alquiler',
                },
                { id: 'PROPERTY_TYPE', value_name: propertyType },
                { id: 'ROOMS', value_name: String(property.rooms ?? property.bedrooms ?? 1) },
            ];

            if (property.bedrooms !== null)
                attributes.push({ id: 'BEDROOMS', value_name: String(property.bedrooms) });
            if (property.full_bathrooms !== null)
                attributes.push({
                    id: 'FULL_BATHROOMS',
                    value_name: String(property.full_bathrooms),
                });
            if (property.bathrooms !== null)
                attributes.push({ id: 'BATHROOMS', value_name: String(property.bathrooms) });
            if (property.area_covered !== null)
                attributes.push({ id: 'COVERED_AREA', value_name: String(property.area_covered) });
            if (property.area_total !== null)
                attributes.push({ id: 'TOTAL_AREA', value_name: String(property.area_total) });
            if (property.pets_allowed !== null)
                attributes.push(
                    { id: 'PETS', value_name: property.pets_allowed ? 'Sí' : 'No' },
                    { id: 'IS_SUITABLE_FOR_PETS', value_name: property.pets_allowed ? 'Sí' : 'No' },
                );
            if (property.garages !== null && property.garages > 0)
                attributes.push({ id: 'PARKING_LOTS', value_name: String(property.garages) });
            if (property.has_storage !== null)
                attributes.push({ id: 'STORAGE', value_name: property.has_storage ? 'Sí' : 'No' });
            if (property.furnished !== null)
                attributes.push({ id: 'FURNISHED', value_name: property.furnished ? 'Sí' : 'No' });
            if (property.maintenance_fee !== null)
                attributes.push(
                    { id: 'MAINTENANCE_FEE', value_name: String(property.maintenance_fee) },
                    { id: 'COMMON_EXPENSES', value_name: String(property.maintenance_fee) },
                );
            if (property.inscription_number)
                attributes.push({
                    id: 'INSCRIPTION_NUMBER',
                    value_name: property.inscription_number,
                });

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
                location: { address_line: property.address },
            };
            const normalizedType = propertyType.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
            const operationKey = property.listing_type === 'alquiler' ? 'alquiler' : 'venta';
            const categoryId =
                ML_CATEGORY_MAP[normalizedType]?.[operationKey] ?? defaults.category_id;
            if (categoryId) payload.category_id = categoryId;
            if (defaults.listing_type_id) payload.listing_type_id = defaults.listing_type_id;
            if (mlImageUrls.length === 0) {
                return {
                    ok: false,
                    error: 'Mercado Libre requiere al menos una imagen válida para esta publicación. Verifica que la propiedad tenga imágenes accesibles.',
                };
            }
            payload.pictures = mlImageUrls.map((url) => ({ source: url }));

            /* FIX 2026-12-09 (corte del eco): la marca se escribe ANTES de
               crear el item — la notificación 'items' que ML manda por la
               creación es el eco de nuestro push y no debe reencolar un
               update. */
            const lastPushAt = new Date().toISOString();
            await markLastPush(propertyId, null, lastPushAt);

            const idempotencyKey = `${queueId}:${propertyId}:publish`;

            const result = await runWithRetry(
                accessToken,
                () => mlCreateItemValidated(accessToken, payload, idempotencyKey),
                'mlCreateItem',
                queueId,
                propertyId,
            );
            if ('error' in result)
                return { ok: false, error: result.error, rateLimited: result.rateLimited };

            const item = result.data;

            if (property.description) {
                const descResult = await runWithRetry(
                    accessToken,
                    () =>
                        mlSetDescriptionValidated(
                            accessToken,
                            item.id,
                            property.description,
                            `${queueId}:${propertyId}:publish:description`,
                        ),
                    'mlSetDescription',
                    queueId,
                    propertyId,
                );
                if ('error' in descResult)
                    logger.warn({
                        function: 'ml-sync',
                        job_id: queueId,
                        property_id: propertyId,
                        operation: 'mlSetDescription',
                        error: descResult.error,
                    });
            }
            return {
                ok: true,
                itemId: item.id,
                permalink: item.permalink,
                mlStatus: item.status,
                price: Number(item.price),
                lastPushAt,
            };
        }

        if (operation === 'update') {
            /* FIX 2026-12-09 (convergencia + corte del eco): la meta se lee
               SIEMPRE — no sólo para resolver el item_id, sino para saber si
               algo cambió de verdad desde el último push (last_sync_at /
               last_sync_status). Antes se leía sólo cuando el job no traía el
               item_id, y el push era SIEMPRE a ciegas. */
            const { data: metaRow } = await supabase
                .from('property_ml_meta')
                .select('ml_item_id, last_sync_at, last_sync_status, last_push_at')
                .eq('property_id', propertyId)
                .maybeSingle();
            const itemId = mlItemId || metaRow?.ml_item_id || null;
            if (!itemId) return { ok: false, error: 'La propiedad no tiene item en Mercado Libre' };

            const patch: Record<string, unknown> = {
                available_quantity: 1,
                condition: ['new', 'used'].includes(defaults.condition)
                    ? (defaults.condition as 'new' | 'used')
                    : 'not_specified',
            };
            if (property.price !== null && property.price > 0) patch.price = Number(property.price);
            if (property.currency) patch.currency_id = property.currency;

            /* 1) GET real del item ANTES de decidir: el estado de ML es la
               verdad (y es lo que detecta una derivación externa). Antes el
               GET venía DESPUÉS del PUT, así que no había forma de saber si
               había que empujar — y por eso se empujaba siempre. */
            const currentResult = await runWithRetry(
                accessToken,
                async () => {
                    const r = await fetchWithTimeout(`https://api.mercadolibre.com/items/${itemId}`, {
                        headers: { Authorization: `Bearer ${accessToken}` },
                    });
                    if (!r.ok) {
                        const body = await r.text();
                        const retryAfter = r.headers.get('retry-after');
                        throw new Error(
                            `mlGetItem ${r.status === 429 ? 'rate limit' : 'error'} ${r.status}` +
                                `${retryAfter ? `, retry-after: ${retryAfter}` : ''}: ${body.slice(0, 300)}`,
                        );
                    }
                    return r.json();
                },
                'mlGetItem',
                queueId,
                propertyId,
            );
            if ('error' in currentResult)
                return { ok: false, error: currentResult.error, rateLimited: currentResult.rateLimited };
            const current = parseMlResponse(MlItemSchema, currentResult.data, 'mlGetItem');

            /* Item cerrado en ML: el PUT responde 400 y no hay nada que
               empujar. Se refleja el estado REAL y el job queda fallido para
               que siga visible (mismo criterio que el caso DA-P0008). */
            if (current.status === 'closed') {
                const nowIso = new Date().toISOString();
                await supabase
                    .from('ml_listings')
                    .update({ ml_status: current.status, last_sync: nowIso })
                    .eq('property_id', propertyId);
                await supabase.from('property_ml_meta').upsert({
                    property_id: propertyId,
                    ml_item_id: itemId,
                    status: current.status,
                    permalink: current.permalink,
                    price: Number(current.price),
                    last_sync_at: nowIso,
                    last_sync_status: 'failed',
                    /* Se preserva la marca del último push: un upsert con
                       defaultToNull pisa con NULL las columnas omitidas. */
                    last_push_at: metaRow?.last_push_at ?? null,
                });
                return { ok: false, error: 'La publicación está cerrada en Mercado Libre' };
            }

            /* 2) ¿Hace falta empujar? Sólo si algo cambió de nuestro lado o si
               ML derivó del valor que tenemos. Si nada cambió NO se empuja:
               un PUT idéntico igual dispara una notificación que vuelve a
               encolar otro update — el loop sync→ML→webhook→sync que quemaba
               la cuota de logs (FIX 2026-12-09). */
            const desiredPrice =
                property.price !== null && property.price > 0 ? Number(property.price) : null;
            const desiredCurrency = property.currency || 'USD';
            const lastSyncAt = metaRow?.last_sync_at ?? null;
            const lastSyncStatus = metaRow?.last_sync_status ?? null;
            const updatedAt = property.updated_at ?? null;
            const nuestraBaseNoCambio =
                lastSyncStatus === 'success' &&
                lastSyncAt !== null &&
                updatedAt !== null &&
                Date.parse(updatedAt) <= Date.parse(lastSyncAt);
            const driftPrecio =
                desiredPrice !== null && Math.abs(Number(current.price) - desiredPrice) > 0.009;
            const driftMoneda = !!current.currency_id && current.currency_id !== desiredCurrency;
            const necesitaPush = !nuestraBaseNoCambio || driftPrecio || driftMoneda;

            if (!necesitaPush) {
                /* No-op: se devuelve el estado REAL para que el handler refresque
                   ml_listings / property_ml_meta (el badge nunca queda
                   congelado) pero sin tocar ML. */
                logger.info({
                    function: 'ml-sync',
                    job_id: queueId,
                    property_id: propertyId,
                    operation: 'mlUpdateItem',
                    status: 'skipped',
                    metadata: { detail: 'no_changes' },
                });
                return {
                    ok: true,
                    itemId,
                    permalink: current.permalink,
                    mlStatus: current.status,
                    price: Number(current.price),
                    skipped: 'no_changes',
                    /* No hubo push ⇒ se preserva la marca anterior (no se pisa). */
                    lastPushAt: metaRow?.last_push_at ?? null,
                };
            }

            /* 3) Push: se marca ANTES de llamar a ML para que el webhook
               reconozca la notificación como eco de nuestro push (columna
               property_ml_meta.last_push_at). */
            const lastPushAt = new Date().toISOString();
            await markLastPush(propertyId, itemId, lastPushAt);

            /* Las fotos sólo se suben cuando hay push (nada que subir en un
               no-op) y su presencia en el patch depende de que haya fotos. */
            const mlImageUrls = await prepareImagesForML(accessToken, property.images);
            if (mlImageUrls.length > 0) {
                patch.pictures = mlImageUrls.map((url) => ({ source: url }));
            }

            const idempotencyKey = `${queueId}:${propertyId}:update`;

            let result = await runWithRetry(
                accessToken,
                () => mlUpdateItemValidated(accessToken, String(itemId), patch, idempotencyKey),
                'mlUpdateItem',
                queueId,
                propertyId,
            );
            /* FIX 2026-10-24 (caso DA-P0008): algunos items bloquean campos según
               su categoría/tipo de publicación (400 field_not_updatable — p.ej.
               available_quantity y condition). Antes el update entero fallaba y
               la publicación quedaba congelada. Ahora se quitan los campos que ML
               rechazó y se reintenta UNA vez con el resto del patch (precio,
               moneda y fotos siguen aplicando normal). */
            if ('error' in result && result.error.includes('field_not_updatable')) {
                const lockedFields = [...result.error.matchAll(/"references":\["([a-z_]+)"\]/g)].map((m) => m[1]);
                for (const f of lockedFields) delete patch[f];
                logger.info({
                    function: 'ml-sync',
                    job_id: queueId,
                    property_id: propertyId,
                    operation: 'mlUpdateItem',
                    status: 'retry',
                    metadata: {
                        detail: 'retry_without_locked_fields',
                        locked_fields: lockedFields.join(','),
                    },
                });
                result = await runWithRetry(
                    accessToken,
                    () => mlUpdateItemValidated(accessToken, String(itemId), patch, `${idempotencyKey}:nofields`),
                    'mlUpdateItem',
                    queueId,
                    propertyId,
                );
            }
            if ('error' in result) {
                /* FIX 2026-10-24: si el update falla (item cerrado/pausado directo
                   en el panel de ML, pre-activación, campos bloqueados), dejar al
                   menos registrado el estado REAL del item vía GET — si no, el
                   badge del módulo Propiedades seguiría diciendo 'En ML' para un
                   item que ML ya cerró (flujo real: los huérfanos se cierran
                   desde el panel de ML). Best-effort: el job igual falla y queda
                   visible en Supervisión; esto solo asegura que la tabla de
                   estado no mienta. */
                try {
                    const statusRes = await fetchWithTimeout(`https://api.mercadolibre.com/items/${itemId}`, {
                        headers: { Authorization: `Bearer ${accessToken}` },
                    });
                    if (statusRes.ok) {
                        const itemStatus = ((await statusRes.json()) as { status?: string }).status ?? null;
                        if (itemStatus) {
                            await supabase
                                .from('ml_listings')
                                .update({
                                    ml_status: itemStatus,
                                    last_sync: new Date().toISOString(),
                                })
                                .eq('property_id', propertyId);
                            await supabase.from('property_ml_meta').upsert({
                                property_id: propertyId,
                                ml_item_id: itemId,
                                status: itemStatus,
                                /* Se conservan permalink y price: un upsert
                                   parcial los pisaría con NULL (el panel perdería
                                   el link a la publicación). */
                                permalink: current.permalink,
                                price: Number(current.price),
                                last_sync_at: new Date().toISOString(),
                                last_sync_status: 'failed',
                                /* Se preserva la marca del push (upsert con
                                   defaultToNull ⇒ lo omitido se pisa con NULL). */
                                last_push_at: lastPushAt,
                            });
                            logger.info({
                                function: 'ml-sync',
                                job_id: queueId,
                                property_id: propertyId,
                                operation: 'mlUpdateItem',
                                status: 'failed',
                                metadata: {
                                    detail: 'status_refreshed_via_get',
                                    ml_status: itemStatus,
                                },
                            });
                        }
                    }
                } catch {
                    /* best-effort: si el GET también falla, el job falla igual */
                }
                return { ok: false, error: result.error, rateLimited: result.rateLimited };
            }

            if (property.description) {
                const descResult = await runWithRetry(
                    accessToken,
                    () =>
                        mlSetDescriptionValidated(
                            accessToken,
                            String(itemId),
                            property.description,
                            `${queueId}:${propertyId}:update:description`,
                        ),
                    'mlSetDescription',
                    queueId,
                    propertyId,
                );
                if ('error' in descResult)
                    logger.warn({
                        function: 'ml-sync',
                        job_id: queueId,
                        property_id: propertyId,
                        operation: 'mlSetDescription',
                        error: descResult.error,
                    });
            }

            /* El PUT devuelve el item con su estado real → no hace falta un
               segundo GET (antes eran 2 requests a ML por cada job). */
            const item = result.data;

            // Auditoría: actualización en Mercado Libre
            await auditSensitiveAction(
                supabase,
                new Request('http://internal', { method: 'POST' }),
                'ml_update',
                'portales',
                'property',
                propertyId,
                property.title,
                { ml_item_id: itemId },
                { ml_item_id: item.id, permalink: item.permalink, price: Number(item.price), status: item.status },
                { source: 'ml-sync', operation: 'update' }
            );

            return {
                ok: true,
                itemId,
                permalink: item.permalink,
                mlStatus: item.status,
                price: Number(item.price),
                lastPushAt,
            };
        }

        if (operation === 'delete') {
            let itemId = mlItemId;
            if (!itemId) {
                const { data: meta } = await supabase
                    .from('property_ml_meta')
                    .select('ml_item_id')
                    .eq('property_id', propertyId)
                    .maybeSingle();
                itemId = meta?.ml_item_id ?? null;
            }
            if (!itemId) return { ok: false, error: 'La propiedad no tiene item en Mercado Libre' };

            /* FIX 2026-12-09 (corte del eco): el cierre también dispara una
               notificación 'items' en ML → se marca el push para que el
               webhook no reencole un update de un item ya cerrado. */
            const lastPushAt = new Date().toISOString();
            await markLastPush(propertyId, itemId, lastPushAt);

            const idempotencyKey = `${queueId}:${propertyId}:delete`;

            const result = await runWithRetry(
                accessToken,
                () => mlCloseItemValidated(accessToken, String(itemId), idempotencyKey),
                'mlCloseItem',
                queueId,
                propertyId,
            );
            if ('error' in result)
                return { ok: false, error: result.error, rateLimited: result.rateLimited };

            // Auditoría: despublicación en Mercado Libre
            await auditSensitiveAction(
                supabase,
                new Request('http://internal', { method: 'POST' }),
                'ml_delete',
                'portales',
                'property',
                propertyId,
                property.title,
                { ml_item_id: itemId },
                null,
                { source: 'ml-sync', operation: 'delete' }
            );

            return { ok: true, itemId, mlStatus: 'closed', lastPushAt };
        }

        return { ok: false, error: `Operación desconocida: ${operation}` };
    } catch (err) {
        return { ok: false, error: (err as Error).message };
    }
}

/* ============================================================
 * Barrido de estado (action: 'refresh')
 * ============================================================ */

/* FIX 2026-12-09 (estado real, no conjetura): con el eco cortado, la cola
   `ml_sync_queue` queda vacía salvo por cambios reales — y el badge
   "Pendiente ML"/"cerrado" se refrescaba SOLO cuando corría un job de esa
   cola. Este barrido es lo que garantiza que el estado guardado se verifique
   contra la fuente: sin él, el badge volvería a mentir (doctrina: "el estado
   guardado a la altura de la creación es una conjetura; sin verificación
   continua es una conjetura").

   Coste: 1 GET a ML por publicación (no genera logs del API Gateway) + 2
   upserts batched. Si el precio que tiene ML difiere del nuestro y el item no
   está cerrado, se encola un update para corregirlo: la cola recupera un
   propósito real (sincronizar lo que ML reporta de su lado). */
async function refreshPublicaciones(
    accessToken: string,
): Promise<{ revisadas: number; conError: number; drift: number; encoladas: number }> {
    const vacio = { revisadas: 0, conError: 0, drift: 0, encoladas: 0 };
    const [listingsResp, metasResp] = await Promise.all([
        supabase
            .from('ml_listings')
            .select('id, property_id, ml_item_id, created_at')
            .not('ml_item_id', 'is', null),
        /* FIX 2026-12-09: el barrido NO debe tocar `last_sync_at` /
           `last_sync_status` (la señal de "último push verificado") ni
           `last_push_at` (la señal del eco). Pero un upsert de supabase-js manda
           `missing=default` ⇒ las columnas OMITIDAS se pisan con NULL. Por eso se
           leen y se DEVUELVEN tal cual: el barrido refresca el estado real sin
           alterar ninguna de las tres señales. */
        supabase
            .from('property_ml_meta')
            .select(
                'property_id, ml_item_id, created_at, last_sync_at, last_sync_status, last_push_at',
            ),
    ]);
    const listings = listingsResp.data;
    const metas = metasResp.data;
    const { data: props } = await supabase
        .from('properties')
        .select('id, price_usd, price_currency');
    const precioPorProp = new Map<string, { precio: number | null; moneda: string | null }>();
    for (const p of props ?? []) {
        precioPorProp.set(p.id as string, {
            precio: p.price_usd as number | null,
            moneda: p.price_currency as string | null,
        });
    }
    const filas = (listings ?? []) as Array<{
        id: string;
        property_id: string | null;
        ml_item_id: string;
        created_at: string | null;
    }>;
    const metaPorProp = new Map<
        string,
        {
            ml_item_id: string | null;
            created_at: string | null;
            last_sync_at: string | null;
            last_sync_status: string | null;
            last_push_at: string | null;
        }
    >();
    for (const m of (metas ?? []) as Array<{
        property_id: string;
        ml_item_id: string | null;
        created_at: string | null;
        last_sync_at: string | null;
        last_sync_status: string | null;
        last_push_at: string | null;
    }>) {
        metaPorProp.set(m.property_id, {
            ml_item_id: m.ml_item_id,
            created_at: m.created_at,
            last_sync_at: m.last_sync_at,
            last_sync_status: m.last_sync_status,
            last_push_at: m.last_push_at,
        });
    }
    if (filas.length === 0) return vacio;

    const ahora = new Date().toISOString();
    const resultados: Array<{
        id: string;
        property_id: string | null;
        ml_item_id: string;
        created_at: string | null;
        status: string;
        permalink: string;
        price: number;
    }> = [];
    let conError = 0;

    for (let i = 0; i < filas.length; i += MAX_CONCURRENT_JOBS) {
        const tanda = filas.slice(i, i + MAX_CONCURRENT_JOBS);
        const resueltos = await Promise.allSettled(
            tanda.map(async (l) => {
                const res = await fetchWithTimeout(`https://api.mercadolibre.com/items/${l.ml_item_id}`, {
                    headers: { Authorization: `Bearer ${accessToken}` },
                });
                if (!res.ok) throw new Error(`mlGetItem ${res.status}`);
                const item = parseMlResponse(MlItemSchema, await res.json(), 'mlGetItem');
                return {
                    id: l.id,
                    property_id: l.property_id,
                    ml_item_id: l.ml_item_id,
                    created_at: l.created_at,
                    status: item.status,
                    permalink: item.permalink,
                    price: Number(item.price),
                };
            }),
        );
        for (const r of resueltos) {
            if (r.status === 'fulfilled') resultados.push(r.value);
            else conError++;
        }
    }

    if (resultados.length > 0) {
        /* ml_listings: el estado REAL que lee el módulo Propiedades.
           `created_at` se devuelve tal cual (un upsert con missing=default
           pondría now() en cada pasada). */
        await supabase.from('ml_listings').upsert(
            resultados.map((r) => ({
                id: r.id,
                property_id: r.property_id,
                ml_item_id: r.ml_item_id,
                ml_status: r.status,
                last_sync: ahora,
                created_at: r.created_at,
            })),
            { onConflict: 'id' },
        );
        /* property_ml_meta: se refresca el estado real y se DEVUELVEN tal cual
           las tres señales del sync (`last_sync_at`, `last_sync_status`,
           `last_push_at`) — el barrido no las modifica, las preserva. */
        await supabase
            .from('property_ml_meta')
            .upsert(
                resultados
                    .filter((r) => r.property_id)
                    .map((r) => {
                        const previo = metaPorProp.get(r.property_id as string);
                        return {
                            property_id: r.property_id,
                            ml_item_id: r.ml_item_id,
                            status: r.status,
                            permalink: r.permalink,
                            price: r.price,
                            created_at: previo?.created_at ?? null,
                            last_sync_at: previo?.last_sync_at ?? null,
                            last_sync_status: previo?.last_sync_status ?? null,
                            last_push_at: previo?.last_push_at ?? null,
                        };
                    }),
                { onConflict: 'property_id' },
            );
    }

    /* Drift de precio: ML tiene un valor distinto al nuestro → se encola la
       corrección. Los items cerrados/pausados no se tocan (ML los rechaza). */
    const conDrift = resultados.filter((r) => {
        if (!r.property_id) return false;
        if (r.status !== 'active' && r.status !== 'not_yet_active') return false;
        const p = precioPorProp.get(r.property_id);
        if (!p || p.precio === null || p.precio === undefined) return false;
        return Math.abs(r.price - Number(p.precio)) > 0.009;
    });
    const encolados = await Promise.all(
        conDrift.map((r) =>
            supabase.rpc('ml_enqueue', {
                p_property_id: r.property_id as string,
                p_operation: 'update',
                p_ml_item_id: r.ml_item_id,
            }),
        ),
    );
    const encoladas = encolados.filter((r) => !r.error).length;

    return { revisadas: resultados.length, conError, drift: conDrift.length, encoladas };
}

// ============================================================
// Main Handler
// ============================================================

Deno.serve(async (req) => {
    const respond = (status: number, body: Record<string, unknown>): Response =>
        jsonResponse(status, body, req);
    if (req.method === 'OPTIONS') return optionsResponse(req);
    if (req.method !== 'POST') return respond(405, { error: 'Method not allowed' });

    /* Body: {} en el cron normal; {"action":"refresh"} para el barrido de
       estado contra ML (FIX 2026-12-09). */
    let body: { action?: string } = {};
    try {
        body = (await req.json()) as { action?: string };
    } catch {
        body = {};
    }

    // Rate Limiting
    const clientIp =
        req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
        req.headers.get('x-real-ip') ??
        'unknown';
    const rlResult = await checkRateLimit(RATE_LIMIT_FN, clientIp);
    if (!rlResult.allowed) {
        return respond(429, { error: 'Rate limited', retry_after: rlResult.retryAfter });
    }

    if (!(await isAuthorized(req))) return respond(401, { error: 'No autorizado' });

    // Get active ML connection
    const { data: conns } = await supabase
        .from('ml_connection')
        .select(
            'id, nickname, email, access_token_encrypted, access_token_iv, refresh_token_encrypted, refresh_token_iv, token_expires_at',
        )
        .eq('is_active', true)
        .order('updated_at', { ascending: false })
        .limit(1);

    const conn = conns?.[0] ?? null;
    // Sin conexión no es un error: el cron corre cada 5 min aunque ML esté desconectado.
    // 200 + skipped evita el estado de "error permanente" en logs/monitorización.
    if (!conn) return respond(200, { ok: false, skipped: 'no_ml_connection', error: 'No hay una cuenta de Mercado Libre conectada' });

    // F0.6: Requeue stuck jobs — locked hace >15 min, o 'processing' sin lock desde hace >15 min
    const staleCutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const { data: requeued, error: requeueError } = await supabase
        .from('ml_sync_queue')
        .update({ status: 'pending', locked_by: null, locked_at: null })
        .eq('status', 'processing')
        .or(`locked_at.lt.${staleCutoff},and(locked_at.is.null,updated_at.lt.${staleCutoff})`)
        .select('id');
    if (requeueError) {
        logger.warn({
            function: 'ml-sync',
            status: 'requeue_failed',
            error: requeueError.message,
        });
    } else if (requeued && requeued.length > 0) {
        logger.info({
            function: 'ml-sync',
            status: 'requeued_stuck_jobs',
            metadata: { count: requeued.length },
        });
    }

    // F0.3: Circuit breaker — si la API ML está en cooldown, abortar temprano
    const cooldown = await getMlCooldown(supabase, conn.id);
    if (cooldown) {
        const retryAfter = Math.max(1, Math.ceil((cooldown.getTime() - Date.now()) / 1000));
        logger.warn({
            function: 'ml-sync',
            status: 'cooldown_active',
            retry_after: retryAfter,
        });
        return respond(429, { error: 'ML en cooldown por rate limit', retry_after: retryAfter });
    }

    // Get access token (ANTES del claim: si no hay token no se dejan jobs
    // bloqueados en 'processing' esperando el requeue de los 15 min).
    let accessToken: string;
    try {
        accessToken = await getAccessToken(supabase, conn);
    } catch (err) {
        return respond(500, { error: `No se pudo obtener token: ${(err as Error).message}` });
    }

    /* Barrido de estado contra ML (FIX 2026-12-09): no toca la cola de jobs,
       sólo verifica y refresca el estado real de cada publicación. */
    if (body.action === 'refresh') {
        const out = await refreshPublicaciones(accessToken);
        logger.info({
            function: 'ml-sync',
            operation: 'refresh',
            status: 'success',
            metadata: { ...out },
        });
        return respond(200, { ok: true, action: 'refresh', ...out });
    }

    // F0.2: Claim atómico vía RPC (FOR UPDATE SKIP LOCKED, incrementa attempts)
    const { data: claimData, error: claimError } = await supabase.rpc('ml_claim_jobs', {
        p_batch_size: BATCH_SIZE,
    });
    if (claimError) {
        logger.error({
            function: 'ml-sync',
            status: 'claim_failed',
            error: claimError.message,
        });
        return respond(500, { error: `No se pudo reclamar jobs: ${claimError.message}` });
    }
    const jobs = (claimData ?? []) as QueueJob[];
    if (jobs.length === 0) return respond(200, { processed: 0, results: [] });

    const results: Record<string, unknown>[] = [];

    // Process jobs with controlled concurrency
    for (let i = 0; i < jobs.length; i += MAX_CONCURRENT_JOBS) {
        const batch = jobs.slice(i, i + MAX_CONCURRENT_JOBS);
        const batchResults = await Promise.allSettled(
            batch.map(async (job: QueueJob) => {
                // El claim atómico (ml_claim_jobs) ya incrementó attempts y fijó el lock.
                const attempts = job.attempts;
                const maxAttempts = job.max_attempts;

                const outcome = await runJob(
                    job.id,
                    job.operation,
                    job.property_id,
                    job.ml_item_id,
                    accessToken,
                );

                if (outcome.ok) {
                    await supabase.from('ml_sync_history').insert({
                        queue_id: job.id,
                        operation: job.operation,
                        status: 'success',
                        attempt: attempts,
                        response: {
                            item_id: outcome.itemId ?? null,
                            permalink: outcome.permalink ?? null,
                            ml_status: outcome.mlStatus ?? null,
                            price: outcome.price ?? null,
                        },
                    });
                    const meta = {
                        ml_item_id: outcome.itemId ?? null,
                        status: outcome.mlStatus ?? null,
                        permalink: outcome.permalink ?? null,
                        price: outcome.price ?? null,
                        last_sync_at: new Date().toISOString(),
                        last_sync_status: 'success',
                        /* Se preserva la marca del último push: el upsert manda
                           `missing=default` ⇒ lo omitido se pisa con NULL y la
                           señal del eco se perdería justo después de escribirla. */
                        last_push_at: outcome.lastPushAt ?? null,
                    };
                    await supabase
                        .from('property_ml_meta')
                        .upsert({ property_id: job.property_id, ...meta });
                    /* FIX 2026-10-24 (badge "Pendiente ML" congelado): el módulo
                       Propiedades lee ml_listings.ml_status, pero el sync solo
                       refrescaba property_ml_meta — el estado de la publicación
                       quedaba congelado para siempre en el valor del momento de
                       creación ('not_yet_active', que es lo normal minutos antes
                       de que ML active el item). Cada sync exitoso ahora también
                       refleja en ml_listings el estado REAL que devolvió ML. */
                    if (outcome.mlStatus) {
                        await supabase
                            .from('ml_listings')
                            .update({
                                ml_status: outcome.mlStatus,
                                last_sync: new Date().toISOString(),
                            })
                            .eq('property_id', job.property_id);
                    }
                    await supabase
                        .from('ml_sync_queue')
                        .update({
                            status: 'success',
                            ml_item_id: outcome.itemId ?? null,
                            locked_by: null,
                            locked_at: null,
                            last_error: null,
                        })
                        .eq('id', job.id);
                    return {
                        queue_id: job.id,
                        property_id: job.property_id,
                        operation: job.operation,
                        status: 'success',
                    };
                } else if (outcome.rateLimited) {
                    // F0.3: 429 → cooldown global + liberar el job SIN consumir el intento ya incrementado por el claim
                    await setMlCooldown(supabase, conn.id, 'ML rate limit (429)', ML_COOLDOWN_MS);
                    await supabase
                        .from('ml_sync_queue')
                        .update({
                            status: 'pending',
                            attempts: Math.max(0, attempts - 1),
                            locked_by: null,
                            locked_at: null,
                            next_attempt_at: new Date().toISOString(),
                            last_error: outcome.error ?? 'Rate limit',
                        })
                        .eq('id', job.id);
                    return {
                        queue_id: job.id,
                        property_id: job.property_id,
                        operation: job.operation,
                        status: 'rate_limited',
                        error: outcome.error ?? 'Rate limit',
                    };
                } else {
                    const finalFailed = attempts >= maxAttempts;
                    const nextAttempt = finalFailed
                        ? null
                        : new Date(Date.now() + attempts * 5 * 60 * 1000).toISOString();
                    const errorMsg = outcome.error ?? 'Error desconocido';

                    if (finalFailed) {
                        // Move to dead letter
                        await moveToDeadLetter(job, attempts, maxAttempts, errorMsg, {
                            bulk: true,
                            source: 'ml-sync',
                        });
                        return {
                            queue_id: job.id,
                            property_id: job.property_id,
                            operation: job.operation,
                            status: 'dead_letter',
                            error: errorMsg,
                        };
                    } else {
                        await supabase.from('ml_sync_history').insert({
                            queue_id: job.id,
                            operation: job.operation,
                            status: 'failed',
                            attempt: attempts,
                            error: errorMsg,
                        });
                        await supabase
                            .from('ml_sync_queue')
                            .update({
                                status: 'pending',
                                attempts,
                                next_attempt_at:
                                    nextAttempt ??
                                    new Date(Date.now() + 60 * 60 * 1000).toISOString(),
                                last_error: errorMsg,
                                locked_by: null,
                                locked_at: null,
                            })
                            .eq('id', job.id);
                        /* FIX 2026-12-09: esto era un UPSERT parcial
                           (property_id + last_sync_at + last_sync_status) ⇒ con
                           `missing=default` pisaba con NULL `ml_item_id`,
                           `status`, `permalink` y `price`: al fallar un job se
                           perdía el id del item (el sync siguiente decía "no
                           tiene item en Mercado Libre") y el panel perdía el
                           link a la publicación. Ahora es un UPDATE: sólo se
                           toca el estado del último intento. */
                        await supabase
                            .from('property_ml_meta')
                            .update({
                                last_sync_at: new Date().toISOString(),
                                last_sync_status: 'failed',
                            })
                            .eq('property_id', job.property_id);
                        return {
                            queue_id: job.id,
                            property_id: job.property_id,
                            operation: job.operation,
                            status: 'failed',
                            error: errorMsg,
                        };
                    }
                }
            }),
        );

        results.push(
            ...batchResults.map((r) => (r.status === 'fulfilled' ? r.value : { error: r.reason })),
        );

        // F0.3: si algún job del batch fue rate limited, liberar el resto del batch y abortar
        const wasRateLimited = batchResults.some(
            (r) => r.status === 'fulfilled' && r.value?.status === 'rate_limited',
        );
        if (wasRateLimited) {
            logger.warn({
                function: 'ml-sync',
                status: 'batch_aborted_rate_limited',
                metadata: { released: jobs.length - (i + MAX_CONCURRENT_JOBS) },
            });
            await Promise.all(
                jobs.slice(i + MAX_CONCURRENT_JOBS).map((job) =>
                    supabase
                        .from('ml_sync_queue')
                        .update({
                            status: 'pending',
                            attempts: Math.max(0, job.attempts - 1),
                            locked_by: null,
                            locked_at: null,
                            next_attempt_at: new Date().toISOString(),
                            last_error: null,
                        })
                        .eq('id', job.id),
                ),
            );
            break;
        }
    }

    return respond(200, { processed: results.length, results });
});
