-- ============================================
-- 20261220000003 — app_settings: las keys con secretos solo super_admin (M5)
-- ============================================
-- MOTIVO (auditoría 20/12/2026, M5): la policy `app_settings_select` tenía
-- `USING (true)` → CUALQUIER usuario autenticado (incluidos agentes) leía
-- TODAS las keys. Entre ellas hay claves que guardan secretos:
--   · social_youtube       → { client_id, client_secret }  (OAuth de YouTube)
--   · social_meta_webhook  → { verify_token }              (verificación webhook Meta)
--   · integrations         → hoy traiga o no secretos, es la key donde vive
--                            el fallback de brevo_api_key (y ya expone los
--                            emails de supervision_digest_recipients).
-- Un agente bastaba para extraer el client_secret de YouTube o el token del
-- webhook de Meta con un solo SELECT a /rest/v1/app_settings.
--
-- Fix (denylist de keys sensibles): super_admin lee todo; authenticated lee
-- todo MENOS las keys sensibles. Las keys no sensibles que el panel lee en
-- el día a día quedan intactas (verificado contra el código cliente):
--   · preferences             (admin-app.js / admin-tasaciones.js — usd_rate)
--   · social_yt_categories    (módulo Contenido)
--   · social_yt_stats_history (admin-contenido.js loadYtHistory)
-- El CMS (admin-cms.js) lee TODAS las keys pero es herramienta de super_admin
-- (la rama is_super_admin lo cubre). Las edge functions leen `integrations`
-- con service_role → la RLS no las afecta.
--
-- ⚠️ Regla para keys nuevas: al agregar una key que guarden secretos
--    (tokens, api keys, client secrets), SUMARLA a la denylist de abajo —
--    por default queda legible para authenticated.
--
-- Se usa (select auth.uid()) en vez de auth.uid() a secas: el advisor
-- auth_rls_initplan recomienda envolverlo para que se evalúe una vez por
-- statement (InitPlan) y no por fila.
-- ============================================

DROP POLICY IF EXISTS app_settings_select ON public.app_settings;

CREATE POLICY app_settings_select ON public.app_settings
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin((select auth.uid()))
    OR key NOT IN ('integrations', 'social_youtube', 'social_meta_webhook')
  );