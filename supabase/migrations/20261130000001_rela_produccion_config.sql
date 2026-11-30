-- ============================================
-- 20261130000001 — RELA: ambiente de PRODUCCIÓN (30/11/2026)
-- ============================================
-- ZonaProp envió las credenciales de producción y confirmó el host
-- `api-zp-open.navent.com` y el código de inmobiliaria 30662083.
-- Los secrets `RELA_CLIENT_ID` / `RELA_CLIENT_SECRET` ya fueron cargados
-- en Edge Functions (verificado por updated_at del 30/11).
--
-- Migración ADITIVA / idempotente: sólo cambia el host y el ambiente.
-- NO toca rela_tokens, rela_listings, mapeos ni contacto_telefono.
-- El token sandbox guardado (expires 2036) se usa una vez, recibe 401
-- y `RelaClient.request()` hace forceRefresh con las credenciales nuevas;
-- no hace falta borrar ni invalidar filas.

UPDATE public.rela_config
   SET base_url = 'https://api-zp-open.navent.com',
       environment = 'production',
       last_error = NULL,
       updated_at = now()
 WHERE id = TRUE
   AND (
        base_url IS DISTINCT FROM 'https://api-zp-open.navent.com'
     OR environment IS DISTINCT FROM 'production'
   );
