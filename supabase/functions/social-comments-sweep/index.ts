// ============================================================
// social-comments-sweep — Red de seguridad de las consultas de redes
// ============================================================
// POR QUÉ EXISTE (blindaje de captación, 09/12/2026):
//   Los comentarios de Facebook/Instagram llegan por el webhook de Meta
//   (social-webhook-meta). Meta DEJA de entregarlos sin avisar (igual que
//   ML desactiva sus tópicos cuando el callback tarda). Hasta ahora la única
//   red de seguridad era el botón "Sincronizar" del panel: si nadie lo
//   clickeaba, una consulta escrita en un comentario se perdía en silencio.
//
//   Este barrido corre por cron cada hora y hace lo mismo que el botón,
//   con el MISMO motor (`_shared/social-comments.ts`, extraído del backend
//   del panel para no duplicar el código). Es idempotente:
//   `upsert ... onConflict: 'external_id' ignoreDuplicates: true` → correrlo
//   N veces no duplica nada.
//
//   OJO: el webhook NO crea leads (eso lo hace el botón "Crear lead" de la
//   bandeja, con consentimiento del admin). El sweep trae los COMENTARIOS a
//   la bandeja; el lead lo crea una persona. Por eso el canal de redes no
//   tiene "lead automático" como ML o RELA.
//
// Auth: x-sync-secret contra zernio_config (mismo patrón que backup-snapshot
// / zernio-sync / ml-vis-sweep) — sólo pg_cron lo conoce.
// verify_jwt OFF (está en NO_VERIFY del deploy.yml).
// ============================================================

import { createClient } from 'npm:@supabase/supabase-js@2';
import { syncSocialComments } from '../_shared/social-comments.ts';
import { writeCapturaHeartbeat } from '../_shared/captura-heartbeat.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SERVICE_ROLE_KEY') ?? '';

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

function respond(status: number, body: Record<string, unknown>): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

async function getSyncSecret(): Promise<string> {
    const { data } = await supabase.from('zernio_config').select('value').eq('key', 'sync_secret').maybeSingle();
    return data?.value?.secret || '';
}

Deno.serve(async (req: Request) => {
    if (req.method !== 'POST') return respond(405, { error: 'Método no permitido' });

    const secret = await getSyncSecret();
    if (!secret) {
        console.error('[social-comments-sweep] sync_secret no configurado (zernio_config)');
        return respond(503, { error: 'social-comments-sweep no configurado (falta sync_secret)' });
    }
    if (req.headers.get('x-sync-secret') !== secret) {
        return respond(401, { error: 'No autorizado' });
    }

    /* HEARTBEAT (blindaje de captación): la señal de vida del barrido. */
    const hb = (ok: boolean, detalle: Record<string, unknown>) =>
        writeCapturaHeartbeat(supabase, 'social', { ok, ...detalle });

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    /* Por defecto las DOS redes: el panel las separa, el barrido no (si
       Meta dejó de entregar una, hay que enterarse). */
    const plataformas = Array.isArray(body.platforms)
        ? (body.platforms as string[]).filter((p) => p === 'facebook' || p === 'instagram')
        : ['facebook', 'instagram'];

    const resumen: Record<string, unknown> = {};
    let encontrados = 0;
    let errores = 0;
    let fallos = 0;
    let sinCuentas = 0;

    for (const plataforma of plataformas) {
        try {
            const r = await syncSocialComments(supabase, plataforma);
            resumen[plataforma] = r;
            encontrados += r.fetched;
            errores += r.errors.length;
        } catch (err) {
            const msg = (err as Error).message || 'error desconocido';
            /* "No hay cuentas conectadas" NO es un fallo del barrido: es que
               el canal no está conectado (todavía). No debe marcar el
               heartbeat como fallido ni generar alarma de dead-man. */
            if (/No hay cuentas de/.test(msg)) {
                sinCuentas++;
                resumen[plataforma] = { skipped: 'sin cuentas conectadas' };
                continue;
            }
            fallos++;
            errores++;
            resumen[plataforma] = { error: msg.slice(0, 300) };
            console.error('[social-comments-sweep]', plataforma, msg);
        }
    }

    await hb(fallos === 0, {
        encontrados,
        reingeridos: encontrados,
        errores,
        detalle: { ...resumen, sin_cuentas: sinCuentas },
    });

    return respond(200, {
        ok: fallos === 0,
        encontrados,
        errores,
        sin_cuentas: sinCuentas,
        resumen,
    });
});
