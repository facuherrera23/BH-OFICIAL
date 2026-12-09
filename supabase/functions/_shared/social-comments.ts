// ============================================================
// social-comments — núcleo de sincronización de comentarios (FB/IG)
// ============================================================
// POR QUÉ ESTE MÓDULO EXISTE (blindaje de captación, 09/12/2026):
//   El webhook de Meta (social-webhook-meta) entrega los comentarios en
//   tiempo real, PERO Meta los deja de entregar sin avisar (igual que ML
//   desactiva sus tópicos). El botón "Sincronizar" del panel era la única
//   red de seguridad y dependía de que alguien lo clickeara: si nadie lo
//   hacía, un comentario con una consulta se perdía en silencio.
//
//   Este módulo es el MOTOR de esa red de seguridad, extraído del backend
//   del panel (social-comments) para que también lo use el barrido horario
//   (social-comments-sweep, cron). Antes el motor estaba embebido en la
//   función del panel: el cron couldn't reusarlo sin duplicar 100 líneas.
//
// QUÉ HACE:
//   Por cada cuenta activa de Facebook/Instagram, recorre los posts
//   publicados en los últimos 45 días, baja sus comentarios (FB) o
//   comentarios+respuestas (IG) y los mete en `social_comments` con
//   `ignoreDuplicates` (el UNIQUE external_id hace el dedup).
//   Los comentarios PROPIOS (from.id == external_id de la cuenta) se saltan:
//   son ruido para la triage.
//
// IDEMPOTENCIA: `upsert ... onConflict: 'external_id' ignoreDuplicates: true`
//   → correr el sweep N veces no duplica nada. Es lo que permite correrlo
//   cada hora sin miedo.
// ============================================================

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { getSocialAccessToken } from './social.ts';

export const GRAPH_API = 'https://graph.facebook.com/v21.0';
/** Posts publicados en los últimos 45 días (mismo criterio que el botón). */
export const SYNC_DAYS = 45;
export const SYNC_POSTS_PER_ACCOUNT = 25;
export const COMMENTS_PER_POST = 50;

export interface SocialSyncResult {
    /* Índice abierto: el resultado se devuelve como cuerpo JSON y el
       `respond()` del panel espera `Record<string, unknown>`. */
    [key: string]: unknown;
    accounts: number;
    posts: number;
    fetched: number;
    self_skipped: number;
    errors: string[];
}

/** Recorta texto y elimina caracteres de control (los del Graph API vienen sucios). */
export function clip(s: string, max: number): string {
    return s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, ' ').trim().slice(0, max);
}

/** FB unix-seconds / IG ISO string → ISO. */
export function toIso(t: unknown): string | null {
    if (t == null) return null;
    if (typeof t === 'number' && isFinite(t) && t > 0) {
        const d = new Date(t < 1e12 ? t * 1000 : t);
        return isNaN(d.getTime()) ? null : d.toISOString();
    }
    if (typeof t === 'string') {
        const n = Number(t);
        if (isFinite(n) && n > 0 && !t.includes('-')) return toIso(n);
        const d = new Date(t);
        return isNaN(d.getTime()) ? null : d.toISOString();
    }
    return null;
}

/** Traduce un error del Graph API a algo accionable (los crudos dicen
    poco y el toast del panel tiene ~260 chars). */
export function friendlyGraphError(status: number, raw: string): string {
    let code = 0;
    let msg = '';
    try {
        const json = JSON.parse(raw) as { error?: { code?: number; message?: string; error_user_msg?: string } };
        code = json?.error?.code ?? 0;
        msg = json?.error?.error_user_msg || json?.error?.message || raw.slice(0, 140);
    } catch (_) {
        msg = raw.slice(0, 140);
    }
    if (code === 190) return 'El token de la página está vencido o la app fue desautorizada — desconectá y volvé a conectar la cuenta.';
    if (/pages_manage_metadata/i.test(msg) || code === 200) {
        return 'La app de Meta no tiene el permiso necesario para suscribir/leer (pages_manage_metadata / instagram_manage_comments). Agregalo en el dashboard de Meta y reconectá la cuenta.';
    }
    return `Meta rechazó la consulta (HTTP ${status}): ${msg}`.slice(0, 240);
}

export async function graphFetch(url: string, init?: RequestInit): Promise<any> {
    const res = await fetch(url, init);
    if (!res.ok) {
        const raw = (await res.text()).slice(0, 2000);
        throw new Error(friendlyGraphError(res.status, raw));
    }
    if (res.status === 204 || res.headers.get('content-length') === '0') return {};
    return res.json();
}

/**
 * Sincroniza los comentarios reales de las cuentas activas de una plataforma.
 * @param platform 'facebook' | 'instagram'
 */
export async function syncSocialComments(
    supabase: SupabaseClient,
    platform: string,
): Promise<SocialSyncResult> {
    if (platform !== 'facebook' && platform !== 'instagram') {
        throw new Error('Plataforma inválida (facebook|instagram)');
    }
    const { data: accounts } = await supabase
        .from('social_accounts')
        .select('id, external_id, display_name, status')
        .eq('platform', platform)
        .eq('status', 'active');
    if (!accounts?.length) throw new Error(`No hay cuentas de ${platform} conectadas — conectala desde Cuentas`);

    const since = new Date(Date.now() - SYNC_DAYS * 86400000).toISOString();
    let posts = 0;
    let fetched = 0;
    let selfSkipped = 0;
    const errors: string[] = [];

    for (const acc of accounts) {
        /* Nuestros PROPIOS comentarios/replies (from.id == external_id de
           la cuenta) son ruido para la triage: se saltan acá y el webhook
           los inserta como dismissed + metadata.self — la bandeja queda
           solo con gente externa. */
        const isSelf = (fromId: unknown): boolean =>
            !!fromId && String(fromId) === String(acc.external_id);
        let token: string;
        try {
            token = await getSocialAccessToken(supabase, acc.id);
        } catch (err) {
            errors.push(`${acc.display_name}: ${(err as Error).message}`);
            continue;
        }
        const { data: publishedPosts } = await supabase
            .from('social_posts')
            .select('id, external_post_id, property_id, account_id')
            .eq('account_id', acc.id)
            .eq('status', 'published')
            .not('external_post_id', 'is', null)
            .gte('published_at', since)
            .limit(SYNC_POSTS_PER_ACCOUNT);
        for (const post of publishedPosts ?? []) {
            posts++;
            try {
                const fields =
                    platform === 'facebook'
                        ? 'id,from{name},message,created_time,like_count,parent{id}'
                        : 'id,text,from{username},timestamp,like_count,replies{id,text,timestamp,from{username},like_count}';
                const url = `${GRAPH_API}/${post.external_post_id}/comments?fields=${encodeURIComponent(fields)}&limit=${COMMENTS_PER_POST}&access_token=${encodeURIComponent(token)}`;
                const res = await graphFetch(url);
                const comments = Array.isArray(res?.data) ? res.data : [];

                const rows = (comments as any[]).flatMap((c) => {
                    const isFb = platform === 'facebook';
                    if (isSelf(c.from?.id)) {
                        selfSkipped++;
                        return [];
                    }
                    const externalId = clip(isFb ? c.id : c.id, 80);
                    if (!externalId) return [];
                    const base = {
                        platform,
                        external_id: externalId,
                        external_post_id: String(post.external_post_id),
                        social_post_id: post.id,
                        property_id: post.property_id ?? null,
                        account_id: post.account_id ?? null,
                        author_name: clip(isFb ? c.from?.name : c.from?.username, 120) || null,
                        author_handle: isFb ? null : clip(c.from?.username, 120) || null,
                        body: clip(isFb ? c.message : c.text, 3000) || null,
                        parent_external_id: c.parent?.id ? clip(c.parent.id, 120) : null,
                        like_count: Number(c.like_count ?? 0) || 0,
                        commented_at:
                            (isFb ? toIso(c.created_time) : toIso(c.timestamp)) ?? new Date().toISOString(),
                        metadata: { source: 'sync', from_id: clip(c.from?.id, 60) },
                    };
                    const replies = !isFb && Array.isArray(c.replies) ? c.replies : [];
                    const replyRows = replies
                        .filter((r: any) => {
                            if (isSelf(r.from?.id)) {
                                selfSkipped++;
                                return false;
                            }
                            return true;
                        })
                        .map((r: any) => ({
                            ...base,
                            external_id: clip(r.id, 80),
                            body: clip(r.text, 3000) || null,
                            parent_external_id: externalId,
                            author_name: clip(r.from?.username, 120) || null,
                            author_handle: clip(r.from?.username, 120) || null,
                            like_count: Number(r.like_count ?? 0) || 0,
                            commented_at: toIso(r.timestamp) ?? base.commented_at,
                        }));
                    return [base, ...replyRows];
                });
                fetched += rows.length;
                if (rows.length) {
                    const { error } = await supabase.from('social_comments').upsert(rows, {
                        onConflict: 'external_id',
                        ignoreDuplicates: true,
                    });
                    if (error) throw new Error(error.message);
                }
            } catch (err) {
                errors.push(`${String(post.external_post_id).slice(-12)}: ${(err as Error).message.slice(0, 120)}`);
            }
        }
    }
    return { accounts: accounts.length, posts, fetched, self_skipped: selfSkipped, errors: errors.slice(0, 5) };
}
