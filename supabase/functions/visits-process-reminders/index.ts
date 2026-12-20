import { createClient } from 'npm:@supabase/supabase-js@2';
import { jsonResponse, optionsResponse } from '../_shared/http.ts';
import { processReminders } from '../_shared/visits.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
/* Supabase inyecta SUPABASE_SERVICE_ROLE_KEY en toda edge function; SERVICE_ROLE_KEY
   queda como fallback por compatibilidad con despliegues viejos que la usaban. */
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SERVICE_ROLE_KEY') || '';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return optionsResponse(req);
  if (req.method !== 'POST') return jsonResponse(405, { error: 'Method not allowed' }, req);

  /* Auth estricta (auditoría 20/12/2026, C1): x-sync-secret fail-closed. Esta
     función ENVÍA EMAILS de recordatorio de visita y estaba abierta (sin gate
     y con CORS=*). El cron visits-reminders manda el header (migración
     20261220000002). CORS gestionado por _shared/http.ts (allowlist, no `*`). */
  const { data: secretRow } = await supabase
    .from('zernio_config')
    .select('value')
    .eq('key', 'sync_secret')
    .maybeSingle();
  const syncSecret = secretRow?.value?.secret || '';
  if (!syncSecret || req.headers.get('x-sync-secret') !== syncSecret) {
    return jsonResponse(401, { error: 'No autorizado' }, req);
  }

  try {
    const result = await processReminders();
    return jsonResponse(200, result, req);
  } catch (err) {
    /* Detalle a los logs; al cliente mensaje genérico. */
    console.error('visits-process-reminders error:', err);
    return jsonResponse(500, { error: 'Error interno' }, req);
  }
});