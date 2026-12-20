import { createClient } from 'npm:@supabase/supabase-js@2';
import { jsonResponse, optionsResponse } from '../_shared/http.ts';
import { getMlAccessToken } from '../_shared/auto_reply.ts';
import { ML_API, getMlCredentials, fetchWithTimeout } from '../_shared/ml.ts';
import { writeCapturaHeartbeat } from '../_shared/captura-heartbeat.ts';

const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SERVICE_ROLE_KEY') ?? '',
    { auth: { persistSession: false } },
);

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return optionsResponse(req);
    const respond = (status: number, body: Record<string, unknown>): Response =>
        jsonResponse(status, body, req);
    if (req.method !== 'POST') return respond(405, { error: 'Method not allowed' });

    /* Auth estricta (auditoría 20/12/2026, C1): x-sync-secret fail-closed. El
       cron ml-questions-sweep lo manda (migración 20261220000002). Se quitó el
       rate-limit por IP spooﬁable (leía los headers de forwarding del request,
       default 'cron'): con la puerta del secret, sólo el cron llega hasta acá
       — el rate-limit por IP no agregaba nada y se evadía falsificando el
       header. */
    const { data: secretRow } = await supabase
        .from('zernio_config')
        .select('value')
        .eq('key', 'sync_secret')
        .maybeSingle();
    const syncSecret = secretRow?.value?.secret || '';
    if (!syncSecret || req.headers.get('x-sync-secret') !== syncSecret) {
        return respond(401, { error: 'No autorizado' });
    }

    /* HEARTBEAT (blindaje de captación): la señal de vida del barrido de
       preguntas. Sin esto, un sweep que deja de correr es indistinguible de
       un sweep que no encuentra nada. */
    const hb = (ok: boolean, detalle: Record<string, unknown>) =>
        writeCapturaHeartbeat(supabase, 'ml_questions', { ok, ...detalle });

    const [{ data: conn }, settings] = await Promise.all([
        supabase
            .from('ml_connection')
            .select('user_id')
            .eq('provider', 'mercadolibre')
            .eq('is_active', true)
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
        getMlCredentials(supabase),
    ]);
    if (!conn) {
        await hb(false, { motivo: 'sin conexión ML activa' });
        return respond(200, { ok: true, skipped: 'sin conexión ML activa' });
    }
    if (!settings.clientId) {
        await hb(false, { motivo: 'sin credenciales ML' });
        return respond(200, { ok: true, skipped: 'sin credenciales ML' });
    }

    let token: string | null = null;
    try {
        token = await getMlAccessToken(supabase);
    } catch (err) {
        /* El mensaje crudo de ML va a los logs; al heartbeat/respuesta sólo la
           causa (auditoría 20/12/2026 — no filtrar internals de la API). */
        console.error('ml-questions-sweep token ML:', err);
        await hb(false, { motivo: 'token ML' });
        return respond(200, { ok: false, error: 'ML token' });
    }
    if (!token) {
        await hb(false, { motivo: 'sin token ML' });
        return respond(200, { ok: false, error: 'ML token: no hay conexión ML activa' });
    }

    /* Solo UNANSWERED: evita re-procesar el historial viejo ya contestado y las
       preguntas que el auto-reply del webhook ya cerró. */
    const qRes = await fetchWithTimeout(
        `${ML_API}/questions/search?seller_id=${conn.user_id}&status=UNANSWERED&limit=50`,
        { headers: { authorization: `Bearer ${token}` } },
    );
    if (!qRes.ok) {
        await hb(false, { motivo: 'ML questions HTTP', status: qRes.status });
        /* Sólo el status HTTP (no el body crudo de ML) — auditoría 20/12/2026. */
        return respond(200, {
            ok: false,
            error: `ML questions HTTP ${qRes.status}`,
        });
    }
    const qData = (await qRes.json()) as {
        questions?: Array<{ id?: number | string; date_created?: string }>;
    };
    const questions = qData.questions ?? [];

    const ids = questions.map((q) => String(q.id ?? '')).filter(Boolean);
    const { data: known } = ids.length
        ? await supabase.from('ml_questions').select('question_id').in('question_id', ids)
        : { data: [] as Array<{ question_id: string }> };
    const knownIds = new Set((known ?? []).map((r) => String(r.question_id)));

    const webhookUrl = `${Deno.env.get('SUPABASE_URL') ?? ''}/functions/v1/ml-webhook`;
    let replayed = 0;
    const errors: string[] = [];
    for (const q of questions) {
        const id = String(q.id ?? '');
        if (!id || knownIds.has(id)) continue;
        try {
            const wRes = await fetch(webhookUrl, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    topic: 'questions',
                    resource: `/questions/${id}`,
                    user_id: Number(conn.user_id),
                    application_id: Number(settings.clientId),
                    attempts: 0,
                    sent: typeof q.date_created === 'string' ? q.date_created : new Date().toISOString(),
                    received: new Date().toISOString(),
                }),
            });
            if (wRes.ok) {
                replayed++;
            } else {
                errors.push(`${id}: HTTP ${wRes.status}`);
            }
        } catch (err) {
            /* Detalle a los logs; el array errors (que viaja en heartbeat y
               respuesta) sólo lleva el id + causa genérica. */
            console.error(`ml-questions-sweep replay ${id}:`, err);
            errors.push(`${id}: replay error`);
        }
        await new Promise((r) => setTimeout(r, 250));
    }

    const nuevas = ids.filter((id) => !knownIds.has(id)).length;
    await hb(errors.length === 0, {
        encontradas: questions.length,
        reingeridos: replayed,
        errores: errors.length,
        detalle: {
            sin_respuesta: questions.length,
            nuevas_para_crm: nuevas,
            reinyectadas: replayed,
            errors: errors.slice(0, 5),
        },
    });
    return respond(200, {
        ok: true,
        encontradas_sin_respuesta: questions.length,
        nuevas_para_crm: nuevas,
        reinyectadas: replayed,
        errors: errors.slice(0, 5),
    });
});
