-- ============================================
-- 20261222000002 — crm_personas: la vista es de SÓLO LECTURA por contrato (ACL)
-- ============================================
-- Hallazgo de la verificación de 20261222000001: los ALTER DEFAULT PRIVILEGES
-- de Supabase otorgan ALL en tablas al CREARlas, y el REVOKE ALL de la
-- migración anterior sólo apuntaba a PUBLIC y anon — así que `authenticated`
-- conservaba INSERT/UPDATE/DELETE sobre la VISTA (verificado con
-- has_table_privilege: INSERT = true). La vista es de sólo lectura por
-- contrato (las escrituras siguen yendo a cada tabla por su lado; el panel
-- decide por `tipo`): se revoca TODO a todos los roles y se re-granta sólo
-- SELECT. Sin impacto en datos: las filas de la vista no cambian.
-- ============================================

REVOKE ALL ON public.crm_personas FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.crm_personas TO authenticated, service_role;