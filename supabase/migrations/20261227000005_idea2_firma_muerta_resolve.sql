-- ============================================
-- 20261227000005 — Idea 2: fuera la firma MUERTA de personas_resolve
-- ============================================
-- Hallazgo del guard `function-signatures.spec.js` (anti-sobrecarga) tras la
-- migración 20261227000004: `CREATE OR REPLACE` SOLO reemplaza la firma
-- idéntica; al pasar personas_resolve de 5 a 6 argumentos (p_preferred), la
-- firma vieja (text,text,text,text,text) QUEDÓ VIVA en paralelo → dos
-- sobrecargas de la misma identidad, que es justo lo que el guard prohíbe.
--
-- La firma de 5 args no tiene llamadores vivos: el trigger de ingesta ya
-- llama a la de 6 (004) y el retroactivo de 002 corrió una sola vez en su
-- momento. Se dropea; la de 6 queda como única firma (con sus grants).
-- ============================================

DROP FUNCTION IF EXISTS public.personas_resolve(text, text, text, text, text);