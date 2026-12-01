-- ============================================================
-- Auto-push RELA (2026-12-01)
--
-- El cron rela-sync (cada 10 min) reenvía SOLO los avisos UPDATE_PENDING
-- cuyo aviso sigue ONLINE en ZonaProp (update puro: NO consume créditos).
-- Los fantasmas (ERR-0301) y los avisos OFFLINE quedan para el botón manual
-- del panel, que pide confirmación porque sí consumen crédito.
--
-- Esta columna cuenta los intentos fallidos CONSECUTIVOS del auto-push por
-- aviso: al tercer fallo la fila pasa a ERROR (deja de reintentarse sola y
-- el motivo queda visible en el panel). Se rearma con cualquier éxito, sea
-- del propio auto-push (rela-sync) o del botón "Actualizar" (rela-proxy).
--
-- Migración ADITIVA: no toca filas ni permisos (la columna hereda los
-- privilegios de la tabla, que ya tiene RLS).
-- ============================================================

ALTER TABLE public.rela_listings
  ADD COLUMN IF NOT EXISTS auto_push_attempts integer NOT NULL DEFAULT 0;
