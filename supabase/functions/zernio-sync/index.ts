// ============================================================
// zernio-sync (cron cada 2 min): sincronizador incremental contra
// la Inbox API de Zernio. Puentea la falta de webhook push (la API
// de Zernio no permite gestionar webhooks — solo el dashboard).
//
// El flujo: pull de conversaciones → para las que tienen actividad
// nueva (updatedTime > espejo) se traen sus mensajes → los INSERT
// en zernio_messages disparan el realtime ya cableado del panel.
//
// Auth: header x-sync-secret debe coincidir con zernio_config(key='sync_secret').
// API key: env ZERNIO_API_KEY con fallback a zernio_config(key='api_key').
//
// DEPLOY: supabase functions deploy zernio-sync --no-verify-jwt
// CRON: ver migración 20261010000001_zernio_sync_cron.sql
// ============================================================

import { createClient } from 'npm:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SERVICE_ROLE_KEY') || '';
const ZERNIO_BASE = 'https://zernio.com/api/v1';

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
});

const VALID_PLATFORMS = ['instagram', 'facebook', 'whatsapp', 'telegram', 'twitter', 'bluesky', 'reddit', 'slack'];

function log(level: string, entry: Record<string, unknown>): void {
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, function: 'zernio-sync', ...entry }));
}

function str(v: unknown): string {
    return v === undefined || v === null ? '' : String(v);
}

function normalizePlatform(raw: unknown): string | null {
    const p = str(raw).toLowerCase();
    return VALID_PLATFORMS.includes(p) ? p : null;
}

function normalizeDirection(raw: unknown, fromMe?: boolean): 'in' | 'out' {
    const v = str(raw).toLowerCase();
    if (v === 'out' || v === 'outgoing') return 'out';
    if (v === 'in' || v === 'incoming') return 'in';
    return fromMe ? 'out' : 'in';
}

async function getConfig(key: string): Promise<string> {
    const { data } = await supabase.from('zernio_config').select('value').eq('key', key).maybeSingle();
    return str(data?.value?.[key === 'sync_secret' ? 'secret' : 'key']);
}

async function getApiKey(): Promise<string> {
    const envKey = Deno.env.get('ZERNIO_API_KEY');
    if (envKey) return envKey;
    return getConfig('api_key');
}

async function zernioGet(path: string, apiKey: string): Promise<{ ok: boolean; status: number; data: unknown }> {
    const res = await fetch(`${ZERNIO_BASE}${path}`, {
        headers: { 'Authorization': `Bearer ${apiKey}`, 'Accept': 'application/json' },
    });
    if (!res.ok) {
        const t = await res.text().catch(() => '');
        log('warn', { op: 'zernio_get', path, status: res.status, error: t.slice(0, 200) });
        return { ok: false, status: res.status, data: null };
    }
    const data = await res.json().catch(() => null);
    return { ok: true, status: res.status, data };
}

interface ConvPayload {
    id: string;
    accountId: string;
    platform: string;
    participantName: string;
    participantUsername: string;
    participantPicture?: string;
    updatedTime: string;
    lastMessage: string;
    unreadCount: number;
    status: string;
}

async function fetchAllConversations(apiKey: string): Promise<ConvPayload[]> {
    const out: ConvPayload[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 4; page++) {
        const r = await zernioGet(`/inbox/conversations${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, apiKey);
        if (!r.ok) break;
        const d = r.data as Record<string, unknown> | null;
        const items = (d?.conversations ?? d?.data ?? (Array.isArray(d) ? d : [])) as Array<Record<string, unknown>>;
        if (!Array.isArray(items) || items.length === 0) break;
        for (const c of items) {
            const platform = normalizePlatform(c.platform);
            const accountId = str(c.accountId ?? c.account_id);
            const id = str(c.id);
            if (!platform || !accountId || !id) continue;
            out.push({
                id,
                accountId,
                platform,
                participantName: str(c.participantName ?? c.contact_name ?? c.name),
                participantUsername: str(c.participantUsername ?? c.contact_handle ?? c.handle),
                participantPicture: str(c.participantPicture ?? c.participant_picture ?? c.profilePicture ?? ''),
                updatedTime: str(c.updatedTime ?? c.last_message_at),
                lastMessage: str(c.lastMessage ?? c.last_message_preview),
                unreadCount: Number(c.unreadCount ?? c.unread_count ?? 0),
                status: str(c.status),
            });
        }
        const dd = d as Record<string, unknown> | null;
        const pag = dd?.pagination as Record<string, unknown> | undefined;
        cursor = str(pag?.nextCursor ?? dd?.next_cursor ?? dd?.cursor) || null;
        if (!cursor) break;
    }
    return out;
}

async function syncConversationMessages(apiKey: string, conv: ConvPayload): Promise<number> {
    const { data: existing } = await supabase
        .from('zernio_messages')
        .select('platform_message_id')
        .eq('conversation_id', conv.id)
        .not('platform_message_id', 'is', null);
    const seen = new Set((existing ?? []).map((r: { platform_message_id: string }) => r.platform_message_id));

    let inserted = 0;
    let cursor: string | null = null;
    for (let page = 0; page < 10; page++) {
        const params = new URLSearchParams({ sortOrder: 'asc', accountId: conv.accountId });
        if (cursor) params.set('cursor', cursor);
        const r = await zernioGet(`/inbox/conversations/${conv.id}/messages?${params.toString()}`, apiKey);
        if (!r.ok) break;
        const d = r.data as Record<string, unknown> | null;
        const items = (d?.messages ?? d?.data ?? (Array.isArray(d) ? d : [])) as Array<Record<string, unknown>>;
        if (!Array.isArray(items) || items.length === 0) break;

        const rows: Array<Record<string, unknown>> = [];
        for (const m of items) {
            const pid = str(m.id);
            if (!pid || seen.has(pid)) continue;
            seen.add(pid);

            let attachment: Record<string, unknown> | null = null;
            if (Array.isArray(m.attachments) && m.attachments.length > 0) {
                attachment = m.attachments[0] as Record<string, unknown>;
            } else if (m.attachment && typeof m.attachment === 'object') {
                attachment = m.attachment as Record<string, unknown>;
            }

            rows.push({
                conversation_id: conv.id,
                direction: normalizeDirection(m.direction, m.fromMe ?? m.from_me),
                platform_message_id: pid,
                body: str(m.message ?? m.text ?? m.body),
                attachment,
                status: m.isDeleted ? 'deleted' : (normalizeDirection(m.direction, m.fromMe ?? m.from_me) === 'out' ? 'sent' : 'received'),
                zernio_event_id: null,
                occurred_at: str(m.createdAt ?? m.created_at) || new Date().toISOString(),
            });
        }

        if (rows.length > 0) {
            const { error } = await supabase.from('zernio_messages').upsert(rows, {
                onConflict: 'platform_message_id,conversation_id',
                ignoreDuplicates: true,
            });
            if (error) log('warn', { op: 'insert_messages', conv_id: conv.id, error: error.message });
            else inserted += rows.length;
        }

        const pag = d?.pagination as Record<string, unknown> | undefined;
        cursor = str(pag?.nextCursor ?? d?.next_cursor ?? d?.cursor) || null;
        if (!cursor) break;
    }
    return inserted;
}

Deno.serve(async (req: Request) => {
    if (req.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'Method not allowed' }), {
            status: 405,
            headers: { 'content-type': 'application/json' },
        });
    }

    /* Fail-CLOSED (auditoría 20/12/2026, M2): antes, si el secret no estaba
       configurado, la puerta se saltaba. Ahora: sin secret o header incorrecto
       → 401. */
    const syncSecret = await getConfig('sync_secret');
    if (!syncSecret || req.headers.get('x-sync-secret') !== syncSecret) {
        return new Response(JSON.stringify({ error: 'No autorizado' }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
        });
    }

    const apiKey = await getApiKey();
    if (!apiKey) {
        log('error', { error: 'ZERNIO_API_KEY no configurada' });
        return new Response(JSON.stringify({ ok: false, error: 'api key no configurada' }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
        });
    }

    const t0 = Date.now();

    /* MODO DIAGNOSE (03/12/2026): la Inbox API de Zernio cambió de forma y hay
       que ver la respuesta CRUDA para arreglar los mappers (backfill 500 y
       mensajes que no entran). Se invoca con el mismo x-sync-secret del cron:
       body { action: 'diagnose' } → devuelve la primera página cruda + una
       prueba de upsert de UNA conversación (idempotente, service role).
       Read-only sobre Zernio; la key nunca sale del servidor. */
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    if (body.action === 'diagnose') {
        const r = await zernioGet('/inbox/conversations', apiKey);
        const d = r.data as Record<string, unknown> | null;
        const items = (d?.conversations ?? d?.data ?? (Array.isArray(d) ? d : [])) as Array<Record<string, unknown>>;
        const first = Array.isArray(items) ? items[0] : null;
        let upsertProbe: Record<string, unknown> = { skipped: true };
        if (first) {
            const platform = normalizePlatform(first.platform);
            const accountId = str(first.accountId ?? first.account_id);
            const probe = {
                id: str(first.id),
                account_id: accountId,
                contact_name: str(first.participantName ?? first.contact_name ?? first.name),
                contact_handle: str(first.participantUsername ?? first.contact_handle ?? first.handle),
                platform,
                last_message_at: first.updatedTime ?? first.last_message_at ?? null,
                last_message_preview: str(first.lastMessage ?? first.last_message_preview),
                unread_count: Number(first.unreadCount ?? first.unread_count ?? 0),
                status: 'open',
                raw: first,
            };
            const { error } = await supabase.from('zernio_conversations').upsert(probe, { onConflict: 'id' });
            upsertProbe = error ? { ok: false, error: error.message } : { ok: true };
        }
        return new Response(JSON.stringify({
            ok: r.ok, status: r.status,
            items_count: Array.isArray(items) ? items.length : null,
            first_conversation_raw: first,
            updatedTime_tipo: first ? typeof first.updatedTime : null,
            updatedTime_valor: first?.updatedTime ?? null,
            upsert_probe: upsertProbe,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    /* BACKFILL DE MENSAJES (03/12/2026): el cron solo trae mensajes de las
       conversaciones con actividad NUEVA (updatedTime > espejo), así que las
       conversaciones importadas antes de que existiera el sync quedaron para
       siempre con "Sin mensajes aún" (40 mensajes para 17 conversaciones —
       la mayoría vacías). El dueño abre el chat y no ve nada: eso es el
       "no funciona" del módulo, no un bug de UI.
       body { action: 'backfill_messages' } → trae los mensajes de TODAS las
       conversaciones (dedup por platform_message_id, igual que el cron).
       Limitado a `limit` conversaciones por corrida para no pasar el wall
       clock del plan free; el resto queda para la siguiente llamada. */
    if (body.action === 'backfill_messages') {
        const limit = Math.max(1, Math.min(50, Number(body.limit ?? 25) || 25));
        const { data: convs } = await supabase
            .from('zernio_conversations')
            .select('id, account_id, platform, contact_name')
            .order('last_message_at', { ascending: false, nullsFirst: false })
            .limit(limit);
        let inserted = 0;
        let procesadas = 0;
        const detalles: Array<Record<string, unknown>> = [];
        for (const c of (convs ?? []) as Array<Record<string, unknown>>) {
            const payload: ConvPayload = {
                id: String(c.id),
                accountId: String(c.account_id ?? ''),
                platform: String(c.platform ?? ''),
                participantName: String(c.contact_name ?? ''),
                participantUsername: '',
                updatedTime: '',
                lastMessage: '',
                unreadCount: 0,
                status: 'active',
            };
            const n = await syncConversationMessages(apiKey, payload);
            inserted += n;
            procesadas++;
            detalles.push({ id: payload.id, nuevos: n });
        }
        return new Response(JSON.stringify({ ok: true, conversaciones: procesadas, mensajes_nuevos: inserted, detalles }), {
            status: 200, headers: { 'content-type': 'application/json' },
        });
    }

    if (body.action === 'diagnose_messages') {
        const convId = String(body.conversationId ?? '');
        const accountId = String(body.accountId ?? '');
        const params = new URLSearchParams({ sortOrder: 'asc', accountId });
        const r = await zernioGet(`/inbox/conversations/${convId}/messages?${params.toString()}`, apiKey);
        return new Response(JSON.stringify({
            ok: r.ok, status: r.status,
            raw: r.data,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (body.action === 'attachment_probe') {
        // Diagnóstico del refresh de adjuntos: qué devuelve el refreshUrl de
        // Zernio (¿bytes o JSON con URL fresca?). Read-only.
        const refreshUrl = String(body.refreshUrl ?? '');
        const res = await fetch(refreshUrl, { headers: { 'Authorization': `Bearer ${apiKey}`, 'Accept': '*/*' } });
        const ct = res.headers.get('content-type') || '';
        const buf = new Uint8Array(await res.arrayBuffer());
        let preview = '';
        if (ct.includes('json') || ct.includes('text')) {
          preview = new TextDecoder().decode(buf.slice(0, 600));
        }
        return new Response(JSON.stringify({
          ok: res.ok, status: res.status, content_type: ct, bytes: buf.length,
          preview,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    /* BACKFILL DE AVATARES (03/12/2026): completa contact_avatar para todas
       las conversaciones existentes (la columna se agregó hoy). Idempotente. */
    if (body.action === 'backfill_avatars') {
        const all = await fetchAllConversations(apiKey);
        let actualizados = 0;
        for (const c of all) {
            if (!c.participantPicture) continue;
            const { error } = await supabase.from('zernio_conversations')
                .update({ contact_avatar: c.participantPicture }).eq('id', c.id);
            if (!error) actualizados++;
        }
        return new Response(JSON.stringify({ ok: true, conversaciones: all.length, con_avatar: actualizados }), {
            status: 200, headers: { 'content-type': 'application/json' },
        });
    }

    const convs = await fetchAllConversations(apiKey);
    if (convs.length === 0) {
        log('warn', { error: 'sin conversaciones o fallo de API', duration_ms: Date.now() - t0 });
        return new Response(JSON.stringify({ ok: false, error: 'sin conversaciones' }), {
            status: 502,
            headers: { 'content-type': 'application/json' },
        });
    }

    const { data: mirrorRows } = await supabase
        .from('zernio_conversations')
        .select('id, last_message_at, status, unread_count');
    const mirror = new Map<string, { last_message_at: string | null; status: string; unread_count: number }>();
    for (const r of (mirrorRows ?? []) as Array<{ id: string; last_message_at: string | null; status: string; unread_count: number }>) {
        mirror.set(r.id, { last_message_at: r.last_message_at, status: r.status, unread_count: r.unread_count });
    }

    let updatedConvs = 0;
    let newMessages = 0;

    /* AUTO-CURACIÓN (03/12/2026): el sync solo traía mensajes de conversaciones
       con actividad NUEVA, así que una conversación importada sin mensajes
       quedaba VACÍA para siempre ("Sin mensajes aún" — el motivo real del
       "no funciona" del módulo). Ahora también se importan los mensajes de
       las conversaciones que NO tienen ninguno en la DB, aunque no hayan
       cambiado. Limitado a 3 por corrida (wall clock del plan free). */
    const { data: withMessages } = await supabase
        .from('zernio_messages')
        .select('conversation_id')
        .not('conversation_id', 'is', null)
        .limit(5000);
    const convsConMensajes = new Set((withMessages ?? []).map((r: { conversation_id: string }) => r.conversation_id));
    let backfills = 0;

    for (const conv of convs) {
        const m = mirror.get(conv.id);
        const mirrorTs = m?.last_message_at ? Date.parse(m.last_message_at) : 0;
        const remoteTs = conv.updatedTime ? Date.parse(conv.updatedTime) : 0;
        const changed = !m || remoteTs > mirrorTs;
        const vacia = !convsConMensajes.has(conv.id);

        /* Badge de no leídos preciso (03/12/2026): antes solo se actualizaba
           unread_count cuando la conversación CAMBIABA → el badge quedaba
           viejo para siempre (Santiago tenía 1 en Zernio y 0 en el panel).
           Ahora se corrige si difiere, aunque no haya actividad nueva. */
        if (m && m.unread_count !== conv.unreadCount) {
            await supabase.from('zernio_conversations')
                .update({ unread_count: conv.unreadCount }).eq('id', conv.id);
        }

        if (!changed && !vacia) continue;
        if (!changed && vacia && backfills >= 3) continue;
        if (!changed && vacia) backfills++;

        /* asegurar la cuenta (FK de la conversación) */
        const { data: acc } = await supabase
            .from('zernio_accounts')
            .select('zernio_account_id')
            .eq('zernio_account_id', conv.accountId)
            .maybeSingle();
        if (!acc) {
            await supabase.from('zernio_accounts').upsert({
                zernio_account_id: conv.accountId,
                platform: conv.platform,
                username: '',
                status: 'connected',
                last_synced_at: new Date().toISOString(),
            }, { onConflict: 'zernio_account_id' });
        }

        /* traer mensajes nuevos SOLO de conversaciones con actividad */
        newMessages += await syncConversationMessages(apiKey, conv);

        /* reflejar el estado de la conversación (esto dispara el realtime del panel) */
        const convStatus = ['active', 'open'].includes(conv.status.toLowerCase()) ? 'open' : 'closed';
        const patch: Record<string, unknown> = {
            account_id: conv.accountId,
            platform: conv.platform,
            last_message_at: conv.updatedTime || new Date().toISOString(),
            last_message_preview: conv.lastMessage.slice(0, 119),
            unread_count: conv.unreadCount,
            status: convStatus,
        };
        if (conv.participantName) patch.contact_name = conv.participantName;
        if (conv.participantUsername) patch.contact_handle = conv.participantUsername;
        if (conv.participantPicture) patch.contact_avatar = conv.participantPicture;

        const { error: upErr } = await supabase
            .from('zernio_conversations')
            .upsert({ id: conv.id, ...patch }, { onConflict: 'id' });
        if (upErr) log('warn', { op: 'upsert_conversation', conv_id: conv.id, error: upErr.message });
        else updatedConvs++;
    }

    const summary = {
        ok: true,
        conversations_total: convs.length,
        conversations_updated: updatedConvs,
        messages_new: newMessages,
        duration_ms: Date.now() - t0,
    };
    log('info', summary);
    return new Response(JSON.stringify(summary), {
        status: 200,
        headers: { 'content-type': 'application/json' },
    });
});
